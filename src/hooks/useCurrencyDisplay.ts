import { useCallback } from 'react';
import { useApp } from '../contexts/AppContext';
import { formatBRL, formatBRLCompact } from '../domain/formatters';

export function useCurrencyDisplay() {
  const { hideFinancialValues } = useApp();

  const money = useCallback(
    (value: number) => (hideFinancialValues ? 'R$ •••••' : formatBRL(value)),
    [hideFinancialValues]
  );

  const moneyCompact = useCallback(
    (value: number) => (hideFinancialValues ? '•••' : formatBRLCompact(value)),
    [hideFinancialValues]
  );

  const signedMoney = useCallback(
    (value: number, sign: '+' | '-') =>
      hideFinancialValues ? 'R$ •••••' : `${sign} ${formatBRL(value)}`,
    [hideFinancialValues]
  );

  return { hideFinancialValues, money, moneyCompact, signedMoney };
}
