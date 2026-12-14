import { describe, expect, it } from 'vitest';
import {
  cancelarRevisoesFuturas,
  criarReforco,
  gerarRevisoes,
  resolverPlanoRevisao,
  validarPlanoRevisao,
} from '../src/revisoes';
import { DomainError } from '../src/errors';
import type { Configuracoes, Materia, PlanoRevisao, Tarefa } from '../src/types';
import { DISPONIBILIDADE_PADRAO, POMODORO_PADRAO, REVISAO_PADRAO } from '../src/types';

const FUSO = 'America/Sao_Paulo';
const AGORA = '2026-01-31T01:00:00.000Z';

function tarefa(parcial: Partial<Tarefa> = {}): Tarefa {
  return {
    id: 't1',
    titulo: 'Funções quadráticas',
    materiaId: 'mat1',
    data: '2026-01-20',
    horario: '19:00',
    prazo: null,
    duracaoEstimadaMin: 60,
    prioridade: 'alta',
    notas: '',
    links: [],
    concluidaEm: null,
    origem: 'manual',
    serieId: null,
    origemTarefaId: null,
    criadaEm: '2026-01-19T12:00:00.000Z',
    ...parcial,
  };
}

function codigoDoErro(fn: () => unknown): string {
  try {
    fn();
  } catch (erro) {
    if (erro instanceof DomainError) return erro.code;
    throw erro;
  }
  throw new Error('esperava DomainError');
}

function materia(planoRevisao: PlanoRevisao | null): Materia {
  return { id: 'mat1', nome: 'Matemática', cor: '#f00', ordem: 0, arquivada: false, planoRevisao };
}

function configuracoes(revisaoPadrao: PlanoRevisao | null): Configuracoes {
  return {
    fusoHorario: FUSO,
    disponibilidade: DISPONIBILIDADE_PADRAO,
    pomodoro: POMODORO_PADRAO,
    revisaoPadrao,
    tema: 'claro',
    presetCor: 'padrao',
  };
}

describe('resolverPlanoRevisao (opt-in)', () => {
  it('plano da matéria vence o padrão do estudante', () => {
    const daMateria = { intervalosDias: [2, 9], duracaoMin: 20 };
    expect(resolverPlanoRevisao(materia(daMateria), configuracoes(REVISAO_PADRAO))).toEqual(
      daMateria,
    );
  });

  it('sem plano na matéria usa o padrão; sem nenhum, null', () => {
    expect(resolverPlanoRevisao(materia(null), configuracoes(REVISAO_PADRAO))).toEqual(
      REVISAO_PADRAO,
    );
    expect(resolverPlanoRevisao(null, configuracoes(REVISAO_PADRAO))).toEqual(REVISAO_PADRAO);
    expect(resolverPlanoRevisao(materia(null), configuracoes(null))).toBeNull();
    expect(resolverPlanoRevisao(null, configuracoes(null))).toBeNull();
  });

  it('devolve cópia: mutar o resultado não afeta matéria nem configurações', () => {
    const daMateria = { intervalosDias: [2], duracaoMin: 20 };
    const resolvido = resolverPlanoRevisao(materia(daMateria), configuracoes(null));
    resolvido?.intervalosDias.push(99);
    expect(daMateria.intervalosDias).toEqual([2]);
  });
});

describe('validarPlanoRevisao', () => {
  it('aceita plano válido', () => {
    expect(() => validarPlanoRevisao(REVISAO_PADRAO)).not.toThrow();
    expect(() => validarPlanoRevisao({ intervalosDias: [3], duracaoMin: 1 })).not.toThrow();
  });

  it('recusa intervalos vazios, não inteiros, zero, negativos e duplicados', () => {
    for (const intervalosDias of [[], [0], [-1], [1.5], [7, 7], [Number.NaN]]) {
      expect(() => validarPlanoRevisao({ intervalosDias, duracaoMin: 15 })).toThrowError(
        expect.objectContaining({ code: 'intervalo-invalido' }),
      );
    }
  });

  it('recusa duração zero, negativa ou fracionária', () => {
    for (const duracaoMin of [0, -15, 7.5, Number.NaN]) {
      expect(() => validarPlanoRevisao({ intervalosDias: [1], duracaoMin })).toThrowError(
        expect.objectContaining({ code: 'duracao-invalida' }),
      );
    }
  });
});

