import { describe, expect, it } from 'vitest';
import {
  capacidadeDoDiaMin,
  cargaDoDiaMin,
  listarAtrasadas,
  tarefaAtrasada,
} from '../src/agenda';
import type { Disponibilidade, Tarefa } from '../src/types';

const FUSO = 'America/Sao_Paulo'; // UTC-3

function tarefa(parcial: Partial<Tarefa> = {}): Tarefa {
  return {
    id: 't1',
    titulo: 'Estudar',
    materiaId: null,
    data: '2026-12-10', // quinta-feira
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

describe('tarefaAtrasada sem horário', () => {
  it('só atrasa no dia seguinte, pela virada do dia no fuso', () => {
    const t = tarefa({ data: '2026-12-09' });
    // 02:30 UTC ainda é 23:30 do dia 09 em São Paulo: não atrasou.
    expect(tarefaAtrasada(t, '2026-12-10T02:30:00.000Z', FUSO)).toBe(false);
    // 03:00 UTC é meia-noite do dia 10 em São Paulo: atrasou.
    expect(tarefaAtrasada(t, '2026-12-10T03:00:00.000Z', FUSO)).toBe(true);
  });

  it('tarefa de hoje sem horário não atrasa, mesmo no fim do dia local', () => {
    const t = tarefa({ data: '2026-12-10' });
    expect(tarefaAtrasada(t, '2026-12-11T02:59:00.000Z', FUSO)).toBe(false); // 23:59 local
    expect(tarefaAtrasada(t, '2026-12-11T03:00:00.000Z', FUSO)).toBe(true);
  });

  it('tarefa futura não atrasa', () => {
    expect(tarefaAtrasada(tarefa({ data: '2026-12-11' }), '2026-12-10T15:00:00.000Z', FUSO)).toBe(
      false,
    );
  });
});

describe('tarefaAtrasada com horário', () => {
  it('atrasa quando o instante data+horário no fuso já passou', () => {
    const t = tarefa({ data: '2026-12-10', horario: '19:30' }); // 22:30 UTC
    expect(tarefaAtrasada(t, '2026-12-10T22:29:00.000Z', FUSO)).toBe(false);
    expect(tarefaAtrasada(t, '2026-12-10T22:30:00.000Z', FUSO)).toBe(false); // instante exato
    expect(tarefaAtrasada(t, '2026-12-10T22:31:00.000Z', FUSO)).toBe(true);
  });

  it('perto da meia-noite, o fuso manda e não a data UTC', () => {
    const t = tarefa({ data: '2026-12-09', horario: '23:30' }); // 2026-12-10T02:30Z
    expect(tarefaAtrasada(t, '2026-12-10T02:29:00.000Z', FUSO)).toBe(false);
    expect(tarefaAtrasada(t, '2026-12-10T02:31:00.000Z', FUSO)).toBe(true);
  });

  it('com horário hoje mais cedo já está atrasada no mesmo dia', () => {
    const t = tarefa({ data: '2026-12-10', horario: '08:00' });
    expect(tarefaAtrasada(t, '2026-12-10T15:00:00.000Z', FUSO)).toBe(true); // 12:00 local
  });
});

describe('concluída e listagem', () => {
  it('concluída nunca atrasa, com ou sem horário', () => {
    const concluidaEm = '2026-12-05T12:00:00.000Z';
    expect(
      tarefaAtrasada(tarefa({ data: '2026-12-01', concluidaEm }), '2026-12-10T15:00:00.000Z', FUSO),
    ).toBe(false);
    expect(
      tarefaAtrasada(
        tarefa({ data: '2026-12-01', horario: '08:00', concluidaEm }),
        '2026-12-10T15:00:00.000Z',
        FUSO,
      ),
    ).toBe(false);
  });

  it('listarAtrasadas filtra preservando a ordem', () => {
    const tarefas = [
      tarefa({ id: 'hoje', data: '2026-12-10' }),
      tarefa({ id: 'ontem', data: '2026-12-09' }),
      tarefa({ id: 'cedo', data: '2026-12-10', horario: '08:00' }),
      tarefa({ id: 'feita', data: '2026-12-08', concluidaEm: '2026-12-08T12:00:00.000Z' }),
    ];
    const atrasadas = listarAtrasadas(tarefas, '2026-12-10T15:00:00.000Z', FUSO);
    expect(atrasadas.map((t) => t.id)).toEqual(['ontem', 'cedo']);
  });
});

describe('cargaDoDiaMin', () => {
  it('soma não concluídas do dia; sem estimativa conta 30', () => {
    const tarefas = [
      tarefa({ id: 'a', duracaoEstimadaMin: 45 }),
      tarefa({ id: 'b', duracaoEstimadaMin: null }),
      tarefa({ id: 'c', duracaoEstimadaMin: 60, concluidaEm: '2026-12-10T12:00:00.000Z' }),
      tarefa({ id: 'd', data: '2026-12-11', duracaoEstimadaMin: 90 }),
    ];
    expect(cargaDoDiaMin(tarefas, '2026-12-10')).toBe(75);
    expect(cargaDoDiaMin(tarefas, '2026-12-11')).toBe(90);
    expect(cargaDoDiaMin(tarefas, '2026-12-12')).toBe(0);
  });
});

describe('capacidadeDoDiaMin', () => {
  // 2026-12-10 é quinta (4); 2026-12-11 é sexta (5).
  const disponibilidade: Disponibilidade = {
    janelas: [
      { diaSemana: 4, inicio: '08:00', fim: '10:00' },
      { diaSemana: 4, inicio: '14:00', fim: '15:00' },
    ],
    limiteDiarioMin: 480,
  };

  it('soma as janelas do dia da semana', () => {
    expect(capacidadeDoDiaMin('2026-12-10', disponibilidade)).toBe(180);
  });

  it('o Limite diário é teto da capacidade', () => {
    expect(capacidadeDoDiaMin('2026-12-10', { ...disponibilidade, limiteDiarioMin: 120 })).toBe(
      120,
    );
  });

  it('dia sem janela tem capacidade zero', () => {
    expect(capacidadeDoDiaMin('2026-12-11', disponibilidade)).toBe(0);
  });
});
