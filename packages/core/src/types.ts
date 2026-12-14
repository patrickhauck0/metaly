/**
 * Contratos do núcleo do domínio.
 *
 * Convenções fechadas:
 * - Data planejada é data local (`YYYY-MM-DD`), sem fuso embutido.
 * - Horário é opcional e local (`HH:mm`, 24h).
 * - Prazo é opcional e separado da data planejada (`YYYY-MM-DD`).
 * - Instantes (criação, conclusão, início/fim de sessão) são ISO 8601 UTC.
 * - O fuso IANA do estudante fica nas Configurações e só é usado para
 *   interpretar datas/horários locais e a virada do dia.
 *
 * Entidades sincronizáveis futuras: Matéria, Tarefa (Ocorrência e Revisão
 * são Tarefas com origem), Subtarefa (entidade própria com `tarefaId`),
 * Série recorrente, Sessão de estudo, Sessão de foco (única por usuário) e
 * Configurações (singleton; disponibilidade e padrões são campos-objeto
 * dela). Nenhum tipo aqui carrega semântica de sincronização.
 */

/** Data local no formato `YYYY-MM-DD` (ex.: `2026-12-10`). */
export type DataLocal = string;

/** Horário local no formato `HH:mm`, 24h (ex.: `19:30`). */
export type HorarioLocal = string;

/** Instante ISO 8601 em UTC (ex.: `2026-12-10T22:30:00.000Z`). */
export type InstanteISO = string;

export type Prioridade = 'baixa' | 'normal' | 'alta';

/**
 * Origem de uma Tarefa: criada à mão, Ocorrência de uma Série recorrente,
 * Revisão gerada por um Plano de revisão ou Reforço pedido pelo estudante.
 */
export type OrigemTarefa = 'manual' | 'ocorrencia' | 'revisao' | 'reforco';

/** Plano de revisão: intervalos em dias a partir da conclusão real. */
export interface PlanoRevisao {
  intervalosDias: number[];
  /** Duração padrão de cada Revisão gerada, em minutos. */
  duracaoMin: number;
}

/** Matéria: área de estudo que agrupa tarefas e revisões. */
export interface Materia {
  id: string;
  nome: string;
  cor: string;
  ordem: number;
  arquivada: boolean;
  /** Plano de revisão padrão das tarefas desta matéria, se houver. */
  planoRevisao: PlanoRevisao | null;
}

/**
 * Tarefa: unidade de estudo planejada para uma data, com horário opcional
 * e conclusão própria. Ocorrências e Revisões também são Tarefas, ligadas
 * à Série recorrente (`serieId`) ou à tarefa de origem (`origemTarefaId`).
 */
export interface Tarefa {
  id: string;
  titulo: string;
  /** Matéria é opcional; excluir a matéria desvincula, não apaga a tarefa. */
  materiaId: string | null;
  data: DataLocal;
  horario: HorarioLocal | null;
  /** Prazo opcional, separado da data planejada. */
  prazo: DataLocal | null;
  duracaoEstimadaMin: number | null;
  prioridade: Prioridade;
  notas: string;
  links: string[];
  /** Instante da Conclusão; `null` enquanto não concluída. */
  concluidaEm: InstanteISO | null;
  origem: OrigemTarefa;
  serieId: string | null;
  origemTarefaId: string | null;
  criadaEm: InstanteISO;
}

/**
 * Subtarefa: parte marcável de uma Tarefa, sem agendamento próprio.
 * Concluir todas as subtarefas não conclui a tarefa.
 */
export interface Subtarefa {
  id: string;
  tarefaId: string;
  titulo: string;
  ordem: number;
  concluida: boolean;
}

/**
 * Série recorrente: regra de repetição que gera Ocorrências independentes.
 * `diasSemana` usa 0 = domingo … 6 = sábado e só vale para
 * `frequencia: 'dias-semana'`; `fim` é a última data possível, inclusive.
 */
export interface SerieRecorrente {
  id: string;
  frequencia: 'diaria' | 'semanal' | 'dias-semana';
  diasSemana: number[];
  inicio: DataLocal;
  fim: DataLocal | null;
  modelo: {
    titulo: string;
    materiaId: string | null;
    horario: HorarioLocal | null;
    duracaoEstimadaMin: number | null;
    prioridade: Prioridade;
    notas: string;
    links: string[];
  };
}

