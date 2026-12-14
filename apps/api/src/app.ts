import { asc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import type { MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { zValidator } from '@hono/zod-validator';
import { pushRequestSchema } from '@estudos/protocol';
import type { PullResponse, PushRequest, PushResponse } from '@estudos/protocol';
import { createAuth } from './auth';
import type { Auth } from './auth';
import type { DbNeon } from './db/client';
import { account, session, syncRecords, user, verification } from './db/schema';
import type { Env } from './env';
import {
  ErroPush,
  HEADER_SESSAO_EXPIRA_INTERNO,
  HEADER_USUARIO_INTERNO,
  LIMITE_PULL_MAX,
  ehPushRecusado,
  processarPull,
} from './sync-service';
import type { PushRecusado } from './sync-service';
import { assinaturaTicketWsValida, usuarioDoTicketWs } from './ws-ticket';

/** Usuário resolvido da sessão — nunca de body/query enviados pelo cliente. */
export interface UsuarioSessao {
  id: string;
  email: string;
  name: string;
}

export interface AppVariables {
  usuario: UsuarioSessao;
  /** Expiração ISO da sessão validada (attachment do WebSocket). */
  sessaoExpiraEm: string;
  /** Criação da sessão validada (frescor para operações sensíveis). */
  sessaoCriadaEm: Date;
}

/**
 * Fronteira de sincronização injetável: em produção o push vai ao
 * Durable Object do usuário (sequenciador + notificador), o pull lê o
 * change log direto e o WebSocket é repassado ao stub. Em teste, um
 * resolver fake chama o serviço direto sobre o PGlite.
 */
export interface SyncResolver {
  push(userId: string, request: PushRequest): Promise<PushResponse | PushRecusado>;
  pull(userId: string, cursor: number, limite: number): Promise<PullResponse>;
  conectarWs(
    userId: string,
    sessaoExpiraEm: string,
    request: Request,
  ): Promise<Response>;
  /** Emite ticket WS de uso único p/ a sessão validada (≤60s). */
  emitirTicketWs(
    userId: string,
    sessaoExpiraEm: string,
  ): Promise<{ ticket: string; expiraEm: string }>;
  /**
   * Consome o ticket no DO do usuário: devolve a expiração da sessão
   * de origem, ou `null` se reusado/expirado/inexistente.
   */
  consumirTicketWs(userId: string, ticket: string): Promise<string | null>;
}

export type AppEnv = {
  Bindings: Env;
  Variables: AppVariables;
};

export interface CriarAppDeps {
  env: Env;
  /**
   * Banco injetado: Neon HTTP em produção, PGlite em teste.
   * O tipo é o do cliente de produção; o de teste é estruturalmente
   * compatível nas consultas usadas aqui.
   */
  db: DbNeon;
  /** Auth injetável para teste; por padrão criado via createAuth(env, db). */
  auth?: Auth;
  /** Relógio injetável (exportação); por padrão o relógio real. */
  agora?: () => Date;
  /** Resolver de sync injetável para teste; produção usa env.SYNC_DO. */
  sync?: SyncResolver;
}

/**
 * Origens explícitas de CORS — nunca '*', porque há credenciais.
 * Deve acompanhar os trustedOrigins do Better Auth (src/auth.ts).
 *
 * `http://localhost:1420` é a origem do WebView no `tauri dev` (Vite),
 * que aponta para a API de produção — por isso entra também fora de
 * desenvolvimento. Risco aceito p/ app pessoal: qualquer processo
 * local servindo nessa porta poderia chamar a API, mas sem o bearer
 * (guardado no keyring do app) não acessa conta nenhuma, e o cookie
 * de sessão não viaja em POST cross-site (SameSite).
 */
export function origensPermitidas(env: Env): string[] {
  const dev = env.BETTER_AUTH_URL.includes('localhost');
  return [
    'http://tauri.localhost',
    'https://tauri.localhost',
    'tauri://localhost',
    'metaly://',
    'http://localhost:1420',
    ...(dev ? ['http://localhost:8787'] : []),
  ];
}

/**
 * Middleware de sessão reutilizável (rotas próprias e, depois, sync).
 * Resolve cookie ou bearer via Better Auth; sem sessão, 401 JSON simples.
 * O usuário exposto em c.get('usuario') vem só da sessão validada.
 */
interface SessaoResolvida {
  usuario: UsuarioSessao;
  sessaoExpiraEm: string;
  sessaoCriadaEm: Date;
}

/** Resolve cookie ou bearer via Better Auth; `null` sem sessão válida. */
export async function resolverSessao(
  auth: Auth,
  headers: Headers,
): Promise<SessaoResolvida | null> {
  const resultado = await auth.api.getSession({ headers });
  if (!resultado?.session || !resultado?.user) return null;
  return {
    usuario: {
      id: resultado.user.id,
      email: resultado.user.email,
      name: resultado.user.name,
    },
    sessaoExpiraEm: new Date(resultado.session.expiresAt).toISOString(),
    sessaoCriadaEm: new Date(resultado.session.createdAt),
  };
}

export function criarMiddlewareSessao(auth: Auth): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const resolvida = await resolverSessao(auth, c.req.raw.headers);
    if (!resolvida) {
      return c.json({ erro: 'não autenticado' }, 401);
    }
    c.set('usuario', resolvida.usuario);
    c.set('sessaoExpiraEm', resolvida.sessaoExpiraEm);
    c.set('sessaoCriadaEm', resolvida.sessaoCriadaEm);
    await next();
  };
}

