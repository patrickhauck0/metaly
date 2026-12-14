import { diaDaSemana, ehDataLocalValida, ehHorarioLocalValido, somarDias } from './dates';
import { DomainError } from './errors';
import { validarPlanoRevisao } from './revisoes';
import type {
  DataLocal,
  HorarioLocal,
  InstanteISO,
  Materia,
  OrigemTarefa,
  PlanoRevisao,
  Prioridade,
  Subtarefa,
  Tarefa,
} from './types';

/**
 * Matérias, Tarefas, Subtarefas, busca e visões da agenda.
 * Funções puras e imutáveis: nada aqui muta a entrada, relógio e id são
 * sempre injetados por quem chama.
 */

export interface CriarMateriaInput {
  nome: string;
  /** Cor de exibição; a interface escolhe o padrão visual se omitida. */
  cor?: string;
  ordem?: number;
  planoRevisao?: PlanoRevisao | null;
}

export interface CriarTarefaInput {
  titulo: string;
  data: DataLocal;
  materiaId?: string | null;
  horario?: HorarioLocal | null;
  /** Prazo opcional, separado da data planejada. */
  prazo?: DataLocal | null;
  duracaoEstimadaMin?: number | null;
  prioridade?: Prioridade;
  notas?: string;
  links?: string[];
  /** Padrão `'manual'`; Ocorrências/Revisões nascem com a própria origem. */
  origem?: OrigemTarefa;
  serieId?: string | null;
  origemTarefaId?: string | null;
}

export interface CriarSubtarefaInput {
  tarefaId: string;
  titulo: string;
  ordem?: number;
}

/**
 * Campos editáveis de uma Tarefa. Identidade, origem, vínculos
 * (`serieId`/`origemTarefaId`) e Conclusão são imutáveis por edição:
 * concluir/reabrir só por `concluirTarefa`/`reabrirTarefa`.
 */
export type EditarTarefaPatch = Partial<
  Omit<Tarefa, 'id' | 'origem' | 'criadaEm' | 'serieId' | 'origemTarefaId' | 'concluidaEm'>
>;

function exigirTitulo(titulo: string): string {
  const limpo = titulo.trim();
  if (!limpo) throw new DomainError('titulo-obrigatorio', 'Título é obrigatório');
  return limpo;
}

/** Valida o instante e normaliza para ISO UTC (convenção do núcleo). */
function exigirInstante(instante: InstanteISO): InstanteISO {
  const data = new Date(instante);
  if (Number.isNaN(data.getTime())) {
    throw new DomainError('instante-invalido', `Instante inválido: ${instante}`);
  }
  return data.toISOString();
}

function validarPlanoDaMateria(plano: PlanoRevisao | null): PlanoRevisao | null {
  if (plano === null) return null;
  // Mesma regra da geração de Revisões: matéria não nasce com plano
  // que `gerarRevisoes` recusaria depois.
  validarPlanoRevisao(plano);
  return { intervalosDias: [...plano.intervalosDias], duracaoMin: plano.duracaoMin };
}

/**
 * Combinação origem × vínculos: manual não tem vínculo; Ocorrência
 * exige `serieId` e não tem origem; Revisão/Reforço exigem
 * `origemTarefaId` e não têm série. Violação é `transicao-invalida`
 * (estado de tarefa que o domínio não admite).
 */
function validarVinculos(tarefa: Tarefa): void {
  const temSerie = typeof tarefa.serieId === 'string' && tarefa.serieId.trim() !== '';
  const temOrigem =
    typeof tarefa.origemTarefaId === 'string' && tarefa.origemTarefaId.trim() !== '';
  const valido =
    (tarefa.origem === 'manual' && tarefa.serieId === null && tarefa.origemTarefaId === null) ||
    (tarefa.origem === 'ocorrencia' && temSerie && tarefa.origemTarefaId === null) ||
    ((tarefa.origem === 'revisao' || tarefa.origem === 'reforco') &&
      temOrigem &&
      tarefa.serieId === null);
  if (!valido) {
    throw new DomainError(
      'transicao-invalida',
      `Vínculos incompatíveis com a origem ${tarefa.origem}`,
    );
  }
}

