import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { validateEnvironmentIsolation } from '../environment/appEnvironment';

/**
 * Cliente Supabase oficial do NEO MEI (NeoDigital).
 *
 * Segurança e compatibilidade:
 * - Lê exclusivamente variáveis públicas (`VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY`
 *   ou fallback `VITE_SUPABASE_PUBLISHABLE_KEY`).
 * - Compatível com o novo formato Publishable (`sb_publishable_...`) e com a chave
 *   pública Anon JWT legada no `@supabase/supabase-js` v2.120+.
 * - Rejeita explicitamente chaves secretas (`sb_secret_...` ou JWT `service_role`).
 * - Nunca faz fallback silencioso para modo demonstrativo quando há configuração
 *   parcial, inválida ou falha de conexão.
 */

export type SupabaseConfigState = 'configured' | 'invalid' | 'unconfigured';

export interface SupabaseConfigValidation {
  state: SupabaseConfigState;
  url: string;
  publicKey: string;
  keyFormat: 'publishable' | 'legacy_jwt' | 'unknown' | null;
  errorMessage: string | null;
}

function isJwtWithServiceRole(token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  try {
    const normalized = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    const decoded =
      typeof atob === 'function'
        ? atob(padded)
        : Buffer.from(padded, 'base64').toString('utf8');
    const payload = JSON.parse(decoded) as { role?: unknown };
    return payload.role === 'service_role';
  } catch {
    return false;
  }
}

function isPlaceholder(value: string): boolean {
  const upper = value.toUpperCase();
  return (
    upper.includes('YOUR_SUPABASE') ||
    upper.includes('MY_SUPABASE') ||
    upper.includes('SEU_PROJETO') ||
    upper.includes('SUA_CHAVE') ||
    upper.includes('YOUR_PUBLISHABLE')
  );
}

export interface ValidateSupabaseConfigOptions {
  /** Em builds de produção (ex.: Cloudflare Pages), variáveis ausentes bloqueiam em erro explícito. */
  isProduction?: boolean;
  /** Permite modo demonstrativo em produção somente com opt-in explícito (`VITE_ALLOW_DEMO_MODE=true`). */
  allowDemoInProduction?: boolean;
  /** Identificador de ambiente (`staging` | `production` | vazio), vindo de `VITE_APP_ENV`. */
  appEnv?: string;
  /** Hostname atual do navegador (`window.location.hostname`), usado na proteção fail-closed. */
  hostname?: string;
}

/**
 * Valida a configuração pública do Supabase de forma estrita.
 * - Em desenvolvimento local sem URL e sem chave -> 'unconfigured' (permite modo demonstrativo local).
 * - Em produção sem URL e sem chave (sem opt-in explícito) -> 'invalid' (impede ativação silenciosa do modo demo).
 * - Qualquer variável preenchida com erro/incompleta/placeholder/chave secreta -> 'invalid'.
 * - URL HTTPS válida + chave pública válida (`sb_publishable_...` ou JWT anon) -> 'configured'.
 */
