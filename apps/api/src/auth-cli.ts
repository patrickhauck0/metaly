/**
 * Config só para a CLI do Better Auth gerar o schema das tabelas de auth:
 *   npx auth@1.7.30 generate --config src/auth-cli.ts \
 *     --adapter drizzle --dialect postgresql --output src/db/auth-schema.ts -y
 * Sem segredos reais e sem banco: o adapter nunca é executado na geração.
 */
import { createAuth } from './auth';

export const auth = createAuth(
  {
    BETTER_AUTH_URL: 'http://localhost:8787',
    GOOGLE_CLIENT_ID: 'geracao-de-schema',
    GOOGLE_CLIENT_SECRET: 'geracao-de-schema',
  } as never,
  {} as never,
  { permitirSemSegredo: true },
);
