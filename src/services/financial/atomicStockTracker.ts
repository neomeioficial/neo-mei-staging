/**
 * Registro em memória (volátil e limitado) que sinaliza quando o repositório já aplicou
 * a baixa de estoque atomicamente dentro da transação idempotente (`rpc_create_transaction`
 * na migração 002 ou `DemoStorageRepository`).
 *
 * Mantém o tipo de domínio `FinancialTransaction` limpo e garante compatibilidade transitória
 * caso o frontend seja publicado antes da execução da migração 002 no banco (Fase A -> Fase B).
 */

const MAX_TRACKED_IDS = 500;
const atomicStockTxIds = new Set<string>();

export function markStockAdjustedAtomically(transactionId: string): void {
  if (!transactionId) return;
  if (atomicStockTxIds.size >= MAX_TRACKED_IDS) {
    const oldest = atomicStockTxIds.values().next().value;
    if (oldest) atomicStockTxIds.delete(oldest);
  }
  atomicStockTxIds.add(transactionId);
}

export function consumeStockAdjustedAtomically(transactionId: string): boolean {
  if (!transactionId) return false;
  if (!atomicStockTxIds.has(transactionId)) return false;
  atomicStockTxIds.delete(transactionId);
  return true;
}
