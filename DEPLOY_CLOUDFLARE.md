# NEO MEI — Guia de Hospedagem Gratuita no Cloudflare Pages

> **Produto:** NEO MEI (NeoDigital)  
> **Identificador técnico:** `neo-mei`  
> **Arquitetura:** SPA estática (React 19 + TypeScript + Vite 8 + Tailwind CSS 4) + Backend Supabase (Auth Google PKCE + PostgreSQL com RLS)  
> **Custo obrigatório de infraestrutura:** R$ 0,00 (planos gratuitos do GitHub, Cloudflare Pages e Supabase)

---

## 1. Requisitos de versão do Node.js

As dependências atuais exigem:

- `vite@8.x`: Node `^20.19.0 || >=22.12.0`
- `@supabase/supabase-js@2.120+`: Node `>=22.0.0`

**Versão recomendada e fixada no projeto:** **Node.js 22 LTS (`>=22.12.0`)**.

O projeto já inclui:

- `.nvmrc` → `22`
- `.node-version` → `22`
- `package.json` → `"engines": { "node": ">=22.12.0" }`

Mesmo assim, configure também `NODE_VERSION=22` nas variáveis de ambiente do Cloudflare Pages para garantir que a imagem de build selecione Node 22.

---

## 2. Configuração do GitHub

1. Crie um repositório **privado** no GitHub (ex.: `neomeioficial/neo-mei`), sem inicializar com README/gitignore para evitar conflitos no primeiro envio.
2. Exporte ou sincronize o código-fonte do projeto.
3. Antes do `git push`, verifique que **nenhum arquivo `.env*` real** (como `.env.local`) está sendo versionado:
   - O `.gitignore` já bloqueia `.env`, `.env.*`, `.aistudio/`, `.wrangler/`, `dist/`, `node_modules/`, `*.pem`, `*.key`, `client_secret*.json` e `service-account*.json`, preservando apenas `.env.example`.
4. O repositório já inclui `package.json` com versões exatas mutuamente compatíveis e **`package-lock.json` (`lockfileVersion: 3`)** validado com instalação limpa (`npm ci`, sem `--force` e sem `--legacy-peer-deps`).
   - Sempre mantenha `package-lock.json` versionado no GitHub para garantir builds determinísticos no Cloudflare Pages.
   - Caso atualize alguma dependência no futuro, regenere o lockfile com Node 22:

```bash
node -v                # deve exibir v22.12.0 ou superior
npm ci                 # valida instalação limpa a partir do package-lock.json
npm run lint           # verifica TypeScript (tsc --noEmit)
npm test               # executa os testes automatizados
npm run build          # valida a geração da pasta dist/
```

5. Envio das alterações ao GitHub:

```bash
git status             # confirme que .env.local NÃO aparece na lista
git add package.json package-lock.json DEPLOY_CLOUDFLARE.md
git commit -m "fix: resolve conflito de peer dependency e fixa lockfile para Cloudflare Pages"
git push origin main
```

---

## 3. Configuração do Cloudflare Pages

1. Acesse o painel da **Cloudflare** → **Workers & Pages** → **Create** → aba **Pages** → **Connect to Git**.
2. Autorize o acesso ao repositório GitHub `neo-mei` e selecione a branch de produção (`main`).
3. Preencha as configurações de build:

| Campo | Valor |
| --- | --- |
| **Project name** | `neo-mei` *(ou nome desejado — gera `https://<nome>.pages.dev`)* |
| **Production branch** | `main` |
| **Framework preset** | `Vite` |
| **Build command** | `npm run build` |
| **Build output directory** | `dist` |
| **Root directory** | `/` *(padrão)* |

4. Configure as **Environment variables** (seção **Production** e também em **Preview**, se desejar testar Pull Requests):

| Variável | Valor | Obrigatória |
| --- | --- | --- |
| `NODE_VERSION` | `22` | Sim |
| `VITE_SUPABASE_URL` | `https://vyqwkhrarxpkzggzlorq.supabase.co` | Sim |
| `VITE_SUPABASE_ANON_KEY` | Chave pública **Publishable** (`sb_publishable_...`) do projeto Supabase | Sim |

> **Regras de segurança obrigatórias:**
> - **NUNCA** cadastre `SUPABASE_SERVICE_ROLE_KEY`, chaves `sb_secret_...` ou o **Client Secret** do Google OAuth nas variáveis do Cloudflare Pages.
> - Em builds de produção (`npm run build`), caso `VITE_SUPABASE_URL` ou `VITE_SUPABASE_ANON_KEY` estejam ausentes ou com valores de exemplo, o aplicativo **bloqueia a inicialização com mensagem explícita** e **nunca ativa o modo demonstrativo silenciosamente**.

