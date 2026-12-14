import type { Tarefa } from './types';

/**
 * Resultado de {@link mesclarGeradas}: a lista completa já materializada e
 * o delta de tarefas que entraram agora.
 */
export interface ResultadoMaterializacao {
  /** Existentes (na ordem recebida) seguidas das novas (na ordem gerada). */
  tarefas: Tarefa[];
  /** Só as geradas que entraram; é o delta para persistir/sincronizar. */
  novas: Tarefa[];
}

/**
 * Materializa tarefas geradas (Ocorrências, Revisões) sobre as existentes.
 *
 * Gerar é consulta pura (`gerarOcorrencias`/`gerarRevisoes` só calculam, com
 * id determinístico); materializar é esta mesclagem, com contrato único para
 * todas as plataformas:
 *
 * - Existente com o mesmo id sempre vence: uma Ocorrência/Revisão editada ou
 *   concluída nunca é sobrescrita pela regeneração.
 * - Id em `idsExcluidos` (tombstones da camada de sincronização) nunca
 *   ressuscita: a gerada correspondente é descartada.
 * - Só entram geradas com id novo — nem existente, nem excluído — e elas
 *   voltam também em `novas`, para o chamador persistir/sincronizar só o
 *   delta.
 *
 * Precedência em caso de entrada contraditória: existente > excluído >
 * gerada. Id repetido dentro de `geradas`: vale a primeira ocorrência.
 * Ordem estável: existentes na ordem recebida, novas ao final na ordem em
 * que foram geradas. Puro e imutável: nenhuma lista de entrada é alterada.
 */
export function mesclarGeradas(
  existentes: readonly Tarefa[],
  geradas: readonly Tarefa[],
  idsExcluidos: Iterable<string> = [],
): ResultadoMaterializacao {
  const idsExistentes = new Set(existentes.map((tarefa) => tarefa.id));
  const excluidos = new Set(idsExcluidos);
  const novas: Tarefa[] = [];
  const idsNovos = new Set<string>();

  for (const gerada of geradas) {
    if (idsExistentes.has(gerada.id) || excluidos.has(gerada.id) || idsNovos.has(gerada.id)) {
      continue;
    }
    idsNovos.add(gerada.id);
    novas.push(gerada);
  }

  return { tarefas: [...existentes, ...novas], novas };
}
