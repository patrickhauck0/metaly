import { ehDataLocalValida, hojeLocal, somarDias } from './dates';
import { DomainError } from './errors';
import type {
  Configuracoes,
  DataLocal,
  InstanteISO,
  Materia,
  PlanoRevisao,
  Tarefa,
} from './types';
import { REVISAO_PADRAO } from './types';

/**
 * Revisões espaçadas e Reforço.
 *
 * Decisões fechadas:
 * - Revisão é opt-in: sem plano da Matéria nem padrão do estudante,
 *   nada é gerado. `REVISAO_PADRAO` é só sugestão de onboarding.
 * - Intervalos contam da data local da Conclusão real, não da data
 *   planejada da tarefa de origem.
 * - Excluir a origem cancela Revisões/Reforços futuros não concluídos
 *   (`cancelarRevisoesFuturas`); o histórico concluído fica. Reabrir a
 *   origem não apaga revisões — nenhuma função daqui faz isso.
 * - Título derivado: `Revisão: <título da origem>` e
 *   `Reforço: <título da origem>`, sem empilhar prefixos quando a
 *   origem já é uma Revisão/Reforço.
 * - Revisão/Reforço nascem sem horário (item flexível do dia), sem
 *   prazo, sem notas/links, com a prioridade e a matéria da origem.
 */

export interface OpcoesGerarRevisoes {
  fusoHorario: string;
  agora: InstanteISO;
}

export interface OpcoesCriarReforco {
  id: string;
  agora: InstanteISO;
}

export interface ResultadoCancelamentoRevisoes {
  /** Tarefas que permanecem, na ordem original. */
  tarefas: Tarefa[];
  /** Ids das Revisões/Reforços cancelados, na ordem original. */
  canceladasIds: string[];
}

/** Valida o instante e normaliza para ISO UTC (convenção do núcleo). */
function normalizarInstante(instante: InstanteISO): InstanteISO {
  const data = new Date(instante);
  if (Number.isNaN(data.getTime())) {
    throw new DomainError('instante-invalido', `Instante inválido: ${instante}`);
  }
  return data.toISOString();
}

function copiarPlano(plano: PlanoRevisao): PlanoRevisao {
  return { intervalosDias: [...plano.intervalosDias], duracaoMin: plano.duracaoMin };
}

/**
 * Plano efetivo de uma tarefa: o da Matéria, senão o padrão das
 * Configurações, senão `null` (opt-in desligado, não gera Revisão).
 * Devolve cópia para o chamador não mutar matéria/configurações.
 */
export function resolverPlanoRevisao(
  materia: Materia | null,
  configuracoes: Configuracoes,
): PlanoRevisao | null {
  const plano = materia?.planoRevisao ?? configuracoes.revisaoPadrao;
  return plano ? copiarPlano(plano) : null;
}

/**
 * Valida um Plano de revisão: ao menos um intervalo, todos inteiros
 * maiores que zero e sem duplicados; duração inteira maior que zero.
 */
export function validarPlanoRevisao(plano: PlanoRevisao): void {
  if (!Array.isArray(plano.intervalosDias) || plano.intervalosDias.length === 0) {
    throw new DomainError('intervalo-invalido', 'Plano de revisão sem intervalos');
  }
  const vistos = new Set<number>();
  for (const intervalo of plano.intervalosDias) {
    if (!Number.isInteger(intervalo) || intervalo <= 0) {
      throw new DomainError(
        'intervalo-invalido',
        `Intervalo de revisão deve ser inteiro maior que zero: ${intervalo}`,
      );
    }
    if (vistos.has(intervalo)) {
      throw new DomainError('intervalo-invalido', `Intervalo de revisão duplicado: ${intervalo}`);
    }
    vistos.add(intervalo);
  }
  if (!Number.isInteger(plano.duracaoMin) || plano.duracaoMin <= 0) {
    throw new DomainError(
      'duracao-invalida',
      `Duração da revisão deve ser inteira maior que zero: ${plano.duracaoMin}`,
    );
  }
}

function tituloBase(titulo: string): string {
  return titulo.replace(/^(Revisão|Reforço):\s*/, '');
}

/**
 * Id da tarefa de origem à qual Revisões/Reforços se vinculam. Se a
 * origem já é Revisão/Reforço, o vínculo aponta para a tarefa original,
 * para o cancelamento por origem alcançar também os Reforços criados a
 * partir de uma Revisão.
 */
