import { drizzle as drizzleNeon } from 'drizzle-orm/neon-http';
import { neon } from '@neondatabase/serverless';
import * as schema from './schema';

/** Cliente de produção: Neon via HTTP (sem pool em escopo de módulo). */
export function criarDbNeon(databaseUrl: string) {
  return drizzleNeon(neon(databaseUrl), { schema });
}

export type DbNeon = ReturnType<typeof criarDbNeon>;
