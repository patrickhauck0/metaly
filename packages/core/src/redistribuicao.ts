import { capacidadeDoDiaMin, cargaDoDiaMin, duracaoConsideradaMin } from './agenda';
import { somarDias } from './dates';
import type { DataLocal, Disponibilidade, Prioridade, Tarefa } from './types';

/**
 * Reagendamento semi-automático de atrasados (ADR 0003): tarefa atrasada
 * nunca é movida silenciosamente. As funções de prévia só calculam o
 * plano — não mutam tarefa alguma — e aplicar é um passo separado e
 * explícito (`aplicarPrevia`), após a confirmação do estudante.
 *
 * A alocação é por dia e capacidade em minutos: o horário da tarefa,
 * quando existe, é preservado como está; encaixar horários dentro das
 * janelas é problema da interface/agenda, não desta regra.
 */

/** Movimento planejado de uma tarefa: de `de` para `para` (datas locais). */
export interface Alocacao {
  tarefaId: string;
  de: DataLocal;
  para: DataLocal;
}

export interface PreviaMoverParaHoje {
  alocacoes: Alocacao[];
  /**
   * Quanto a carga de hoje passaria da capacidade, em minutos (0 se
   * couber). É aviso explícito para a prévia, nunca bloqueio: mover
   * para hoje é escolha do estudante mesmo com sobrecarga.
   */
  sobrecargaMin: number;
}

export interface PreviaRedistribuicao {
  alocacoes: Alocacao[];
  /** Ids das atrasadas que não couberam no horizonte, na ordem de prioridade. */
  naoCouberam: string[];
}

export interface ParametrosRedistribuicao {
  atrasadas: readonly Tarefa[];
  hoje: DataLocal;
  disponibilidade: Disponibilidade;
  /** Tarefas já planejadas nos dias do horizonte (carga existente). */
  tarefasExistentes: readonly Tarefa[];
}

/** Dias do horizonte da Redistribuição: hoje até hoje+6, inclusive. */
const HORIZONTE_DIAS = 7;

const PESO_PRIORIDADE: Record<Prioridade, number> = { alta: 0, normal: 1, baixa: 2 };

/**
 * Carga já existente num dia, ignorando as próprias atrasadas (elas
 * podem vir incluídas em `tarefasExistentes` e não devem contar duas
 * vezes: saem do dia antigo e entram pelo plano).
 */
function cargaExistenteMin(
  tarefasExistentes: readonly Tarefa[],
  atrasadas: readonly Tarefa[],
  data: DataLocal,
): number {
  const idsAtrasadas = new Set(atrasadas.map((tarefa) => tarefa.id));
  return cargaDoDiaMin(
    tarefasExistentes.filter((tarefa) => !idsAtrasadas.has(tarefa.id)),
    data,
  );
}

/**
 * Prévia de mover todas as atrasadas para hoje. Não muta nada; informa
 * a sobrecarga em vez de bloquear.
 */
export function previaMoverParaHoje(
  atrasadas: readonly Tarefa[],
  hoje: DataLocal,
  disponibilidade: Disponibilidade,
  tarefasExistentes: readonly Tarefa[],
): PreviaMoverParaHoje {
  const alocacoes = atrasadas.map((tarefa) => ({
    tarefaId: tarefa.id,
    de: tarefa.data,
    para: hoje,
  }));
  const cargaTotal =
    cargaExistenteMin(tarefasExistentes, atrasadas, hoje) +
    atrasadas.reduce((soma, tarefa) => soma + duracaoConsideradaMin(tarefa), 0);
  const sobrecargaMin = Math.max(0, cargaTotal - capacidadeDoDiaMin(hoje, disponibilidade));
  return { alocacoes, sobrecargaMin };
}

function compararAtrasadas(a: Tarefa, b: Tarefa): number {
  // Prazo mais próximo primeiro; sem prazo por último.
  if (a.prazo !== b.prazo) {
    if (a.prazo === null) return 1;
    if (b.prazo === null) return -1;
    return a.prazo < b.prazo ? -1 : 1;
  }
  const prioridade = PESO_PRIORIDADE[a.prioridade] - PESO_PRIORIDADE[b.prioridade];
  if (prioridade !== 0) return prioridade;
  if (a.data !== b.data) return a.data < b.data ? -1 : 1;
  return 0;
}

/**
 * Prévia de Redistribuição das atrasadas pela semana (hoje..hoje+6).
 *
 * Ordem de atendimento: prazo ascendente (sem prazo por último),
 * prioridade alta > normal > baixa, data original ascendente; empates
 * mantêm a ordem de entrada. Cada tarefa vai para o primeiro dia do
 * horizonte com capacidade restante (capacidade do dia menos carga já
 * existente e menos o já alocado nesta prévia) que comporte sua duração
 * considerada (sem estimativa = 30 min). Quem não couber é informado em
 * `naoCouberam`, nunca forçado acima da capacidade. Não muta nada.
 */
export function previaRedistribuicao(
  parametros: ParametrosRedistribuicao,
): PreviaRedistribuicao {
  const { atrasadas, hoje, disponibilidade, tarefasExistentes } = parametros;
  const dias = Array.from({ length: HORIZONTE_DIAS }, (_, i) => somarDias(hoje, i));
  const restantePorDia = dias.map((dia) =>
    Math.max(
      0,
      capacidadeDoDiaMin(dia, disponibilidade) -
        cargaExistenteMin(tarefasExistentes, atrasadas, dia),
    ),
  );

  const ordenadas = [...atrasadas].sort(compararAtrasadas);
  const alocacoes: Alocacao[] = [];
  const naoCouberam: string[] = [];

  for (const tarefa of ordenadas) {
    const duracao = duracaoConsideradaMin(tarefa);
    const indiceDia = restantePorDia.findIndex((restante) => restante >= duracao);
    if (indiceDia === -1) {
      naoCouberam.push(tarefa.id);
      continue;
    }
    restantePorDia[indiceDia] -= duracao;
    alocacoes.push({ tarefaId: tarefa.id, de: tarefa.data, para: dias[indiceDia] });
  }

  return { alocacoes, naoCouberam };
}

/**
 * Aplica uma prévia confirmada: devolve novas tarefas com a data
 * atualizada conforme as alocações, todo o resto intacto (inclusive o
 * horário). Tarefas sem alocação voltam como estão; a lista original
 * não é mutada. Se houver alocações duplicadas para a mesma tarefa,
 * vale a última.
 */
export function aplicarPrevia(
  tarefas: readonly Tarefa[],
  alocacoes: readonly Alocacao[],
): Tarefa[] {
  const paraPorId = new Map(alocacoes.map((alocacao) => [alocacao.tarefaId, alocacao.para]));
  return tarefas.map((tarefa) => {
    const para = paraPorId.get(tarefa.id);
    return para === undefined ? tarefa : { ...tarefa, data: para };
  });
}
