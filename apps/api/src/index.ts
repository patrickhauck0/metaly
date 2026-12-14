import { criarApp } from './app';
import { criarDbNeon } from './db/client';
import { exigir } from './env';
import type { Env } from './env';

export { SyncDO } from './sync-do';

/**
 * Entrada do Worker: monta db Neon HTTP e app a partir do env da requisição.
 * Nenhum pool/cliente é criado em escopo de módulo.
 */
export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const db = criarDbNeon(exigir(env, 'DATABASE_URL'));
    const app = criarApp({ env, db });
    return app.fetch(request, env, ctx);
  },
};
