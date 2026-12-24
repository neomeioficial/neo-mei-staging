/**
 * Controlador de idempotência, trava síncrona e reconciliação com servidor
 * para operações financeiras críticas (BUG-001 / QA 2.0.3).
 *
 * Garantias:
 * - Cliques múltiplos e Enter repetido no mesmo tick (trava síncrona em memória).
 * - Retries após falha de rede, queda de conexão ou recarregamento da página:
 *   NUNCA gera automaticamente uma nova chave para uma operação pendente cujo
 *   resultado no servidor seja desconhecido (mesmo após 5 minutos).
 * - Reconciliação segura com o servidor (`reconcile`): consulta o estado real da
 *   chave pendente antes de decidir entre concluir a partir da resposta gravada
 *   ou reenviar com a mesma chave.
 * - Operações simultâneas em duas abas com payload idêntico compartilham a mesma
 *   chave pendente enquanto não houver confirmação.
 * - Operações legítimas idênticas após conclusão confirmada rotacionam a chave
 *   imediatamente, permitindo novos registros intencionais iguais.
 * - Alteração de payload após erro gera nova chave limpa para o novo conteúdo.
 * - Varredura automática (GC) de registros antigos abandonados no storage.
 */

const STORAGE_KEY_PREFIX = 'neo_mei_pending_idem_v2:';
const LEGACY_STORAGE_KEY_PREFIX = 'neo_mei_pending_idem_v1:';
const INDEX_STORAGE_KEY = 'neo_mei_pending_idem_index_v2';
const DEFAULT_RETENTION_MS = 24 * 60 * 60 * 1000; // 24 horas (alinhado à retenção do servidor)
const DEFAULT_RECONCILE_AFTER_MS = 30 * 1000; // Reconcilia pendências antigas/incertas a partir de 30s
const MAX_STORED_ENTRIES = 60;

export interface IdempotencyStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type ReconcileOutcome<T = unknown> =
  | { state: 'completed'; value?: T }
  | { state: 'not_found' }
  | { state: 'unknown' };

export type IdempotencyReconciler<T = unknown> = (
  idempotencyKey: string
) => Promise<ReconcileOutcome<T>>;

export interface IdempotentControllerOptions {
  storage?: IdempotencyStorageLike | null;
  /**
   * Janela máxima de retenção para limpeza de lixo antigo (GC) no storage local.
   * Por padrão 24h; diferente de um TTL curto de 5 minutos, pendências com resultado
   * desconhecido NÃO expiram silenciosamente enquanto dentro da retenção do servidor.
   */
  retentionMs?: number;
  /**
   * Alias mantido para compatibilidade retroativa com testes/chamadores existentes.
   * Quando usado com `reconcile`, a expiração aciona reconciliação com o servidor
   * em vez de gerar silenciosamente uma nova chave para resultado desconhecido.
   */
  ttlMs?: number;
  reconcileAfterMs?: number;
  now?: () => number;
  reconcile?: IdempotencyReconciler;
}

export interface ExecuteSubmissionOptions<T = unknown> {
  reconcile?: IdempotencyReconciler<T>;
  /**
   * Classificador opcional para erros determinísticos nos quais o servidor
   * comprovadamente rejeitou a requisição sem gravar (ex.: validação 400/22023).
   */
  isDeterministicRejection?: (error: unknown) => boolean;
}

export interface PendingIdempotencyRecord {
  key: string;
  signature: string;
  status: 'in_flight' | 'unknown_outcome';
  createdAt: number;
  updatedAt: number;
  attemptCount: number;
}

/**
 * Erro explícito disparado quando uma operação com resultado desconhecido
 * ultrapassa a janela de retenção de idempotência (24h) e o servidor não
 * confirma a chave (ausente/expirada ou inacessível).
 *
 * Política fail-closed (QA 2.0.4): a ausência de uma chave antiga no servidor
 * NUNCA autoriza automaticamente uma nova gravação que possa duplicar um
 * lançamento financeiro. O usuário deve conferir o extrato/lançamentos antes
 * de confirmar explicitamente um novo envio.
 */