/** Limite de body das rotas próprias (auth tem os limites do Better Auth). */
const LIMITE_BODY_BYTES = 16 * 1024;

/** Limite de body do push de sincronização. */
const LIMITE_PUSH_BYTES = 1024 * 1024;

/**
 * Resolver de produção: push sequenciado/notificado pelo Durable Object
 * do usuário, pull direto no change log, WebSocket repassado ao stub com
 * headers internos sobrescritos (nunca os do cliente, sem credenciais).
 */
function criarSyncProducao(env: Env, db: DbNeon): SyncResolver {
  return {
    push: (userId, request) => env.SYNC_DO.getByName(userId).push(userId, request),
    pull: (userId, cursor, limite) => processarPull(db, userId, cursor, limite),
    emitirTicketWs: (userId, sessaoExpiraEm) =>
      env.SYNC_DO.getByName(userId).emitirTicketWs(userId, sessaoExpiraEm),
    consumirTicketWs: (userId, ticket) =>
      env.SYNC_DO.getByName(userId).consumirTicketWs(ticket),
    conectarWs: (userId, sessaoExpiraEm, request) =>
      env.SYNC_DO.getByName(userId).fetch(
        new Request(request.url, {
          headers: {
            Upgrade: 'websocket',
            [HEADER_USUARIO_INTERNO]: userId,
            [HEADER_SESSAO_EXPIRA_INTERNO]: sessaoExpiraEm,
          },
        }),
      ),
  };
}

/**
 * Factory do app HTTP, testável sem Cloudflare real:
 * dependências (env, db, auth) entram por parâmetro.
 */
