import { describe, expect, it } from 'vitest';
import { mesclarGeradas } from '../src/materializacao';
import type { Tarefa } from '../src/types';

function tarefa(parcial: Partial<Tarefa> = {}): Tarefa {
  return {
    id: 'serie1:2026-01-05',
    titulo: 'Revisar álgebra',
    materiaId: 'mat1',
    data: '2026-01-05',
    horario: '19:00',
    prazo: null,
    duracaoEstimadaMin: 60,
    prioridade: 'normal',
    notas: '',
    links: [],
    concluidaEm: null,
    origem: 'ocorrencia',
    serieId: 'serie1',
    origemTarefaId: null,
    criadaEm: '2026-01-01T12:00:00.000Z',
    ...parcial,
  };
}

describe('mesclarGeradas', () => {
  it('regeneração não sobrescreve ocorrência editada', () => {
    const editada = tarefa({ titulo: 'Álgebra — capítulo 3', horario: '20:30', notas: 'foco em matrizes' });
    const regenerada = tarefa();

    const { tarefas, novas } = mesclarGeradas([editada], [regenerada]);

    expect(tarefas).toEqual([editada]);
    expect(tarefas[0]).toBe(editada);
    expect(novas).toEqual([]);
  });

  it('regeneração não sobrescreve revisão concluída nem muda sua data', () => {
    const concluida = tarefa({
      id: 't1:revisao:7',
      origem: 'revisao',
      serieId: null,
      origemTarefaId: 't1',
      data: '2026-01-12',
      concluidaEm: '2026-01-12T22:00:00.000Z',
    });
    // Reabrir + reconcluir a origem gera o mesmo id com data nova.
    const regenerada = tarefa({
      id: 't1:revisao:7',
      origem: 'revisao',
      serieId: null,
      origemTarefaId: 't1',
      data: '2026-02-01',
    });

    const { tarefas, novas } = mesclarGeradas([concluida], [regenerada]);

    expect(tarefas).toEqual([concluida]);
    expect(tarefas[0].data).toBe('2026-01-12');
    expect(novas).toEqual([]);
  });

  it('id excluído (tombstone) nunca ressuscita', () => {
    const regenerada = tarefa();

    const { tarefas, novas } = mesclarGeradas([], [regenerada], ['serie1:2026-01-05']);

    expect(tarefas).toEqual([]);
    expect(novas).toEqual([]);
  });

  it('só ids novos entram e voltam em `novas` como delta', () => {
    const existente = tarefa();
    const excluida = tarefa({ id: 'serie1:2026-01-06', data: '2026-01-06' });
    const novaA = tarefa({ id: 'serie1:2026-01-07', data: '2026-01-07' });
    const novaB = tarefa({ id: 'serie1:2026-01-08', data: '2026-01-08' });

    const { tarefas, novas } = mesclarGeradas(
      [existente],
      [tarefa(), excluida, novaA, novaB],
      new Set(['serie1:2026-01-06']),
    );

    expect(novas).toEqual([novaA, novaB]);
    expect(tarefas).toEqual([existente, novaA, novaB]);
  });

  it('ordem estável: existentes na ordem recebida, novas ao final na ordem gerada', () => {
    const existenteB = tarefa({ id: 'b' });
    const existenteA = tarefa({ id: 'a' });
    const novaZ = tarefa({ id: 'z' });
    const novaY = tarefa({ id: 'y' });

    const { tarefas } = mesclarGeradas([existenteB, existenteA], [novaZ, novaY]);

    expect(tarefas.map((t) => t.id)).toEqual(['b', 'a', 'z', 'y']);
  });

  it('id repetido dentro das geradas entra uma vez só, valendo a primeira', () => {
    const primeira = tarefa({ titulo: 'Primeira' });
    const repetida = tarefa({ titulo: 'Repetida' });

    const { tarefas, novas } = mesclarGeradas([], [primeira, repetida]);

    expect(novas).toEqual([primeira]);
    expect(tarefas).toEqual([primeira]);
  });

  it('sem idsExcluidos, materializa todas as geradas novas', () => {
    const gerada = tarefa();

    const { tarefas, novas } = mesclarGeradas([], [gerada]);

    expect(tarefas).toEqual([gerada]);
    expect(novas).toEqual([gerada]);
  });

  it('não muta as listas de entrada', () => {
    const existentes = [tarefa()];
    const geradas = [tarefa({ id: 'serie1:2026-01-06', data: '2026-01-06' })];
    const idsExcluidos = ['serie1:2026-01-09'];

    const resultado = mesclarGeradas(existentes, geradas, idsExcluidos);

    expect(existentes).toHaveLength(1);
    expect(geradas).toHaveLength(1);
    expect(idsExcluidos).toEqual(['serie1:2026-01-09']);
    expect(resultado.tarefas).not.toBe(existentes);
    expect(resultado.novas).not.toBe(geradas);
  });
});