export function validateSupabaseConfig(
  rawUrl: string,
  rawPublicKey: string,
  options: ValidateSupabaseConfigOptions = {}
): SupabaseConfigValidation {
  const url = rawUrl.trim();
  const publicKey = rawPublicKey.trim();

  if (!url && !publicKey) {
    if (options.isProduction && !options.allowDemoInProduction) {
      return {
        state: 'invalid',
        url: '',
        publicKey: '',
        keyFormat: null,
        errorMessage:
          'Configuração do Supabase obrigatória em produção: defina VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY no painel do Cloudflare Pages e gere um novo deploy.',
      };
    }

    return {
      state: 'unconfigured',
      url: '',
      publicKey: '',
      keyFormat: null,
      errorMessage: null,
    };
  }

  if (!url || isPlaceholder(url)) {
    return {
      state: 'invalid',
      url,
      publicKey,
      keyFormat: null,
      errorMessage:
        'Configuração do Supabase incompleta: defina uma URL válida em VITE_SUPABASE_URL.',
    };
  }

  if (!publicKey || isPlaceholder(publicKey)) {
    return {
      state: 'invalid',
      url,
      publicKey,
      keyFormat: null,
      errorMessage:
        'Configuração do Supabase incompleta: defina a chave pública em VITE_SUPABASE_ANON_KEY.',
    };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    return {
      state: 'invalid',
      url,
      publicKey,
      keyFormat: null,
      errorMessage:
        'URL do Supabase inválida em VITE_SUPABASE_URL. Utilize o endereço completo https://<projeto>.supabase.co.',
    };
  }

  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    return {
      state: 'invalid',
      url,
      publicKey,
      keyFormat: null,
      errorMessage: 'VITE_SUPABASE_URL deve utilizar protocolo HTTPS.',
    };
  }

  if (publicKey.startsWith('sb_secret_') || isJwtWithServiceRole(publicKey)) {
    return {
      state: 'invalid',
      url,
      publicKey: '',
      keyFormat: null,
      errorMessage:
        'Chave secreta (service_role / sb_secret_) detectada no frontend. Por segurança, utilize exclusivamente a chave pública Publishable (sb_publishable_...) ou Anon.',
    };
  }

  const isolation = validateEnvironmentIsolation({
    rawAppEnv: options.appEnv,
    hostname: options.hostname,
    supabaseUrl: url,
    isProdBuild: options.isProduction,
  });

  if (!isolation.ok) {
    return {
      state: 'invalid',
      url: '',
      publicKey: '',
      keyFormat: null,
      errorMessage: isolation.errorMessage,
    };
  }

  const keyFormat: SupabaseConfigValidation['keyFormat'] = publicKey.startsWith('sb_publishable_')
    ? 'publishable'
    : publicKey.split('.').length === 3
      ? 'legacy_jwt'
      : 'unknown';

  return {
    state: 'configured',
    url,
    publicKey,
    keyFormat,
    errorMessage: null,
  };
}

const envMeta =
  (import.meta as unknown as { env?: Record<string, string | boolean | undefined> }).env ?? {};
const envUrl = typeof envMeta.VITE_SUPABASE_URL === 'string' ? envMeta.VITE_SUPABASE_URL : '';
const envKey =
  (typeof envMeta.VITE_SUPABASE_ANON_KEY === 'string' && envMeta.VITE_SUPABASE_ANON_KEY) ||
  (typeof envMeta.VITE_SUPABASE_PUBLISHABLE_KEY === 'string' &&
    envMeta.VITE_SUPABASE_PUBLISHABLE_KEY) ||
  '';
const envAppEnv = typeof envMeta.VITE_APP_ENV === 'string' ? envMeta.VITE_APP_ENV : '';
const currentHostname = typeof window !== 'undefined' ? window.location.hostname : '';
const isProdBuild = envMeta.PROD === true || envMeta.PROD === 'true';
const allowDemoInProd = envMeta.VITE_ALLOW_DEMO_MODE === 'true';

export const SUPABASE_CONFIG = validateSupabaseConfig(envUrl, envKey, {
  isProduction: isProdBuild,
  allowDemoInProduction: allowDemoInProd,
  appEnv: envAppEnv,
  hostname: currentHostname,
});
export const SUPABASE_CONFIGURED = SUPABASE_CONFIG.state === 'configured';

let cachedClient: SupabaseClient | null = null;

export function getSupabaseConfigState(): SupabaseConfigState {
  return SUPABASE_CONFIG.state;
}

export function getSupabaseConfigError(): string | null {
  return SUPABASE_CONFIG.errorMessage;
}

export function isSupabaseConfigured(): boolean {
  return SUPABASE_CONFIG.state === 'configured';
}

export function getSupabaseClient(): SupabaseClient | null {
  if (SUPABASE_CONFIG.state !== 'configured') return null;
  if (!cachedClient) {
    cachedClient = createClient(SUPABASE_CONFIG.url, SUPABASE_CONFIG.publicKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        flowType: 'pkce',
        storageKey: 'neo_mei_supabase_auth',
      },
    });
  }
  return cachedClient;
}