export class IdempotencyRetentionExpiredError extends Error {
  readonly code = 'IDEMPOTENCY_RETENTION_EXPIRED';
  readonly idempotencyKey: string;

  constructor(idempotencyKey: string, message?: string) {
    super(
      message ??
        'Esta operação ficou pendente sem confirmação há mais de 24 horas e a chave não foi localizada no servidor. Para evitar duplicidade financeira, o reenvio automático foi bloqueado. Confira seus lançamentos/extrato antes de registrar novamente.'
    );
    this.name = 'IdempotencyRetentionExpiredError';
    this.idempotencyKey = idempotencyKey;
  }
}

function getDefaultStorage(): IdempotencyStorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Hash determinístico compacto (FNV-1a duplo 32-bit) usado apenas para compor
 * o nome da chave no storage; a igualdade real sempre compara `signature` completa.
 */
function hashSignature(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${(h1 >>> 0).toString(36)}-${(h2 >>> 0).toString(36)}`;
}

export function createIdempotencyKey(operationPrefix: string): string {
  const safePrefix = operationPrefix.replace(/[^a-z0-9_-]/gi, '').slice(0, 32) || 'op';
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${safePrefix}-${crypto.randomUUID()}`;
  }
  const randomPart = Math.random().toString(36).slice(2, 12);
  const randomPart2 = Math.random().toString(36).slice(2, 10);
  return `${safePrefix}-${Date.now().toString(36)}-${randomPart}${randomPart2}`;
}

/**
 * Serialização determinística (chaves ordenadas) usada para comparar conteúdo
 * de payload em validações de idempotência (detectando mesma chave com conteúdo distinto).
 */
export function canonicalStringify(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalStringify(item)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalStringify(v)}`).join(',')}}`;
}

export interface SubmissionAttemptResult<T> {
  skipped: boolean;
  reconciled?: boolean;
  value?: T;
}

export class IdempotentSubmissionController {
  private readonly prefix: string;
  private readonly safePrefix: string;
  private readonly storage: IdempotencyStorageLike | null;
  private readonly retentionMs: number;
  private readonly reconcileAfterMs: number;
  private readonly now: () => number;
  private readonly defaultReconcile?: IdempotencyReconciler;
  private inFlight = false;
  private currentKey: string | null = null;
  private lastPayloadSignature: string | null = null;

  constructor(operationPrefix: string, options: IdempotentControllerOptions = {}) {
    this.prefix = operationPrefix;
    this.safePrefix = operationPrefix.replace(/[^a-z0-9_-]/gi, '').slice(0, 32) || 'op';
    this.storage = options.storage !== undefined ? options.storage : getDefaultStorage();
    this.retentionMs = options.retentionMs ?? DEFAULT_RETENTION_MS;
    this.reconcileAfterMs =
      options.reconcileAfterMs ??
      (options.ttlMs !== undefined ? Math.min(options.ttlMs, DEFAULT_RECONCILE_AFTER_MS) : DEFAULT_RECONCILE_AFTER_MS);
    this.now = options.now ?? (() => Date.now());
    this.defaultReconcile = options.reconcile;
  }

  isInFlight(): boolean {
    return this.inFlight;
  }

  getCurrentKey(): string | null {
    return this.currentKey;
  }

  private getStorageKey(signature: string): string {
    return `${STORAGE_KEY_PREFIX}${this.safePrefix}:${hashSignature(signature)}`;
  }

  private getLegacyStorageKey(signature: string): string {
    return `${LEGACY_STORAGE_KEY_PREFIX}${this.safePrefix}:${hashSignature(signature)}`;
  }

