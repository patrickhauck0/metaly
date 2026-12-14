import { describe, expect, it } from 'vitest';
import {
  avancarFase,
  confirmarProximoFoco,
  corrigirTempoSessaoEstudo,
  encerrarSessaoFoco,
  iniciarSessaoFoco,
  pausarSessaoFoco,
  resumoHoras,
  retomarSessaoFoco,
  tempoRestanteMs,
} from '../src/pomodoro';
import { DomainError } from '../src/errors';
import { ID_SESSAO_FOCO, POMODORO_PADRAO } from '../src/types';
import type { ConfigPomodoro, SessaoEstudo, SessaoFoco, Tarefa } from '../src/types';

const T0 = '2026-12-10T22:00:00.000Z'; // 19:00 em America/Sao_Paulo

function depoisMin(instante: string, minutos: number): string {
  return new Date(new Date(instante).getTime() + minutos * 60_000).toISOString();
}

function iniciar(
  config: ConfigPomodoro = POMODORO_PADRAO,
  sessaoExistente: SessaoFoco | null = null,
): SessaoFoco {
  return iniciarSessaoFoco({
    tarefaId: 'tarefa-1',
    agora: T0,
    config,
    sessaoExistente,
  });
}

/** Roda um ciclo foco→pausa (automática) e devolve a sessão na pausa. */
function completarFoco(sessao: SessaoFoco): SessaoFoco {
  return avancarFase(sessao, sessao.fimPrevistoEm).sessao;
}

describe('iniciar', () => {
  it('começa em foco rodando com fim previsto = agora + focoMin', () => {
    const sessao = iniciar();
    expect(sessao.fase).toBe('foco');
    expect(sessao.status).toBe('rodando');
    expect(sessao.inicioFaseEm).toBe(T0);
    expect(sessao.fimPrevistoEm).toBe(depoisMin(T0, 25));
    expect(sessao.ciclosCompletos).toBe(0);
    expect(tempoRestanteMs(sessao, depoisMin(T0, 10))).toBe(15 * 60_000);
  });

  it('sempre usa o id singleton, sem id injetado', () => {
    expect(ID_SESSAO_FOCO).toBe('sessao-foco');
    expect(iniciar().id).toBe(ID_SESSAO_FOCO);
    // Dois aparelhos offline iniciando ao mesmo tempo escrevem na
    // mesma entidade sincronizável, nunca em duas.
    expect(iniciar().id).toBe(iniciar().id);
  });

  it('recusa segunda sessão ativa (rodando, pausada ou aguardando)', () => {
    const ativa = iniciar();
    for (const existente of [
      ativa,
      pausarSessaoFoco(ativa, depoisMin(T0, 5)),
      { ...ativa, status: 'aguardando' as const },
    ]) {
      expect(() => iniciar(POMODORO_PADRAO, existente)).toThrowError(
        expect.objectContaining({ code: 'sessao-foco-ativa' }),
      );
    }
  });

  it('sessão encerrada não bloqueia uma nova', () => {
    const encerrada = encerrarSessaoFoco(iniciar(), depoisMin(T0, 5)).sessao;
    expect(iniciar(POMODORO_PADRAO, encerrada).status).toBe('rodando');
  });

  it('rejeita config inválida', () => {
    expect(() => iniciar({ ...POMODORO_PADRAO, focoMin: 0 })).toThrowError(
      expect.objectContaining({ code: 'duracao-invalida' }),
    );
    expect(() => iniciar({ ...POMODORO_PADRAO, ciclosAtePausaLonga: 0 })).toThrowError(
      expect.objectContaining({ code: 'intervalo-invalido' }),
    );
  });
});

