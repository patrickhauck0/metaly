import {
  compararRelogios,
  type OperacaoPush,
  type RegistroSincronizado,
  type Relogio,
} from './schemas';

const ENTIDADES_SINGLETON = new Set(['sessao-foco', 'configuracoes']);

interface RegistroGenerico {
  entity: OperacaoPush['entity'];
  id: string;
  data: Record<string, unknown> | null;
  fieldClocks: Record<string, Relogio>;
  deleted: boolean;
  version: Relogio | null;
}

export interface ResultadoMerge {
  registro: RegistroSincronizado;
  mudou: boolean;
}

/**
 * Aplica uma operação já validada pelo schema sobre o registro atual.
 *
 * Regras fechadas:
 * - Delete sempre vence, mesmo com relógio menor: cria tombstone sem
 *   registro prévio, upsert sobre tombstone é ignorado e delete repetido
 *   não muda nada.
 * - Singleton (`sessao-foco`, `configuracoes`) não tem delete no
 *   protocolo — o schema recusa a operação e, como defesa em
 *   profundidade, `aplicarOp` lança `TypeError` se receber uma.
 * - Entidade comum faz merge por campo: um campo só aplica se o relógio
 *   dele for maior que o relógio atual daquele campo. Campos ausentes
 *   num upsert parcial são preservados.
 * - Singleton (`sessao-foco`, `configuracoes`) faz merge da entidade
 *   inteira: só aplica se `clock` for maior que `version`.
 * - Objetos aninhados (`modelo`, `planoRevisao`, `config`,
 *   `disponibilidade`, `links`) são um campo único last-write-wins.
 *
 * Pressupõe `atual` da mesma entidade/id da operação (ou `null`).
 */
export function aplicarOp(
  atual: RegistroSincronizado | null,
  op: OperacaoPush,
): ResultadoMerge {
  if (atual !== null && (atual.entity !== op.entity || atual.id !== op.entityId)) {
    throw new TypeError('registro atual não corresponde à operação');
  }

  const singleton = ENTIDADES_SINGLETON.has(op.entity);
  const base = atual as RegistroGenerico | null;

  if (op.type === 'delete') {
    if (singleton) {
      throw new TypeError(
        `delete de singleton não existe no protocolo: ${op.entity}`,
      );
    }
    if (base?.deleted) {
      return { registro: atual as RegistroSincronizado, mudou: false };
    }
    const registro: RegistroGenerico = {
      entity: op.entity,
      id: op.entityId,
      data: null,
      fieldClocks: { ...(base?.fieldClocks ?? {}) },
      deleted: true,
      version: null,
    };
    return { registro: registro as RegistroSincronizado, mudou: true };
  }

  // Upsert sobre tombstone nunca ressuscita: delete sempre vence.
  if (base?.deleted) {
    return { registro: atual as RegistroSincronizado, mudou: false };
  }

  if ('clock' in op) {
    // Singleton: entidade inteira versionada.
    if (
      base?.version != null &&
      compararRelogios(op.clock, base.version) <= 0
    ) {
      return { registro: atual as RegistroSincronizado, mudou: false };
    }
    const registro: RegistroGenerico = {
      entity: op.entity,
      id: op.entityId,
      data: { ...(op.fields as Record<string, unknown>) },
      fieldClocks: {},
      deleted: false,
      version: op.clock,
    };
    return { registro: registro as RegistroSincronizado, mudou: true };
  }

  // Entidade comum: merge parcial por campo.
  const data: Record<string, unknown> = { ...(base?.data ?? {}) };
  const fieldClocks: Record<string, Relogio> = { ...(base?.fieldClocks ?? {}) };
  let mudou = base === null;

  for (const [campo, valor] of Object.entries(op.fields)) {
    const relogioNovo = op.fieldClocks[campo];
    const relogioAtual = fieldClocks[campo];
    if (
      relogioNovo !== undefined &&
      (relogioAtual === undefined ||
        compararRelogios(relogioNovo, relogioAtual) > 0)
    ) {
      data[campo] = valor;
      fieldClocks[campo] = relogioNovo;
      mudou = true;
    }
  }

  if (!mudou) {
    return { registro: atual as RegistroSincronizado, mudou: false };
  }

  const registro: RegistroGenerico = {
    entity: op.entity,
    id: op.entityId,
    data,
    fieldClocks,
    deleted: false,
    version: null,
  };
  return { registro: registro as RegistroSincronizado, mudou: true };
}
