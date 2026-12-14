import { betterAuth } from 'better-auth';
import { bearer } from 'better-auth/plugins/bearer';
import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { expo } from '@better-auth/expo';
import { electron } from '@better-auth/electron';
import type { Env } from './env';
import { exigir } from './env';
import * as authSchema from './db/auth-schema';

type Db = Parameters<typeof drizzleAdapter>[0];

export interface CreateAuthOptions {
  /** Só para geração de schema/teste local; produção exige BETTER_AUTH_SECRET. */
  permitirSemSegredo?: boolean;
}

/**
 * Factory do Better Auth. O `db` é injetado (Neon HTTP em produção,
 * PGlite em teste) — nenhum pool é criado em escopo de módulo.
 */
export function createAuth(env: Env, db: Db, options: CreateAuthOptions = {}) {
  const secret = options.permitirSemSegredo
    ? (env.BETTER_AUTH_SECRET ?? 'apenas-geracao-de-schema-e-teste-local')
    : exigir(env, 'BETTER_AUTH_SECRET');
  const dev = env.BETTER_AUTH_URL.includes('localhost');

  return betterAuth({
    baseURL: env.BETTER_AUTH_URL,
    secret,
    database: drizzleAdapter(db, { provider: 'pg', schema: authSchema }),
    emailAndPassword: { enabled: true },
    // Expiração explícita (antes era o default implícito do Better
    // Auth): 30 dias, renovada no máximo 1x/dia de uso. O desktop
    // guarda o token no keyring; sessão longa evita relogin frequente
    // num app pessoal, e logout/exclusão revogam na hora.
    session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 },
    socialProviders:
      env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
        ? {
            google: {
              clientId: env.GOOGLE_CLIENT_ID,
              clientSecret: env.GOOGLE_CLIENT_SECRET,
            },
          }
        : undefined,
    plugins: [
      bearer({ requireSignature: true }),
      expo(),
      // Login Google do desktop (Tauri) reaproveita o plugin electron:
      // código de uso único + PKCE, cookie de redirecionamento lido pela
      // página proxy (GET /auth/google-desktop) e troca em
      // POST /api/auth/electron/token. clientID próprio = cookie
      // `better-auth.metaly`.
      electron({ clientID: 'metaly' }),
    ],
    trustedOrigins: [
      'http://tauri.localhost',
      'https://tauri.localhost',
      'tauri://localhost',
      'metaly://',
      // Origem do WebView no `tauri dev` (Vite), que fala com a API de
      // produção; sem ela o Better Auth recusa cadastro/login no dev.
      // Risco aceito p/ app pessoal — ver origensPermitidas em app.ts.
      'http://localhost:1420',
      // API local e Expo Go só em desenvolvimento (BETTER_AUTH_URL
      // local).
      ...(dev ? ['http://localhost:8787', 'exp://**'] : []),
    ],
    advanced: {
      ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
