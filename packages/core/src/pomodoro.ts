import { hojeLocal } from './dates';
import { DomainError } from './errors';
import {
  ID_SESSAO_FOCO,
  type ConfigPomodoro,
  type DataLocal,
  type InstanteISO,
  type SessaoEstudo,
  type SessaoFoco,
  type Tarefa,
} from './types';

/**
 * Sessão de foco (Pomodoro) e tempo estudado.
 *
 * Regras do domínio:
 * - Pomodoro é opcional e nunca conclui a tarefa: nenhuma função daqui
 *   recebe a Tarefa para concluir; só o `tarefaId` é carregado para
 *   vincular a Sessão de estudo gerada. Conclusão é decisão explícita
 *   do estudante, fora deste módulo.
 * - Uma única sessão de foco ativa por usuário, entidade singleton com
 *   id fixo `ID_SESSAO_FOCO` (merge da entidade inteira versionada na
 *   camada de sync, nunca campo a campo).
 * - A Sessão de estudo gerada tem id determinístico derivado da sessão
 *   e do início da fase de foco: avançar/encerrar o mesmo estado em
 *   dois aparelhos gera o mesmo id e o sync deduplica, sem duplicar
 *   tempo estudado.
 * - O estado é por instantes absolutos: fechar o app não pausa o ciclo.
 * - A pausa pode começar automática (config); o próximo foco nunca —
 *   sempre exige confirmação do estudante.
 * - Terminar um foco registra uma Sessão de estudo com o tempo líquido
 *   (sem pausas). Correção manual ajusta essa mesma sessão, sem duplicar.
 *
 * Convenção de `'aguardando'`: `fase` é a próxima fase pendente de
 * confirmação (pausa após o foco, foco após a pausa), `inicioFaseEm` é
 * quando a espera começou e `fimPrevistoEm` é igual a ele (a fase ainda
 * não começou; os instantes reais são fixados na confirmação).
 */

const MS_MIN = 60_000;

function ms(instante: InstanteISO): number {
  const t = new Date(instante).getTime();
  if (Number.isNaN(t)) {
    throw new DomainError('instante-invalido', `Instante inválido: ${instante}`);
  }
  return t;
}

function iso(t: number): InstanteISO {
  return new Date(t).toISOString();
}

/** Id determinístico da Sessão de estudo de uma fase de foco. */
function idSessaoEstudo(sessao: SessaoFoco): string {
  return `${sessao.id}:${sessao.inicioFaseEm}`;
}

function validarConfig(config: ConfigPomodoro): void {
  for (const [campo, valor] of [
    ['focoMin', config.focoMin],
    ['pausaCurtaMin', config.pausaCurtaMin],
    ['pausaLongaMin', config.pausaLongaMin],
  ] as const) {
    if (!Number.isFinite(valor) || valor <= 0) {
      throw new DomainError('duracao-invalida', `${campo} deve ser > 0: ${valor}`);
    }
  }
  if (!Number.isInteger(config.ciclosAtePausaLonga) || config.ciclosAtePausaLonga < 1) {
    throw new DomainError(
      'intervalo-invalido',
      `ciclosAtePausaLonga deve ser inteiro >= 1: ${config.ciclosAtePausaLonga}`,
    );
  }
}

function duracaoFaseMin(sessao: SessaoFoco): number {
  switch (sessao.fase) {
    case 'foco':
      return sessao.config.focoMin;
    case 'pausa-curta':
      return sessao.config.pausaCurtaMin;
    case 'pausa-longa':
      return sessao.config.pausaLongaMin;
  }
}

function transicaoInvalida(acao: string, sessao: SessaoFoco): DomainError {
  return new DomainError(
    'transicao-invalida',
    `Não é possível ${acao} com a sessão em ${sessao.fase}/${sessao.status}`,
  );
}

export interface IniciarSessaoFocoParams {
  tarefaId: string | null;
  agora: InstanteISO;
  config: ConfigPomodoro;
  /** Sessão de foco atual do usuário, se houver. Encerrada não bloqueia. */
  sessaoExistente: SessaoFoco | null;
}

/**
 * Inicia uma sessão de foco em fase de foco rodando. Se já existe sessão
 * ativa (rodando, pausada ou aguardando), recusa: uma por usuário.
 */
export function iniciarSessaoFoco(params: IniciarSessaoFocoParams): SessaoFoco {
  const { tarefaId, agora, config, sessaoExistente } = params;
  validarConfig(config);
  if (sessaoExistente && sessaoExistente.status !== 'encerrada') {
    throw new DomainError(
      'sessao-foco-ativa',
      'Já existe uma sessão de foco ativa para este usuário',
    );
  }
  const inicio = ms(agora);
  return {
    id: ID_SESSAO_FOCO,
    tarefaId,
    fase: 'foco',
    status: 'rodando',
    inicioFaseEm: iso(inicio),
    fimPrevistoEm: iso(inicio + config.focoMin * MS_MIN),
    restanteMs: null,
    ciclosCompletos: 0,
    config: { ...config },
  };
}

