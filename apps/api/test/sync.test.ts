import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { criarApp } from '../src/app';
import type { SyncResolver } from '../src/app';
import type { DbNeon } from '../src/db/client';
import * as schema from '../src/db/schema';
import type { Env } from '../src/env';
import { processarPull, processarPush } from '../src/sync-service';
import {
  gerarTicketWs,
  hashTicketWs,
  ticketWsValido,
  type RegistroTicketWs,
} from '../src/ws-ticket';

const client = new PGlite();
const db = drizzle(client, { schema });
const dbTipado = db as unknown as DbNeon;

const env = {
  BETTER_AUTH_URL: 'http://localhost:8787',
  BETTER_AUTH_SECRET: 'segredo-descartavel-so-para-teste-local',
} as Env;

// Resolver fake: chama o serviço direto, sem Durable Object. Tickets
// WS em memória com a mesma semântica do DO (hash, uso único, expiração
// e isolamento por usuário: ticket de um não existe no DO do outro).
let wsCapturado: { userId: string; sessaoExpiraEm: string } | null = null;
const ticketsFake = new Map<string, { userId: string; registro: RegistroTicketWs }>();
const syncFake: SyncResolver = {
  push: async (userId, request) => {
    const { aceitas, cursor } = await processarPush(dbTipado, userId, request);
    return { aceitas, cursor };
  },
  pull: (userId, cursor, limite) => processarPull(dbTipado, userId, cursor, limite),
  emitirTicketWs: async (userId, sessaoExpiraEm) => {
    const { ticket, hash, expiraEm } = await gerarTicketWs(userId, Date.now(), env.BETTER_AUTH_SECRET as string);
    ticketsFake.set(hash, {
      userId,
      registro: { sessaoExpiraEm, expiraEmMs: Date.parse(expiraEm) },
    });
    return { ticket, expiraEm };
  },
  consumirTicketWs: async (userId, ticket) => {
    const hash = await hashTicketWs(ticket);
    const guardado = ticketsFake.get(hash);
    if (!guardado || guardado.userId !== userId) return null;
    ticketsFake.delete(hash);
    return ticketWsValido(guardado.registro, Date.now())
      ? guardado.registro.sessaoExpiraEm
      : null;
  },
  conectarWs: async (userId, sessaoExpiraEm) => {
    wsCapturado = { userId, sessaoExpiraEm };
    return new Response(JSON.stringify({ ok: true }), {
      headers: { 'content-type': 'application/json' },
    });
  },
};

const app = criarApp({ env, db: dbTipado, sync: syncFake });
const ORIGEM = 'http://localhost:8787';

function req(caminho: string, init: RequestInit = {}) {
  return app.request(`http://localhost:8787${caminho}`, init);
}

interface Credenciais {
  id: string;
  bearer: string;
}

async function cadastrar(email: string, name: string): Promise<Credenciais> {
  const cadastro = await req('/api/auth/sign-up/email', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGEM },
    body: JSON.stringify({ name, email, password: 'senha-de-teste-descartavel' }),
  });
  expect(cadastro.status).toBe(200);
  const login = await req('/api/auth/sign-in/email', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGEM },
    body: JSON.stringify({ email, password: 'senha-de-teste-descartavel' }),
  });
  expect(login.status).toBe(200);
  const corpo = (await login.json()) as { user: { id: string } };
  return { id: corpo.user.id, bearer: login.headers.get('set-auth-token') ?? '' };
}

let um: Credenciais;
let dois: Credenciais;

beforeAll(async () => {
  const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'drizzle');
  for (const arquivo of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) {
    await client.exec(readFileSync(join(dir, arquivo), 'utf8'));
  }
  um = await cadastrar('sync-um@exemplo.test', 'Sync Um');
  dois = await cadastrar('sync-dois@exemplo.test', 'Sync Dois');
}, 60_000);

