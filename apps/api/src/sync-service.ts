import { and, asc, eq, gt, inArray, max, sql } from 'drizzle-orm';
import { aplicarOp, validarDadosCompletos } from '@estudos/protocol';
import type {
  Mudanca,
  OperacaoPush,
  PullResponse,
  PushRequest,
  PushResponse,
  RegistroSincronizado,
  Relogio,
} from '@estudos/protocol';
import type { DbNeon } from './db/client';
import { syncChanges, syncOps, syncRecords } from './db/schema';

/**
 * Serviço de sincronização: push/pull sobre o change log.
 *
 * Quem chama em produção é o Durable Object do usuário (single-threaded),
 * que serializa os pushes da conta — por isso não há lock nem transação
 * interativa aqui (Neon HTTP não oferece). Toda consulta é filtrada pelo
 * `userId` da sessão; nada vem de body/query do cliente.
 *
 * Push em lote (teto de subrequests do Workers Free): o número de
 * consultas é constante, não por operação —
 *   1. cursor atual + pré-carga de `sync_ops` + pré-carga de
 *      `sync_records` (3 leituras);
 *   2. merges computados em memória, em ordem, validando relógios,
 *      hash de opId e integridade do registro mesclado ANTES de
 *      escrever qualquer coisa (recusa não persiste nada do lote);
 *   3. insert multi-linha em `sync_changes` com returning (aloca seqs);
 *   4. upsert multi-linha em `sync_records` + insert multi-linha em
 *      `sync_ops`, via `db.batch` quando disponível (Neon HTTP: um
 *      subrequest, transacional) ou sequencial no PGlite de teste.
 * Antes eram ~5 consultas por operação (1 + 5n); agora ~5 por push.
 *
 * Janelas de crash e convergência no retry do mesmo lote:
 *   - Crash após (3), antes de (4): o retry reaplica as ops sobre os
 *     registros antigos e gera mudanças repetidas com o mesmo estado
 *     final. O efeito não duplica (merge por relógio é idempotente no
 *     cliente), só consome seqs extras.
 *   - Crash após (4): o replay encontra os opIds (hash confere) e
 *     aceita sem reaplicar.
 */

/**
 * Headers internos Worker → DO. O Worker sobrescreve qualquer valor vindo
 * do cliente após validar a sessão; só o Worker alcança o stub.
 * Ficam aqui (e não em sync-do.ts) para o app não importar
 * `cloudflare:workers` fora do runtime Cloudflare.
 */
export const HEADER_USUARIO_INTERNO = 'x-internal-user-id';
export const HEADER_SESSAO_EXPIRA_INTERNO = 'x-internal-session-expires-at';

export interface ResultadoPush extends PushResponse {
  /** Houve mudança de estado (para o DO decidir notificar). */
  mudou: boolean;
}

/** Erro de push com status HTTP e opId responsável, para a rota responder. */
export class ErroPush extends Error {
  constructor(
    readonly status: 400 | 409,
    readonly opId: string,
    mensagem: string,
  ) {
    super(mensagem);
    this.name = 'ErroPush';
  }
}

/** Forma serializável do ErroPush (atravessa o RPC do Durable Object). */
export interface PushRecusado {
  erro: string;
  status: number;
  opId: string;
}

export function ehPushRecusado(valor: unknown): valor is PushRecusado {
  return (
    typeof valor === 'object' &&
    valor !== null &&
    'erro' in valor &&
    'status' in valor &&
    'opId' in valor
  );
}

export const LIMITE_PULL_MAX = 1_000;

/**
 * Teto são do contador de relógio lógico: acima disso é cliente bugado
 * ou forjado tentando congelar um campo para sempre.
 */
export const CONTADOR_RELOGIO_MAX = 2_147_483_647; // 2^31 - 1

/**
 * Tombstone tem `data: null`, mas a coluna jsonb é NOT NULL: grava o
 * literal jsonb 'null' (que volta como null na leitura), não SQL NULL.
 */
function dadosJson(data: RegistroSincronizado['data']) {
  return data ?? sql`'null'::jsonb`;
}

