/**
 * Migração segura de chaves de persistência local após o rebranding para NEO MEI.
 *
 * Preserva integralmente os dados previamente gravados sob os identificadores
 * anteriores, copiando-os de forma idempotente para as novas chaves `neo_mei_*`
 * na primeira leitura.
 */

export const STORAGE_KEYS = {
  DEMO_STORE: 'neo_mei_demo_store_v1',
  ONBOARDING_COMPLETED: 'neo_mei_demo_onboarding_completed_v1',
  HIDE_FINANCIAL_VALUES: 'neo_mei_hide_financial_values_v1',
  SIDEBAR_COLLAPSED: 'neo_mei_sidebar_collapsed_v1',
  ACTIVE_COMPANY_ID: 'neo_mei_active_company_id_v1',
} as const;

// Chaves legadas mantidas apenas para migração automática sem perda de dados
const LEGACY_KEYS_MAP: Record<string, readonly string[]> = {
  [STORAGE_KEYS.DEMO_STORE]: ['mei_pro_2027_demo_store_v2', 'mei_pro_2027_demo_store_v1'],
  [STORAGE_KEYS.ONBOARDING_COMPLETED]: ['mei_pro_2027_demo_onboarding_completed_v1'],
  [STORAGE_KEYS.HIDE_FINANCIAL_VALUES]: ['mei_pro_2027_hide_financial_values_v1'],
  [STORAGE_KEYS.SIDEBAR_COLLAPSED]: ['mei_pro_2027_sidebar_collapsed_v1'],
};

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function getBrowserStorage(): StorageLike | null {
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
 * Lê um valor do storage utilizando a nova chave `neo_mei_*`.
 * Caso ainda não exista na nova chave, procura nas chaves legadas correspondentes
 * e migra o conteúdo automaticamente preservando 100% dos dados do usuário.
 */
export function readWithLegacyMigration(
  newKey: string,
  storage: StorageLike | null = getBrowserStorage()
): string | null {
  if (!storage) return null;

  try {
    const existing = storage.getItem(newKey);
    if (existing !== null) {
      return existing;
    }

    const legacyCandidates = LEGACY_KEYS_MAP[newKey] ?? [];
    for (const legacyKey of legacyCandidates) {
      const legacyValue = storage.getItem(legacyKey);
      if (legacyValue !== null) {
        storage.setItem(newKey, legacyValue);
        return legacyValue;
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function writeStorageValue(
  key: string,
  value: string,
  storage: StorageLike | null = getBrowserStorage()
): void {
  if (!storage) return;
  try {
    storage.setItem(key, value);
  } catch {
    // Fallback silencioso caso o navegador bloqueie storage
  }
}

export function removeStorageValue(
  key: string,
  storage: StorageLike | null = getBrowserStorage()
): void {
  if (!storage) return;
  try {
    storage.removeItem(key);
    for (const legacyKey of LEGACY_KEYS_MAP[key] ?? []) {
      storage.removeItem(legacyKey);
    }
  } catch {
    // Fallback silencioso caso o navegador bloqueie storage
  }
}