/** Valida os campos de uma Tarefa e devolve cópia normalizada (título sem bordas). */
function validarTarefa(tarefa: Tarefa): Tarefa {
  const titulo = exigirTitulo(tarefa.titulo);
  if (!ehDataLocalValida(tarefa.data)) {
    throw new DomainError('data-invalida', `Data planejada inválida: ${tarefa.data}`);
  }
  if (tarefa.horario !== null && !ehHorarioLocalValido(tarefa.horario)) {
    throw new DomainError('horario-invalido', `Horário inválido: ${tarefa.horario}`);
  }
  if (tarefa.prazo !== null && !ehDataLocalValida(tarefa.prazo)) {
    throw new DomainError('data-invalida', `Prazo inválido: ${tarefa.prazo}`);
  }
  if (
    tarefa.duracaoEstimadaMin !== null &&
    (!Number.isFinite(tarefa.duracaoEstimadaMin) || tarefa.duracaoEstimadaMin <= 0)
  ) {
    throw new DomainError('duracao-invalida', 'Duração estimada deve ser maior que zero');
  }
  validarVinculos(tarefa);
  return {
    ...tarefa,
    titulo,
    links: [...tarefa.links],
    concluidaEm: tarefa.concluidaEm === null ? null : exigirInstante(tarefa.concluidaEm),
    criadaEm: exigirInstante(tarefa.criadaEm),
  };
}

export function criarMateria(input: CriarMateriaInput, deps: { id: string }): Materia {
  return {
    id: deps.id,
    nome: exigirTitulo(input.nome),
    cor: input.cor ?? '',
    ordem: input.ordem ?? 0,
    arquivada: false,
    planoRevisao: validarPlanoDaMateria(input.planoRevisao ?? null),
  };
}

export function arquivarMateria(materia: Materia): Materia {
  return { ...materia, arquivada: true };
}

export function desarquivarMateria(materia: Materia): Materia {
  return { ...materia, arquivada: false };
}

/**
 * Exclui a matéria desvinculando suas tarefas (`materiaId: null`), sem
 * apagá-las. Tarefas de outras matérias voltam como estão.
 */
export function excluirMateria(
  materias: Materia[],
  tarefas: Tarefa[],
  materiaId: string,
): { materias: Materia[]; tarefas: Tarefa[] } {
  if (!materias.some((materia) => materia.id === materiaId)) {
    throw new DomainError('materia-nao-encontrada', `Matéria não encontrada: ${materiaId}`);
  }
  return {
    materias: materias.filter((materia) => materia.id !== materiaId),
    tarefas: tarefas.map((tarefa) =>
      tarefa.materiaId === materiaId ? { ...tarefa, materiaId: null } : tarefa,
    ),
  };
}

export function criarTarefa(
  input: CriarTarefaInput,
  deps: { id: string; agora: InstanteISO },
): Tarefa {
  return validarTarefa({
    id: deps.id,
    titulo: input.titulo,
    materiaId: input.materiaId ?? null,
    data: input.data,
    horario: input.horario ?? null,
    prazo: input.prazo ?? null,
    duracaoEstimadaMin: input.duracaoEstimadaMin ?? null,
    prioridade: input.prioridade ?? 'normal',
    notas: input.notas ?? '',
    links: input.links ?? [],
    concluidaEm: null,
    origem: input.origem ?? 'manual',
    serieId: input.serieId ?? null,
    origemTarefaId: input.origemTarefaId ?? null,
    criadaEm: exigirInstante(deps.agora),
  });
}

/**
 * Aplica o patch sobre uma cópia e valida o resultado. `id`, `origem`,
 * `criadaEm`, `serieId`, `origemTarefaId` e `concluidaEm` nunca mudam
 * por edição, mesmo se vierem no patch em tempo de execução.
 */
export function editarTarefa(tarefa: Tarefa, patch: EditarTarefaPatch): Tarefa {
  const { id, origem, criadaEm, serieId, origemTarefaId, concluidaEm } = tarefa;
  const resto = { ...(patch as Partial<Tarefa>) };
  delete resto.id;
  delete resto.origem;
  delete resto.criadaEm;
  delete resto.serieId;
  delete resto.origemTarefaId;
  delete resto.concluidaEm;
  return validarTarefa({
    ...tarefa,
    ...resto,
    id,
    origem,
    criadaEm,
    serieId,
    origemTarefaId,
    concluidaEm,
  });
}

/**
 * Registra a Conclusão. Concluir de novo preserva o instante original:
 * é dele que contam os intervalos de revisão.
 */