/**
 * Interpreta parâmetros de erro retornados pelo fluxo OAuth (query string ou hash)
 * quando o provedor Google / Supabase rejeita ou cancela o redirecionamento.
 */
export function extractAuthCallbackErrorFromUrl(): string | null {
  if (typeof window === 'undefined') return null;

  const searchParams = new URLSearchParams(window.location.search);
  const hashRaw = window.location.hash.startsWith('#')
    ? window.location.hash.slice(1)
    : window.location.hash;
  // Ignora rotas internas como #/master
  const hashParams = hashRaw.startsWith('/') ? new URLSearchParams() : new URLSearchParams(hashRaw);

  const errorCode = searchParams.get('error') || hashParams.get('error');
  const errorDesc =
    searchParams.get('error_description') || hashParams.get('error_description');

  if (!errorCode && !errorDesc) return null;

  const decoded = errorDesc ? decodeURIComponent(errorDesc.replace(/\+/g, ' ')) : '';
  const combined = `${errorCode ?? ''} ${decoded}`.toLowerCase();

  if (combined.includes('provider is not enabled') || combined.includes('unsupported provider')) {
    return 'O login com Google ainda não está ativado no Supabase Auth. Ative o provedor Google em Authentication > Providers no painel do Supabase.';
  }
  if (combined.includes('redirect_uri_mismatch') || combined.includes('invalid redirect')) {
    return 'A URL de redirecionamento não está autorizada no Google Cloud ou no Supabase Auth. Verifique Redirect URLs e Authorized redirect URIs.';
  }
  if (combined.includes('access_denied')) {
    return 'O acesso com a conta Google foi cancelado ou negado. Tente novamente quando desejar.';
  }
  if (combined.includes('bad_oauth_state') || combined.includes('invalid flow state')) {
    return 'A sessão de autenticação expirou durante o redirecionamento. Clique em "Continuar com Google" para tentar novamente.';
  }

  return decoded || `Falha na autenticação Google (${errorCode}).`;
}

/**
 * Remove parâmetros temporários de callback OAuth da URL sem alterar o caminho atual.
 */
export function cleanOAuthParamsFromUrl(): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  const oauthQueryKeys = ['code', 'error', 'error_code', 'error_description', 'state'];
  let changed = false;

  for (const key of oauthQueryKeys) {
    if (url.searchParams.has(key)) {
      url.searchParams.delete(key);
      changed = true;
    }
  }

  if (
    url.hash &&
    !url.hash.startsWith('#/') &&
    /(access_token|refresh_token|error|error_description|expires_in)=/i.test(url.hash)
  ) {
    url.hash = '';
    changed = true;
  }

  if (changed) {
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  }
}

/**
 * Converte erros técnicos de rede, Supabase Auth, PostgREST e RLS em mensagens claras.
 */
export function formatSupabaseError(error: unknown, fallback?: string): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : fallback ?? 'Erro inesperado ao comunicar com o servidor.';

  const lower = raw.toLowerCase();

  if (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('load failed') ||
    lower.includes('fetch failed')
  ) {
    return 'Não foi possível conectar ao servidor Supabase. Verifique sua conexão com a internet e se a URL do projeto está acessível.';
  }

  if (lower.includes('provider is not enabled') || lower.includes('unsupported provider')) {
    return 'O provedor Google ainda não foi ativado em Authentication > Providers no painel do Supabase.';
  }

  if (lower.includes('invalid api key') || lower.includes('apikey')) {
    return 'A chave pública do Supabase foi recusada pelo servidor. Verifique VITE_SUPABASE_ANON_KEY.';
  }

  if (lower.includes('jwt expired') || lower.includes('invalid jwt')) {
    return 'Sua sessão expirou. Faça login novamente com sua conta Google.';
  }

  if (lower.includes('row-level security') || lower.includes('permission denied')) {
    return 'Acesso negado pelas políticas de segurança (RLS) do banco de dados para esta operação.';
  }

  return raw;
}
