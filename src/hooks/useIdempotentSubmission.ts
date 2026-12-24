import { useCallback, useRef, useState } from 'react';
import {
  ExecuteSubmissionOptions,
  IdempotencyReconciler,
  IdempotentSubmissionController,
  SubmissionAttemptResult,
} from '../services/financial/idempotencyController';

export interface UseIdempotentSubmissionOptions {
  reconcile?: IdempotencyReconciler;
}

/**
 * Hook de submissão idempotente com trava síncrona e reconciliação (BUG-001 / QA 2.0.3).
 *
 * - Bloqueia imediatamente cliques múltiplos e Enter repetido via referência síncrona.
 * - Expõe `isSubmitting` para desabilitar botões e exibir estado visual de processamento.
 * - Mantém chave de idempotência estável para resultados desconhecidos (inclusive após 5 min),
 *   reconciliando com o servidor antes de reenviar e rotacionando apenas após conclusão confirmada
 *   ou alteração do payload.
 */
export function useIdempotentSubmission(
  operationPrefix: string,
  options?: UseIdempotentSubmissionOptions
) {
  const controllerRef = useRef<IdempotentSubmissionController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new IdempotentSubmissionController(operationPrefix, {
      reconcile: options?.reconcile,
    });
  }

  const [isSubmitting, setIsSubmitting] = useState(false);

  const reset = useCallback((resetOptions?: { clearPersisted?: boolean }) => {
    controllerRef.current?.reset(resetOptions);
  }, []);

  const submit = useCallback(
    async <T,>(
      payload: unknown,
      runner: (idempotencyKey: string) => Promise<T>,
      execOptions?: ExecuteSubmissionOptions<T>
    ): Promise<SubmissionAttemptResult<T>> => {
      const controller = controllerRef.current!;
      if (controller.isInFlight()) {
        return { skipped: true };
      }

      setIsSubmitting(true);
      try {
        return await controller.execute(payload, runner, execOptions);
      } finally {
        setIsSubmitting(false);
      }
    },
    []
  );

  return {
    isSubmitting,
    submit,
    reset,
  };
}
