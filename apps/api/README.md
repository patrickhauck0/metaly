# Metaly API — runbook de deploy

API do Metaly em Cloudflare Workers (`focusmind-api`, nome interno legado da infraestrutura), banco Neon Postgres, auth Better
Auth (e-mail/senha + Google). URL de produção:
`https://focusmind-api.studyplanner024.workers.dev`

Este roteiro é para rodar no seu PC (Windows, PowerShell). Nenhum segredo
real está neste arquivo nem deve entrar em chat, commit ou print.

## 1. Pré-requisitos

- Node LTS instalado (`node --version` e `npm --version` respondem).
- Projeto copiado/clonado no PC.
- Na raiz do projeto (onde está o `package.json` com workspaces):

```powershell
npm install
npm test
npm run typecheck
```

Os três precisam passar antes de deploy. Os comandos de deploy rodam de
`apps\api` (é onde estão `wrangler.jsonc` e `drizzle.config.ts`); o
`wrangler` e o `drizzle-kit` vêm das dependências do projeto, via `npx`.

## 2. Migration no Neon (antes do primeiro deploy útil)

A migration já está gerada em `apps\api\drizzle\` — não rode
`drizzle-kit generate` de novo, a menos que o schema mude.

No console do Neon (projeto `focusmind`, branch `production`, banco
`neondb`), botão **Connect**: copie a connection string **direta, sem
pooling** (desligue o toggle "Connection pooling"; o host direto **não**
tem `-pooler` no nome). Migration roda com conexão direta; é o que o
`drizzle.config.ts` espera.

Em `apps\api`, no PowerShell:

```powershell
$env:DATABASE_URL = "cole-aqui-a-connection-string-direta"
npx drizzle-kit migrate
Remove-Item Env:DATABASE_URL
```

A variável só existe nessa janela do terminal e some ao fechar. Não salve
a connection string em arquivo do projeto.

## 3. Deploy e segredos do Worker

As variáveis públicas (`BETTER_AUTH_URL` e `GOOGLE_CLIENT_ID`) já estão no
`wrangler.jsonc`. Os três segredos entram via `wrangler secret put`, que
pede o valor no terminal sem mostrar na tela:

| Segredo | Onde pegar |
| --- | --- |
| `DATABASE_URL` | Neon → Connect (ver ponto de verificação abaixo) |
| `BETTER_AUTH_SECRET` | Gerar agora: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` |
| `GOOGLE_CLIENT_SECRET` | Google Cloud Console → APIs e serviços → Credenciais → cliente OAuth Web do projeto |

Ordem (o Worker precisa existir para receber segredo; entre o deploy e os
segredos, `/health` responde mas auth/sync retornam erro — é esperado):

```powershell
cd apps\api
npx wrangler login
npx wrangler deploy
npx wrangler secret put DATABASE_URL
npx wrangler secret put BETTER_AUTH_SECRET
npx wrangler secret put GOOGLE_CLIENT_SECRET
```

`wrangler login` abre o navegador para autorizar na conta Cloudflare do
projeto (`studyplanner024`). Guarde o `BETTER_AUTH_SECRET` gerado num
gerenciador de senhas: trocar esse valor invalida as sessões existentes.

### Ponto de verificação no primeiro deploy: pooled ou direct no Worker

O código usa o driver HTTP do Neon (`drizzle-orm/neon-http` em
`src/db/client.ts`), e os arquivos do projeto só fixam a conexão **direta
para migration** — não documentam qual variante o secret do Worker deve
usar. Então trate como verificação do primeiro deploy:

1. Comece com a connection string **com pooling** (a padrão do botão
   Connect, host com `-pooler`) no secret `DATABASE_URL`.
2. Rode o smoke test de cadastro (seção 4), que bate no banco de verdade.
3. Se cadastro/login retornarem erro 500, troque o secret pela connection
   string **direta** (`npx wrangler secret put DATABASE_URL` de novo) e
   repita o smoke. Anote qual funcionou e atualize este README.

## 4. Smoke tests em produção

Use `curl.exe` (no PowerShell, `curl` sozinho é outro comando). Troque a
senha de exemplo por uma descartável sua e não compartilhe o token.