describe('ciclo completo', () => {
  it('foco → pausa automática → aguardando → confirmação → foco', () => {
    const config = { ...POMODORO_PADRAO, pausaAutomatica: true };
    const foco = iniciar(config);

    const fimFoco = avancarFase(foco, depoisMin(T0, 25));
    expect(fimFoco.sessao.fase).toBe('pausa-curta');
    expect(fimFoco.sessao.status).toBe('rodando');
    expect(fimFoco.sessao.ciclosCompletos).toBe(1);
    expect(fimFoco.sessao.fimPrevistoEm).toBe(depoisMin(T0, 30));
    expect(fimFoco.sessaoEstudo).toEqual({
      id: `${ID_SESSAO_FOCO}:${T0}`,
      tarefaId: 'tarefa-1',
      inicioEm: T0,
      fimEm: depoisMin(T0, 25),
      duracaoLiquidaMin: 25,
      origem: 'pomodoro',
    });

    // Pausa termina: próximo foco nunca é automático.
    const fimPausa = avancarFase(fimFoco.sessao, depoisMin(T0, 30));
    expect(fimPausa.sessao.fase).toBe('foco');
    expect(fimPausa.sessao.status).toBe('aguardando');
    expect(fimPausa.sessaoEstudo).toBeNull();
    expect(tempoRestanteMs(fimPausa.sessao, depoisMin(T0, 40))).toBe(25 * 60_000);

    const novoFoco = confirmarProximoFoco(fimPausa.sessao, depoisMin(T0, 40));
    expect(novoFoco.fase).toBe('foco');
    expect(novoFoco.status).toBe('rodando');
    expect(novoFoco.inicioFaseEm).toBe(depoisMin(T0, 40));
    expect(novoFoco.fimPrevistoEm).toBe(depoisMin(T0, 65));
    expect(novoFoco.ciclosCompletos).toBe(1);
  });

  it('sem pausa automática, a pausa espera confirmação', () => {
    const fimFoco = avancarFase(iniciar(), depoisMin(T0, 25));
    expect(fimFoco.sessao.fase).toBe('pausa-curta');
    expect(fimFoco.sessao.status).toBe('aguardando');

    const pausa = confirmarProximoFoco(fimFoco.sessao, depoisMin(T0, 28));
    expect(pausa.fase).toBe('pausa-curta');
    expect(pausa.status).toBe('rodando');
    expect(pausa.fimPrevistoEm).toBe(depoisMin(T0, 33));
  });

  it('pausa longa no 4º ciclo, curta nos demais', () => {
    const config = { ...POMODORO_PADRAO, pausaAutomatica: true };
    let sessao = iniciar(config);
    const fases: string[] = [];
    for (let ciclo = 1; ciclo <= 4; ciclo++) {
      sessao = completarFoco(sessao);
      fases.push(sessao.fase);
      const aguardando = avancarFase(sessao, sessao.fimPrevistoEm).sessao;
      sessao = confirmarProximoFoco(aguardando, aguardando.inicioFaseEm);
    }
    expect(fases).toEqual(['pausa-curta', 'pausa-curta', 'pausa-curta', 'pausa-longa']);
    expect(sessao.ciclosCompletos).toBe(4);
  });

  it('avançar antes do fim previsto é transição inválida', () => {
    expect(() =>
      avancarFase(iniciar(), depoisMin(T0, 24)),
    ).toThrowError(expect.objectContaining({ code: 'transicao-invalida' }));
  });

  it('pausa automática conta do fim do foco, mesmo percebida tarde', () => {
    const config = { ...POMODORO_PADRAO, pausaAutomatica: true };
    // App reaberto 3 min depois do fim do foco: restam 2 min de pausa.
    const { sessao } = avancarFase(iniciar(config), depoisMin(T0, 28));
    expect(sessao.inicioFaseEm).toBe(depoisMin(T0, 25));
    expect(tempoRestanteMs(sessao, depoisMin(T0, 28))).toBe(2 * 60_000);
  });
});

describe('id determinístico da sessão de estudo', () => {
  it('avançar duas vezes do mesmo estado gera o mesmo id (dedup no sync)', () => {
    const foco = iniciar();
    const a = avancarFase(foco, depoisMin(T0, 25)).sessaoEstudo;
    const b = avancarFase(foco, depoisMin(T0, 26)).sessaoEstudo;
    expect(a?.id).toBe(`${ID_SESSAO_FOCO}:${T0}`);
    expect(b?.id).toBe(a?.id);
  });

  it('encerrar duas vezes do mesmo estado gera o mesmo id', () => {
    const foco = iniciar();
    const a = encerrarSessaoFoco(foco, depoisMin(T0, 10)).sessaoEstudo;
    const b = encerrarSessaoFoco(foco, depoisMin(T0, 10)).sessaoEstudo;
    expect(a?.id).toBe(`${ID_SESSAO_FOCO}:${T0}`);
    expect(b?.id).toBe(a?.id);
  });

  it('ciclos diferentes geram ids diferentes', () => {
    const config = { ...POMODORO_PADRAO, pausaAutomatica: true };
    const primeiro = avancarFase(iniciar(config), depoisMin(T0, 25));
    const aguardando = avancarFase(primeiro.sessao, depoisMin(T0, 30)).sessao;
    const segundoFoco = confirmarProximoFoco(aguardando, depoisMin(T0, 40));
    const segundo = avancarFase(segundoFoco, depoisMin(T0, 65)).sessaoEstudo;
    expect(segundo?.id).toBe(`${ID_SESSAO_FOCO}:${depoisMin(T0, 40)}`);
    expect(segundo?.id).not.toBe(primeiro.sessaoEstudo?.id);
  });
});