/** Pausa a fase rodando, preservando o tempo restante. */
export function pausarSessaoFoco(sessao: SessaoFoco, agora: InstanteISO): SessaoFoco {
  if (sessao.status !== 'rodando') throw transicaoInvalida('pausar', sessao);
  return {
    ...sessao,
    status: 'pausada',
    restanteMs: Math.max(0, ms(sessao.fimPrevistoEm) - ms(agora)),
  };
}

/** Retoma a fase pausada, recalculando o fim previsto a partir de agora. */
export function retomarSessaoFoco(sessao: SessaoFoco, agora: InstanteISO): SessaoFoco {
  if (sessao.status !== 'pausada' || sessao.restanteMs === null) {
    throw transicaoInvalida('retomar', sessao);
  }
  return {
    ...sessao,
    status: 'rodando',
    fimPrevistoEm: iso(ms(agora) + sessao.restanteMs),
    restanteMs: null,
  };
}

/**
 * Tempo restante da fase atual, nunca negativo. Pausada devolve o
 * restante preservado; aguardando, a duração cheia da fase pendente;
 * encerrada, zero.
 */
export function tempoRestanteMs(sessao: SessaoFoco, agora: InstanteISO): number {
  switch (sessao.status) {
    case 'rodando':
      return Math.max(0, ms(sessao.fimPrevistoEm) - ms(agora));
    case 'pausada':
      return Math.max(0, sessao.restanteMs ?? 0);
    case 'aguardando':
      return duracaoFaseMin(sessao) * MS_MIN;
    case 'encerrada':
      return 0;
  }
}

export interface AvancoFase {
  sessao: SessaoFoco;
  /** Sessão de estudo gerada ao concluir um foco; `null` ao concluir pausa. */
  sessaoEstudo: SessaoEstudo | null;
}

/**
 * Avança a fase cujo fim previsto já passou (uma transição por chamada;
 * se o app ficou fechado por mais de uma fase, chame de novo).
 *
 * Foco concluído gera a Sessão de estudo com o tempo líquido do foco e
 * vai para a pausa (longa a cada `ciclosAtePausaLonga` ciclos): rodando
 * desde o fim do foco se `pausaAutomatica`, senão `'aguardando'`.
 * Pausa concluída vai para `'aguardando'` o próximo foco, nunca automático.
 */
export function avancarFase(sessao: SessaoFoco, agora: InstanteISO): AvancoFase {
  if (sessao.status !== 'rodando' || ms(agora) < ms(sessao.fimPrevistoEm)) {
    throw transicaoInvalida('avançar a fase', sessao);
  }

  if (sessao.fase !== 'foco') {
    return {
      sessao: {
        ...sessao,
        fase: 'foco',
        status: 'aguardando',
        inicioFaseEm: iso(ms(agora)),
        fimPrevistoEm: iso(ms(agora)),
        restanteMs: null,
      },
      sessaoEstudo: null,
    };
  }

  const ciclosCompletos = sessao.ciclosCompletos + 1;
  const fasePausa =
    ciclosCompletos % sessao.config.ciclosAtePausaLonga === 0
      ? 'pausa-longa'
      : 'pausa-curta';
  const sessaoEstudo: SessaoEstudo = {
    id: idSessaoEstudo(sessao),
    tarefaId: sessao.tarefaId,
    inicioEm: sessao.inicioFaseEm,
    fimEm: sessao.fimPrevistoEm,
    duracaoLiquidaMin: sessao.config.focoMin,
    origem: 'pomodoro',
  };

  if (sessao.config.pausaAutomatica) {
    // A pausa conta do fim do foco, não de quando o app percebeu.
    const inicioPausa = ms(sessao.fimPrevistoEm);
    const duracaoPausaMin =
      fasePausa === 'pausa-longa'
        ? sessao.config.pausaLongaMin
        : sessao.config.pausaCurtaMin;
    return {
      sessao: {
        ...sessao,
        fase: fasePausa,
        status: 'rodando',
        inicioFaseEm: iso(inicioPausa),
        fimPrevistoEm: iso(inicioPausa + duracaoPausaMin * MS_MIN),
        restanteMs: null,
        ciclosCompletos,
      },
      sessaoEstudo,
    };
  }

  return {
    sessao: {
      ...sessao,
      fase: fasePausa,
      status: 'aguardando',
      inicioFaseEm: iso(ms(agora)),
      fimPrevistoEm: iso(ms(agora)),
      restanteMs: null,
      ciclosCompletos,
    },
    sessaoEstudo,
  };
}