describe('gerarRevisoes', () => {
  // Planejada para 20/01, concluída de verdade em 30/01 às 22:00 locais
  // (31/01 01:00 UTC): intervalos contam de 30/01, cruzando o mês.
  const origem = tarefa({ concluidaEm: AGORA });

  it('gera a partir da conclusão real, não da data planejada, cruzando mês', () => {
    const revisoes = gerarRevisoes(origem, REVISAO_PADRAO, { fusoHorario: FUSO, agora: AGORA });
    expect(revisoes.map((r) => r.data)).toEqual([
      '2026-01-31',
      '2026-02-06',
      '2026-02-14',
      '2026-03-01',
    ]);
  });

  it('campos da Revisão: vínculo, matéria, duração, título e id determinístico', () => {
    const [primeira] = gerarRevisoes(origem, { intervalosDias: [7], duracaoMin: 25 }, {
      fusoHorario: FUSO,
      agora: AGORA,
    });
    expect(primeira).toMatchObject({
      id: 't1:revisao:7',
      titulo: 'Revisão: Funções quadráticas',
      materiaId: 'mat1',
      horario: null,
      prazo: null,
      duracaoEstimadaMin: 25,
      prioridade: 'alta',
      concluidaEm: null,
      origem: 'revisao',
      serieId: null,
      origemTarefaId: 't1',
      criadaEm: AGORA,
    });
  });

  it('intervalos fora de ordem saem ordenados por data', () => {
    const revisoes = gerarRevisoes(origem, { intervalosDias: [30, 1, 7], duracaoMin: 15 }, {
      fusoHorario: FUSO,
      agora: AGORA,
    });
    expect(revisoes.map((r) => r.id)).toEqual(['t1:revisao:1', 't1:revisao:7', 't1:revisao:30']);
  });

  it('sem plano não gera nada (opt-in)', () => {
    expect(gerarRevisoes(origem, null, { fusoHorario: FUSO, agora: AGORA })).toEqual([]);
    const plano = resolverPlanoRevisao(materia(null), configuracoes(null));
    expect(gerarRevisoes(origem, plano, { fusoHorario: FUSO, agora: AGORA })).toEqual([]);
  });

  it('regenerar produz os mesmos ids, sem duplicar ao mesclar', () => {
    const a = gerarRevisoes(origem, REVISAO_PADRAO, { fusoHorario: FUSO, agora: AGORA });
    const b = gerarRevisoes(origem, REVISAO_PADRAO, {
      fusoHorario: FUSO,
      agora: '2026-02-01T12:00:00.000Z',
    });
    expect(b.map((r) => r.id)).toEqual(a.map((r) => r.id));
    const mescladas = new Map([...a, ...b].map((r) => [r.id, r]));
    expect(mescladas.size).toBe(a.length);
  });

  it('origem não concluída é recusada', () => {
    expect(() =>
      gerarRevisoes(tarefa(), REVISAO_PADRAO, { fusoHorario: FUSO, agora: AGORA }),
    ).toThrowError(expect.objectContaining({ code: 'transicao-invalida' }));
  });

  it('plano inválido é recusado na geração', () => {
    expect(() =>
      gerarRevisoes(origem, { intervalosDias: [7, 7], duracaoMin: 15 }, {
        fusoHorario: FUSO,
        agora: AGORA,
      }),
    ).toThrowError(expect.objectContaining({ code: 'intervalo-invalido' }));
  });
});

