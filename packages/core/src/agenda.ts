import { converterParaInstante, diaDaSemana, ehDataLocalValida, ehHorarioLocalValido, hojeLocal } from './dates';
import { DomainError } from './errors';
import {
  DURACAO_PADRAO_REDISTRIBUICAO_MIN,
  type DataLocal,
  type Disponibilidade,
  type InstanteISO,
  type Tarefa,
} from './types';

/**
 * Regras de agenda: atraso, carga e capacidade do dia. Funções puras;
 * o relógio (`agoraISO`) e o fuso do estudante são injetados pelo
 * chamador, nunca lidos do ambiente.
 */

/**
 * Duração considerada no planejamento: a estimativa da tarefa ou, sem
 * estimativa, o padrão aprovado de 30 min.
 */
export function duracaoConsideradaMin(tarefa: Tarefa): number {
  return tarefa.duracaoEstimadaMin ?? DURACAO_PADRAO_REDISTRIBUICAO_MIN;
}

/**
 * `true` se a tarefa está atrasada no instante dado.
 *
 * - Concluída nunca atrasa.
 * - Com horário: atrasa quando o instante data+horário no fuso do
 *   estudante já passou (estritamente antes de `agoraISO`; no instante
 *   exato ainda não atrasou).
 * - Sem horário: só atrasa no dia seguinte — quando a data planejada é
 *   anterior a hoje local no fuso.
 */
export function tarefaAtrasada(
  tarefa: Tarefa,
  agoraISO: InstanteISO,
  fusoHorario: string,
): boolean {
  if (tarefa.concluidaEm !== null) return false;
  const agoraMs = new Date(agoraISO).getTime();
  if (Number.isNaN(agoraMs)) {
    throw new DomainError('instante-invalido', `Instante inválido: ${agoraISO}`);
  }
  if (tarefa.horario !== null) {
    const instantePlanejado = converterParaInstante(tarefa.data, tarefa.horario, fusoHorario);
    return new Date(instantePlanejado).getTime() < agoraMs;
  }
  if (!ehDataLocalValida(tarefa.data)) {
    throw new DomainError('data-invalida', `Data local inválida: ${tarefa.data}`);
  }
  return tarefa.data < hojeLocal(agoraISO, fusoHorario);
}

/** Tarefas atrasadas da lista, na ordem original. Não muta a entrada. */
export function listarAtrasadas(
  tarefas: readonly Tarefa[],
  agoraISO: InstanteISO,
  fusoHorario: string,
): Tarefa[] {
  return tarefas.filter((tarefa) => tarefaAtrasada(tarefa, agoraISO, fusoHorario));
}

/**
 * Carga planejada de um dia, em minutos: soma das durações consideradas
 * (sem estimativa = 30 min) das tarefas não concluídas daquela data.
 */
export function cargaDoDiaMin(tarefas: readonly Tarefa[], data: DataLocal): number {
  let total = 0;
  for (const tarefa of tarefas) {
    if (tarefa.data === data && tarefa.concluidaEm === null) {
      total += duracaoConsideradaMin(tarefa);
    }
  }
  return total;
}

function minutosDoHorario(horario: string): number {
  if (!ehHorarioLocalValido(horario)) {
    throw new DomainError('horario-invalido', `Horário local inválido: ${horario}`);
  }
  const [hora, minuto] = horario.split(':').map(Number);
  return hora * 60 + minuto;
}

/**
 * Capacidade de estudo de um dia, em minutos: o menor entre o Limite
 * diário e a soma das janelas de Disponibilidade daquele dia da semana.
 * Dia sem janela tem capacidade 0.
 */
export function capacidadeDoDiaMin(data: DataLocal, disponibilidade: Disponibilidade): number {
  const dia = diaDaSemana(data);
  let janelasMin = 0;
  for (const janela of disponibilidade.janelas) {
    if (janela.diaSemana !== dia) continue;
    const inicio = minutosDoHorario(janela.inicio);
    const fim = minutosDoHorario(janela.fim);
    if (fim <= inicio) {
      throw new DomainError(
        'horario-invalido',
        `Janela de disponibilidade inválida: ${janela.inicio}–${janela.fim}`,
      );
    }
    janelasMin += fim - inicio;
  }
  return Math.max(0, Math.min(disponibilidade.limiteDiarioMin, janelasMin));
}