  private readIndex(): Array<{ storageKey: string; updatedAt: number }> {
    if (!this.storage) return [];
    try {
      const raw = this.storage.getItem(INDEX_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private writeIndex(entries: Array<{ storageKey: string; updatedAt: number }>): void {
    if (!this.storage) return;
    try {
      if (entries.length === 0) {
        this.storage.removeItem(INDEX_STORAGE_KEY);
      } else {
        this.storage.setItem(INDEX_STORAGE_KEY, JSON.stringify(entries));
      }
    } catch {
      // Storage indisponível
    }
  }

  /**
   * Mantém o índice enxuto sem JAMAIS apagar silenciosamente pendências com
   * resultado desconhecido apenas por terem ultrapassado 24h (QA 2.0.4).
   * Remove apenas referências órfãs/corrompidas ou o excedente acima de MAX_STORED_ENTRIES.
   */
  sweepExpiredEntries(): void {
    if (!this.storage) return;
    const index = this.readIndex();
    if (index.length === 0) return;

    const kept: Array<{ storageKey: string; updatedAt: number }> = [];
    for (const item of index) {
      if (!item || typeof item.storageKey !== 'string') continue;
      let raw: string | null = null;
      try {
        raw = this.storage.getItem(item.storageKey);
      } catch {
        raw = null;
      }
      if (!raw) {
        // Entrada já removida do storage; descarta apenas do índice
        continue;
      }
      try {
        const parsed = JSON.parse(raw) as Partial<PendingIdempotencyRecord>;
        if (!parsed || typeof parsed.key !== 'string' || typeof parsed.signature !== 'string') {
          this.storage.removeItem(item.storageKey);
          continue;
        }
        // Pendências válidas ('in_flight' / 'unknown_outcome') permanecem protegidas mesmo > 24h
        // para que qualquer tentativa futura acione reconciliação/bloqueio fail-closed.
        kept.push(item);
      } catch {
        try {
          this.storage.removeItem(item.storageKey);
        } catch {
          // Ignora falha de storage
        }
      }
    }

    if (kept.length > MAX_STORED_ENTRIES) {
      kept.sort((a, b) => a.updatedAt - b.updatedAt);
      const toEvict = kept.splice(0, kept.length - MAX_STORED_ENTRIES);
      for (const old of toEvict) {
        try {
          this.storage.removeItem(old.storageKey);
        } catch {
          // Ignora
        }
      }
    }

    this.writeIndex(kept);
  }

  getPendingRecord(payload: unknown): PendingIdempotencyRecord | null {
    const signature = canonicalStringify(payload);
    return this.readPendingRecord(signature);
  }

  private readPendingRecord(signature: string): PendingIdempotencyRecord | null {
    if (!this.storage) return null;
    const storageKey = this.getStorageKey(signature);
    try {
      const raw = this.storage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as PendingIdempotencyRecord;
        if (
          parsed &&
          typeof parsed.key === 'string' &&
          parsed.signature === signature &&
          typeof parsed.createdAt === 'number'
        ) {
          // QA 2.0.4: NUNCA descarta silenciosamente uma pendência não confirmada após 24h.
          // Mantém o registro intacto para que `execute()` reconcilie com o servidor ou bloqueie
          // em modo fail-closed caso a chave antiga não seja localizada.
          return parsed;
        }
      }

      // Migração transparente de pendência v1 (caso usuário recarregue durante atualização do bundle)
      const legacyKey = this.getLegacyStorageKey(signature);
      const legacyRaw = this.storage.getItem(legacyKey);
      if (legacyRaw) {
        const legacy = JSON.parse(legacyRaw) as {
          key?: string;
          signature?: string;
          createdAt?: number;
        };
        if (legacy && typeof legacy.key === 'string' && legacy.signature === signature) {
          const migrated: PendingIdempotencyRecord = {
            key: legacy.key,
            signature,
            status: 'unknown_outcome',
            createdAt: typeof legacy.createdAt === 'number' ? legacy.createdAt : this.now(),
            updatedAt: this.now(),
            attemptCount: 1,
          };
          this.writePendingRecord(migrated);
          this.storage.removeItem(legacyKey);
          return migrated;
        }
      }
    } catch {
      return null;
    }
    return null;
  }

  private writePendingRecord(record: PendingIdempotencyRecord): void {
    if (!this.storage) return;
    const storageKey = this.getStorageKey(record.signature);
    try {
      this.storage.setItem(storageKey, JSON.stringify(record));
      const index = this.readIndex().filter((e) => e.storageKey !== storageKey);
      index.push({ storageKey, updatedAt: record.updatedAt });
      this.writeIndex(index);
      this.sweepExpiredEntries();
    } catch {
      // Storage indisponível ou cheio: mantém proteção em memória
    }
  }

  private clearPendingKey(signature: string | null): void {
    if (!this.storage || !signature) return;
    const storageKey = this.getStorageKey(signature);
    try {
      this.storage.removeItem(storageKey);
      this.storage.removeItem(this.getLegacyStorageKey(signature));
      const index = this.readIndex().filter((e) => e.storageKey !== storageKey);
      this.writeIndex(index);
    } catch {
      // Ignora erro de storage
    }
  }

  /**
   * Limpa o estado em memória do controlador (ex.: ao fechar/reabrir formulário).
   * Mantém registros pendentes não confirmados no storage para proteger contra
   * duplicidade em reload ou perda de resposta; passe `clearPersisted: true`
   * somente quando o usuário confirmar manualmente que deseja descartar a pendência
   * após conferir seu extrato.
   */
  reset(options?: { clearPersisted?: boolean; payload?: unknown }): void {
    if (options?.clearPersisted) {
      const targetSignature =
        options.payload !== undefined
          ? canonicalStringify(options.payload)
          : this.lastPayloadSignature;
      this.clearPendingKey(targetSignature);
    }
    this.currentKey = null;
    this.lastPayloadSignature = null;
  }

  /**
   * Obtém ou cria uma chave estável para o payload atual:
   * - Se houver chave em memória para o mesmo payload, reutiliza.
   * - Se houver pendência com resultado desconhecido ou em voo no storage
   *   (ex.: reload, perda de resposta > 5 min ou > 24h, ou outra aba), REUTILIZA a mesma chave
   *   e NUNCA gera automaticamente uma nova chave enquanto o resultado anterior for desconhecido.
   * - Se o payload foi alterado ou a operação anterior concluiu, gera nova chave limpa.
   */
  resolveKeyForPayload(payload: unknown): string {
    const signature = canonicalStringify(payload);
    if (this.currentKey && this.lastPayloadSignature === signature) {
      return this.currentKey;
    }

    const persisted = this.readPendingRecord(signature);
    if (persisted) {
      this.currentKey = persisted.key;
      this.lastPayloadSignature = signature;
      return persisted.key;
    }

    this.currentKey = createIdempotencyKey(this.prefix);
    this.lastPayloadSignature = signature;
    return this.currentKey;
  }

  /**
   * Executa a operação assíncrona com trava síncrona, persistência de pendência
   * e reconciliação segura com o servidor para pendências de resultado desconhecido.
   *
   * - Em sucesso confirmado (direto ou via reconciliação): remove imediatamente
   *   a pendência da memória e do storage, permitindo novas operações legítimas idênticas.
   * - Em erro incerto (rede/timeout/reload): marca `status = 'unknown_outcome'` e
   *   preserva a MESMA chave até confirmação do servidor.
   * - Após a janela de retenção (24h) sem confirmação no servidor (`not_found`, `unknown`,
   *   erro na reconciliação ou ausência de reconciliador): BLOQUEIA em modo fail-closed
   *   (`IdempotencyRetentionExpiredError`) — a ausência de uma chave antiga no servidor
   *   JAMAIS autoriza automaticamente uma nova gravação que possa duplicar o lançamento.
   * - Em erro determinístico comprovadamente sem gravação (`isDeterministicRejection`):
   *   libera com segurança sem jamais duplicar gravação.
   */
  async execute<T>(
    payload: unknown,
    runner: (idempotencyKey: string) => Promise<T>,
    options?: ExecuteSubmissionOptions<T>
  ): Promise<SubmissionAttemptResult<T>> {
    if (this.inFlight) {
      return { skipped: true };
    }

    this.inFlight = true;
    const signature = canonicalStringify(payload);
    const existing = this.readPendingRecord(signature);
    const key = this.resolveKeyForPayload(payload);
    const reconciler =
      options?.reconcile ?? (this.defaultReconcile as IdempotencyReconciler<T> | undefined);

    const isBeyondRetention = Boolean(
      existing && this.now() - existing.createdAt > this.retentionMs
    );

    try {
      // Se já existia pendência anterior (resultado desconhecido, idade > reconcileAfterMs ou > retentionMs),
      // reconcilia com o servidor antes de decidir qualquer reenvio.
      const shouldReconcile =
        Boolean(existing) &&
        (existing!.status === 'unknown_outcome' ||
          this.now() - existing!.updatedAt >= this.reconcileAfterMs ||
          isBeyondRetention);

      if (shouldReconcile) {
        if (reconciler) {
          let outcome: ReconcileOutcome<T> | null = null;
          try {
            outcome = await reconciler(key);
          } catch {
            outcome = null;
          }

          if (outcome?.state === 'completed') {
            this.clearPendingKey(signature);
            this.currentKey = null;
            this.lastPayloadSignature = null;
            return { skipped: false, reconciled: true, value: outcome.value };
          }

          if (isBeyondRetention) {
            // Fail-closed (QA 2.0.4): fora da janela de 24h, `not_found`/`unknown`/erro
            // NÃO garante que o lançamento não tenha sido gravado antes de eventual expurgo.
            // Bloqueia reenvio automático e preserva a trava pendente.
            throw new IdempotencyRetentionExpiredError(key);
          }
          // Dentro da janela ativa (<= 24h) e 'not_found' ou 'unknown': mantém exatamente
          // a MESMA chave e prossegue o envio idempotente protegido pelo servidor.
        } else if (isBeyondRetention) {
          // Sem reconciliador após > 24h: bloqueia em modo fail-closed sem reenviar.
          throw new IdempotencyRetentionExpiredError(key);
        }
      }

      const now = this.now();
      this.writePendingRecord({
        key,
        signature,
        status: 'in_flight',
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        attemptCount: (existing?.attemptCount ?? 0) + 1,
      });

      const value = await runner(key);
      this.clearPendingKey(signature);
      this.currentKey = null;
      this.lastPayloadSignature = null;
      return { skipped: false, reconciled: false, value };
    } catch (error) {
      if (error instanceof IdempotencyRetentionExpiredError) {
        // Preserva o registro original (inclusive `createdAt`) intacto no storage
        throw error;
      }

      if (options?.isDeterministicRejection?.(error)) {
        // Servidor rejeitou deterministicamente antes de gravar (ex.: validação de estoque/valor).
        // Limpa pendência para não bloquear o usuário, preservando integridade.
        this.clearPendingKey(signature);
        this.currentKey = null;
        this.lastPayloadSignature = null;
      } else {
        // Resultado desconhecido (queda de rede, timeout, 5xx, resposta perdida):
        // PRESERVA a mesma chave com status 'unknown_outcome' — nunca rotaciona automaticamente.
        const now = this.now();
        this.writePendingRecord({
          key,
          signature,
          status: 'unknown_outcome',
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
          attemptCount: (existing?.attemptCount ?? 0) + 1,
        });
      }
      throw error;
    } finally {
      this.inFlight = false;
    }
  }
}
