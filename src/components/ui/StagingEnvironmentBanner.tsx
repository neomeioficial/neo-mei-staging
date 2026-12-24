import React, { useEffect } from 'react';
import { FlaskConical } from 'lucide-react';
import { IS_STAGING_ENVIRONMENT } from '../../services/environment/appEnvironment';

const STAGING_TITLE_PREFIX = '[STAGING] ';

/**
 * Identificação visual discreta e proteção contra indexação exclusivas do
 * ambiente de homologação (`neo-mei-staging`).
 *
 * Em produção (`neo-mei.pages.dev`), retorna `null` e não altera título,
 * `<head>` nem layout — preservando integralmente a identidade visual aprovada.
 */
export const StagingEnvironmentBanner: React.FC = () => {
  useEffect(() => {
    if (!IS_STAGING_ENVIRONMENT || typeof document === 'undefined') return;

    // 1. Prefixo [STAGING] no título da aba do navegador (idempotente)
    if (!document.title.startsWith(STAGING_TITLE_PREFIX)) {
      document.title = `${STAGING_TITLE_PREFIX}${document.title}`;
    }

    // 2. Meta tag robots noindex, nofollow (reforço complementar ao cabeçalho HTTP X-Robots-Tag)
    let robotsMeta = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
    if (!robotsMeta) {
      robotsMeta = document.createElement('meta');
      robotsMeta.name = 'robots';
      document.head.appendChild(robotsMeta);
    }
    robotsMeta.content = 'noindex, nofollow';
  }, []);

  if (!IS_STAGING_ENVIRONMENT) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="staging-environment-banner"
      className="sticky top-0 z-50 w-full bg-amber-50 border-b border-amber-200/90 text-amber-950 px-3 py-1.5 print:hidden"
    >
      <div className="max-w-7xl mx-auto flex items-center justify-center gap-2 text-[11px] font-semibold tracking-wide text-center leading-tight">
        <FlaskConical className="h-3.5 w-3.5 text-amber-700 shrink-0" aria-hidden="true" />
        <span>
          AMBIENTE DE TESTES (STAGING) · Dados fictícios de homologação · Sem impacto em produção
        </span>
      </div>
    </div>
  );
};
