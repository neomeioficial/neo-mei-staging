# NEO MEI — Manifesto QA 2.0.4 e Guia de Importação para `staging`

> **Escopo:** Publicação exclusiva na branch `staging` (`neomeioficial/neo-mei`) para o segundo projeto gratuito no Cloudflare Pages (`neo-mei-staging` -> `https://neo-mei-staging.pages.dev`).
> **Restrição absoluta:** Nenhuma alteração na branch `main`, nenhuma alteração no projeto Cloudflare Pages de produção (`neo-mei.pages.dev`) e nenhuma modificação nas migrações SQL já homologadas (`001` e `002`).

---

## 1. Verificação de Integridade das Migrações e Scripts SQL (SHA-256)

| Arquivo | Status | SHA-256 |
|---|---|---|
| `supabase/migrations/001_neo_mei_initial_schema.sql` | **INTACTO** (baseline imutável) | `80505921e9449f9b6d1f3d3d69740c7d9e6a16e883ec9e506453e596dc61a9bf` |
| `supabase/migrations/002_qa2_phase1_security_integrity.sql` | **HOMOLOGADO** (intacto) | `544a65b5966b3fb3725fde4d0f13b7f4613d1ff8a9ab3ac6cfc147c68f9da210` |
| `supabase/rollbacks/002_rollback.sql` | **HOMOLOGADO** (fora de `supabase/migrations/`) | `d88b21c8b85d8845343183a607415998c3d197796a5f86ce814f0ec4bfaaae8d` |
| `supabase/verification/001_post_install_checks.sql` | **HOMOLOGADO** (`proconfig` + `rls_auto_enable`) | `be5dd2b824ef76652dd5054c7c7cb4e7d6436699dcdf08988933aca1a5dc5707` |
| `supabase/verification/002_phase1_post_install_checks.sql` | **HOMOLOGADO** (`proconfig` + `rls_auto_enable`) | `f71a295a1e0ba177cdda0f49df945bec6fe688d0aa4fb775e82b05bdf25af00d` |

---

## 2. Manifesto de Alterações (QA 2.0.3 + QA 2.0.4 sobre o baseline `a88fa54`)

### Novos Arquivos
- `src/services/environment/appEnvironment.ts` — detecção de ambiente (`staging`/`production`/`development`) e bloqueio fail-closed bidirecional (`staging -> banco produção` e `domínio produção -> banco staging / VITE_APP_ENV=staging`).
- `src/components/ui/StagingEnvironmentBanner.tsx` — faixa discreta `AMBIENTE DE TESTES (STAGING)`, prefixo `[STAGING] ` no título e `<meta name="robots" content="noindex, nofollow">` exclusivos de staging (`return null` em produção; `print:hidden`).
- `src/services/financial/idempotencyController.ts` — trava síncrona, reconciliação com servidor e bloqueio fail-closed pós-24h (`IdempotencyRetentionExpiredError`).
- `src/services/financial/atomicStockTracker.ts` e `src/hooks/useIdempotentSubmission.ts`.
- `src/services/financial/idempotencySecurity.test.ts` e `src/services/financial/qa202IndependentHomologation.test.ts`.
- `supabase/migrations/002_qa2_phase1_security_integrity.sql`
- `supabase/rollbacks/002_rollback.sql`
- `supabase/verification/002_phase1_post_install_checks.sql`
- `supabase/verification/002_staging_concurrency_and_http_tests.mjs`
- `docs/quality-assurance-2.0/*` (incluindo `STAGING_SETUP_AND_HOMOLOGATION.md`, `REPORT_QA_2_0_3.md`, `DATABASE_MIGRATIONS.md` e este manifesto).

### Arquivos Modificados
- `src/App.tsx` (montagem de `<StagingEnvironmentBanner />` no topo — inerte em produção)
- `src/services/persistence/supabaseClient.ts` e `src/services/persistence/supabaseClient.test.ts` (validação fail-closed de isolamento de ambiente)
- `src/services/persistence/DataRepository.ts`, `DemoStorageRepository.ts`, `SupabaseRepository.ts`
- `src/contexts/AppContext.tsx`
- `src/pages/client/TransactionsLedgerPage.tsx`, `DashboardPage.tsx`, `SettingsPage.tsx`, `ReportsPage.tsx`, `FiscalPage.tsx`
- `src/pages/auth/OnboardingPage.tsx`
- `src/services/export/exportService.ts` e `src/services/export/exportService.test.ts`
- `supabase/verification/001_post_install_checks.sql`
- `vite.config.ts` (injeção de `X-Robots-Tag: noindex, nofollow` em `dist/_headers` **exclusivamente** quando `VITE_APP_ENV=staging`)
- `.env.example` e `package.json`

### Arquivos Obsoletos / Proibidos que NÃO Podem Existir na Branch `staging`
- `supabase/migrations/002_rollback.sql` *(movido para `supabase/rollbacks/002_rollback.sql` — jamais pode residir em `supabase/migrations/`)*
- `.env`, `.env.local`, `.env.*.local` *(nunca versionar)*
- `bun.lock` *(removido; projeto padronizado em `npm` + `package-lock.json`)*
- `node_modules/`, `dist/`, `.vite/`, `.aistudio/` *(ignorados no Git)*

---

## 3. Instruções para o Antigravity — Importação Segura no Clone Local (`C:\Projetos\neo-mei`)

Execute exatamente na ordem abaixo em **PowerShell**, assumindo que o ZIP exportado do Google AI Studio foi extraído em uma pasta temporária `C:\Temp\neo-mei-qa204-export`:

