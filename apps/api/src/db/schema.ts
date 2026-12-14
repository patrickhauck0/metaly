import {
  bigint,
  bigserial,
  boolean,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
} from 'drizzle-orm/pg-core';
import { user } from './auth-schema';

export * from './auth-schema';

/**
 * Estado atual de cada registro sincronizável, por usuário.
 * `data`/`field_clocks`/`version` são jsonb opacos para o banco:
 * a semântica de merge vive em @estudos/protocol.
 */
export const syncRecords = pgTable(
  'sync_records',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    entity: text('entity').notNull(),
    id: text('id').notNull(),
    data: jsonb('data').notNull(),
    fieldClocks: jsonb('field_clocks').notNull(),
    deleted: boolean('deleted').notNull().default(false),
    version: jsonb('version'),
    updatedSeq: bigint('updated_seq', { mode: 'number' }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.entity, table.id] })],
);

/**
 * Change log ordenado por `seq` (cursor de pull). A sequência é alocada
 * pelo banco na mesma transação da escrita — nunca relógio de parede.
 */
export const syncChanges = pgTable(
  'sync_changes',
  {
    seq: bigserial('seq', { mode: 'number' }).primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    entity: text('entity').notNull(),
    entityId: text('entity_id').notNull(),
    data: jsonb('data').notNull(),
    fieldClocks: jsonb('field_clocks').notNull(),
    deleted: boolean('deleted').notNull().default(false),
    version: jsonb('version'),
    opId: text('op_id').notNull(),
  },
  (table) => [index('sync_changes_user_seq_idx').on(table.userId, table.seq)],
);

/**
 * Operações já aplicadas: reenvio do mesmo op_id não duplica efeito.
 * `hash` é o SHA-256 do payload canônico da operação: replay idêntico
 * aceita, mesmo op_id com payload diferente é conflito (409). Linhas
 * anteriores à coluna têm hash null e são aceitas como replay legado.
 */
export const syncOps = pgTable(
  'sync_ops',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    opId: text('op_id').notNull(),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    hash: text('hash'),
  },
  (table) => [primaryKey({ columns: [table.userId, table.opId] })],
);