/** JSON canônico: chaves ordenadas recursivamente, para o hash da op. */
function canonico(valor: unknown): string {
  if (valor === null || typeof valor !== 'object') {
    return JSON.stringify(valor) ?? 'null';
  }
  if (Array.isArray(valor)) {
    return `[${valor.map(canonico).join(',')}]`;
  }
  const entradas = Object.entries(valor as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entradas
    .map(([chave, v]) => `${JSON.stringify(chave)}:${canonico(v)}`)
    .join(',')}}`;
}

/** SHA-256 hex do payload da operação (inclui o deviceId do request). */
async function hashDaOp(deviceId: string, op: OperacaoPush): Promise<string> {
  const bytes = new TextEncoder().encode(canonico({ deviceId, op }));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

function relogiosDaOp(op: OperacaoPush): Relogio[] {
  return 'clock' in op ? [op.clock] : Object.values(op.fieldClocks);
}

/**
 * Relógio só pode falar pelo próprio aparelho: deviceId do relógio
 * precisa ser o deviceId do request, e o contador tem teto são.
 */
function validarRelogios(request: PushRequest): void {
  for (const op of request.ops) {
    for (const [contador, deviceId] of relogiosDaOp(op)) {
      if (deviceId !== request.deviceId) {
        throw new ErroPush(
          400,
          op.opId,
          'relógio de outro aparelho não é aceito',
        );
      }
      if (contador > CONTADOR_RELOGIO_MAX) {
        throw new ErroPush(400, op.opId, 'contador de relógio acima do teto');
      }
    }
  }
}

/** Maior seq já alocado para o usuário (0 se nunca sincronizou). */
export async function cursorDoUsuario(db: DbNeon, userId: string): Promise<number> {
  const [linha] = await db
    .select({ cursor: max(syncChanges.seq) })
    .from(syncChanges)
    .where(eq(syncChanges.userId, userId));
  return linha?.cursor ?? 0;
}

interface OpPlanejada {
  op: OperacaoPush;
  hash: string;
  /** Registro final se a op mudou estado; null se não mudou. */
  registro: RegistroSincronizado | null;
  /** Seq da mudança anterior no lote (para op sem mudança), se houver. */
  seqAnteriorDe: string | null;
}

export async function processarPush(
  db: DbNeon,
  userId: string,
  request: PushRequest,
): Promise<ResultadoPush> {
  validarRelogios(request);

  // Hash de cada op e duplicados dentro do próprio push.
  const hashes = await Promise.all(
    request.ops.map((op) => hashDaOp(request.deviceId, op)),
  );
  const hashPorOpId = new Map<string, string>();
  const opsUnicas: { op: OperacaoPush; hash: string }[] = [];
  request.ops.forEach((op, indice) => {
    const hash = hashes[indice];
    const anterior = hashPorOpId.get(op.opId);
    if (anterior !== undefined) {
      if (anterior !== hash) {
        throw new ErroPush(
          409,
          op.opId,
          'opId reusado com payload diferente no mesmo push',
        );
      }
      return; // duplicado idêntico: processa uma vez
    }
    hashPorOpId.set(op.opId, hash);
    opsUnicas.push({ op, hash });
  });

  // Pré-carga em lote: cursor, ops já aplicadas e registros afetados.
  const cursorInicial = await cursorDoUsuario(db, userId);
  const aplicadas = await db
    .select({ opId: syncOps.opId, hash: syncOps.hash })
    .from(syncOps)
    .where(
      and(
        eq(syncOps.userId, userId),
        inArray(
          syncOps.opId,
          opsUnicas.map(({ op }) => op.opId),
        ),
      ),
    );
  const hashAplicado = new Map(aplicadas.map((linha) => [linha.opId, linha.hash]));

  for (const { op, hash } of opsUnicas) {
    const existente = hashAplicado.get(op.opId);
    // Hash null = linha legada anterior à coluna: replay aceito.
    if (existente !== undefined && existente !== null && existente !== hash) {
      throw new ErroPush(409, op.opId, 'opId reusado com payload diferente');
    }
  }

  const novas = opsUnicas.filter(({ op }) => !hashAplicado.has(op.opId));

  const registros = new Map<string, RegistroSincronizado>();
  if (novas.length > 0) {
    const ids = [...new Set(novas.map(({ op }) => op.entityId))];
    const linhas = await db
      .select()
      .from(syncRecords)
      .where(and(eq(syncRecords.userId, userId), inArray(syncRecords.id, ids)));
    for (const linha of linhas) {
      registros.set(`${linha.entity}:${linha.id}`, {
        entity: linha.entity,
        id: linha.id,
        data: linha.data,
        fieldClocks: linha.fieldClocks,
        deleted: linha.deleted,
        version: linha.version,
      } as RegistroSincronizado);
    }
  }

  // Merges em memória, em ordem, validando integridade antes de escrever.
  const planejadas: OpPlanejada[] = [];
  const finais = new Map<string, { registro: RegistroSincronizado; opId: string }>();
  let ultimaMudancaOpId: string | null = null;
  let mudou = false;

  for (const { op, hash } of novas) {
    const chave = `${op.entity}:${op.entityId}`;
    const resultado = aplicarOp(registros.get(chave) ?? null, op);
    const registro = resultado.registro;

    if (!registro.deleted) {
      const validacao = validarDadosCompletos(registro.entity, registro.data);
      if (!validacao.ok) {
        throw new ErroPush(
          400,
          op.opId,
          `registro mesclado incompleto ou inválido: ${validacao.erros.join('; ')}`,
        );
      }
    }

    if (resultado.mudou) {
      registros.set(chave, registro);
      finais.set(chave, { registro, opId: op.opId });
      planejadas.push({ op, hash, registro, seqAnteriorDe: null });
      ultimaMudancaOpId = op.opId;
      mudou = true;
    } else {
      planejadas.push({ op, hash, registro: null, seqAnteriorDe: ultimaMudancaOpId });
    }
  }

  let cursor = cursorInicial;
  const seqPorOpId = new Map<string, number>();

  if (planejadas.length > 0) {
    const mudancas = planejadas.filter((p) => p.registro !== null);
    if (mudancas.length > 0) {
      const inseridas = await db
        .insert(syncChanges)
        .values(
          mudancas.map(({ op, registro }) => ({
            userId,
            entity: registro!.entity,
            entityId: registro!.id,
            data: dadosJson(registro!.data),
            fieldClocks: registro!.fieldClocks,
            deleted: registro!.deleted,
            version: registro!.version,
            opId: op.opId,
          })),
        )
        .returning({ seq: syncChanges.seq, opId: syncChanges.opId });
      for (const linha of inseridas) {
        seqPorOpId.set(linha.opId, linha.seq);
        if (linha.seq > cursor) cursor = linha.seq;
      }
    }

    const seqDaOp = (p: OpPlanejada): number =>
      p.registro !== null
        ? seqPorOpId.get(p.op.opId)!
        : p.seqAnteriorDe !== null
          ? seqPorOpId.get(p.seqAnteriorDe)!
          : cursorInicial;

    const escritas: Promise<unknown>[] = [];

    if (finais.size > 0) {
      escritas.push(
        db
          .insert(syncRecords)
          .values(
            [...finais.values()].map(({ registro, opId }) => ({
              userId,
              entity: registro.entity,
              id: registro.id,
              data: dadosJson(registro.data),
              fieldClocks: registro.fieldClocks,
              deleted: registro.deleted,
              version: registro.version,
              updatedSeq: seqPorOpId.get(opId)!,
            })),
          )
          .onConflictDoUpdate({
            target: [syncRecords.userId, syncRecords.entity, syncRecords.id],
            set: {
              data: sql`excluded.data`,
              fieldClocks: sql`excluded.field_clocks`,
              deleted: sql`excluded.deleted`,
              version: sql`excluded.version`,
              updatedSeq: sql`excluded.updated_seq`,
            },
          }),
      );
    }

    escritas.push(
      db
        .insert(syncOps)
        .values(
          planejadas.map((p) => ({
            userId,
            opId: p.op.opId,
            seq: seqDaOp(p),
            hash: p.hash,
          })),
        )
        .onConflictDoNothing(),
    );

    // Neon HTTP: batch é um subrequest transacional. PGlite (teste) não
    // expõe batch no mesmo formato: executa sequencial.
    const batch = (db as { batch?: unknown }).batch;
    if (typeof batch === 'function' && escritas.length > 1) {
      await (batch as (queries: Promise<unknown>[]) => Promise<unknown>).call(
        db,
        escritas,
      );
    } else {
      for (const escrita of escritas) await escrita;
    }
  }

  return { aceitas: request.ops.map((op) => op.opId), cursor, mudou };
}

export async function processarPull(
  db: DbNeon,
  userId: string,
  cursor: number,
  limite: number,
): Promise<PullResponse> {
  const limiteSeguro = Math.min(Math.max(Math.trunc(limite), 1), LIMITE_PULL_MAX);
  const linhas = await db
    .select()
    .from(syncChanges)
    .where(and(eq(syncChanges.userId, userId), gt(syncChanges.seq, cursor)))
    .orderBy(asc(syncChanges.seq))
    .limit(limiteSeguro + 1);

  const temMais = linhas.length > limiteSeguro;
  const pagina = temMais ? linhas.slice(0, limiteSeguro) : linhas;
  const mudancas = pagina.map(
    (linha): Mudanca =>
      ({
        entity: linha.entity,
        id: linha.entityId,
        data: linha.data,
        fieldClocks: linha.fieldClocks,
        deleted: linha.deleted,
        version: linha.version,
        seq: linha.seq,
      }) as Mudanca,
  );

  return {
    mudancas,
    cursor: pagina.length > 0 ? pagina[pagina.length - 1].seq : cursor,
    temMais,
  };
}
