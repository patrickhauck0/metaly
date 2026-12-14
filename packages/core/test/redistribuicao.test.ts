import { describe, expect, it } from 'vitest';
import { aplicarPrevia, previaMoverParaHoje, previaRedistribuicao } from '../src/redistribuicao';
import type { Disponibilidade, Tarefa } from '../src/types';

const HOJE = '2026-12-10'; // quinta-feira

function clone<T>(valor: T): T {
  return JSON.parse(JSON.stringify(valor)) as T;
}

function tarefa(parcial: Partial<Tarefa> = {}): Tarefa {
  return {
    id: 't1',
    titulo: 'Estudar',
    materiaId: null,
    data: '2026-12-08',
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
    criadaEm: '2026-12-01T12:00:00.000Z',
    ...parcial,
  };
}

/** Todos os dias com janela ampla; quem manda é o limite diário. */
function disponibilidade(limiteDiarioMin: number): Disponibilidade {
  return {
    janelas: [0, 1, 2, 3, 4, 5, 6].map((diaSemana) => ({
      diaSemana,
      inicio: '06:00',
      fim: '23:00',
    })),
    limiteDiarioMin,
  };
}

describe('previaMoverParaHoje', () => {
  it('move todas para hoje na prévia e calcula a sobrecarga', () => {
    const atrasadas = [
      tarefa({ id: 'a', duracaoEstimadaMin: 45 }),
      tarefa({ id: 'b', data: '2026-12-09', duracaoEstimadaMin: null }), // conta 30
    ];
    const existentes = [tarefa({ id: 'hoje', data: HOJE, duracaoEstimadaMin: 30 })];
    const previa = previaMoverParaHoje(atrasadas, HOJE, disponibilidade(60), existentes);
    expect(previa.alocacoes).toEqual([
      { tarefaId: 'a', de: '2026-12-08', para: HOJE },
      { tarefaId: 'b', de: '2026-12-09', para: HOJE },
    ]);
    // 30 existentes + 45 + 30 = 105 contra capacidade 60.
    expect(previa.sobrecargaMin).toBe(45);
  });

  it('sobrecarga zero quando cabe; não bloqueia nem muta', () => {
    const atrasadas = [tarefa({ id: 'a', duracaoEstimadaMin: 30 })];
    const antes = clone(atrasadas);
    const previa = previaMoverParaHoje(atrasadas, HOJE, disponibilidade(60), []);
    expect(previa.sobrecargaMin).toBe(0);
    expect(atrasadas).toEqual(antes);
  });
});