describe('criarReforco', () => {
  it('reforço cai amanhã, com duração do plano, sem tocar na sequência', () => {
    const origem = tarefa({ concluidaEm: AGORA });
    const sequencia = gerarRevisoes(origem, REVISAO_PADRAO, { fusoHorario: FUSO, agora: AGORA });
    const reforco = criarReforco(origem, '2026-01-31', { intervalosDias: [1, 7], duracaoMin: 20 }, {
      id: 'ref1',
      agora: AGORA,
    });
    expect(reforco).toMatchObject({
      id: 'ref1',
      titulo: 'Reforço: Funções quadráticas',
      data: '2026-02-01',
      duracaoEstimadaMin: 20,
      origem: 'reforco',
      origemTarefaId: 't1',
      materiaId: 'mat1',
      concluidaEm: null,
    });
    expect(sequencia.map((r) => r.data)).toEqual([
      '2026-01-31',
      '2026-02-06',
      '2026-02-14',
      '2026-03-01',
    ]);
  });

  it('sem plano usa 15 min', () => {
    const reforco = criarReforco(tarefa({ concluidaEm: AGORA }), '2026-12-31', null, {
      id: 'ref2',
      agora: AGORA,
    });
    expect(reforco.data).toBe('2027-01-01');
    expect(reforco.duracaoEstimadaMin).toBe(15);
  });

  it('a partir de uma Revisão, vincula à tarefa original sem empilhar prefixo', () => {
    const revisao = tarefa({
      id: 't1:revisao:7',
      titulo: 'Revisão: Funções quadráticas',
      origem: 'revisao',
      origemTarefaId: 't1',
      concluidaEm: AGORA,
    });
    const reforco = criarReforco(revisao, '2026-02-06', null, { id: 'ref3', agora: AGORA });
    expect(reforco.titulo).toBe('Reforço: Funções quadráticas');
    expect(reforco.origemTarefaId).toBe('t1');
  });

  it('origem não concluída e agora inválido são recusados', () => {
    expect(
      codigoDoErro(() => criarReforco(tarefa(), '2026-12-31', null, { id: 'ref4', agora: AGORA })),
    ).toBe('transicao-invalida');
    expect(
      codigoDoErro(() =>
        criarReforco(tarefa({ concluidaEm: AGORA }), '2026-12-31', null, {
          id: 'ref5',
          agora: 'lixo',
        }),
      ),
    ).toBe('instante-invalido');
  });

  it('criadaEm com offset é gravada em ISO UTC (reforço e revisões)', () => {
    const origem = tarefa({ concluidaEm: AGORA });
    const reforco = criarReforco(origem, '2026-01-31', null, {
      id: 'ref6',
      agora: '2026-01-30T22:00:00-03:00',
    });
    expect(reforco.criadaEm).toBe('2026-01-31T01:00:00.000Z');
    const revisoes = gerarRevisoes(origem, REVISAO_PADRAO, {
      fusoHorario: FUSO,
      agora: '2026-01-30T22:00:00-03:00',
    });
    expect(revisoes.every((r) => r.criadaEm === '2026-01-31T01:00:00.000Z')).toBe(true);
    expect(
      codigoDoErro(() =>
        gerarRevisoes(origem, REVISAO_PADRAO, { fusoHorario: FUSO, agora: 'lixo' }),
      ),
    ).toBe('instante-invalido');
  });
});

describe('cancelarRevisoesFuturas', () => {
  const hoje = '2026-02-10';
  const lista: Tarefa[] = [
    tarefa(), // a própria origem
    tarefa({ id: 'r-passada', origem: 'revisao', origemTarefaId: 't1', data: '2026-02-09' }),
    tarefa({ id: 'r-hoje', origem: 'revisao', origemTarefaId: 't1', data: hoje }),
    tarefa({ id: 'r-futura', origem: 'revisao', origemTarefaId: 't1', data: '2026-02-20' }),
    tarefa({ id: 'ref-futuro', origem: 'reforco', origemTarefaId: 't1', data: '2026-02-11' }),
    tarefa({
      id: 'r-concluida',
      origem: 'revisao',
      origemTarefaId: 't1',
      data: '2026-02-20',
      concluidaEm: '2026-02-20T22:00:00.000Z',
    }),
    tarefa({ id: 'r-outra', origem: 'revisao', origemTarefaId: 't2', data: '2026-02-20' }),
    tarefa({ id: 'manual-futura', data: '2026-02-20' }),
  ];

  it('cancela futuras não concluídas da origem, preservando histórico e o resto', () => {
    const { tarefas, canceladasIds } = cancelarRevisoesFuturas(lista, 't1', hoje);
    expect(canceladasIds).toEqual(['r-hoje', 'r-futura', 'ref-futuro']);
    expect(tarefas.map((t) => t.id)).toEqual([
      't1',
      'r-passada',
      'r-concluida',
      'r-outra',
      'manual-futura',
    ]);
  });

  it('não muta a lista recebida', () => {
    cancelarRevisoesFuturas(lista, 't1', hoje);
    expect(lista).toHaveLength(8);
  });

  it('recusa hoje inválido', () => {
    expect(() => cancelarRevisoesFuturas(lista, 't1', '2026-02-30')).toThrowError(
      expect.objectContaining({ code: 'data-invalida' }),
    );
  });
});