describe('pausar e retomar', () => {
  it('preserva o restante e recalcula o fim, sem perder tempo', () => {
    const pausada = pausarSessaoFoco(iniciar(), depoisMin(T0, 10));
    expect(pausada.status).toBe('pausada');
    expect(pausada.restanteMs).toBe(15 * 60_000);
    // Tempo não anda enquanto pausada.
    expect(tempoRestanteMs(pausada, depoisMin(T0, 90))).toBe(15 * 60_000);

    const retomada = retomarSessaoFoco(pausada, depoisMin(T0, 90));
    expect(retomada.status).toBe('rodando');
    expect(retomada.restanteMs).toBeNull();
    expect(retomada.fimPrevistoEm).toBe(depoisMin(T0, 105));

    // Tempo líquido do foco concluído exclui a pausa de 80 min.
    const { sessaoEstudo } = avancarFase(retomada, depoisMin(T0, 105));
    expect(sessaoEstudo?.duracaoLiquidaMin).toBe(25);
    expect(sessaoEstudo?.inicioEm).toBe(T0);
    expect(sessaoEstudo?.fimEm).toBe(depoisMin(T0, 105));
  });

  it('transições inválidas lançam DomainError', () => {
    const sessao = iniciar();
    const pausada = pausarSessaoFoco(sessao, depoisMin(T0, 5));
    expect(() => pausarSessaoFoco(pausada, depoisMin(T0, 6))).toThrowError(DomainError);
    expect(() => retomarSessaoFoco(sessao, depoisMin(T0, 6))).toThrowError(
      expect.objectContaining({ code: 'transicao-invalida' }),
    );
    expect(() => confirmarProximoFoco(sessao, depoisMin(T0, 6))).toThrowError(
      expect.objectContaining({ code: 'transicao-invalida' }),
    );
  });

  it('tempo restante nunca é negativo', () => {
    expect(tempoRestanteMs(iniciar(), depoisMin(T0, 60))).toBe(0);
  });
});

describe('encerrar', () => {
  it('no meio do foco gera sessão de estudo com o tempo parcial', () => {
    const { sessao, sessaoEstudo } = encerrarSessaoFoco(iniciar(), depoisMin(T0, 10));
    expect(sessao.status).toBe('encerrada');
    expect(sessaoEstudo?.duracaoLiquidaMin).toBe(10);
    expect(sessaoEstudo?.fimEm).toBe(depoisMin(T0, 10));
    expect(tempoRestanteMs(sessao, depoisMin(T0, 10))).toBe(0);
  });

  it('pausada no foco gera só o tempo antes da pausa', () => {
    const pausada = pausarSessaoFoco(iniciar(), depoisMin(T0, 10));
    const { sessaoEstudo } = encerrarSessaoFoco(pausada, depoisMin(T0, 90));
    expect(sessaoEstudo?.duracaoLiquidaMin).toBe(10);
    expect(sessaoEstudo?.fimEm).toBe(depoisMin(T0, 10));
  });

  it('na pausa não gera sessão de estudo', () => {
    const config = { ...POMODORO_PADRAO, pausaAutomatica: true };
    const pausa = completarFoco(iniciar(config));
    const { sessao, sessaoEstudo } = encerrarSessaoFoco(pausa, depoisMin(T0, 27));
    expect(sessao.status).toBe('encerrada');
    expect(sessaoEstudo).toBeNull();
  });

  it('encerrar sessão já encerrada é transição inválida', () => {
    const encerrada = encerrarSessaoFoco(iniciar(), depoisMin(T0, 5)).sessao;
    expect(() =>
      encerrarSessaoFoco(encerrada, depoisMin(T0, 6)),
    ).toThrowError(expect.objectContaining({ code: 'transicao-invalida' }));
  });

  // Terminar o Pomodoro nunca conclui a tarefa: as funções deste módulo
  // nem recebem a Tarefa, só o tarefaId para vincular o tempo registrado.
  it('não conclui a tarefa — só registra o tempo vinculado a ela', () => {
    const tarefa: Tarefa = {
      id: 'tarefa-1',
      titulo: 'Matemática',
      materiaId: 'materia-1',
      data: '2026-12-10',
      horario: null,
      prazo: null,
      duracaoEstimadaMin: 25,
      prioridade: 'normal',
      notas: '',
      links: [],
      concluidaEm: null,
      origem: 'manual',
      serieId: null,
      origemTarefaId: null,
      criadaEm: T0,
    };
    const { sessaoEstudo } = avancarFase(iniciar(), depoisMin(T0, 25));
    expect(sessaoEstudo?.tarefaId).toBe(tarefa.id);
    expect(tarefa.concluidaEm).toBeNull();
  });
});