```powershell
# 1. Garantir que o repositório local está limpo e criar/alternar para a branch staging (SEM TOCAR NA MAIN)
Set-Location C:\Projetos\neo-mei
git fetch origin
git checkout main
git pull origin main

# Cria branch staging a partir de main (ou alterna se já existir)
if (git show-ref --verify --quiet refs/heads/staging) {
  git checkout staging
} else {
  git checkout -b staging
}

# TRAVA OBRIGATÓRIA: aborta imediatamente se não estiver na branch staging
$currentBranch = (git branch --show-current).Trim()
if ($currentBranch -ne "staging") {
  throw "ABORTADO: branch atual é '$currentBranch', esperado 'staging'."
}

# 2. Higienizar a pasta extraída do ZIP antes de copiar (remove qualquer resíduo/credencial)
$exportDir = "C:\Temp\neo-mei-qa204-export"
Remove-Item -Recurse -Force -ErrorAction SilentlyContinue `
  "$exportDir\node_modules", "$exportDir\dist", "$exportDir\.vite", "$exportDir\.aistudio", `
  "$exportDir\.git", "$exportDir\.env", "$exportDir\.env.local", "$exportDir\bun.lock"

# 3. Espelhar arquivos atualizados preservando .git, node_modules e .env* locais,
#    e removendo automaticamente arquivos obsoletos que não existem mais no pacote QA 2.0.4
robocopy $exportDir "C:\Projetos\neo-mei" /MIR `
  /XD ".git" "node_modules" "dist" ".vite" ".aistudio" `
  /XF ".env" ".env.local" ".env.*.local" "client_secret*.json" "service-account*.json"

# Robocopy retorna códigos 0..7 em sucesso; >= 8 indica erro real
if ($LASTEXITCODE -ge 8) {
  throw "Falha no robocopy (código $LASTEXITCODE)."
}

# 4. Verificações obrigatórias de integridade e segurança antes do commit
# 4.1 Confirmar que 001_neo_mei_initial_schema.sql está 100% intacta (SHA-256 + git diff vazio)
$hash001 = (Get-FileHash .\supabase\migrations\001_neo_mei_initial_schema.sql -Algorithm SHA256).Hash.ToLower()
if ($hash001 -ne "80505921e9449f9b6d1f3d3d69740c7d9e6a16e883ec9e506453e596dc61a9bf") {
  throw "FALHA DE INTEGRIDADE: SHA-256 da migração 001 divergiu ($hash001)!"
}
git diff --stat supabase/migrations/001_neo_mei_initial_schema.sql

# 4.2 Confirmar ausência de rollback em supabase/migrations/ e ausência de .env/.key rastreados
if (Test-Path .\supabase\migrations\002_rollback.sql) {
  throw "FALHA: 002_rollback.sql não pode existir dentro de supabase/migrations/."
}
git status -s

# 5. Validar dependências, testes, TypeScript e builds (staging + produção)
npm ci
npm test
npm run lint

$env:VITE_APP_ENV = "staging"
npm run build
Select-String -Path .\dist\_headers -Pattern "X-Robots-Tag: noindex, nofollow" -Quiet

Remove-Item Env:VITE_APP_ENV -ErrorAction SilentlyContinue
npm run build
if (Select-String -Path .\dist\_headers -Pattern "X-Robots-Tag" -Quiet) {
  throw "FALHA: build de produção não pode conter X-Robots-Tag."
}
```

---

## 4. Publicação Segura Exclusivamente na Branch `staging` e Cloudflare Pages

1. **Somente após confirmar `git branch --show-current == staging` e `git status -s` sem nenhum `.env` ou segredo:**
   ```powershell
   git add -A
   git commit -m "chore(staging): QA 2.0.4 security fixes, staging guard and banner"
   git push -u origin staging
   ```
2. **Antes de criar o novo projeto no Cloudflare Pages:** no projeto de **produção (`neo-mei`)** -> **Settings -> Builds & deployments -> Branch deployments**, desative preview builds para a branch `staging` (evitando rebuilds acidentais com variáveis de produção).
3. **Criar o segundo projeto gratuito no Cloudflare Pages:**
   - **Workers & Pages -> Create -> Pages -> Connect to Git** -> `neomeioficial/neo-mei`
   - **Project name:** `neo-mei-staging` *(endereço `https://neo-mei-staging.pages.dev`)*
   - **Production branch:** **`staging`** *(obrigatório trocar de `main` para `staging`)*
   - **Build command:** `npm run build` · **Build output directory:** `dist`
   - **Variáveis de ambiente (Production e Preview de `neo-mei-staging`):**
     - `VITE_SUPABASE_URL` = URL do projeto Supabase `neo-mei-staging`
     - `VITE_SUPABASE_ANON_KEY` = Publishable key (`sb_publishable_...`) de `neo-mei-staging`
     - `VITE_APP_ENV` = `staging`
     - `NODE_VERSION` = `22`
4. **Conferência pós-deploy em `https://neo-mei-staging.pages.dev`:**
   - Faixa âmbar `AMBIENTE DE TESTES (STAGING)` visível em Login, Onboarding, Cliente e `#/master`.
   - Título da aba inicia com `[STAGING] `.
   - Cabeçalho HTTP da resposta inclui `X-Robots-Tag: noindex, nofollow` (verificável com `curl -I https://neo-mei-staging.pages.dev`).
   - Login Google OAuth redireciona exatamente para `https://neo-mei-staging.pages.dev/` (sem exigir wildcards).
   - Produção (`https://neo-mei.pages.dev`) permanece inalterada, sem faixa, sem `[STAGING]` e sem `X-Robots-Tag`.
