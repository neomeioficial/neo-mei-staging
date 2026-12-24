/**
 * Detecção de ambiente e isolamento fail-closed entre Produção e Staging (QA 2.0.4).
 *
 * Regras obrigatórias de segurança:
 * 1. Identifica o ambiente `staging` exclusivamente quando `VITE_APP_ENV=staging`
 *    ou quando o hostname corresponde ao domínio de staging (`neo-mei-staging.pages.dev`).
 * 2. Bloqueia em modo fail-closed qualquer tentativa de executar `staging` apontando
 *    para o banco oficial de produção (`vyqwkhrarxpkzggzlorq.supabase.co`).
 * 3. Bloqueia em modo fail-closed qualquer tentativa de executar o domínio oficial de
 *    produção (`neo-mei.pages.dev`) com build `staging` ou apontando para banco diferente
 *    do projeto oficial de produção (ex.: banco staging).
 * 4. Em produção normal (`neo-mei.pages.dev`), retorna `production` sem alterar
 *    a identidade visual nem injetar elementos de teste.
 *
 * Nota: `OFFICIAL_PRODUCTION_SUPABASE_HOST` é utilizado EXCLUSIVAMENTE como guarda de
 * isolamento fail-closed e NUNCA como fallback ou destino padrão de conexão.
 */

export type AppEnvironmentKind = 'staging' | 'production' | 'development';

export const OFFICIAL_PRODUCTION_APP_HOSTS = ['neo-mei.pages.dev', 'www.neo-mei.pages.dev'] as const;
export const OFFICIAL_STAGING_APP_HOST = 'neo-mei-staging.pages.dev';
export const OFFICIAL_PRODUCTION_SUPABASE_HOST = 'vyqwkhrarxpkzggzlorq.supabase.co';

export function normalizeHostname(rawHostname?: string): string {
  return (rawHostname ?? '').trim().toLowerCase().replace(/\.$/, '');
}

export function isOfficialProductionHost(rawHostname?: string): boolean {
  const host = normalizeHostname(rawHostname);
  return (OFFICIAL_PRODUCTION_APP_HOSTS as readonly string[]).includes(host);
}

export function isStagingHost(rawHostname?: string): boolean {
  const host = normalizeHostname(rawHostname);
  return host === OFFICIAL_STAGING_APP_HOST || host.endsWith(`.${OFFICIAL_STAGING_APP_HOST}`);
}

export interface ResolveAppEnvironmentOptions {
  rawAppEnv?: string;
  hostname?: string;
  isProdBuild?: boolean;
}

export function resolveAppEnvironment(
  options: ResolveAppEnvironmentOptions = {}
): AppEnvironmentKind {
  const envFlag = (options.rawAppEnv ?? '').trim().toLowerCase();
  const host = normalizeHostname(options.hostname);

  // O domínio oficial de produção nunca deve operar silenciosamente como staging;
  // se `VITE_APP_ENV=staging` for injetado nele, `validateEnvironmentIsolation` bloqueará em fail-closed.
  if (isOfficialProductionHost(host)) {
    return 'production';
  }

  if (envFlag === 'staging' || isStagingHost(host)) {
    return 'staging';
  }

  if (envFlag === 'production' || options.isProdBuild) {
    return 'production';
  }

  return 'development';
}

export interface EnvironmentIsolationInput {
  rawAppEnv?: string;
  hostname?: string;
  supabaseUrl?: string;
  isProdBuild?: boolean;
}

export interface EnvironmentIsolationResult {
  ok: boolean;
  environment: AppEnvironmentKind;
  errorMessage: string | null;
}

function extractUrlHost(rawUrl?: string): string {
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed) return '';
  try {
    return new URL(trimmed).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/**
 * Validação fail-closed de isolamento entre domínios e projetos Supabase.
 */
export function validateEnvironmentIsolation(
  input: EnvironmentIsolationInput
): EnvironmentIsolationResult {
  const envFlag = (input.rawAppEnv ?? '').trim().toLowerCase();
  const host = normalizeHostname(input.hostname);
  const supabaseHost = extractUrlHost(input.supabaseUrl);
  const environment = resolveAppEnvironment({
    rawAppEnv: envFlag,
    hostname: host,
    isProdBuild: input.isProdBuild,
  });

  // Regra 1: Domínio oficial de produção nunca pode rodar build configurado como staging
  if (isOfficialProductionHost(host) && envFlag === 'staging') {
    return {
      ok: false,
      environment: 'production',
      errorMessage:
        'Bloqueio de segurança: o domínio oficial de produção (neo-mei.pages.dev) não pode executar um build configurado como staging (VITE_APP_ENV=staging).',
    };
  }

  // Regra 2: Domínio oficial de produção nunca pode conectar ao banco staging (ou qualquer banco fora da produção oficial)
  if (
    isOfficialProductionHost(host) &&
    supabaseHost &&
    supabaseHost !== OFFICIAL_PRODUCTION_SUPABASE_HOST
  ) {
    return {
      ok: false,
      environment: 'production',
      errorMessage:
        'Bloqueio de segurança: o domínio oficial de produção (neo-mei.pages.dev) não pode ser conectado a um banco Supabase diferente da produção oficial (ex.: neo-mei-staging). Verifique VITE_SUPABASE_URL no Cloudflare Pages.',
    };
  }

  // Regra 3: Ambiente de staging (por VITE_APP_ENV=staging ou hostname de staging) nunca pode conectar ao banco de produção
  const isStagingContext = envFlag === 'staging' || isStagingHost(host);
  if (isStagingContext && supabaseHost === OFFICIAL_PRODUCTION_SUPABASE_HOST) {
    return {
      ok: false,
      environment: 'staging',
      errorMessage:
        'Bloqueio de segurança: o ambiente de testes (staging) não pode utilizar o banco Supabase de produção. Configure VITE_SUPABASE_URL com o endereço do projeto independente neo-mei-staging.',
    };
  }

  return {
    ok: true,
    environment,
    errorMessage: null,
  };
}

const runtimeEnvMeta =
  (import.meta as unknown as { env?: Record<string, string | boolean | undefined> }).env ?? {};
const runtimeRawAppEnv =
  typeof runtimeEnvMeta.VITE_APP_ENV === 'string' ? runtimeEnvMeta.VITE_APP_ENV : '';
const runtimeIsProdBuild = runtimeEnvMeta.PROD === true || runtimeEnvMeta.PROD === 'true';
const runtimeHostname = typeof window !== 'undefined' ? window.location.hostname : '';

export const APP_ENVIRONMENT: AppEnvironmentKind = resolveAppEnvironment({
  rawAppEnv: runtimeRawAppEnv,
  hostname: runtimeHostname,
  isProdBuild: runtimeIsProdBuild,
});

export const IS_STAGING_ENVIRONMENT: boolean = APP_ENVIRONMENT === 'staging';
