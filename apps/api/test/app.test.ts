import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { criarApp, origensPermitidas } from '../src/app';
import type { DbNeon } from '../src/db/client';
import * as schema from '../src/db/schema';
import { account, session, syncRecords, user } from '../src/db/schema';
import type { Env } from '../src/env';

const client = new PGlite();
const db = drizzle(client, { schema });

// Env de teste: segredo descartável, sem Google (OAuth real exige segredo).
const env = {
  BETTER_AUTH_URL: 'http://localhost:8787',
  BETTER_AUTH_SECRET: 'segredo-descartavel-so-para-teste-local',
} as Env;

const app = criarApp({
  env,
  db: db as unknown as DbNeon,
  agora: () => new Date('2026-12-10T12:00:00.000Z'),
});

const ORIGEM = 'http://localhost:8787';

function req(caminho: string, init: RequestInit = {}) {
  return app.request(`http://localhost:8787${caminho}`, init);
}

function postJson(caminho: string, corpo: unknown, headers: Record<string, string> = {}) {
  return req(caminho, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGEM, ...headers },
    body: JSON.stringify(corpo),
  });
}

interface Credenciais {
  id: string;
  email: string;
  cookie: string;
  bearer: string;
}

async function cadastrar(email: string, name: string): Promise<Credenciais> {
  const cadastro = await postJson('/api/auth/sign-up/email', {
    name,
    email,
    password: 'senha-de-teste-descartavel',
  });
  expect(cadastro.status).toBe(200);

  const login = await postJson('/api/auth/sign-in/email', {
    email,
    password: 'senha-de-teste-descartavel',
  });
  expect(login.status).toBe(200);
  const corpo = (await login.json()) as { user: { id: string; email: string } };
  const cookie = login.headers.get('set-cookie')?.split(';')[0] ?? '';
  const bearer = login.headers.get('set-auth-token') ?? '';
  expect(cookie).not.toBe('');
  expect(bearer).not.toBe('');
  return { id: corpo.user.id, email: corpo.user.email, cookie, bearer };
}

let um: Credenciais;
let dois: Credenciais;

beforeAll(async () => {
  const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'drizzle');
  const arquivos = readdirSync(dir)
    .filter((nome) => nome.endsWith('.sql'))
    .sort();
  for (const arquivo of arquivos) {
    await client.exec(readFileSync(join(dir, arquivo), 'utf8'));
  }
  um = await cadastrar('um@exemplo.test', 'Usuário Um');
  dois = await cadastrar('dois@exemplo.test', 'Usuário Dois');

  // Registros de sync dos dois usuários, direto no banco.
  await db.insert(syncRecords).values([
    {
      userId: um.id, entity: 'tarefa', id: 't1',
      data: { titulo: 'Matemática' }, fieldClocks: { titulo: [3, 'dev-a'] },
      deleted: false, version: null, updatedSeq: 1,
    },
    {
      userId: um.id, entity: 'materia', id: 'm1',
      data: { nome: 'Matemática' }, fieldClocks: {},
      deleted: true, version: { v: 1 }, updatedSeq: 2,
    },
    {
      userId: dois.id, entity: 'tarefa', id: 't1',
      data: { titulo: 'Segredo do outro' }, fieldClocks: {},
      deleted: false, version: null, updatedSeq: 1,
    },
  ]);
}, 60_000);