5. Arquivos estáticos já incluídos em `public/` e copiados automaticamente para `dist/`:
   - `public/_redirects`: regra `/* /index.html 200` para SPA (preserva parâmetros `?code=...` do OAuth PKCE e rotas hash `#/master`).
   - `public/_headers`: cabeçalhos de segurança (`X-Content-Type-Options`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy`, `Permissions-Policy`) e cache imutável para `/assets/*`.

---

## 4. Configuração das URLs no Supabase e Google Cloud

### 4.1 Supabase Dashboard (`Authentication > URL Configuration`)

Após o Cloudflare Pages gerar a URL (ex.: `https://neo-mei.pages.dev` ou domínio próprio `https://app.neomei.com.br`):

- **Site URL:**
  ```text
  https://<seu-projeto>.pages.dev
  ```
- **Redirect URLs (adicione ambos os formatos):**
  ```text
  https://<seu-projeto>.pages.dev
  https://<seu-projeto>.pages.dev/**
  ```
  *(Se utilizar domínio personalizado futuramente, adicione também `https://<seu-dominio>` e `https://<seu-dominio>/**`, e atualize a Site URL.)*

### 4.2 Google Cloud Console (`APIs & Services > Credentials`)

- **Authorized redirect URIs** permanece apontando exclusivamente para o callback do Supabase:
  ```text
  https://vyqwkhrarxpkzggzlorq.supabase.co/auth/v1/callback
  ```
- Não é necessário adicionar a URL do Cloudflare Pages como callback do Google, pois quem conclui a troca OAuth com o Google é o Supabase Auth.

---

## 5. Procedimento de atualização e rollback

### Atualização contínua (Deploy)
1. Faça as alterações em uma branch de desenvolvimento ou localmente.
2. Execute a bateria local antes do envio:
   ```bash
   npm run lint && npm test && npm run build
   ```
3. Faça commit e `git push` para a branch `main` (ou abra Pull Request para gerar uma URL de *Preview* automática na Cloudflare).
4. A Cloudflare executará `npm run build` automaticamente e publicará a nova versão estática com HTTPS global.

### Rollback instantâneo (sem rebuild)
1. Acesse **Cloudflare Dashboard → Workers & Pages → `neo-mei` → Deployments**.
2. Localize o último deploy estável anterior.
3. Clique no menu (`...`) do deploy desejado e selecione **Rollback to this deployment**.
4. A reversão ocorre em segundos na rede edge da Cloudflare. Em seguida, reverta o commit correspondente no GitHub (`git revert <hash>`) para manter o repositório sincronizado.

> **Atenção para alterações de banco:** o rollback do frontend na Cloudflare não reverte migrações SQL aplicadas manualmente no Supabase. Sempre valide compatibilidade retroativa antes de alterar o banco.

---

## 6. Checklist de homologação pós-deploy

Marque cada item ao testar na URL do Cloudflare Pages (`https://<seu-projeto>.pages.dev`):

- [ ] **Carregamento inicial:** abre diretamente na tela de login NEO MEI com HTTPS válido, sem avisos de modo demonstrativo e sem erros no Console/Network do navegador.
- [ ] **Login com Google (PKCE):** clicar em **Continuar com Google** redireciona para `accounts.google.com`, retorna para `https://<seu-projeto>.pages.dev/?code=...`, conclui a troca PKCE e limpa `?code=` da barra de endereço.
- [ ] **Onboarding (primeiro acesso):** preenche nome do responsável vindo da conta Google, cria a primeira empresa via RPC transacional no Supabase e entra no Dashboard com a cor selecionada.
- [ ] **Persistência de sessão:** recarregar a página (`F5`) mantém o usuário autenticado e na mesma empresa ativa, sem voltar à tela de login.
- [ ] **Operações financeiras via RPC:** testar criação de receita, despesa, baixa parcial, baixa total, estorno com justificativa, cancelamento e ajuste auditado de saldo inicial — confirmar persistência após `F5`.
- [ ] **Isolamento entre contas (RLS):** testar com o segundo usuário de teste cadastrado no Google Cloud e confirmar que nenhuma empresa ou dado do primeiro usuário fica visível.
- [ ] **Proteção da rota `#/master`:**
  - Acessar `https://<seu-projeto>.pages.dev/#/master` com usuário comum → acesso negado pelo banco (`is_platform_master() = false`), sem ativar modo demonstrativo.
  - (Opcional, somente após concessão manual controlada no banco) Acessar `#/master` com conta MASTER → carrega indicadores operacionais agregados sem acesso a saldos ou lançamentos financeiros de clientes.
- [ ] **Logout:** clicar em **Sair da conta** encerra a sessão no Supabase e retorna à tela de login; `F5` permanece desconectado.
- [ ] **Auditoria de segredos:** confirmar no DevTools (`Sources` / `Network`) que somente `VITE_SUPABASE_URL` e `sb_publishable_...` aparecem no cliente, sem qualquer `service_role`, `sb_secret_` ou Google Client Secret.