```powershell
$BASE = "https://focusmind-api.studyplanner024.workers.dev"

# 1) Health — esperado: {"ok":true}
curl.exe "$BASE/health"

# 2) Cadastro e-mail/senha — esperado: HTTP 200
curl.exe -i -X POST "$BASE/api/auth/sign-up/email" -H "Content-Type: application/json" -H "Origin: $BASE" -d '{\"name\":\"Smoke\",\"email\":\"smoke@exemplo.test\",\"password\":\"troque-esta-senha\"}'

# 3) Login — esperado: HTTP 200 e header set-auth-token na resposta
curl.exe -i -X POST "$BASE/api/auth/sign-in/email" -H "Content-Type: application/json" -H "Origin: $BASE" -d '{\"email\":\"smoke@exemplo.test\",\"password\":\"troque-esta-senha\"}'
```

Copie o valor do header `set-auth-token` do login para uma variável (não
cole em chat nem print):

```powershell
$TOKEN = "cole-o-token-aqui"

# 4) Sessão — esperado: seu id/e-mail/nome
curl.exe "$BASE/me" -H "Authorization: Bearer $TOKEN"
```

Push/pull mínimo: salve o JSON abaixo como `smoke-push.json` em `apps\api`
(ajuste a `data` para um dia próximo) e envie:

```json
{
  "deviceId": "dev-smoke",
  "ops": [
    {
      "opId": "op-smoke-1",
      "entity": "tarefa",
      "entityId": "t-smoke-1",
      "type": "upsert",
      "fields": {
        "id": "t-smoke-1",
        "titulo": "Tarefa smoke",
        "materiaId": null,
        "data": "2026-12-11",
        "horario": null,
        "prazo": null,
        "duracaoEstimadaMin": 30,
        "prioridade": "normal",
        "notas": "",
        "links": [],
        "concluidaEm": null,
        "origem": "manual",
        "serieId": null,
        "origemTarefaId": null,
        "criadaEm": "2026-12-10T12:00:00.000Z"
      },
      "fieldClocks": {
        "id": [1, "dev-smoke"],
        "titulo": [1, "dev-smoke"],
        "materiaId": [1, "dev-smoke"],
        "data": [1, "dev-smoke"],
        "horario": [1, "dev-smoke"],
        "prazo": [1, "dev-smoke"],
        "duracaoEstimadaMin": [1, "dev-smoke"],
        "prioridade": [1, "dev-smoke"],
        "notas": [1, "dev-smoke"],
        "links": [1, "dev-smoke"],
        "concluidaEm": [1, "dev-smoke"],
        "origem": [1, "dev-smoke"],
        "serieId": [1, "dev-smoke"],
        "origemTarefaId": [1, "dev-smoke"],
        "criadaEm": [1, "dev-smoke"]
      }
    }
  ]
}
```

```powershell
# 5) Push — esperado: {"aceitas":["op-smoke-1"],"cursor":...}
curl.exe -X POST "$BASE/sync/push" -H "Content-Type: application/json" -H "Origin: $BASE" -H "Authorization: Bearer $TOKEN" --data-binary "@smoke-push.json"

# 6) Pull — esperado: a mudança t-smoke-1 na lista
curl.exe "$BASE/sync/pull?cursor=0" -H "Authorization: Bearer $TOKEN"
```

Repetir o mesmo push não duplica (idempotência por `opId`). Apague o
`smoke-push.json` depois; a conta smoke pode ser excluída pela rota de
conta ou ficar como conta de teste.

Logs em tempo real, se algo falhar:

```powershell
npx wrangler tail
```

Observe só status/rota/erro genérico. A API foi feita para não logar
conteúdo de tarefa, nota ou segredo — se aparecer algo sensível no log,
pare e avise antes de compartilhar o print.

## 5. Google OAuth em produção

No Google Cloud Console (projeto `focusmind-517318`, conta do projeto) →
APIs e serviços → Credenciais → cliente OAuth Web, confirme nos **URIs de
redirecionamento autorizados**:

- `http://localhost:8787/api/auth/callback/google` (desenvolvimento)
- `https://focusmind-api.studyplanner024.workers.dev/api/auth/callback/google` (produção)

Enquanto a tela de consentimento estiver em modo de teste, só os
**usuários de teste** cadastrados nela conseguem logar com Google —
adicione os e-mails de quem for testar. Publicar o consentimento é passo
posterior, antes de convidar outras pessoas.

