/**
 * Bindings e variáveis do Worker.
 *
 * Vars públicas vêm do wrangler.jsonc; segredos vêm de `wrangler secret`
 * (produção) ou `.dev.vars` (local) e nunca aparecem no código.
 */
import type { SyncDO } from './sync-do';

export interface Env {
  SYNC_DO: DurableObjectNamespace<SyncDO>;
  BETTER_AUTH_URL: string;
  GOOGLE_CLIENT_ID?: string;
  DATABASE_URL?: string;
  BETTER_AUTH_SECRET?: string;
  GOOGLE_CLIENT_SECRET?: string;
}

/** Erro de configuração ausente — a mensagem nomeia a variável, nunca o valor. */
export class ConfigError extends Error {
  constructor(variavel: string) {
    super(`configuração obrigatória ausente: ${variavel}`);
    this.name = 'ConfigError';
  }
}

export function exigir(env: Env, variavel: 'DATABASE_URL' | 'BETTER_AUTH_SECRET'): string {
  const valor = env[variavel];
  if (!valor) throw new ConfigError(variavel);
  return valor;
}
