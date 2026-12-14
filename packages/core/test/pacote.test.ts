import { describe, expect, it } from 'vitest';
import * as core from '@estudos/core';

// Prova de consumo via workspace: importa pelo nome do pacote
// (@estudos/core), não por caminho relativo, e confere um símbolo
// representativo de cada módulo do núcleo.
describe('@estudos/core (consumo via workspace)', () => {
  it('expõe as constantes padrão de types', () => {
    expect(core.POMODORO_PADRAO.focoMin).toBe(25);
    expect(core.REVISAO_PADRAO.intervalosDias).toEqual([1, 7, 15, 30]);
    expect(core.DURACAO_PADRAO_REDISTRIBUICAO_MIN).toBe(30);
    expect(core.DISPONIBILIDADE_PADRAO.limiteDiarioMin).toBeGreaterThan(0);
  });

  it('expõe um símbolo representativo de cada módulo', () => {
    const simbolos = [
      core.DomainError, // errors
      core.somarDias, // dates
      core.criarTarefa, // tarefas
      core.gerarOcorrencias, // recorrencia
      core.tarefaAtrasada, // agenda
      core.previaRedistribuicao, // redistribuicao
      core.gerarRevisoes, // revisoes
      core.iniciarSessaoFoco, // pomodoro
      core.mesclarGeradas, // materializacao
    ];
    for (const simbolo of simbolos) {
      expect(typeof simbolo).toBe('function');
    }
  });

  it('funciona de verdade pelo nome do pacote, não só resolve', () => {
    expect(core.somarDias('2026-01-31', 1)).toBe('2026-02-01');
    expect(core.mesclarGeradas([], [])).toEqual({ tarefas: [], novas: [] });
  });
});