export function concluirTarefa(tarefa: Tarefa, agora: InstanteISO): Tarefa {
  if (tarefa.concluidaEm !== null) return { ...tarefa, links: [...tarefa.links] };
  return { ...tarefa, links: [...tarefa.links], concluidaEm: exigirInstante(agora) };
}

export function reabrirTarefa(tarefa: Tarefa): Tarefa {
  return { ...tarefa, links: [...tarefa.links], concluidaEm: null };
}

export function criarSubtarefa(input: CriarSubtarefaInput, deps: { id: string }): Subtarefa {
  return {
    id: deps.id,
    tarefaId: input.tarefaId,
    titulo: exigirTitulo(input.titulo),
    ordem: input.ordem ?? 0,
    concluida: false,
  };
}

/**
 * Marca/desmarca a subtarefa. Subtarefa é entidade própria: concluir
 * todas as subtarefas NÃO conclui a tarefa.
 */
export function alternarSubtarefa(subtarefa: Subtarefa): Subtarefa {
  return { ...subtarefa, concluida: !subtarefa.concluida };
}

function normalizarBusca(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * Busca por título e notas, insensível a caixa e acentos. Inclui
 * concluídas; termo vazio devolve todas.
 */
export function buscarTarefas(tarefas: Tarefa[], termo: string): Tarefa[] {
  const busca = normalizarBusca(termo.trim());
  if (!busca) return [...tarefas];
  return tarefas.filter(
    (tarefa) =>
      normalizarBusca(tarefa.titulo).includes(busca) ||
      normalizarBusca(tarefa.notas).includes(busca),
  );
}

/** Ordem da agenda: data, horário (sem horário por último no dia), título. */
function ordenarAgenda(tarefas: Tarefa[]): Tarefa[] {
  return [...tarefas].sort((a, b) => {
    if (a.data !== b.data) return a.data < b.data ? -1 : 1;
    if (a.horario !== b.horario) {
      if (a.horario === null) return 1;
      if (b.horario === null) return -1;
      return a.horario < b.horario ? -1 : 1;
    }
    return a.titulo.localeCompare(b.titulo, 'pt-BR');
  });
}

function exigirHoje(hoje: DataLocal): DataLocal {
  if (!ehDataLocalValida(hoje)) {
    throw new DomainError('data-invalida', `Data de hoje inválida: ${hoje}`);
  }
  return hoje;
}

/** Tarefas não concluídas planejadas para hoje. */
export function tarefasDeHoje(tarefas: Tarefa[], hoje: DataLocal): Tarefa[] {
  exigirHoje(hoje);
  return ordenarAgenda(
    tarefas.filter((tarefa) => tarefa.concluidaEm === null && tarefa.data === hoje),
  );
}

/**
 * Tarefas não concluídas da semana de segunda a domingo que contém
 * `hoje` (o domingo fecha a semana que começou na segunda anterior).
 */
export function tarefasDaSemana(tarefas: Tarefa[], hoje: DataLocal): Tarefa[] {
  exigirHoje(hoje);
  const desdeSegunda = (diaDaSemana(hoje) + 6) % 7;
  const segunda = somarDias(hoje, -desdeSegunda);
  const domingo = somarDias(segunda, 6);
  return ordenarAgenda(
    tarefas.filter(
      (tarefa) =>
        tarefa.concluidaEm === null && tarefa.data >= segunda && tarefa.data <= domingo,
    ),
  );
}

/** Tarefas não concluídas de uma matéria, ou sem matéria se `null`. */
export function tarefasPorMateria(tarefas: Tarefa[], materiaId: string | null): Tarefa[] {
  return ordenarAgenda(
    tarefas.filter((tarefa) => tarefa.concluidaEm === null && tarefa.materiaId === materiaId),
  );
}

/** Tarefas concluídas, da conclusão mais recente para a mais antiga. */
export function tarefasConcluidas(tarefas: Tarefa[]): Tarefa[] {
  return tarefas
    .filter((tarefa) => tarefa.concluidaEm !== null)
    .sort((a, b) => {
      const conclusaoA = a.concluidaEm as InstanteISO;
      const conclusaoB = b.concluidaEm as InstanteISO;
      if (conclusaoA !== conclusaoB) return conclusaoA > conclusaoB ? -1 : 1;
      return a.titulo.localeCompare(b.titulo, 'pt-BR');
    });
}
