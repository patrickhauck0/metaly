import { diaDaSemana, ehDataLocalValida, ehHorarioLocalValido, somarDias } from './dates';
import { DomainError } from './errors';
import type { DataLocal, InstanteISO, SerieRecorrente, Tarefa } from './types';

/**
 * Série recorrente e Ocorrências (ADR 0002): cada Ocorrência é uma
 * Tarefa independente — concluir, atrasar, editar ou excluir uma não
 * bloqueia nem altera as demais. A Série é só a regra que gera
 * Ocorrências e o modelo herdado por elas.
 *
 * Todas as funções são puras e imutáveis: nada do que entra é mutado,
 * e listas/objetos retornados são cópias (inclusive `links`).
 */

/** Modelo herdado pelas Ocorrências de uma Série. */
export type ModeloSerie = SerieRecorrente['modelo'];

function copiarModelo(modelo: ModeloSerie): ModeloSerie {
  return { ...modelo, links: [...modelo.links] };
}

function copiarSerie(serie: SerieRecorrente): SerieRecorrente {
  return { ...serie, diasSemana: [...serie.diasSemana], modelo: copiarModelo(serie.modelo) };
}

/**
 * Valida uma Série recorrente, lançando `DomainError` na primeira
 * violação: título do modelo obrigatório, `inicio` válido, `fim`
 * válido e não anterior ao `inicio`, e `diasSemana` obrigatório e
 * válido (0–6, sem duplicados) apenas para `frequencia: 'dias-semana'`
 * — nas demais frequências o campo é ignorado.
 */
export function validarSerie(serie: SerieRecorrente): void {
  if (!serie.modelo.titulo.trim()) {
    throw new DomainError('titulo-obrigatorio', 'O modelo da série precisa de título.');
  }
  if (!ehDataLocalValida(serie.inicio)) {
    throw new DomainError('data-invalida', `Início da série inválido: ${serie.inicio}`);
  }
  if (serie.fim !== null) {
    if (!ehDataLocalValida(serie.fim)) {
      throw new DomainError('data-invalida', `Fim da série inválido: ${serie.fim}`);
    }
    if (serie.fim < serie.inicio) {
      throw new DomainError('intervalo-invalido', 'O fim da série é anterior ao início.');
    }
  }
  if (serie.frequencia === 'dias-semana') {
    const dias = serie.diasSemana;
    const validos =
      dias.length > 0 &&
      dias.every((dia) => Number.isInteger(dia) && dia >= 0 && dia <= 6) &&
      new Set(dias).size === dias.length;
    if (!validos) {
      throw new DomainError(
        'intervalo-invalido',
        'diasSemana deve listar dias de 0 (domingo) a 6 (sábado), sem duplicados.',
      );
    }
  } else if (serie.frequencia !== 'diaria' && serie.frequencia !== 'semanal') {
    throw new DomainError('intervalo-invalido', `Frequência inválida: ${serie.frequencia}`);
  }
  if (serie.modelo.horario !== null && !ehHorarioLocalValido(serie.modelo.horario)) {
    throw new DomainError('horario-invalido', `Horário do modelo inválido: ${serie.modelo.horario}`);
  }
  const duracao = serie.modelo.duracaoEstimadaMin;
  if (duracao !== null && (!Number.isFinite(duracao) || duracao <= 0)) {
    throw new DomainError('duracao-invalida', `Duração estimada inválida: ${duracao}`);
  }
}

function ocorreEm(serie: SerieRecorrente, data: DataLocal): boolean {
  switch (serie.frequencia) {
    case 'diaria':
      return true;
    case 'semanal':
      return diaDaSemana(data) === diaDaSemana(serie.inicio);
    case 'dias-semana':
      return serie.diasSemana.includes(diaDaSemana(data));
  }
}

/**
 * Gera as Ocorrências da Série na janela `[de, ate]`, respeitando
 * também `inicio`/`fim` da Série. O `id` é determinístico
 * (`${serie.id}:${data}`): gerar de novo a mesma janela produz os
 * mesmos ids, sem duplicar. Campos do modelo são herdados;
 * `concluidaEm` nasce `null`, `prazo` nasce `null` e `criadaEm` é o
 * relógio injetado (`agora`).
 *
 * Uma Série encerrada antes de começar (`fim` anterior ao `inicio`,
 * resultado de `excluirSerieEFuturas` desde o começo) gera lista
 * vazia em vez de erro: gerar é consulta, não criação.
 */