/**
 * Disponibilidade: janelas semanais em que o estudante aceita receber
 * estudos planejados, mais o Limite diário. `diaSemana`: 0 = domingo …
 * 6 = sábado. Janelas não cruzam a meia-noite (`inicio` < `fim`).
 */
export interface Disponibilidade {
  janelas: { diaSemana: number; inicio: HorarioLocal; fim: HorarioLocal }[];
  /** Limite diário de estudo planejado, em minutos. */
  limiteDiarioMin: number;
}

/**
 * Sessão de estudo: registro de tempo efetivamente estudado.
 * Correção manual ajusta `duracaoLiquidaMin` desta mesma sessão, sem
 * criar outra. `fimEm` pode divergir da duração líquida (pausas).
 */
export interface SessaoEstudo {
  id: string;
  tarefaId: string | null;
  inicioEm: InstanteISO;
  fimEm: InstanteISO;
  /** Tempo líquido estudado, em minutos, excluindo pausas. */
  duracaoLiquidaMin: number;
  origem: 'pomodoro' | 'manual';
}

export interface ConfigPomodoro {
  focoMin: number;
  pausaCurtaMin: number;
  pausaLongaMin: number;
  ciclosAtePausaLonga: number;
  /** Se a pausa começa sozinha ao fim do foco. O próximo foco nunca é automático. */
  pausaAutomatica: boolean;
}

/**
 * Id fixo da Sessão de foco: entidade singleton por usuário (o escopo de
 * conta é da camada de sync). Dois aparelhos offline escrevem na mesma
 * entidade, nunca em duas; o merge dela é da entidade inteira
 * versionada, nunca campo a campo (misturar fase/status/instantes de
 * aparelhos diferentes produziria um estado Frankenstein).
 */
export const ID_SESSAO_FOCO = 'sessao-foco';

/**
 * Sessão de foco (Pomodoro): única por usuário, sempre com
 * `id === ID_SESSAO_FOCO`. O estado é baseado em instantes absolutos,
 * não em contagem com o app aberto. `restanteMs` só vale quando
 * `status` é `'pausada'`; `'aguardando'` é a espera pela confirmação do
 * estudante para iniciar a próxima fase.
 */
export interface SessaoFoco {
  id: typeof ID_SESSAO_FOCO;
  tarefaId: string | null;
  fase: 'foco' | 'pausa-curta' | 'pausa-longa';
  status: 'rodando' | 'pausada' | 'aguardando' | 'encerrada';
  inicioFaseEm: InstanteISO;
  fimPrevistoEm: InstanteISO;
  restanteMs: number | null;
  ciclosCompletos: number;
  config: ConfigPomodoro;
}

/** Configurações do estudante (singleton por conta). */
export interface Configuracoes {
  /** Fuso IANA, ex.: `America/Sao_Paulo`. */
  fusoHorario: string;
  disponibilidade: Disponibilidade;
  pomodoro: ConfigPomodoro;
  revisaoPadrao: PlanoRevisao | null;
  tema: 'claro' | 'escuro';
  presetCor: string;
}

/**
 * Disponibilidade ampla padrão, usada quando o onboarding é pulado e
 * editável depois: todos os dias, 06:00–23:00, limite de 8h por dia.
 * Tratar como imutável: copie antes de editar.
 */
export const DISPONIBILIDADE_PADRAO: Disponibilidade = Object.freeze({
  janelas: Object.freeze(
    [0, 1, 2, 3, 4, 5, 6].map((diaSemana) =>
      Object.freeze({ diaSemana, inicio: '06:00', fim: '23:00' }),
    ),
  ) as Disponibilidade['janelas'],
  limiteDiarioMin: 480,
});

/** Pomodoro padrão: 25/5/15, pausa longa após 4 ciclos, pausa manual. */
export const POMODORO_PADRAO: ConfigPomodoro = Object.freeze({
  focoMin: 25,
  pausaCurtaMin: 5,
  pausaLongaMin: 15,
  ciclosAtePausaLonga: 4,
  pausaAutomatica: false,
});

/** Revisões padrão: 1, 7, 15 e 30 dias após a conclusão real, 15 min cada. */
export const REVISAO_PADRAO: PlanoRevisao = Object.freeze({
  intervalosDias: Object.freeze([1, 7, 15, 30]) as number[],
  duracaoMin: 15,
});

/** Duração assumida na Redistribuição quando a tarefa não tem estimativa. */
export const DURACAO_PADRAO_REDISTRIBUICAO_MIN = 30;