describe('correção manual e resumo', () => {
  const estudo: SessaoEstudo = {
    id: 'estudo-1',
    tarefaId: 'tarefa-1',
    inicioEm: T0,
    fimEm: depoisMin(T0, 25),
    duracaoLiquidaMin: 25,
    origem: 'pomodoro',
  };

  it('correção ajusta a mesma sessão, mantendo o id', () => {
    const corrigida = corrigirTempoSessaoEstudo(estudo, 40);
    expect(corrigida.id).toBe('estudo-1');
    expect(corrigida.duracaoLiquidaMin).toBe(40);
    expect(estudo.duracaoLiquidaMin).toBe(25); // original intacta
    expect(() => corrigirTempoSessaoEstudo(estudo, 0)).toThrowError(
      expect.objectContaining({ code: 'duracao-invalida' }),
    );
    expect(() => corrigirTempoSessaoEstudo(estudo, -5)).toThrowError(DomainError);
  });

  it('resumo por dia local e matéria, cruzando a meia-noite no fuso', () => {
    const tarefas: Tarefa[] = [
      {
        id: 'tarefa-1',
        titulo: 'Matemática',
        materiaId: 'materia-1',
        data: '2026-12-10',
        horario: null,
        prazo: null,
        duracaoEstimadaMin: null,
        prioridade: 'normal',
        notas: '',
        links: [],
        concluidaEm: null,
        origem: 'manual',
        serieId: null,
        origemTarefaId: null,
        criadaEm: T0,
      },
      {
        id: 'tarefa-2',
        titulo: 'Sem matéria',
        materiaId: null,
        data: '2026-12-10',
        horario: null,
        prazo: null,
        duracaoEstimadaMin: null,
        prioridade: 'normal',
        notas: '',
        links: [],
        concluidaEm: null,
        origem: 'manual',
        serieId: null,
        origemTarefaId: null,
        criadaEm: T0,
      },
    ];
    const sessoes: SessaoEstudo[] = [
      estudo, // 10/12 19:00 em SP, matéria-1, 25 min
      {
        // Começa 10/12 23:50 em SP e cruza a meia-noite: dia do início.
        id: 'estudo-2',
        tarefaId: 'tarefa-1',
        inicioEm: '2026-12-11T02:50:00.000Z',
        fimEm: '2026-12-11T03:15:00.000Z',
        duracaoLiquidaMin: 25,
        origem: 'pomodoro',
      },
      {
        // 11/12 01:00 em SP, tarefa sem matéria → chave null.
        id: 'estudo-3',
        tarefaId: 'tarefa-2',
        inicioEm: '2026-12-11T04:00:00.000Z',
        fimEm: '2026-12-11T04:30:00.000Z',
        duracaoLiquidaMin: 30,
        origem: 'manual',
      },
      {
        // Sem tarefa → chave null; 11/12 em SP.
        id: 'estudo-4',
        tarefaId: null,
        inicioEm: '2026-12-11T15:00:00.000Z',
        fimEm: '2026-12-11T15:20:00.000Z',
        duracaoLiquidaMin: 20,
        origem: 'manual',
      },
    ];

    const resumo = resumoHoras(sessoes, tarefas, 'America/Sao_Paulo');
    expect(resumo.porDia.get('2026-12-10')).toBe(50);
    expect(resumo.porDia.get('2026-12-11')).toBe(50);
    expect(resumo.porMateria.get('materia-1')).toBe(50);
    expect(resumo.porMateria.get(null)).toBe(50);
  });
});