Erro `redirect_uri_mismatch`: o URI que o backend enviou não bate
caractere a caractere com nenhum cadastrado. Diagnóstico: confira se o
redirect de produção acima está salvo no cliente certo (o mesmo do
`GOOGLE_CLIENT_ID` do `wrangler.jsonc`), sem barra no final, e se o
`BETTER_AUTH_URL` do Worker continua sendo a URL de produção.

## 6. Desenvolvimento local

Em `apps\api`:

```powershell
Copy-Item .dev.vars.example .dev.vars
```

Preencha o `.dev.vars` localmente com os três segredos (ele está no
`.gitignore`, nunca commitar) e acrescente a linha que aponta o auth para
o endereço local — sem ela, o `BETTER_AUTH_URL` de produção do
`wrangler.jsonc` vale também no dev e o retorno do Google quebra:

```text
BETTER_AUTH_URL=http://localhost:8787
```

Suba a API local na porta que o redirect do Google espera:

```powershell
npx wrangler dev --port 8787
```

Testes e typecheck rodam na raiz do projeto: `npm test` e
`npm run typecheck`.

## 7. Limites e pendências conhecidas

- **Só o deploy valida de verdade**: WebSocket do Durable Object com
  hibernação, Neon real (latência, suspensão por inatividade no free tier
  — a primeira query depois de parado pode demorar) e o retorno do Google
  em produção. Localmente tudo isso foi testado com substitutos.
- **Recuperação de senha por e-mail não funciona ainda**: depende de
  domínio próprio verificado num provedor transacional (ex.: Resend),
  fora desta fase. Sem isso, quem esquecer a senha não recupera sozinho.
- **Free tiers**: Workers e Durable Objects têm cotas diárias no plano
  gratuito (ordem de 100 mil requisições/dia) e o Neon Free suspende o
  banco por inatividade. Suficiente para uso pessoal/pequeno grupo;
  revalidar limites antes de abrir para mais gente.
- O produto se chama Metaly; `focusmind-api` é nome interno legado da
  infraestrutura já implantada. Renomear o Worker muda a URL e exige novo
  Worker, secrets e redirect no Google: migração separada, fora desta fase.

## 8. Login Google do desktop e ticket de WebSocket (fatia 3.4)

**Redeploy do Worker necessário** para estas rotas existirem em
produção. Nenhum secret novo, nenhuma migration nova: os três segredos
existentes bastam e o redirect do Google não muda.

- O backend registra o plugin servidor `electron()` do
  `@better-auth/electron` com `clientID: 'metaly'`
  (`src/auth.ts`); `metaly://` já estava nos `trustedOrigins`.
- `GET /auth/google-desktop?state=..&code_challenge=..` é a página
  proxy servida pelo Worker (HTML/JS inline, sem segredo): inicia o
  sign-in social Google no navegador com o PKCE recebido, e no retorno
  lê o cookie de código de uso único (`better-auth.metaly`) e
  redireciona para `metaly://auth/callback?token=<código>`.
- O app troca código + `code_verifier` em
  `POST /api/auth/electron/token` e guarda o bearer assinado do header
  `set-auth-token` no cofre, como no login normal. Código é de uso
  único (5 min) e nunca é logado.
- WebSocket sem token em query: `POST /ws/ticket` (sessão Bearer/cookie)
  emite ticket aleatório de uso único com validade ≤60s, guardado pelo
  hash no Durable Object do usuário; `GET /ws?ticket=..` consome e
  valida antes do upgrade (reuso/expirado = 401). O caminho clássico
  com cookie/bearer na própria conexão segue válido.

- Sessão com expiração explícita: 30 dias, renovação no máximo 1x/dia
  (`session.expiresIn`/`updateAge` em `src/auth.ts`). Na troca do
  código do login Google desktop, a sessão-fonte criada no navegador
  do sistema é **revogada** pelo Worker logo após a troca bem-sucedida
  (o plugin electron não faz isso sozinho) — não sobra sessão viva no
  navegador.
- `trustedOrigins` de localhost/Expo Go só entram com
  `BETTER_AUTH_URL` local (desenvolvimento); em produção, nenhuma
  origem localhost é confiável.
- Ticket de WebSocket é assinado (HMAC com o segredo do servidor) e a
  assinatura é conferida antes de rotear ao Durable Object: prefixo
  forjado não instancia DO arbitrário. Uso único e expiração ≤60s
  seguem valendo no consumo.
