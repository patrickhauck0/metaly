import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import * as schema from '../src/db/schema';
import { syncChanges, syncOps, syncRecords, user } from '../src/db/schema';

const client = new PGlite();
const db = drizzle(client, { schema });

beforeAll(async () => {
  const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'drizzle');
  const arquivos = readdirSync(dir)
    .filter((nome) => nome.endsWith('.sql'))
    .sort();
  for (const arquivo of arquivos) {
    await client.exec(readFileSync(join(dir, arquivo), 'utf8'));
  }
  await db.insert(user).values([
    { id: 'u1', name: 'Um', email: 'u1@exemplo.test' },
    { id: 'u2', name: 'Dois', email: 'u2@exemplo.test' },
  ]);
}, 60_000);

describe('schema de sync no PGlite (migrations geradas)', () => {
  it('jsonb faz roundtrip e PK composta é por usuário+entidade+id', async () => {
    await db.insert(syncRecords).values({
      userId: 'u1',
      entity: 'tarefa',
      id: 't1',
      data: { titulo: 'Matemática', links: ['https://exemplo.test'] },
      fieldClocks: { titulo: [3, 'dev-a'] },
      deleted: false,
      version: null,
      updatedSeq: 1,
    });
    // Mesmo id em outro usuário e outra entidade: permitido.
    await db.insert(syncRecords).values([
      {
        userId: 'u2', entity: 'tarefa', id: 't1',
        data: {}, fieldClocks: {}, updatedSeq: 1,
      },
      {
        userId: 'u1', entity: 'materia', id: 't1',
        data: {}, fieldClocks: {}, updatedSeq: 1,
      },
    ]);
    const [registro] = await db
      .select()
      .from(syncRecords)
      .where(eq(syncRecords.userId, 'u1'));
    expect(registro.data).toEqual({
      titulo: 'Matemática',
      links: ['https://exemplo.test'],
    });
    expect(registro.fieldClocks).toEqual({ titulo: [3, 'dev-a'] });

    await expect(
      db.insert(syncRecords).values({
        userId: 'u1', entity: 'tarefa', id: 't1',
        data: {}, fieldClocks: {}, updatedSeq: 2,
      }),
    ).rejects.toThrow();
  });

  it('seq do change log é bigserial crescente', async () => {
    const inseridos = await db
      .insert(syncChanges)
      .values([
        {
          userId: 'u1', entity: 'tarefa', entityId: 't1',
          data: {}, fieldClocks: {}, opId: 'op-1',
        },
        {
          userId: 'u1', entity: 'tarefa', entityId: 't1',
          data: { titulo: 'Novo' }, fieldClocks: {}, opId: 'op-2',
        },
      ])
      .returning({ seq: syncChanges.seq });
    expect(inseridos[1].seq).toBeGreaterThan(inseridos[0].seq);
  });

  it('op_id é único por usuário (idempotência)', async () => {
    await db.insert(syncOps).values({ userId: 'u1', opId: 'op-1', seq: 1 });
    await db.insert(syncOps).values({ userId: 'u2', opId: 'op-1', seq: 1 });
    await expect(
      db.insert(syncOps).values({ userId: 'u1', opId: 'op-1', seq: 2 }),
    ).rejects.toThrow();
  });

  it('apagar usuário cascateia para as tabelas de sync', async () => {
    await db.delete(user).where(eq(user.id, 'u1'));
    expect(
      await db.select().from(syncRecords).where(eq(syncRecords.userId, 'u1')),
    ).toHaveLength(0);
    expect(
      await db.select().from(syncChanges).where(eq(syncChanges.userId, 'u1')),
    ).toHaveLength(0);
    expect(
      await db.select().from(syncOps).where(eq(syncOps.userId, 'u1')),
    ).toHaveLength(0);
    // O outro usuário permanece intacto.
    expect(
      await db.select().from(syncRecords).where(eq(syncRecords.userId, 'u2')),
    ).toHaveLength(1);
  });
});