export function criarApp(deps: CriarAppDeps) {
  const { env, db } = deps;
  const auth = deps.auth ?? createAuth(env, db);
  const agora = deps.agora ?? (() => new Date());
  const sessao = criarMiddlewareSessao(auth);
  const sync = deps.sync ?? criarSyncProducao(env, db);

  const app = new Hono<AppEnv>();

  // CORS antes de tudo, inclusive das rotas de auth.
  app.use(
    '*',
    cors({
      origin: origensPermitidas(env),
      credentials: true,
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Authorization', 'Content-Type'],
      exposeHeaders: ['set-auth-token'],
    }),
  );

  app.get('/health', (c) => c.json({ ok: true }));

  // Troca do código do login Google desktop (plugin electron): o
  // plugin cria a sessão do app mas NÃO revoga a sessão-fonte criada
  // no navegador do sistema — ela ficaria viva pelo expiresIn inteiro.
  // Interceptamos só para, após troca bem-sucedida, apagar a sessão-
  // fonte identificada pelo hash guardado no registro de verificação
  // (lido antes, porque o plugin consome o registro na troca).
  app.post('/api/auth/electron/token', async (c) => {
    let fonte: { userId: string; sourceSessionTokenHash: string } | null = null;
    try {
      const corpo = (await c.req.raw.clone().json()) as { token?: unknown };
      if (typeof corpo.token === 'string') {
        const [registro] = await db
          .select({ value: verification.value })
          .from(verification)
          .where(eq(verification.identifier, `electron:${corpo.token}`))
          .limit(1);
        if (registro) {
          const valor = JSON.parse(registro.value) as {
            userId?: unknown;
            sourceSessionTokenHash?: unknown;
          };
          if (
            typeof valor.userId === 'string'
            && typeof valor.sourceSessionTokenHash === 'string'
          ) {
            fonte = {
              userId: valor.userId,
              sourceSessionTokenHash: valor.sourceSessionTokenHash,
            };
          }
        }
      }
    } catch {
      fonte = null;
    }
    const resposta = await auth.handler(c.req.raw);
    if (resposta.ok && fonte) {
      const sessoes = await db
        .select({ id: session.id, token: session.token })
        .from(session)
        .where(eq(session.userId, fonte.userId));
      for (const sessao of sessoes) {
        const digest = await crypto.subtle.digest(
          'SHA-256',
          new TextEncoder().encode(sessao.token),
        );
        const hash = btoa(String.fromCharCode(...new Uint8Array(digest)))
          .replace(/\+/g, '-')
          .replace(/\//g, '_')
          .replace(/=+$/, '');
        if (hash === fonte.sourceSessionTokenHash) {
          await db.delete(session).where(eq(session.id, sessao.id));
        }
      }
    }
    return resposta;
  });

  // Better Auth: cadastro, login, Google, sessão, logout.
  app.all('/api/auth/*', (c) => auth.handler(c.req.raw));

  // Página proxy do login Google do desktop: aberta no navegador do
  // sistema pelo app, com state + code_challenge (PKCE) na query.
  // Inicia o sign-in social (o plugin electron grava o cookie de
  // transferência) e, no retorno do Google, lê o cookie de código de
  // uso único e redireciona para o deep link do app. Sem segredo na
  // página; o código nunca é logado nem refletido no HTML servido.
  app.get('/auth/google-desktop', (c) => {
    c.header('Cache-Control', 'no-store');
    c.header(
      'Content-Security-Policy',
      "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'",
    );
    return c.html(PAGINA_PROXY_GOOGLE);
  });

  app.get('/me', sessao, (c) => {
    const usuario = c.get('usuario');
    return c.json({ id: usuario.id, email: usuario.email, name: usuario.name });
  });

  app.get('/conta/exportar', sessao, async (c) => {
    const usuario = c.get('usuario');
    const registros = await db
      .select({
        entity: syncRecords.entity,
        id: syncRecords.id,
        data: syncRecords.data,
        fieldClocks: syncRecords.fieldClocks,
        deleted: syncRecords.deleted,
        version: syncRecords.version,
      })
      .from(syncRecords)
      .where(eq(syncRecords.userId, usuario.id))
      .orderBy(asc(syncRecords.entity), asc(syncRecords.id));
    return c.json({
      exportadoEm: agora().toISOString(),
      usuario: { id: usuario.id, email: usuario.email, name: usuario.name },
      registros,
    });
  });

  app.delete(
    '/conta',
    bodyLimit({
      maxSize: LIMITE_BODY_BYTES,
      onError: (c) => c.json({ erro: 'corpo da requisição muito grande' }, 413),
    }),
    sessao,
    async (c) => {
      const corpo: unknown = await c.req.json().catch(() => null);
      const campos =
        typeof corpo === 'object' && corpo !== null
          ? (corpo as { confirmar?: unknown; senhaAtual?: unknown })
          : {};
      if (campos.confirmar !== true) {
        return c.json({ erro: 'confirmação obrigatória' }, 400);
      }

      // Reautenticação: excluir conta é irreversível, sessão roubada
      // antiga não basta. Com credencial de senha, exige a senha atual
      // (verificada pela API do Better Auth); conta só Google exige
      // sessão recente (criada há no máximo 15 minutos).
      const usuario = c.get('usuario');
      const contas = await db
        .select({ providerId: account.providerId, password: account.password })
        .from(account)
        .where(eq(account.userId, usuario.id));
      const temSenha = contas.some(
        (conta) => conta.providerId === 'credential' && conta.password !== null,
      );

      if (temSenha) {
        if (typeof campos.senhaAtual !== 'string' || campos.senhaAtual === '') {
          return c.json({ erro: 'senha atual obrigatória' }, 403);
        }
        try {
          await auth.api.verifyPassword({
            body: { password: campos.senhaAtual },
            headers: c.req.raw.headers,
          });
        } catch {
          return c.json({ erro: 'senha atual incorreta' }, 403);
        }
      } else {
        const idadeMs = agora().getTime() - c.get('sessaoCriadaEm').getTime();
        if (!(idadeMs >= 0 && idadeMs <= 15 * 60 * 1000)) {
          return c.json(
            { erro: 'sessão antiga: faça login novamente para excluir a conta' },
            403,
          );
        }
      }

      // Cascade apaga sync_records/changes/ops, sessões e contas vinculadas.
      await db.delete(user).where(eq(user.id, usuario.id));
      return c.body(null, 204);
    },
  );

  app.post(
    '/sync/push',
    sessao,
    bodyLimit({
      maxSize: LIMITE_PUSH_BYTES,
      onError: (c) => c.json({ erro: 'corpo da requisição muito grande' }, 413),
    }),
    zValidator('json', pushRequestSchema, (resultado, c) => {
      if (!resultado.success) {
        return c.json({ erro: 'payload inválido' }, 400);
      }
    }),
    async (c) => {
      try {
        const resposta = await sync.push(c.get('usuario').id, c.req.valid('json'));
        if (ehPushRecusado(resposta)) {
          return c.json(
            { erro: resposta.erro, opId: resposta.opId },
            resposta.status as 400 | 409,
          );
        }
        return c.json(resposta);
      } catch (err) {
        if (err instanceof ErroPush) {
          return c.json({ erro: err.message, opId: err.opId }, err.status);
        }
        throw err;
      }
    },
  );

  app.get('/sync/pull', sessao, async (c) => {
    const cursorBruto = c.req.query('cursor') ?? '0';
    const limiteBruto = c.req.query('limite') ?? String(LIMITE_PULL_MAX);
    const cursor = Number(cursorBruto);
    const limite = Number(limiteBruto);
    if (
      !/^\d+$/.test(cursorBruto) ||
      !Number.isSafeInteger(cursor) ||
      !/^\d+$/.test(limiteBruto) ||
      limite < 1 ||
      limite > LIMITE_PULL_MAX
    ) {
      return c.json({ erro: 'cursor ou limite inválido' }, 400);
    }
    const resposta = await sync.pull(c.get('usuario').id, cursor, limite);
    return c.json(resposta);
  });

  // Ticket WS: sessão Bearer/cookie troca por credencial de uso único
  // e vida curta, para o WebSocket não carregar token em query string.
  app.post('/ws/ticket', sessao, async (c) => {
    const emitido = await sync.emitirTicketWs(
      c.get('usuario').id,
      c.get('sessaoExpiraEm'),
    );
    c.header('Cache-Control', 'no-store');
    return c.json(emitido);
  });

  app.get('/ws', async (c) => {
    if (c.req.header('Upgrade') !== 'websocket') {
      return c.json({ erro: 'upgrade websocket obrigatório' }, 426);
    }
    const ticket = c.req.query('ticket');
    if (ticket !== undefined) {
      // Caminho do desktop: ticket de uso único validado/consumido no
      // DO do usuário antes do upgrade. Reuso/expiração = 401.
      // Assinatura conferida antes de tocar o DO: ticket forjado com
      // prefixo arbitrário morre aqui, sem instanciar objeto nenhum.
      const segredo = env.BETTER_AUTH_SECRET;
      const userId =
        segredo && (await assinaturaTicketWsValida(ticket, segredo))
          ? usuarioDoTicketWs(ticket)
          : null;
      const sessaoExpiraEm = userId
        ? await sync.consumirTicketWs(userId, ticket)
        : null;
      if (!userId || !sessaoExpiraEm) {
        return c.json({ erro: 'ticket inválido ou expirado' }, 401);
      }
      return sync.conectarWs(userId, sessaoExpiraEm, c.req.raw);
    }
    // Caminho clássico (cookie/bearer na própria conexão) segue válido.
    const resolvida = await resolverSessao(auth, c.req.raw.headers);
    if (!resolvida) {
      return c.json({ erro: 'não autenticado' }, 401);
    }
    return sync.conectarWs(
      resolvida.usuario.id,
      resolvida.sessaoExpiraEm,
      c.req.raw,
    );
  });

  app.notFound((c) => c.json({ erro: 'não encontrado' }, 404));

  // Erro genérico: nunca vaza conteúdo do usuário, segredo ou stack.
  app.onError((_err, c) => c.json({ erro: 'erro interno' }, 500));

  return app;
}


/**
 * HTML/JS inline da página proxy (sem segredo). Fluxo:
 * 1. app abre /auth/google-desktop?state=..&code_challenge=.. ;
 * 2. sem cookie de código, POST sign-in/social com client_id/state/
 *    code_challenge na query (plugin electron) e callbackURL de volta
 *    para esta página; navegador vai ao Google;
 * 3. no retorno, o cookie `better-auth.metaly` (código de uso
 *    único + state, base64url) existe: redireciona para
 *    metaly://auth/callback?token=<código> e apaga o cookie.
 */
const PAGINA_PROXY_GOOGLE = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Metaly — entrar com Google</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 0; min-height: 100vh;
    display: flex; align-items: center; justify-content: center;
    background: #f6f4ef; color: #23201b; }
  main { max-width: 420px; padding: 32px; text-align: center; }
  p { color: #5c564c; line-height: 1.5; }
</style>
</head>
<body>
<main>
  <h1>Metaly</h1>
  <p id="mensagem">Conectando com o Google…</p>
</main>
<script>
(function () {
  var mensagem = document.getElementById('mensagem');
  function erro(texto) { mensagem.textContent = texto; }
  function codigoDoCookie() {
    var partes = document.cookie.split(';');
    for (var i = 0; i < partes.length; i++) {
      var par = partes[i].trim();
      if (par.indexOf('better-auth.metaly=') === 0) {
        return decodeURIComponent(par.slice('better-auth.metaly='.length));
      }
    }
    return null;
  }
  function voltarAoApp(codigo) {
    document.cookie = 'better-auth.metaly=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/';
    mensagem.textContent = 'Login concluído. Voltando para o Metaly…';
    window.location.replace('metaly://auth/callback?token=' + encodeURIComponent(codigo));
  }
  var existente = codigoDoCookie();
  if (existente) { voltarAoApp(existente); return; }
  var params = new URLSearchParams(window.location.search);
  var state = params.get('state');
  var challenge = params.get('code_challenge');
  if (!state || !challenge) {
    erro('Link de login incompleto. Volte ao Metaly e tente de novo.');
    return;
  }
  var query = new URLSearchParams({
    client_id: 'metaly', state: state, code_challenge: challenge
  });
  fetch('/api/auth/sign-in/social?' + query.toString(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({
      provider: 'google',
      callbackURL: window.location.href
    })
  }).then(function (resposta) {
    return resposta.json().catch(function () { return null; }).then(function (corpo) {
      if (!resposta.ok || !corpo || !corpo.url) {
        erro('Não foi possível iniciar o login com Google. Volte ao Metaly e tente de novo.');
        return;
      }
      window.location.replace(corpo.url);
    });
  }).catch(function () {
    erro('Sem conexão com o servidor. Confira sua internet e tente de novo pelo Metaly.');
  });
})();
</script>
</body>
</html>`;

export type App = ReturnType<typeof criarApp>;