describe('app HTTP + auth + conta (PGlite, auth real)', () => {
  it('GET /health é público', async () => {
    const res = await req('/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it('GET /me via cookie e via bearer devolve o usuário da sessão', async () => {
    const viaCookie = await req('/me', { headers: { cookie: um.cookie } });
    expect(viaCookie.status).toBe(200);
    expect(await viaCookie.json()).toEqual({
      id: um.id, email: 'um@exemplo.test', name: 'Usuário Um',
    });

    const viaBearer = await req('/me', {
      headers: { authorization: `Bearer ${um.bearer}` },
    });
    expect(viaBearer.status).toBe(200);
    expect(((await viaBearer.json()) as { id: string }).id).toBe(um.id);
  });

  it('sem sessão, rotas protegidas respondem 401 JSON simples', async () => {
    for (const caminho of ['/me', '/conta/exportar']) {
      const res = await req(caminho);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ erro: 'não autenticado' });
    }
    const del = await req('/conta', {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ confirmar: true }),
    });
    expect(del.status).toBe(401);
  });

  it('exportar traz só os registros do próprio usuário', async () => {
    const res = await req('/conta/exportar', {
      headers: { authorization: `Bearer ${um.bearer}` },
    });
    expect(res.status).toBe(200);
    const corpo = (await res.json()) as {
      exportadoEm: string;
      usuario: unknown;
      registros: unknown;
    };
    expect(corpo.exportadoEm).toBe('2026-12-10T12:00:00.000Z');
    expect(corpo.usuario).toEqual({
      id: um.id, email: 'um@exemplo.test', name: 'Usuário Um',
    });
    expect(corpo.registros).toEqual([
      {
        entity: 'materia', id: 'm1', data: { nome: 'Matemática' },
        fieldClocks: {}, deleted: true, version: { v: 1 },
      },
      {
        entity: 'tarefa', id: 't1', data: { titulo: 'Matemática' },
        fieldClocks: { titulo: [3, 'dev-a'] }, deleted: false, version: null,
      },
    ]);
    expect(JSON.stringify(corpo)).not.toContain('Segredo do outro');
  });

  it('CORS: preflight Tauri liberado com set-auth-token exposto; origem estranha sem ACAO', async () => {
    const preflight = await req('/me', {
      method: 'OPTIONS',
      headers: {
        origin: 'http://tauri.localhost',
        'access-control-request-method': 'GET',
        'access-control-request-headers': 'authorization',
      },
    });
    expect(preflight.headers.get('access-control-allow-origin')).toBe(
      'http://tauri.localhost',
    );
    expect(preflight.headers.get('access-control-allow-credentials')).toBe('true');
    expect(preflight.headers.get('access-control-expose-headers')).toContain(
      'set-auth-token',
    );

    const estranha = await req('/me', {
      method: 'OPTIONS',
      headers: {
        origin: 'https://site-estranho.example',
        'access-control-request-method': 'GET',
      },
    });
    expect(estranha.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('CORS: preflight do tauri dev (localhost:1420) liberado, inclusive contra produção', async () => {
    const preflight = await req('/api/auth/sign-up/email', {
      method: 'OPTIONS',
      headers: {
        origin: 'http://localhost:1420',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type',
      },
    });
    expect(preflight.headers.get('access-control-allow-origin')).toBe(
      'http://localhost:1420',
    );
    expect(preflight.headers.get('access-control-allow-credentials')).toBe('true');

    // O tauri dev aponta para a API de produção (BETTER_AUTH_URL sem
    // localhost): a origem precisa estar liberada também nesse env.
    const producao = origensPermitidas({
      BETTER_AUTH_URL: 'https://focusmind-api.studyplanner024.workers.dev',
    } as Env);
    expect(producao).toContain('http://localhost:1420');
    expect(producao).not.toContain('http://localhost:8787');
  });

  it('DELETE /conta sem confirmação explícita responde 400 e não apaga', async () => {
    for (const corpo of [{}, { confirmar: false }, { confirmar: 'sim' }]) {
      const res = await req('/conta', {
        method: 'DELETE',
        headers: { 'content-type': 'application/json', cookie: um.cookie },
        body: JSON.stringify(corpo),
      });
      expect(res.status).toBe(400);
    }
    const me = await req('/me', { headers: { cookie: um.cookie } });
    expect(me.status).toBe(200);
  });

  it('DELETE /conta sem senha ou com senha errada recusa e não apaga', async () => {
    for (const corpo of [
      { confirmar: true },
      { confirmar: true, senhaAtual: 'senha-errada-descartavel' },
    ]) {
      const res = await req('/conta', {
        method: 'DELETE',
        headers: { 'content-type': 'application/json', cookie: um.cookie },
        body: JSON.stringify(corpo),
      });
      expect(res.status).toBe(403);
    }
    expect(await db.select().from(user).where(eq(user.id, um.id))).toHaveLength(1);
    const me = await req('/me', { headers: { cookie: um.cookie } });
    expect(me.status).toBe(200);
  });

  it('DELETE /conta confirmado com senha correta apaga usuário, registros e sessões; /me vira 401', async () => {
    const res = await req('/conta', {
      method: 'DELETE',
      headers: { 'content-type': 'application/json', cookie: um.cookie },
      body: JSON.stringify({
        confirmar: true,
        senhaAtual: 'senha-de-teste-descartavel',
      }),
    });
    expect(res.status).toBe(204);

    expect(await db.select().from(user).where(eq(user.id, um.id))).toHaveLength(0);
    expect(
      await db.select().from(syncRecords).where(eq(syncRecords.userId, um.id)),
    ).toHaveLength(0);
    expect(
      await db.select().from(session).where(eq(session.userId, um.id)),
    ).toHaveLength(0);

    // O outro usuário permanece intacto.
    expect(
      await db.select().from(syncRecords).where(eq(syncRecords.userId, dois.id)),
    ).toHaveLength(1);

    const autenticacoes: Record<string, string>[] = [
      { cookie: um.cookie },
      { authorization: `Bearer ${um.bearer}` },
    ];
    for (const headers of autenticacoes) {
      const me = await req('/me', { headers });
      expect(me.status).toBe(401);
    }
  });

  it('DELETE /conta só Google exige sessão recente', async () => {
    await db.insert(user).values({
      id: 'google-user', name: 'Google', email: 'google@exemplo.test',
    });
    await db.insert(account).values({
      id: 'google-account', accountId: 'google-sub', providerId: 'google',
      userId: 'google-user',
    });

    let criadaEm = new Date('2026-12-10T11:00:00.000Z'); // 1h antes do agora fixo
    const authFake = {
      api: {
        getSession: async () => ({
          session: {
            expiresAt: new Date('2026-12-17T12:00:00.000Z'),
            createdAt: criadaEm,
          },
          user: { id: 'google-user', email: 'google@exemplo.test', name: 'Google' },
        }),
        verifyPassword: async () => {
          throw new Error('não deveria verificar senha de conta só Google');
        },
      },
      handler: async () => new Response(null, { status: 404 }),
    };
    const appGoogle = criarApp({
      env,
      db: db as unknown as DbNeon,
      auth: authFake as never,
      agora: () => new Date('2026-12-10T12:00:00.000Z'),
    });
    const excluir = () =>
      appGoogle.request('http://localhost:8787/conta', {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirmar: true }),
      });

    const antiga = await excluir();
    expect(antiga.status).toBe(403);
    expect(
      await db.select().from(user).where(eq(user.id, 'google-user')),
    ).toHaveLength(1);

    criadaEm = new Date('2026-12-10T11:50:00.000Z'); // 10 min: recente
    const recente = await excluir();
    expect(recente.status).toBe(204);
    expect(
      await db.select().from(user).where(eq(user.id, 'google-user')),
    ).toHaveLength(0);
  });
});