describe('previaRedistribuicao', () => {
  it('respeita limite diário e carga já existente', () => {
    // Capacidade 60/dia; hoje já tem 30, restam 30.
    const existentes = [tarefa({ id: 'hoje', data: HOJE, duracaoEstimadaMin: 30 })];
    const atrasadas = [
      tarefa({ id: 'a', duracaoEstimadaMin: 30 }),
      tarefa({ id: 'b', duracaoEstimadaMin: 60 }),
      tarefa({ id: 'c', duracaoEstimadaMin: null }), // conta 30
    ];
    const previa = previaRedistribuicao({
      atrasadas,
      hoje: HOJE,
      disponibilidade: disponibilidade(60),
      tarefasExistentes: existentes,
    });
    expect(previa.naoCouberam).toEqual([]);
    expect(previa.alocacoes).toEqual([
      { tarefaId: 'a', de: '2026-12-08', para: '2026-12-10' },
      { tarefaId: 'b', de: '2026-12-08', para: '2026-12-11' },
      { tarefaId: 'c', de: '2026-12-08', para: '2026-12-12' },
    ]);
  });

  it('respeita dias sem janela de disponibilidade', () => {
    // Só quinta (hoje) e sábado têm janela; sexta fica de fora.
    const disp: Disponibilidade = {
      janelas: [
        { diaSemana: 4, inicio: '08:00', fim: '09:00' },
        { diaSemana: 6, inicio: '08:00', fim: '09:00' },
      ],
      limiteDiarioMin: 480,
    };
    const atrasadas = [
      tarefa({ id: 'a', duracaoEstimadaMin: 60 }),
      tarefa({ id: 'b', duracaoEstimadaMin: 60 }),
    ];
    const previa = previaRedistribuicao({
      atrasadas,
      hoje: HOJE,
      disponibilidade: disp,
      tarefasExistentes: [],
    });
    expect(previa.alocacoes.map((a) => a.para)).toEqual(['2026-12-10', '2026-12-12']);
  });

  it('ordena por prazo, depois prioridade, depois data original', () => {
    // Capacidade de 30/dia: uma tarefa por dia, a ordem vira a fila.
    const atrasadas = [
      tarefa({ id: 'sem-prazo-alta', prioridade: 'alta', duracaoEstimadaMin: 30 }),
      tarefa({ id: 'prazo-longe-alta', prazo: '2026-12-20', prioridade: 'alta', duracaoEstimadaMin: 30 }),
      tarefa({ id: 'prazo-perto-baixa', prazo: '2026-12-12', prioridade: 'baixa', duracaoEstimadaMin: 30 }),
      tarefa({ id: 'prazo-perto-alta-nova', data: '2026-12-09', prazo: '2026-12-12', prioridade: 'alta', duracaoEstimadaMin: 30 }),
      tarefa({ id: 'prazo-perto-alta-velha', data: '2026-12-07', prazo: '2026-12-12', prioridade: 'alta', duracaoEstimadaMin: 30 }),
    ];
    const previa = previaRedistribuicao({
      atrasadas,
      hoje: HOJE,
      disponibilidade: disponibilidade(30),
      tarefasExistentes: [],
    });
    expect(previa.alocacoes.map((a) => [a.tarefaId, a.para])).toEqual([
      ['prazo-perto-alta-velha', '2026-12-10'],
      ['prazo-perto-alta-nova', '2026-12-11'],
      ['prazo-perto-baixa', '2026-12-12'],
      ['prazo-longe-alta', '2026-12-13'],
      ['sem-prazo-alta', '2026-12-14'],
    ]);
  });

  it('informa quem não coube no horizonte, sem forçar acima da capacidade', () => {
    // 30 min/dia por 7 dias = 7 vagas; a 8ª fica de fora.
    const atrasadas = Array.from({ length: 8 }, (_, i) =>
      tarefa({ id: `t${i}`, duracaoEstimadaMin: 30 }),
    );
    const previa = previaRedistribuicao({
      atrasadas,
      hoje: HOJE,
      disponibilidade: disponibilidade(30),
      tarefasExistentes: [],
    });
    expect(previa.alocacoes).toHaveLength(7);
    expect(previa.alocacoes.at(-1)?.para).toBe('2026-12-16'); // hoje+6
    expect(previa.naoCouberam).toEqual(['t7']);
  });

  it('tarefa maior que a capacidade de qualquer dia não cabe', () => {
    const previa = previaRedistribuicao({
      atrasadas: [tarefa({ id: 'grande', duracaoEstimadaMin: 90 })],
      hoje: HOJE,
      disponibilidade: disponibilidade(60),
      tarefasExistentes: [],
    });
    expect(previa.alocacoes).toEqual([]);
    expect(previa.naoCouberam).toEqual(['grande']);
  });

  it('prévia não muta atrasadas nem existentes (ADR 0003)', () => {
    const atrasadas = [tarefa({ id: 'a', horario: '19:30', duracaoEstimadaMin: 30 })];
    const existentes = [tarefa({ id: 'hoje', data: HOJE, duracaoEstimadaMin: 30 })];
    const antes = clone({ atrasadas, existentes });
    previaRedistribuicao({
      atrasadas,
      hoje: HOJE,
      disponibilidade: disponibilidade(60),
      tarefasExistentes: existentes,
    });
    expect({ atrasadas, existentes }).toEqual(antes);
  });
});

describe('aplicarPrevia', () => {
  it('só muda a data ao aplicar, preservando horário e o resto', () => {
    const tarefas = [
      tarefa({ id: 'a', horario: '19:30', notas: 'cap. 3' }),
      tarefa({ id: 'b', data: HOJE }),
    ];
    const previa = previaRedistribuicao({
      atrasadas: [tarefas[0]],
      hoje: HOJE,
      disponibilidade: disponibilidade(60),
      tarefasExistentes: [],
    });
    // Antes da confirmação, nada mudou.
    expect(tarefas[0].data).toBe('2026-12-08');

    const aplicadas = aplicarPrevia(tarefas, previa.alocacoes);
    expect(aplicadas[0]).toEqual({ ...tarefas[0], data: HOJE });
    expect(aplicadas[0].horario).toBe('19:30');
    expect(aplicadas[1]).toBe(tarefas[1]); // sem alocação, intacta
    expect(tarefas[0].data).toBe('2026-12-08'); // original não mutada
  });
});