/**
 * Confirma o início da fase pendente em `'aguardando'`: o próximo foco
 * após a pausa (nunca automático) ou a pausa após o foco quando
 * `pausaAutomatica` está desligada. A fase começa agora, com a duração
 * cheia da config.
 */
export function confirmarProximoFoco(sessao: SessaoFoco, agora: InstanteISO): SessaoFoco {
  if (sessao.status !== 'aguardando') {
    throw transicaoInvalida('confirmar a próxima fase', sessao);
  }
  const inicio = ms(agora);
  return {
    ...sessao,
    status: 'rodando',
    inicioFaseEm: iso(inicio),
    fimPrevistoEm: iso(inicio + duracaoFaseMin(sessao) * MS_MIN),
    restanteMs: null,
  };
}

/**
 * Encerra a sessão de foco. Se estava em foco (rodando ou pausada), gera
 * a Sessão de estudo com o tempo líquido decorrido, excluindo pausas e
 * limitado à duração do foco; foco ainda não iniciado (`'aguardando'`),
 * tempo zero ou fase de pausa não geram sessão de estudo.
 */
export function encerrarSessaoFoco(sessao: SessaoFoco, agora: InstanteISO): AvancoFase {
  if (sessao.status === 'encerrada') throw transicaoInvalida('encerrar', sessao);

  let sessaoEstudo: SessaoEstudo | null = null;
  if (sessao.fase === 'foco' && sessao.status !== 'aguardando') {
    const restante = tempoRestanteMs(sessao, agora);
    const liquidoMin = sessao.config.focoMin - restante / MS_MIN;
    if (liquidoMin > 0) {
      sessaoEstudo = {
        id: idSessaoEstudo(sessao),
        tarefaId: sessao.tarefaId,
        inicioEm: sessao.inicioFaseEm,
        // Rodando: encerrar depois do fim previsto não estica o registro.
        // Pausada: o estudo terminou quando pausou (fim previsto − restante).
        fimEm: iso(
          sessao.status === 'pausada'
            ? ms(sessao.fimPrevistoEm) - restante
            : Math.min(ms(agora), ms(sessao.fimPrevistoEm)),
        ),
        duracaoLiquidaMin: liquidoMin,
        origem: 'pomodoro',
      };
    }
  }

  return {
    sessao: {
      ...sessao,
      status: 'encerrada',
      fimPrevistoEm: iso(ms(agora)),
      restanteMs: null,
    },
    sessaoEstudo,
  };
}

/**
 * Correção manual do tempo líquido: ajusta a mesma Sessão de estudo
 * (mesmo id), sem criar outra. Duração deve ser maior que zero.
 */
export function corrigirTempoSessaoEstudo(
  sessaoEstudo: SessaoEstudo,
  novaDuracaoLiquidaMin: number,
): SessaoEstudo {
  if (!Number.isFinite(novaDuracaoLiquidaMin) || novaDuracaoLiquidaMin <= 0) {
    throw new DomainError(
      'duracao-invalida',
      `Duração líquida deve ser > 0: ${novaDuracaoLiquidaMin}`,
    );
  }
  return { ...sessaoEstudo, duracaoLiquidaMin: novaDuracaoLiquidaMin };
}

export interface ResumoHoras {
  /** Minutos líquidos por dia local do início da sessão, no fuso dado. */
  porDia: Map<DataLocal, number>;
  /**
   * Minutos líquidos por matéria da tarefa vinculada. Sessão sem tarefa,
   * tarefa sem matéria ou tarefa não encontrada caem na chave `null`.
   */
  porMateria: Map<string | null, number>;
}

/**
 * Totais de tempo líquido estudado, em minutos, por dia local (dia do
 * início da sessão no fuso do estudante, mesmo cruzando a meia-noite)
 * e por matéria.
 */
export function resumoHoras(
  sessoesEstudo: readonly SessaoEstudo[],
  tarefas: readonly Tarefa[],
  fusoHorario: string,
): ResumoHoras {
  const materiaPorTarefa = new Map(tarefas.map((t) => [t.id, t.materiaId]));
  const porDia = new Map<DataLocal, number>();
  const porMateria = new Map<string | null, number>();

  for (const sessao of sessoesEstudo) {
    const dia = hojeLocal(sessao.inicioEm, fusoHorario);
    porDia.set(dia, (porDia.get(dia) ?? 0) + sessao.duracaoLiquidaMin);

    const materiaId =
      sessao.tarefaId === null ? null : (materiaPorTarefa.get(sessao.tarefaId) ?? null);
    porMateria.set(materiaId, (porMateria.get(materiaId) ?? 0) + sessao.duracaoLiquidaMin);
  }

  return { porDia, porMateria };
}