function camposTarefa(id: string, titulo: string) {
  return {
    id,
    titulo,
    materiaId: null,
    data: '2026-12-11',
    horario: null,
    prazo: null,
    duracaoEstimadaMin: 30,
    prioridade: 'normal',
    notas: '',
    links: [],
    concluidaEm: null,
    origem: 'manual',
    serieId: null,
    origemTarefaId: null,
    criadaEm: '2026-12-10T12:00:00.000Z',
  };
}

function relogios(fields: Record<string, unknown>, contador: number, deviceId: string) {
  return Object.fromEntries(
    Object.keys(fields).map((campo) => [campo, [contador, deviceId]]),
  );
}

function opCriarTarefa(opId: string, id: string, titulo: string, deviceId = 'dev-a') {
  const fields = camposTarefa(id, titulo);
  return {
    opId,
    entity: 'tarefa',
    entityId: id,
    type: 'upsert',
    fields,
    fieldClocks: relogios(fields, 1, deviceId),
  };
}

async function push(cred: Credenciais, deviceId: string, ops: unknown[]) {
  return req('/sync/push', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: ORIGEM,
      authorization: `Bearer ${cred.bearer}`,
    },
    body: JSON.stringify({ deviceId, ops }),
  });
}

interface MudancaTeste {
  entity: string;
  id: string;
  data: Record<string, unknown> | null;
  deleted: boolean;
  version: unknown;
  seq: number;
}

async function pull(
  cred: Credenciais,
  cursor = 0,
  limite?: number,
): Promise<{ mudancas: MudancaTeste[]; cursor: number; temMais: boolean }> {
  const query = limite === undefined ? `cursor=${cursor}` : `cursor=${cursor}&limite=${limite}`;
  const res = await req(`/sync/pull?${query}`, {
    headers: { authorization: `Bearer ${cred.bearer}` },
  });
  expect(res.status).toBe(200);
  return res.json() as Promise<{
    mudancas: MudancaTeste[];
    cursor: number;
    temMais: boolean;
  }>;
}

