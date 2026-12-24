import assert from 'node:assert/strict';
import test from 'node:test';
import { formatSupabaseError, validateSupabaseConfig } from './supabaseClient';

function buildFakeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.signature`;
}

test('validateSupabaseConfig aceita chave Publishable moderna (sb_publishable_...)', () => {
  const result = validateSupabaseConfig(
    'https://exemplo.supabase.co',
    'sb_publishable_ABC123_exemploPublico'
  );
  assert.equal(result.state, 'configured');
  assert.equal(result.keyFormat, 'publishable');
  assert.equal(result.errorMessage, null);
});

test('validateSupabaseConfig aceita chave pública Anon JWT legada', () => {
  const anonJwt = buildFakeJwt({ role: 'anon', iss: 'supabase' });
  const result = validateSupabaseConfig('https://exemplo.supabase.co', anonJwt);
  assert.equal(result.state, 'configured');
  assert.equal(result.keyFormat, 'legacy_jwt');
  assert.equal(result.errorMessage, null);
});

test('validateSupabaseConfig retorna unconfigured quando ambas variáveis estão vazias', () => {
  const result = validateSupabaseConfig('', '   ');
  assert.equal(result.state, 'unconfigured');
  assert.equal(result.errorMessage, null);
});

test('validateSupabaseConfig bloqueia configuração parcial (sem fallback silencioso)', () => {
  const missingKey = validateSupabaseConfig('https://exemplo.supabase.co', '');
  assert.equal(missingKey.state, 'invalid');
  assert.ok(missingKey.errorMessage);

  const missingUrl = validateSupabaseConfig('', 'sb_publishable_ABC123');
  assert.equal(missingUrl.state, 'invalid');
  assert.ok(missingUrl.errorMessage);
});

test('validateSupabaseConfig rejeita URL malformada ou placeholder', () => {
  const badUrl = validateSupabaseConfig('nao-e-uma-url', 'sb_publishable_ABC123');
  assert.equal(badUrl.state, 'invalid');

  const placeholder = validateSupabaseConfig(
    'https://YOUR_SUPABASE_PROJECT.supabase.co',
    'sb_publishable_ABC123'
  );
  assert.equal(placeholder.state, 'invalid');
});

test('validateSupabaseConfig rejeita chaves secretas sb_secret_ e JWT service_role no frontend', () => {
  const secretKey = validateSupabaseConfig(
    'https://exemplo.supabase.co',
    'sb_secret_chave_privada_proibida'
  );
  assert.equal(secretKey.state, 'invalid');
  assert.match(secretKey.errorMessage ?? '', /secreta|service_role/i);

  const serviceRoleJwt = buildFakeJwt({ role: 'service_role', iss: 'supabase' });
  const rejectedJwt = validateSupabaseConfig('https://exemplo.supabase.co', serviceRoleJwt);
  assert.equal(rejectedJwt.state, 'invalid');
  assert.match(rejectedJwt.errorMessage ?? '', /secreta|service_role/i);
});

test('validateSupabaseConfig bloqueia ativação silenciosa do modo demo em produção quando variáveis estão ausentes', () => {
  const prodMissing = validateSupabaseConfig('', '', { isProduction: true });
  assert.equal(prodMissing.state, 'invalid');
  assert.match(prodMissing.errorMessage ?? '', /obrigatória em produção/i);

  const prodPlaceholder = validateSupabaseConfig(
    'https://SEU_PROJETO.supabase.co',
    'sb_publishable_SUA_CHAVE_PUBLICA_AQUI',
    { isProduction: true }
  );
  assert.equal(prodPlaceholder.state, 'invalid');
});

test('formatSupabaseError traduz falhas técnicas de rede, OAuth e RLS para mensagens claras', () => {
  assert.match(
    formatSupabaseError(new Error('TypeError: Failed to fetch')),
    /Não foi possível conectar ao servidor Supabase/i
  );
  assert.match(
    formatSupabaseError(new Error('Unsupported provider: provider is not enabled')),
    /provedor Google ainda não foi ativado/i
  );
  assert.match(
    formatSupabaseError(new Error('new row violates row-level security policy')),
    /políticas de segurança \(RLS\)/i
  );
  assert.match(
    formatSupabaseError(new Error('JWT expired')),
    /sessão expirou/i
  );
});

test('QA 2.0.4 [Fail-closed]: bloqueia staging conectado ao banco de produção', () => {
  const blockedByEnv = validateSupabaseConfig(
    'https://vyqwkhrarxpkzggzlorq.supabase.co',
    'sb_publishable_chave_staging_ficticia',
    { isProduction: true, appEnv: 'staging', hostname: 'neo-mei-staging.pages.dev' }
  );
  assert.equal(blockedByEnv.state, 'invalid');
  assert.equal(blockedByEnv.url, '');
  assert.equal(blockedByEnv.publicKey, '');
  assert.match(blockedByEnv.errorMessage ?? '', /staging.*produção/i);

  // Mesmo se VITE_APP_ENV não estiver definido, o hostname neo-mei-staging.pages.dev ainda bloqueia banco de produção
  const blockedByHost = validateSupabaseConfig(
    'https://vyqwkhrarxpkzggzlorq.supabase.co',
    'sb_publishable_chave_staging_ficticia',
    { isProduction: true, appEnv: '', hostname: 'neo-mei-staging.pages.dev' }
  );
  assert.equal(blockedByHost.state, 'invalid');
  assert.match(blockedByHost.errorMessage ?? '', /staging.*produção/i);
});

test('QA 2.0.4 [Fail-closed]: bloqueia domínio oficial de produção (neo-mei.pages.dev) com banco staging ou VITE_APP_ENV=staging', () => {
  const prodWithStagingDb = validateSupabaseConfig(
    'https://staging-projeto-isolado.supabase.co',
    'sb_publishable_chave_staging_ficticia',
    { isProduction: true, appEnv: '', hostname: 'neo-mei.pages.dev' }
  );
  assert.equal(prodWithStagingDb.state, 'invalid');
  assert.equal(prodWithStagingDb.url, '');
  assert.match(prodWithStagingDb.errorMessage ?? '', /neo-mei\.pages\.dev.*staging/i);

  const prodWithStagingFlag = validateSupabaseConfig(
    'https://vyqwkhrarxpkzggzlorq.supabase.co',
    'sb_publishable_chave_prod_ficticia',
    { isProduction: true, appEnv: 'staging', hostname: 'neo-mei.pages.dev' }
  );
  assert.equal(prodWithStagingFlag.state, 'invalid');
  assert.match(prodWithStagingFlag.errorMessage ?? '', /VITE_APP_ENV=staging/i);
});

test('QA 2.0.4: permite combinações legítimas (staging->banco staging e produção->banco produção)', () => {
  const validStaging = validateSupabaseConfig(
    'https://staging-projeto-isolado.supabase.co',
    'sb_publishable_chave_staging_ficticia',
    { isProduction: true, appEnv: 'staging', hostname: 'neo-mei-staging.pages.dev' }
  );
  assert.equal(validStaging.state, 'configured');
  assert.equal(validStaging.errorMessage, null);

  const validProduction = validateSupabaseConfig(
    'https://vyqwkhrarxpkzggzlorq.supabase.co',
    'sb_publishable_chave_prod_ficticia',
    { isProduction: true, appEnv: '', hostname: 'neo-mei.pages.dev' }
  );
  assert.equal(validProduction.state, 'configured');
  assert.equal(validProduction.errorMessage, null);
});