function idOrigemRaiz(tarefa: Tarefa): string {
  if ((tarefa.origem === 'revisao' || tarefa.origem === 'reforco') && tarefa.origemTarefaId) {
    return tarefa.origemTarefaId;
  }
  return tarefa.id;
}

function novaTarefaDeRevisao(
  origem: Tarefa,
  campos: Pick<Tarefa, 'id' | 'titulo' | 'data' | 'duracaoEstimadaMin' | 'origem' | 'criadaEm'>,
): Tarefa {
  return {
    ...campos,
    materiaId: origem.materiaId,
    horario: null,
    prazo: null,
    prioridade: origem.prioridade,
    notas: '',
    links: [],
    concluidaEm: null,
    serieId: null,
    origemTarefaId: idOrigemRaiz(origem),
  };
}

/**
 * Gera uma Revisão por intervalo do plano, a partir da data local da
 * Conclusão real da tarefa de origem. Sem plano (`null`), devolve lista
 * vazia. Ids determinísticos (`<origem>:revisao:<intervalo>`): gerar de
 * novo produz as mesmas tarefas, sem duplicar ao mesclar por id.
 */
export function gerarRevisoes(
  tarefaOrigem: Tarefa,
  plano: PlanoRevisao | null,
  opcoes: OpcoesGerarRevisoes,
): Tarefa[] {
  if (!plano) return [];
  validarPlanoRevisao(plano);
  if (!tarefaOrigem.concluidaEm) {
    throw new DomainError(
      'transicao-invalida',
      'Só gera Revisões a partir de tarefa concluída',
    );
  }
  const dataConclusao = hojeLocal(tarefaOrigem.concluidaEm, opcoes.fusoHorario);
  const criadaEm = normalizarInstante(opcoes.agora);
  return [...plano.intervalosDias]
    .sort((a, b) => a - b)
    .map((intervalo) =>
      novaTarefaDeRevisao(tarefaOrigem, {
        id: `${tarefaOrigem.id}:revisao:${intervalo}`,
        titulo: `Revisão: ${tituloBase(tarefaOrigem.titulo)}`,
        data: somarDias(dataConclusao, intervalo),
        duracaoEstimadaMin: plano.duracaoMin,
        origem: 'revisao',
        criadaEm,
      }),
    );
}

/**
 * Cria um Reforço para amanhã (`hoje + 1`), sem alterar a sequência de
 * Revisões existente. Duração vem do plano, ou 15 min sem plano.
 * Exige origem concluída, como `gerarRevisoes`.
 */
export function criarReforco(
  tarefaOrigem: Tarefa,
  hoje: DataLocal,
  plano: PlanoRevisao | null,
  opcoes: OpcoesCriarReforco,
): Tarefa {
  if (plano) validarPlanoRevisao(plano);
  if (!tarefaOrigem.concluidaEm) {
    throw new DomainError('transicao-invalida', 'Só cria Reforço a partir de tarefa concluída');
  }
  return novaTarefaDeRevisao(tarefaOrigem, {
    id: opcoes.id,
    titulo: `Reforço: ${tituloBase(tarefaOrigem.titulo)}`,
    data: somarDias(hoje, 1),
    duracaoEstimadaMin: plano?.duracaoMin ?? REVISAO_PADRAO.duracaoMin,
    origem: 'reforco',
    criadaEm: normalizarInstante(opcoes.agora),
  });
}

/**
 * Cancela Revisões/Reforços não concluídos da origem com data de hoje
 * em diante — o efeito de excluir a tarefa de origem. Mantém o
 * histórico concluído, atrasadas anteriores a hoje, tarefas de outras
 * origens e a própria origem. Não muta a lista recebida.
 */
export function cancelarRevisoesFuturas(
  tarefas: Tarefa[],
  origemId: string,
  hoje: DataLocal,
): ResultadoCancelamentoRevisoes {
  if (!ehDataLocalValida(hoje)) {
    throw new DomainError('data-invalida', `Data local inválida: ${hoje}`);
  }
  const mantidas: Tarefa[] = [];
  const canceladasIds: string[] = [];
  for (const tarefa of tarefas) {
    const cancelavel =
      (tarefa.origem === 'revisao' || tarefa.origem === 'reforco') &&
      tarefa.origemTarefaId === origemId &&
      tarefa.concluidaEm === null &&
      tarefa.data >= hoje;
    if (cancelavel) {
      canceladasIds.push(tarefa.id);
    } else {
      mantidas.push(tarefa);
    }
  }
  return { tarefas: mantidas, canceladasIds };
}