describe('sync push/pull (PGlite, auth real, serviço direto)', () => {
  it('push cria e pull de outro aparelho da mesma conta recebe', async () => {
    const res = await push(um, 'dev-a', [opCriarTarefa('op-cria-1', 't-cria', 'Matemática')]);
    expect(res.status).toBe(200);
    const corpo = (await res.json()) as { aceitas: string[]; cursor: number };
    expect(corpo.aceitas).toEqual(['op-cria-1']);
    expect(corpo.cursor).toBeGreaterThan(0);

    const recebido = await pull(um);
    const mudanca = recebido.mudancas.find((m) => m.id === 't-cria');
    expect(mudanca?.data?.titulo).toBe('Matemática');
    expect(mudanca?.deleted).toBe(false);
  });

  it('replay do mesmo opId aceita sem duplicar mudança', async () => {
    const op = opCriarTarefa('op-replay', 't-replay', 'História');
    const primeira = await push(um, 'dev-a', [op]);
    const cursor1 = ((await primeira.json()) as { cursor: number }).cursor;

    const replay = await push(um, 'dev-a', [op]);
    expect(replay.status).toBe(200);
    const corpo = (await replay.json()) as { aceitas: string[]; cursor: number };
    expect(corpo.aceitas).toEqual(['op-replay']);
    expect(corpo.cursor).toBe(cursor1);

    const recebido = await pull(um);
    expect(recebido.mudancas.filter((m) => m.id === 't-replay')).toHaveLength(1);
  });

  it('merge de campos diferentes de dois devices preserva os dois', async () => {
    await push(um, 'dev-a', [opCriarTarefa('op-merge-cria', 't-merge', 'Original')]);
    await push(um, 'dev-a', [
      {
        opId: 'op-merge-titulo', entity: 'tarefa', entityId: 't-merge', type: 'upsert',
        fields: { titulo: 'Título do A' },
        fieldClocks: { titulo: [2, 'dev-a'] },
      },
    ]);
    await push(um, 'dev-b', [
      {
        opId: 'op-merge-notas', entity: 'tarefa', entityId: 't-merge', type: 'upsert',
        fields: { notas: 'Notas do B' },
        fieldClocks: { notas: [2, 'dev-b'] },
      },
    ]);

    const recebido = await pull(um);
    const ultima = recebido.mudancas.filter((m) => m.id === 't-merge').at(-1);
    expect(ultima?.data?.titulo).toBe('Título do A');
    expect(ultima?.data?.notas).toBe('Notas do B');
  });

  it('mesmo campo: relógio maior vence, menor depois é ignorado', async () => {
    await push(um, 'dev-a', [opCriarTarefa('op-clock-cria', 't-clock', 'Base')]);
    await push(um, 'dev-b', [
      {
        opId: 'op-clock-10', entity: 'tarefa', entityId: 't-clock', type: 'upsert',
        fields: { titulo: 'Clock 10' }, fieldClocks: { titulo: [10, 'dev-b'] },
      },
    ]);
    const menor = await push(um, 'dev-a', [
      {
        opId: 'op-clock-5', entity: 'tarefa', entityId: 't-clock', type: 'upsert',
        fields: { titulo: 'Clock 5' }, fieldClocks: { titulo: [5, 'dev-a'] },
      },
    ]);
    expect(menor.status).toBe(200);

    const recebido = await pull(um);
    const ultima = recebido.mudancas.filter((m) => m.id === 't-clock').at(-1);
    expect(ultima?.data?.titulo).toBe('Clock 10');
  });

  it('delete propaga tombstone e upsert posterior é ignorado', async () => {
    await push(um, 'dev-a', [opCriarTarefa('op-del-cria', 't-del', 'Apagar')]);
    await push(um, 'dev-a', [
      {
        opId: 'op-del', entity: 'tarefa', entityId: 't-del', type: 'delete',
        clock: [2, 'dev-a'],
      },
    ]);
    await push(um, 'dev-b', [
      {
        opId: 'op-del-ressuscita', entity: 'tarefa', entityId: 't-del', type: 'upsert',
        fields: { titulo: 'Ressuscitada' },
        fieldClocks: { titulo: [99, 'dev-b'] },
      },
    ]);

    const recebido = await pull(um);
    const ultima = recebido.mudancas.filter((m) => m.id === 't-del').at(-1);
    expect(ultima?.deleted).toBe(true);
    expect(ultima?.data).toBeNull();
  });

  it('pull incremental por cursor com paginação temMais', async () => {
    const base = await pull(um);
    for (let i = 1; i <= 3; i++) {
      await push(um, 'dev-a', [
        opCriarTarefa(`op-pagina-${i}`, `t-pagina-${i}`, `Página ${i}`),
      ]);
    }
    const pagina1 = await pull(um, base.cursor, 2);
    expect(pagina1.mudancas).toHaveLength(2);
    expect(pagina1.temMais).toBe(true);

    const pagina2 = await pull(um, pagina1.cursor, 2);
    expect(pagina2.mudancas).toHaveLength(1);
    expect(pagina2.temMais).toBe(false);
    expect(pagina2.cursor).toBeGreaterThan(pagina1.cursor);

    const vazia = await pull(um, pagina2.cursor, 2);
    expect(vazia.mudancas).toHaveLength(0);
    expect(vazia.cursor).toBe(pagina2.cursor);
  });

  it('isolamento entre contas, inclusive forjando userId no body', async () => {
    await push(um, 'dev-a', [opCriarTarefa('op-iso', 't-iso', 'Só do Um')]);

    const doOutro = await pull(dois);
    expect(doOutro.mudancas.find((m) => m.id === 't-iso')).toBeUndefined();
    expect(JSON.stringify(doOutro)).not.toContain('Só do Um');

    const forjado = await req('/sync/push', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: ORIGEM,
        authorization: `Bearer ${dois.bearer}`,
      },
      body: JSON.stringify({
        deviceId: 'dev-x',
        userId: um.id,
        ops: [opCriarTarefa('op-forjado', 't-forjado', 'Invasão')],
      }),
    });
    expect(forjado.status).toBe(400);
    const depois = await pull(um);
    expect(depois.mudancas.find((m) => m.id === 't-forjado')).toBeUndefined();
  });

  it('payload inválido e cursor inválido respondem 400', async () => {
    const invalido = await push(um, 'dev-a', [
      { opId: 'op-invalida', entity: 'tarefa', entityId: 't-x', type: 'upsert', fields: { titulo: '' }, fieldClocks: { titulo: [1, 'dev-a'] } },
    ]);
    expect(invalido.status).toBe(400);

    for (const query of ['cursor=-1', 'cursor=abc', 'cursor=1.5', 'limite=0', 'limite=1001']) {
      const res = await req(`/sync/pull?${query}`, {
        headers: { authorization: `Bearer ${um.bearer}` },
      });
      expect(res.status).toBe(400);
    }
  });

  it('sem sessão, push/pull/ws respondem 401', async () => {
    const pushRes = await req('/sync/push', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGEM },
      body: JSON.stringify({ deviceId: 'dev-a', ops: [opCriarTarefa('op-sem-sessao', 't-ss', 'X')] }),
    });
    expect(pushRes.status).toBe(401);

    const pullRes = await req('/sync/pull?cursor=0');
    expect(pullRes.status).toBe(401);

    const wsRes = await req('/ws', { headers: { Upgrade: 'websocket' } });
    expect(wsRes.status).toBe(401);
  });

  it('ws autenticado entrega ao resolver o usuário da sessão, não header forjado', async () => {
    const res = await req('/ws', {
      headers: {
        Upgrade: 'websocket',
        authorization: `Bearer ${um.bearer}`,
        'x-internal-user-id': dois.id,
      },
    });
    expect(res.status).toBe(200);
    expect(wsCapturado?.userId).toBe(um.id);
    expect(wsCapturado?.sessaoExpiraEm).toBeTruthy();
  });


  it('ticket WS: emite com sessão, conecta uma vez e reuso é 401', async () => {
    const semSessao = await req('/ws/ticket', { method: 'POST' });
    expect(semSessao.status).toBe(401);

    const emissao = await req('/ws/ticket', {
      method: 'POST',
      headers: { authorization: `Bearer ${um.bearer}` },
    });
    expect(emissao.status).toBe(200);
    const { ticket, expiraEm } = (await emissao.json()) as {
      ticket: string; expiraEm: string;
    };
    expect(ticket.startsWith(`${um.id}.`)).toBe(true);
    expect(Date.parse(expiraEm) - Date.now()).toBeLessThanOrEqual(60_000);

    wsCapturado = null;
    const conexao = await req(`/ws?ticket=${encodeURIComponent(ticket)}`, {
      headers: { Upgrade: 'websocket' },
    });
    expect(conexao.status).toBe(200);
    expect((wsCapturado as { userId: string } | null)?.userId).toBe(um.id);

    const reuso = await req(`/ws?ticket=${encodeURIComponent(ticket)}`, {
      headers: { Upgrade: 'websocket' },
    });
    expect(reuso.status).toBe(401);
  });

  it('ticket WS expirado, forjado ou de outro usuário é 401; sem ticket e sem sessão também', async () => {
    const emissao = await req('/ws/ticket', {
      method: 'POST',
      headers: { authorization: `Bearer ${um.bearer}` },
    });
    const { ticket } = (await emissao.json()) as { ticket: string };
    // Expira o registro guardado (só o hash fica no servidor).
    for (const guardado of ticketsFake.values()) {
      guardado.registro.expiraEmMs = Date.now() - 1;
    }
    const expirado = await req(`/ws?ticket=${encodeURIComponent(ticket)}`, {
      headers: { Upgrade: 'websocket' },
    });
    expect(expirado.status).toBe(401);

    const forjado = await req(`/ws?ticket=${um.id}.forjado`, {
      headers: { Upgrade: 'websocket' },
    });
    expect(forjado.status).toBe(401);

    const malformado = await req('/ws?ticket=sem-ponto', {
      headers: { Upgrade: 'websocket' },
    });
    expect(malformado.status).toBe(401);

    const semNada = await req('/ws', { headers: { Upgrade: 'websocket' } });
    expect(semNada.status).toBe(401);
  });

  it('página proxy do Google desktop é servida sem segredo e inicia o fluxo', async () => {
    const res = await req('/auth/google-desktop?state=abc&code_challenge=xyz');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(res.headers.get('cache-control')).toContain('no-store');
    const html = await res.text();
    expect(html).toContain('metaly://auth/callback?token=');
    expect(html).toContain('/api/auth/sign-in/social');
    expect(html).toContain('better-auth.metaly');
    // Query não é refletida no HTML servido.
    expect(html).not.toContain('code_challenge=xyz');
  });

  it('troca de código Google desktop inválida é recusada', async () => {
    const res = await req('/api/auth/electron/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGEM },
      body: JSON.stringify({
        token: 'codigo-inexistente',
        state: 'estado-qualquer',
        code_verifier: 'verificador-qualquer',
      }),
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });


  it('troca electron válida (PKCE) devolve bearer assinado utilizável', async () => {
    // Sem Google real: o hook do plugin também roda no sign-in por
    // e-mail com client_id/state/code_challenge, gerando o mesmo
    // código de uso único que a página proxy entregaria ao app.
    const verifier = 'verificador-de-teste-com-entropia-suficiente-1234567890';
    const digest = await crypto.subtle.digest(
      'SHA-256', new TextEncoder().encode(verifier),
    );
    const challenge = Buffer.from(digest).toString('base64url');
    const state = 'estado-de-teste';
    const login = await req(
      `/api/auth/sign-in/email?client_id=metaly&state=${state}&code_challenge=${challenge}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'metaly://' },
        body: JSON.stringify({
          email: 'sync-um@exemplo.test', password: 'senha-de-teste-descartavel',
        }),
      },
    );
    expect(login.status).toBe(200);
    const cookies = login.headers.getSetCookie().join('; ');
    const bruto = /better-auth\.metaly=([^;]+)/.exec(cookies)?.[1];
    expect(bruto).toBeTruthy();
    const { identifier, state: stateVoltou } = JSON.parse(
      Buffer.from(decodeURIComponent(bruto as string), 'base64url').toString(),
    ) as { identifier: string; state: string };
    expect(stateVoltou).toBe(state);

    // Verifier errado: recusado (e o código é consumido mesmo assim).
    const errada = await req('/api/auth/electron/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'metaly://' },
      body: JSON.stringify({ token: identifier, state, code_verifier: 'errado' }),
    });
    expect(errada.status).toBeGreaterThanOrEqual(400);

    // Novo login gera novo código; a troca certa devolve sessão nova
    // com bearer assinado no header (o que o desktop guarda no cofre).
    const login2 = await req(
      `/api/auth/sign-in/email?client_id=metaly&state=${state}&code_challenge=${challenge}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'metaly://' },
        body: JSON.stringify({
          email: 'sync-um@exemplo.test', password: 'senha-de-teste-descartavel',
        }),
      },
    );
    const bruto2 = /better-auth\.metaly=([^;]+)/.exec(
      login2.headers.getSetCookie().join('; '),
    )?.[1];
    // Bearer da sessão-fonte (a do "navegador"): viva antes da troca.
    const bearerFonte = login2.headers.get('set-auth-token');
    expect(bearerFonte).toBeTruthy();
    const { identifier: identifier2 } = JSON.parse(
      Buffer.from(decodeURIComponent(bruto2 as string), 'base64url').toString(),
    ) as { identifier: string };
    const troca = await req('/api/auth/electron/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'metaly://' },
      body: JSON.stringify({ token: identifier2, state, code_verifier: verifier }),
    });
    expect(troca.status).toBe(200);
    const bearerNovo = troca.headers.get('set-auth-token');
    expect(bearerNovo).toBeTruthy();
    const me = await req('/me', {
      headers: { authorization: `Bearer ${bearerNovo}` },
    });
    expect(me.status).toBe(200);
    expect(((await me.json()) as { id: string }).id).toBe(um.id);

    // Sessão-fonte revogada na troca: o bearer do navegador morre.
    const meFonte = await req('/me', {
      headers: { authorization: `Bearer ${bearerFonte}` },
    });
    expect(meFonte.status).toBe(401);

    // Código é de uso único: segunda troca do mesmo é recusada.
    const reuso = await req('/api/auth/electron/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'metaly://' },
      body: JSON.stringify({ token: identifier2, state, code_verifier: verifier }),
    });
    expect(reuso.status).toBeGreaterThanOrEqual(400);
  });

  it('singleton sessao-foco versionado: clock menor é ignorado', async () => {
    const fields = {
      id: 'sessao-foco',
      tarefaId: null,
      fase: 'foco',
      status: 'rodando',
      inicioFaseEm: '2026-12-10T12:00:00.000Z',
      fimPrevistoEm: '2026-12-10T12:25:00.000Z',
      restanteMs: null,
      ciclosCompletos: 0,
      config: {
        focoMin: 25, pausaCurtaMin: 5, pausaLongaMin: 15,
        ciclosAtePausaLonga: 4, pausaAutomatica: false,
      },
    };
    await push(um, 'dev-a', [
      {
        opId: 'op-foco-10', entity: 'sessao-foco', entityId: 'sessao-foco',
        type: 'upsert', fields, clock: [10, 'dev-a'],
      },
    ]);
    await push(um, 'dev-b', [
      {
        opId: 'op-foco-5', entity: 'sessao-foco', entityId: 'sessao-foco',
        type: 'upsert',
        fields: { ...fields, status: 'pausada', restanteMs: 600_000 },
        clock: [5, 'dev-b'],
      },
    ]);

    const recebido = await pull(um);
    const ultima = recebido.mudancas.filter((m) => m.entity === 'sessao-foco').at(-1);
    expect(ultima?.data?.status).toBe('rodando');
    expect(ultima?.version).toEqual([10, 'dev-a']);
  });

  it('criação fragmentada recusa o lote inteiro com 400 e opId, sem persistir', async () => {
    const fragmentada = {
      opId: 'op-fragmentada', entity: 'tarefa', entityId: 't-fragmentada',
      type: 'upsert', fields: { titulo: 'Só título' },
      fieldClocks: { titulo: [1, 'dev-a'] },
    };
    const res = await push(um, 'dev-a', [
      opCriarTarefa('op-lote-ok', 't-lote-ok', 'Não pode entrar'),
      fragmentada,
    ]);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { opId: string }).opId).toBe('op-fragmentada');

    const recebido = await pull(um);
    expect(recebido.mudancas.find((m) => m.id === 't-lote-ok')).toBeUndefined();
    expect(recebido.mudancas.find((m) => m.id === 't-fragmentada')).toBeUndefined();

    // Nada foi gravado: o mesmo opId com payload completo depois aceita.
    const completa = await push(um, 'dev-a', [
      opCriarTarefa('op-fragmentada', 't-fragmentada', 'Agora completa'),
    ]);
    expect(completa.status).toBe(200);
  });

  it('opId reusado com payload diferente responde 409 e não aplica', async () => {
    await push(um, 'dev-a', [opCriarTarefa('op-hash', 't-hash', 'Original')]);
    const reusada = await push(um, 'dev-a', [
      opCriarTarefa('op-hash', 't-hash', 'Payload diferente'),
    ]);
    expect(reusada.status).toBe(409);
    expect(((await reusada.json()) as { opId: string }).opId).toBe('op-hash');

    const recebido = await pull(um);
    const mudancas = recebido.mudancas.filter((m) => m.id === 't-hash');
    expect(mudancas).toHaveLength(1);
    expect(mudancas[0].data?.titulo).toBe('Original');
  });

  it('duplicado no mesmo push: idêntico aceita uma vez, diferente é 409', async () => {
    const op = opCriarTarefa('op-dup', 't-dup', 'Duplicada');
    const identico = await push(um, 'dev-a', [op, op]);
    expect(identico.status).toBe(200);
    expect(((await identico.json()) as { aceitas: string[] }).aceitas).toEqual([
      'op-dup', 'op-dup',
    ]);
    const recebido = await pull(um);
    expect(recebido.mudancas.filter((m) => m.id === 't-dup')).toHaveLength(1);

    const diferente = await push(um, 'dev-a', [
      opCriarTarefa('op-dup-2', 't-dup-2', 'Uma'),
      opCriarTarefa('op-dup-2', 't-dup-2', 'Outra'),
    ]);
    expect(diferente.status).toBe(409);
    const depois = await pull(um);
    expect(depois.mudancas.find((m) => m.id === 't-dup-2')).toBeUndefined();
  });

  it('relógio de outro aparelho ou contador acima do teto responde 400', async () => {
    const outroDevice = await push(um, 'dev-a', [
      opCriarTarefa('op-clock-device', 't-clock-device', 'Forjada', 'dev-b'),
    ]);
    expect(outroDevice.status).toBe(400);
    expect(((await outroDevice.json()) as { opId: string }).opId).toBe(
      'op-clock-device',
    );

    const fields = camposTarefa('t-clock-teto', 'Teto');
    const teto = await push(um, 'dev-a', [
      {
        opId: 'op-clock-teto', entity: 'tarefa', entityId: 't-clock-teto',
        type: 'upsert', fields,
        fieldClocks: relogios(fields, 2_147_483_648, 'dev-a'),
      },
    ]);
    expect(teto.status).toBe(400);

    const recebido = await pull(um);
    expect(recebido.mudancas.find((m) => m.id === 't-clock-device')).toBeUndefined();
    expect(recebido.mudancas.find((m) => m.id === 't-clock-teto')).toBeUndefined();
  });

  it('push em lote: nº de consultas constante, não por operação', async () => {
    let consultas = 0;
    const dbContado = new Proxy(dbTipado, {
      get(alvo, prop, receptor) {
        const valor = Reflect.get(alvo, prop, receptor);
        if (
          (prop === 'select' || prop === 'insert' || prop === 'batch') &&
          typeof valor === 'function'
        ) {
          return (...args: unknown[]) => {
            consultas++;
            return (valor as (...a: unknown[]) => unknown).apply(alvo, args);
          };
        }
        return typeof valor === 'function' ? valor.bind(alvo) : valor;
      },
    }) as DbNeon;

    const ops = Array.from({ length: 20 }, (_, i) =>
      opCriarTarefa(`op-lote-${i}`, `t-lote-${i}`, `Lote ${i}`),
    );
    const resultado = await processarPush(dbContado, um.id, {
      deviceId: 'dev-a',
      ops: ops as never,
    });
    expect(resultado.aceitas).toHaveLength(20);
    // 3 leituras (cursor/ops/records) + insert changes + records + ops.
    // Antes eram 1 + 5 por op = 101 consultas para este lote.
    expect(consultas).toBe(6);
  });
});
