import { describe, expect, it } from 'vitest';
import { DomainError } from '../src/errors';
import {
  alternarSubtarefa,
  arquivarMateria,
  buscarTarefas,
  concluirTarefa,
  criarMateria,
  criarSubtarefa,
  criarTarefa,
  desarquivarMateria,
  editarTarefa,
  excluirMateria,
  reabrirTarefa,
  tarefasConcluidas,
  tarefasDaSemana,
  tarefasDeHoje,
  tarefasPorMateria,
} from '../src/tarefas';
import type { Tarefa } from '../src/types';

const AGORA = '2026-12-10T15:00:00.000Z';

function tarefa(parcial: Partial<Tarefa> & { id: string }): Tarefa {
  return {
    titulo: `Tarefa ${parcial.id}`,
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
    criadaEm: AGORA,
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

describe('matérias', () => {
  it('cria com defaults e nome sem bordas', () => {
    const materia = criarMateria({ nome: '  Matemática  ' }, { id: 'm1' });
    expect(materia).toEqual({
      id: 'm1',
      nome: 'Matemática',
      cor: '',
      ordem: 0,
      arquivada: false,
      planoRevisao: null,
    });
  });

  it('rejeita nome vazio e plano de revisão inválido', () => {
    expect(codigoDoErro(() => criarMateria({ nome: '   ' }, { id: 'm1' }))).toBe(
      'titulo-obrigatorio',
    );
    expect(
      codigoDoErro(() =>
        criarMateria(
          { nome: 'Matemática', planoRevisao: { intervalosDias: [0], duracaoMin: 15 } },
          { id: 'm1' },
        ),
      ),
    ).toBe('intervalo-invalido');
    // Mesma regra de validarPlanoRevisao: duplicado e fracionário também
    // são recusados já na criação, não só na geração das revisões.
    expect(
      codigoDoErro(() =>
        criarMateria(
          { nome: 'Matemática', planoRevisao: { intervalosDias: [7, 7], duracaoMin: 15 } },
          { id: 'm1' },
        ),
      ),
    ).toBe('intervalo-invalido');
    expect(
      codigoDoErro(() =>
        criarMateria(
          { nome: 'Matemática', planoRevisao: { intervalosDias: [1.5], duracaoMin: 15 } },
          { id: 'm1' },
        ),
      ),
    ).toBe('intervalo-invalido');
    expect(
      codigoDoErro(() =>
        criarMateria(
          { nome: 'Matemática', planoRevisao: { intervalosDias: [7], duracaoMin: 12.5 } },
          { id: 'm1' },
        ),
      ),
    ).toBe('duracao-invalida');
  });

  it('arquiva e desarquiva sem mutar a original', () => {
    const materia = criarMateria({ nome: 'Matemática' }, { id: 'm1' });
    const arquivada = arquivarMateria(materia);
    expect(arquivada.arquivada).toBe(true);
    expect(materia.arquivada).toBe(false);
    expect(desarquivarMateria(arquivada).arquivada).toBe(false);
  });

  it('excluir matéria desvincula as tarefas sem apagá-las', () => {
    const materias = [
      criarMateria({ nome: 'Matemática' }, { id: 'm1' }),
      criarMateria({ nome: 'Português' }, { id: 'm2' }),
    ];
    const tarefas = [
      tarefa({ id: 't1', materiaId: 'm1' }),
      tarefa({ id: 't2', materiaId: 'm2' }),
      tarefa({ id: 't3' }),
    ];
    const resultado = excluirMateria(materias, tarefas, 'm1');
    expect(resultado.materias.map((m) => m.id)).toEqual(['m2']);
    expect(resultado.tarefas).toHaveLength(3);
    expect(resultado.tarefas[0].materiaId).toBeNull();
    expect(resultado.tarefas[1].materiaId).toBe('m2');
    // Entradas intactas.
    expect(materias).toHaveLength(2);
    expect(tarefas[0].materiaId).toBe('m1');
  });

  it('excluir matéria inexistente é erro de domínio', () => {
    expect(codigoDoErro(() => excluirMateria([], [], 'm-x'))).toBe('materia-nao-encontrada');
  });
});

describe('criar tarefa', () => {
  it('aplica defaults e título sem bordas', () => {
    const criada = criarTarefa(
      { titulo: '  Revisar frações ', data: '2026-12-10' },
      { id: 't1', agora: AGORA },
    );
    expect(criada).toEqual({
      id: 't1',
      titulo: 'Revisar frações',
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
      criadaEm: AGORA,
    });
  });

  it('aceita horário, prazo separado da data e duração', () => {
    const criada = criarTarefa(
      {
        titulo: 'Prova simulada',
        data: '2026-12-10',
        horario: '19:30',
        prazo: '2026-12-20',
        duracaoEstimadaMin: 50,
        prioridade: 'alta',
      },
      { id: 't1', agora: AGORA },
    );
    expect(criada.horario).toBe('19:30');
    expect(criada.prazo).toBe('2026-12-20');
    expect(criada.duracaoEstimadaMin).toBe(50);
    expect(criada.prioridade).toBe('alta');
  });

  it('valida título, data, horário, prazo e duração', () => {
    const base = { titulo: 'Estudar', data: '2026-12-10' };
    const deps = { id: 't1', agora: AGORA };
    expect(codigoDoErro(() => criarTarefa({ ...base, titulo: '  ' }, deps))).toBe(
      'titulo-obrigatorio',
    );
    expect(codigoDoErro(() => criarTarefa({ ...base, data: '2026-02-30' }, deps))).toBe(
      'data-invalida',
    );
    expect(codigoDoErro(() => criarTarefa({ ...base, horario: '24:00' }, deps))).toBe(
      'horario-invalido',
    );
    expect(codigoDoErro(() => criarTarefa({ ...base, prazo: '20/12/2026' }, deps))).toBe(
      'data-invalida',
    );
    expect(codigoDoErro(() => criarTarefa({ ...base, duracaoEstimadaMin: 0 }, deps))).toBe(
      'duracao-invalida',
    );
    expect(codigoDoErro(() => criarTarefa({ ...base, duracaoEstimadaMin: -10 }, deps))).toBe(
      'duracao-invalida',
    );
  });

  it('valida a combinação origem × vínculos', () => {
    const base = { titulo: 'Estudar', data: '2026-12-10' };
    const deps = { id: 't1', agora: AGORA };
    // Combinações válidas.
    expect(criarTarefa(base, deps).origem).toBe('manual');
    expect(criarTarefa({ ...base, origem: 'ocorrencia', serieId: 's1' }, deps).serieId).toBe('s1');
    expect(
      criarTarefa({ ...base, origem: 'revisao', origemTarefaId: 't0' }, deps).origemTarefaId,
    ).toBe('t0');
    expect(
      criarTarefa({ ...base, origem: 'reforco', origemTarefaId: 't0' }, deps).origem,
    ).toBe('reforco');
    // Inválidas: vínculo sobrando ou faltando para a origem.
    const invalidas = [
      { ...base, serieId: 's1' },
      { ...base, origemTarefaId: 't0' },
      { ...base, origem: 'ocorrencia' as const },
      { ...base, origem: 'ocorrencia' as const, serieId: 's1', origemTarefaId: 't0' },
      { ...base, origem: 'revisao' as const },
      { ...base, origem: 'reforco' as const, origemTarefaId: 't0', serieId: 's1' },
      { ...base, origem: 'ocorrencia' as const, serieId: '  ' },
    ];
    for (const input of invalidas) {
      expect(codigoDoErro(() => criarTarefa(input, deps))).toBe('transicao-invalida');
    }
  });

  it('normaliza instante com offset para ISO UTC ao criar', () => {
    const criada = criarTarefa(
      { titulo: 'Estudar', data: '2026-12-10' },
      { id: 't1', agora: '2026-12-10T12:00:00-03:00' },
    );
    expect(criada.criadaEm).toBe('2026-12-10T15:00:00.000Z');
  });

  it('não compartilha o array de links com a entrada', () => {
    const links = ['https://exemplo.test/aula'];
    const criada = criarTarefa(
      { titulo: 'Estudar', data: '2026-12-10', links },
      { id: 't1', agora: AGORA },
    );
    links.push('https://exemplo.test/outra');
    expect(criada.links).toEqual(['https://exemplo.test/aula']);
  });
});

describe('editar, concluir e reabrir', () => {
  it('edita sem mutar a original e valida o resultado', () => {
    const original = tarefa({ id: 't1', titulo: 'Estudar', links: ['a'] });
    const editada = editarTarefa(original, { titulo: '  Estudar mais ', horario: '08:00' });
    expect(editada.titulo).toBe('Estudar mais');
    expect(editada.horario).toBe('08:00');
    expect(original.titulo).toBe('Estudar');
    expect(original.horario).toBeNull();
    expect(editada.links).not.toBe(original.links);
    expect(codigoDoErro(() => editarTarefa(original, { data: '2026-13-01' }))).toBe(
      'data-invalida',
    );
    expect(codigoDoErro(() => editarTarefa(original, { titulo: '' }))).toBe('titulo-obrigatorio');
  });

  it('patch não troca id, origem, criadaEm, vínculos nem conclusão', () => {
    const original = tarefa({ id: 't1' });
    const editada = editarTarefa(original, {
      // Forçando em tempo de execução o que o tipo já proíbe.
      id: 'outro',
      origem: 'revisao',
      criadaEm: '2020-01-01T00:00:00.000Z',
      serieId: 's1',
      origemTarefaId: 't0',
      concluidaEm: AGORA,
    } as never);
    expect(editada.id).toBe('t1');
    expect(editada.origem).toBe('manual');
    expect(editada.criadaEm).toBe(AGORA);
    expect(editada.serieId).toBeNull();
    expect(editada.origemTarefaId).toBeNull();
    expect(editada.concluidaEm).toBeNull();
    // E o caminho inverso: ocorrência concluída não perde vínculo nem
    // conclusão por edição.
    const ocorrencia = tarefa({
      id: 's1:2026-12-10',
      origem: 'ocorrencia',
      serieId: 's1',
      concluidaEm: AGORA,
    });
    const editada2 = editarTarefa(ocorrencia, {
      titulo: 'Novo título',
      serieId: null,
      origemTarefaId: 't0',
      concluidaEm: null,
    } as never);
    expect(editada2.titulo).toBe('Novo título');
    expect(editada2.serieId).toBe('s1');
    expect(editada2.origemTarefaId).toBeNull();
    expect(editada2.concluidaEm).toBe(AGORA);
  });

  it('conclui, preserva a primeira conclusão e reabre', () => {
    const original = tarefa({ id: 't1' });
    const concluida = concluirTarefa(original, AGORA);
    expect(concluida.concluidaEm).toBe(AGORA);
    expect(original.concluidaEm).toBeNull();
    const deNovo = concluirTarefa(concluida, '2026-12-11T15:00:00.000Z');
    expect(deNovo.concluidaEm).toBe(AGORA);
    expect(reabrirTarefa(concluida).concluidaEm).toBeNull();
  });

  it('concluir com offset grava concluidaEm em ISO UTC', () => {
    const concluida = concluirTarefa(tarefa({ id: 't1' }), '2026-12-10T12:00:00-03:00');
    expect(concluida.concluidaEm).toBe('2026-12-10T15:00:00.000Z');
  });
});

describe('subtarefas', () => {
  it('cria e alterna sem mutar', () => {
    const subtarefa = criarSubtarefa({ tarefaId: 't1', titulo: '  Ler capítulo 1 ' }, { id: 's1' });
    expect(subtarefa).toEqual({
      id: 's1',
      tarefaId: 't1',
      titulo: 'Ler capítulo 1',
      ordem: 0,
      concluida: false,
    });
    const marcada = alternarSubtarefa(subtarefa);
    expect(marcada.concluida).toBe(true);
    expect(subtarefa.concluida).toBe(false);
    expect(alternarSubtarefa(marcada).concluida).toBe(false);
    expect(codigoDoErro(() => criarSubtarefa({ tarefaId: 't1', titulo: '' }, { id: 's2' }))).toBe(
      'titulo-obrigatorio',
    );
  });

  it('concluir todas as subtarefas NÃO conclui a tarefa', () => {
    const mae = tarefa({ id: 't1' });
    const subtarefas = ['s1', 's2'].map((id) =>
      alternarSubtarefa(criarSubtarefa({ tarefaId: mae.id, titulo: id }, { id })),
    );
    expect(subtarefas.every((s) => s.concluida)).toBe(true);
    expect(mae.concluidaEm).toBeNull();
  });
});

describe('busca', () => {
  const tarefas = [
    tarefa({ id: 't1', titulo: 'Revisão de Matemática', notas: 'frações e porcentagem' }),
    tarefa({ id: 't2', titulo: 'Ler capítulo', notas: 'anotações do livro' }),
    tarefa({ id: 't3', titulo: 'Treino', concluidaEm: AGORA }),
  ];

  it('acha por título e notas, sem caixa nem acento', () => {
    expect(buscarTarefas(tarefas, 'matematica').map((t) => t.id)).toEqual(['t1']);
    expect(buscarTarefas(tarefas, 'FRAÇÕES').map((t) => t.id)).toEqual(['t1']);
    expect(buscarTarefas(tarefas, 'anotacoes').map((t) => t.id)).toEqual(['t2']);
    expect(buscarTarefas(tarefas, 'inexistente')).toEqual([]);
  });

  it('inclui concluídas e termo vazio devolve todas', () => {
    expect(buscarTarefas(tarefas, 'treino').map((t) => t.id)).toEqual(['t3']);
    expect(buscarTarefas(tarefas, '  ')).toHaveLength(3);
  });
});

describe('visões', () => {
  // 2026-12-10 é quinta; semana segunda–domingo: 2026-12-07 a 2026-12-13.
  const tarefas = [
    tarefa({ id: 'seg', data: '2026-12-07' }),
    tarefa({ id: 'hoje-flexivel', data: '2026-12-10' }),
    tarefa({ id: 'hoje-cedo', data: '2026-12-10', horario: '08:00' }),
    tarefa({ id: 'hoje-tarde', data: '2026-12-10', horario: '19:30' }),
    tarefa({ id: 'dom', data: '2026-12-13' }),
    tarefa({ id: 'semana-que-vem', data: '2026-12-14' }),
    tarefa({ id: 'semana-passada', data: '2026-12-06' }),
    tarefa({ id: 'feita-hoje', data: '2026-12-10', concluidaEm: '2026-12-10T12:00:00.000Z' }),
    tarefa({ id: 'feita-antes', data: '2026-12-08', concluidaEm: '2026-12-09T12:00:00.000Z' }),
    tarefa({ id: 'mat', data: '2026-12-11', materiaId: 'm1' }),
    tarefa({ id: 'mat-feita', data: '2026-12-11', materiaId: 'm1', concluidaEm: AGORA }),
  ];

  it('hoje: só não concluídas do dia, horário antes de flexível', () => {
    expect(tarefasDeHoje(tarefas, '2026-12-10').map((t) => t.id)).toEqual([
      'hoje-cedo',
      'hoje-tarde',
      'hoje-flexivel',
    ]);
  });

  it('semana: segunda a domingo contendo hoje, sem concluídas', () => {
    expect(tarefasDaSemana(tarefas, '2026-12-10').map((t) => t.id)).toEqual([
      'seg',
      'hoje-cedo',
      'hoje-tarde',
      'hoje-flexivel',
      'mat',
      'dom',
    ]);
    // Domingo pertence à semana que começou na segunda anterior.
    expect(tarefasDaSemana(tarefas, '2026-12-13').map((t) => t.id)).toContain('seg');
    // Segunda seguinte já é outra semana.
    expect(tarefasDaSemana(tarefas, '2026-12-14').map((t) => t.id)).toEqual(['semana-que-vem']);
  });

  it('por matéria e sem matéria, sem concluídas', () => {
    expect(tarefasPorMateria(tarefas, 'm1').map((t) => t.id)).toEqual(['mat']);
    expect(tarefasPorMateria(tarefas, null).map((t) => t.id)).not.toContain('mat');
    expect(tarefasPorMateria(tarefas, 'm-inexistente')).toEqual([]);
  });

  it('concluídas ordenadas da mais recente para a mais antiga', () => {
    expect(tarefasConcluidas(tarefas).map((t) => t.id)).toEqual([
      'mat-feita',
      'feita-hoje',
      'feita-antes',
    ]);
  });

  it('visões não mutam a lista de entrada', () => {
    const copia = [...tarefas];
    tarefasDaSemana(tarefas, '2026-12-10');
    tarefasConcluidas(tarefas);
    expect(tarefas).toEqual(copia);
  });
});