export function gerarOcorrencias(
  serie: SerieRecorrente,
  de: DataLocal,
  ate: DataLocal,
  opcoes: { agora: InstanteISO },
): Tarefa[] {
  if (!ehDataLocalValida(de) || !ehDataLocalValida(ate)) {
    throw new DomainError('data-invalida', `Janela inválida: ${de} até ${ate}`);
  }
  if (de > ate) {
    throw new DomainError('intervalo-invalido', 'A janela começa depois de terminar.');
  }
  const agora = new Date(opcoes.agora);
  if (Number.isNaN(agora.getTime())) {
    throw new DomainError('instante-invalido', `Instante inválido: ${opcoes.agora}`);
  }
  if (serie.fim !== null && ehDataLocalValida(serie.fim) && ehDataLocalValida(serie.inicio) && serie.fim < serie.inicio) {
    return [];
  }
  validarSerie(serie);

  const primeira = de > serie.inicio ? de : serie.inicio;
  const ultima = serie.fim !== null && serie.fim < ate ? serie.fim : ate;

  const ocorrencias: Tarefa[] = [];
  for (let data = primeira; data <= ultima; data = somarDias(data, 1)) {
    if (!ocorreEm(serie, data)) continue;
    ocorrencias.push({
      id: `${serie.id}:${data}`,
      titulo: serie.modelo.titulo,
      materiaId: serie.modelo.materiaId,
      data,
      horario: serie.modelo.horario,
      prazo: null,
      duracaoEstimadaMin: serie.modelo.duracaoEstimadaMin,
      prioridade: serie.modelo.prioridade,
      notas: serie.modelo.notas,
      links: [...serie.modelo.links],
      concluidaEm: null,
      origem: 'ocorrencia',
      serieId: serie.id,
      origemTarefaId: null,
      criadaEm: agora.toISOString(),
    });
  }
  return ocorrencias;
}

/**
 * Edita o modelo da Série e as Ocorrências futuras a partir da alvo
 * (inclusive): só as não concluídas desta Série com `data` maior ou
 * igual à da alvo recebem o `patchModelo`. Passadas e concluídas
 * ficam intactas — histórico não se reescreve. Alvo concluída é
 * `transicao-invalida`; alvo inexistente ou de outra Série é
 * `tarefa-nao-encontrada`.
 */
export function editarOcorrenciaEFuturas(
  serie: SerieRecorrente,
  ocorrencias: Tarefa[],
  ocorrenciaId: string,
  patchModelo: Partial<ModeloSerie>,
): { serie: SerieRecorrente; ocorrencias: Tarefa[] } {
  const alvo = ocorrencias.find((o) => o.id === ocorrenciaId && o.serieId === serie.id);
  if (!alvo) {
    throw new DomainError('tarefa-nao-encontrada', `Ocorrência não encontrada: ${ocorrenciaId}`);
  }
  if (alvo.concluidaEm !== null) {
    throw new DomainError('transicao-invalida', 'Ocorrência concluída não pode ser editada.');
  }

  const novaSerie: SerieRecorrente = {
    ...copiarSerie(serie),
    modelo: copiarModelo({ ...serie.modelo, ...patchModelo }),
  };
  validarSerie(novaSerie);

  const novasOcorrencias = ocorrencias.map((ocorrencia) => {
    const editavel =
      ocorrencia.serieId === serie.id &&
      ocorrencia.concluidaEm === null &&
      ocorrencia.data >= alvo.data;
    if (!editavel) return ocorrencia;
    return {
      ...ocorrencia,
      titulo: novaSerie.modelo.titulo,
      materiaId: novaSerie.modelo.materiaId,
      horario: novaSerie.modelo.horario,
      duracaoEstimadaMin: novaSerie.modelo.duracaoEstimadaMin,
      prioridade: novaSerie.modelo.prioridade,
      notas: novaSerie.modelo.notas,
      links: [...novaSerie.modelo.links],
    };
  });

  return { serie: novaSerie, ocorrencias: novasOcorrencias };
}

/**
 * Exclui uma única Ocorrência. A Série e as demais Ocorrências ficam
 * intactas — excluir um dia não exclui a rotina. Id inexistente é
 * `tarefa-nao-encontrada`.
 */
export function excluirOcorrencia(ocorrencias: Tarefa[], ocorrenciaId: string): Tarefa[] {
  if (!ocorrencias.some((o) => o.id === ocorrenciaId)) {
    throw new DomainError('tarefa-nao-encontrada', `Ocorrência não encontrada: ${ocorrenciaId}`);
  }
  return ocorrencias.filter((o) => o.id !== ocorrenciaId);
}

/**
 * Encerra a Série a partir de `aPartirDe`: remove as Ocorrências não
 * concluídas desta Série com `data >= aPartirDe` e ajusta o `fim`
 * para o dia anterior a `aPartirDe` (sem nunca estender um `fim` já
 * anterior). Passadas e concluídas são mantidas.
 *
 * Se `aPartirDe` é o começo da Série (ou antes dele), o `fim` vira
 * `inicio - 1`: a Série fica encerrada antes de começar, sem gerar
 * Ocorrência alguma. Esse estado não passa em `validarSerie` — é o
 * registro de uma Série encerrada, não uma Série editável.
 */
export function excluirSerieEFuturas(
  serie: SerieRecorrente,
  ocorrencias: Tarefa[],
  aPartirDe: DataLocal,
): { serie: SerieRecorrente; ocorrencias: Tarefa[] } {
  if (!ehDataLocalValida(aPartirDe)) {
    throw new DomainError('data-invalida', `Data inválida: ${aPartirDe}`);
  }
  validarSerie(serie);

  const vespera = somarDias(aPartirDe, -1);
  const vesperaDoInicio = somarDias(serie.inicio, -1);
  let novoFim = vespera < vesperaDoInicio ? vesperaDoInicio : vespera;
  if (serie.fim !== null && serie.fim < novoFim) {
    novoFim = serie.fim;
  }

  return {
    serie: { ...copiarSerie(serie), fim: novoFim },
    ocorrencias: ocorrencias.filter(
      (o) => !(o.serieId === serie.id && o.concluidaEm === null && o.data >= aPartirDe),
    ),
  };
}
