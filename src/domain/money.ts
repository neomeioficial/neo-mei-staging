/**
 * Utilitário monetário de precisão em centavos inteiros (evita erros de ponto flutuante IEEE 754).
 */
export function toCents(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  return Math.round((amount + Number.EPSILON) * 100);
}

export function fromCents(cents: number): number {
  if (!Number.isFinite(cents)) return 0;
  return Number((Math.round(cents) / 100).toFixed(2));
}

export function roundMoney(amount: number): number {
  return fromCents(toCents(amount));
}

export function addMoney(a: number, b: number): number {
  return fromCents(toCents(a) + toCents(b));
}

export function subMoney(a: number, b: number): number {
  return fromCents(toCents(a) - toCents(b));
}

export function sumMoney(values: number[]): number {
  const totalCents = values.reduce((acc, v) => acc + toCents(v), 0);
  return fromCents(totalCents);
}

export function mulMoney(unitPrice: number, quantity: number): number {
  if (!Number.isFinite(unitPrice) || !Number.isFinite(quantity)) return 0;
  return fromCents(Math.round(toCents(unitPrice) * quantity));
}

export function percentOfMoney(amount: number, percent: number): number {
  if (!Number.isFinite(amount) || !Number.isFinite(percent)) return 0;
  return fromCents(Math.round((toCents(amount) * percent) / 100));
}
