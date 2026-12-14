import { describe, expect, it } from 'vitest';
import { DomainError } from '../src/errors';
import {
  editarOcorrenciaEFuturas,
  excluirOcorrencia,
  excluirSerieEFuturas,
  gerarOcorrencias,
  validarSerie,
} from '../src/recorrencia';
import type { SerieRecorrente, Tarefa } from '../src/types';

const AGORA = '2026-12-10T12:00:00.000Z';

function serie(parcial: Partial<SerieRecorrente> = {}): SerieRecorrente {
  return {
    id: 'serie-1',
    frequencia: 'diaria',
    diasSemana: [],
    inicio: '2026-12-30', // quarta-feira
    fim: null,
    modelo: {
      titulo: 'Revisar matemática',
      materiaId: 'mat-1',
      horario: '19:30',
      duracaoEstimadaMin: 45,
      prioridade: 'alta',
      notas: 'Capítulo 4',
      links: ['https://exemplo.test/mat'],
    },
    ...parcial,
  };
}

function codigoDe(fn: () => unknown): string {
  try {
    fn();
  } catch (erro) {
    if (erro instanceof DomainError) return erro.code;
    throw erro;
  }
  throw new Error('esperava DomainError');
}

describe('validarSerie', () => {
  it('aceita série válida nas três frequências', () => {
    expect(() => validarSerie(serie())).not.toThrow();
    expect(() => validarSerie(serie({ frequencia: 'semanal' }))).not.toThrow();
    expect(() =>
      validarSerie(serie({ frequencia: 'dias-semana', diasSemana: [1, 3, 5] })),
    ).not.toThrow();
  });

  it('exige título do modelo', () => {
    const s = serie();
    s.modelo = { ...s.modelo, titulo: '   ' };
    expect(codigoDe(() => validarSerie(s))).toBe('titulo-obrigatorio');
  });

  it('exige inicio válido e fim válido não anterior ao inicio', () => {
    expect(codigoDe(() => validarSerie(serie({ inicio: '2026-02-30' })))).toBe('data-invalida');
    expect(codigoDe(() => validarSerie(serie({ fim: '30/12/2026' })))).toBe('data-invalida');
    expect(codigoDe(() => validarSerie(serie({ fim: '2026-12-29' })))).toBe('intervalo-invalido');
    expect(() => validarSerie(serie({ fim: '2026-12-30' }))).not.toThrow();
  });

  it('exige diasSemana válido só para dias-semana', () => {
    const base = { frequencia: 'dias-semana' as const };
    expect(codigoDe(() => validarSerie(serie({ ...base, diasSemana: [] })))).toBe(
      'intervalo-invalido',
    );
    expect(codigoDe(() => validarSerie(serie({ ...base, diasSemana: [1, 7] })))).toBe(
      'intervalo-invalido',
    );
    expect(codigoDe(() => validarSerie(serie({ ...base, diasSemana: [-1] })))).toBe(
      'intervalo-invalido',
    );
    expect(codigoDe(() => validarSerie(serie({ ...base, diasSemana: [1.5] })))).toBe(
      'intervalo-invalido',
    );
    expect(codigoDe(() => validarSerie(serie({ ...base, diasSemana: [2, 2] })))).toBe(
      'intervalo-invalido',
    );
    // Nas demais frequências o campo é ignorado.
    expect(() => validarSerie(serie({ frequencia: 'diaria', diasSemana: [] }))).not.toThrow();
  });
});

describe('gerarOcorrencias', () => {
  it('diária gera todo dia cruzando o mês e o ano', () => {
    const ocorrencias = gerarOcorrencias(serie(), '2026-12-30', '2027-01-02', { agora: AGORA });
    expect(ocorrencias.map((o) => o.data)).toEqual([
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ]);
  });

  it('semanal gera no mesmo dia da semana do inicio, cruzando o mês', () => {
    // inicio 2026-12-30 é quarta; quartas seguintes: 2027-01-06, 2027-01-13.
    const ocorrencias = gerarOcorrencias(serie({ frequencia: 'semanal' }), '2026-12-28', '2027-01-13', {
      agora: AGORA,
    });
    expect(ocorrencias.map((o) => o.data)).toEqual(['2026-12-30', '2027-01-06', '2027-01-13']);
  });

  it('dias-semana gera só nos dias listados, cruzando o mês', () => {
    // Segunda (1) e sexta (5): 2026-12-28 seg, 2027-01-01 sex, 2027-01-04 seg.
    const s = serie({ frequencia: 'dias-semana', diasSemana: [1, 5], inicio: '2026-12-28' });
    const ocorrencias = gerarOcorrencias(s, '2026-12-28', '2027-01-05', { agora: AGORA });
    expect(ocorrencias.map((o) => o.data)).toEqual(['2026-12-28', '2027-01-01', '2027-01-04']);
  });

  it('respeita janela parcial dentro da série', () => {
    const ocorrencias = gerarOcorrencias(serie(), '2027-01-01', '2027-01-02', { agora: AGORA });
    expect(ocorrencias.map((o) => o.data)).toEqual(['2027-01-01', '2027-01-02']);
  });

  it('não gera antes do inicio nem depois do fim da série', () => {
    const s = serie({ fim: '2027-01-01' });
    const ocorrencias = gerarOcorrencias(s, '2026-12-01', '2027-02-01', { agora: AGORA });
    expect(ocorrencias.map((o) => o.data)).toEqual(['2026-12-30', '2026-12-31', '2027-01-01']);
  });

  it('herda o modelo e nasce não concluída, com origem e serieId', () => {
    const [ocorrencia] = gerarOcorrencias(serie(), '2026-12-30', '2026-12-30', { agora: AGORA });
    expect(ocorrencia).toMatchObject({
      id: 'serie-1:2026-12-30',
      titulo: 'Revisar matemática',
      materiaId: 'mat-1',
      data: '2026-12-30',
      horario: '19:30',
      prazo: null,
      duracaoEstimadaMin: 45,
      prioridade: 'alta',
      notas: 'Capítulo 4',
      links: ['https://exemplo.test/mat'],
      concluidaEm: null,
      origem: 'ocorrencia',
      serieId: 'serie-1',
      origemTarefaId: null,
      criadaEm: AGORA,
    });
  });

  it('id determinístico: regenerar não duplica', () => {
    const a = gerarOcorrencias(serie(), '2026-12-30', '2027-01-02', { agora: AGORA });
    const b = gerarOcorrencias(serie(), '2026-12-30', '2027-01-02', { agora: AGORA });
    expect(b.map((o) => o.id)).toEqual(a.map((o) => o.id));
    expect(new Set([...a, ...b].map((o) => o.id)).size).toBe(a.length);
  });

  it('não compartilha links com o modelo da série', () => {
    const s = serie();
    const [ocorrencia] = gerarOcorrencias(s, '2026-12-30', '2026-12-30', { agora: AGORA });
    ocorrencia.links.push('https://exemplo.test/outro');
    expect(s.modelo.links).toEqual(['https://exemplo.test/mat']);
  });

  it('rejeita janela invertida e relógio inválido', () => {
    expect(codigoDe(() => gerarOcorrencias(serie(), '2027-01-02', '2027-01-01', { agora: AGORA }))).toBe(
      'intervalo-invalido',
    );
    expect(
      codigoDe(() => gerarOcorrencias(serie(), '2026-12-30', '2026-12-30', { agora: 'não-é-instante' })),
    ).toBe('instante-invalido');
  });
});

describe('independência das ocorrências (ADR 0002)', () => {
  it('concluir uma não afeta as demais', () => {
    const ocorrencias = gerarOcorrencias(serie(), '2026-12-30', '2027-01-01', { agora: AGORA });
    const concluidas: Tarefa[] = ocorrencias.map((o, i) =>
      i === 0 ? { ...o, concluidaEm: AGORA } : o,
    );
    expect(concluidas[0].concluidaEm).toBe(AGORA);
    expect(concluidas[1].concluidaEm).toBeNull();
    expect(concluidas[2].concluidaEm).toBeNull();
  });

  it('excluir uma remove só ela', () => {
    const ocorrencias = gerarOcorrencias(serie(), '2026-12-30', '2027-01-01', { agora: AGORA });
    const restantes = excluirOcorrencia(ocorrencias, 'serie-1:2026-12-31');
    expect(restantes.map((o) => o.data)).toEqual(['2026-12-30', '2027-01-01']);
    expect(ocorrencias).toHaveLength(3); // original intacta
  });

  it('excluir id inexistente é tarefa-nao-encontrada', () => {
    expect(codigoDe(() => excluirOcorrencia([], 'serie-1:2026-12-30'))).toBe(
      'tarefa-nao-encontrada',
    );
  });
});

describe('editarOcorrenciaEFuturas', () => {
  function cenario() {
    const s = serie();
    const geradas = gerarOcorrencias(s, '2026-12-30', '2027-01-02', { agora: AGORA });
    // Primeira concluída (histórico), terceira concluída fora de ordem.
    const ocorrencias = geradas.map((o) =>
      o.data === '2026-12-30' || o.data === '2027-01-01' ? { ...o, concluidaEm: AGORA } : o,
    );
    return { s, ocorrencias };
  }

  it('atualiza modelo e só futuras não concluídas, sem tocar passadas/concluídas', () => {
    const { s, ocorrencias } = cenario();
    const resultado = editarOcorrenciaEFuturas(s, ocorrencias, 'serie-1:2026-12-31', {
      titulo: 'Revisar física',
      horario: '20:00',
    });

    expect(resultado.serie.modelo.titulo).toBe('Revisar física');
    expect(resultado.serie.modelo.horario).toBe('20:00');
    expect(s.modelo.titulo).toBe('Revisar matemática'); // original intacta

    const porData = new Map(resultado.ocorrencias.map((o) => [o.data, o]));
    expect(porData.get('2026-12-30')?.titulo).toBe('Revisar matemática'); // passada concluída
    expect(porData.get('2026-12-31')?.titulo).toBe('Revisar física'); // alvo
    expect(porData.get('2027-01-01')?.titulo).toBe('Revisar matemática'); // futura concluída
    expect(porData.get('2027-01-02')?.titulo).toBe('Revisar física'); // futura aberta
    expect(porData.get('2027-01-02')?.horario).toBe('20:00');
    // Identidade e histórico preservados nas editadas.
    expect(porData.get('2026-12-31')?.id).toBe('serie-1:2026-12-31');
    expect(porData.get('2026-12-31')?.criadaEm).toBe(AGORA);
  });

  it('alvo concluída é transicao-invalida', () => {
    const { s, ocorrencias } = cenario();
    expect(
      codigoDe(() => editarOcorrenciaEFuturas(s, ocorrencias, 'serie-1:2026-12-30', { titulo: 'X' })),
    ).toBe('transicao-invalida');
  });

  it('alvo inexistente é tarefa-nao-encontrada e patch inválido é validado', () => {
    const { s, ocorrencias } = cenario();
    expect(
      codigoDe(() => editarOcorrenciaEFuturas(s, ocorrencias, 'serie-1:2027-02-01', { titulo: 'X' })),
    ).toBe('tarefa-nao-encontrada');
    expect(
      codigoDe(() =>
        editarOcorrenciaEFuturas(s, ocorrencias, 'serie-1:2026-12-31', { titulo: '  ' }),
      ),
    ).toBe('titulo-obrigatorio');
  });
});

describe('excluirSerieEFuturas', () => {
  it('remove futuras não concluídas, mantém passadas/concluídas e ajusta o fim', () => {
    const s = serie();
    const geradas = gerarOcorrencias(s, '2026-12-30', '2027-01-02', { agora: AGORA });
    const ocorrencias = geradas.map((o) =>
      o.data === '2027-01-01' ? { ...o, concluidaEm: AGORA } : o,
    );

    const resultado = excluirSerieEFuturas(s, ocorrencias, '2026-12-31');
    expect(resultado.serie.fim).toBe('2026-12-30');
    expect(resultado.ocorrencias.map((o) => o.data)).toEqual(['2026-12-30', '2027-01-01']);
    expect(s.fim).toBeNull(); // original intacta
  });

  it('desde o começo, fim vira inicio - 1 e nada mais é gerado', () => {
    const s = serie();
    const ocorrencias = gerarOcorrencias(s, '2026-12-30', '2027-01-02', { agora: AGORA });
    const resultado = excluirSerieEFuturas(s, ocorrencias, '2026-12-30');
    expect(resultado.serie.fim).toBe('2026-12-29');
    expect(resultado.ocorrencias).toEqual([]);
    expect(
      gerarOcorrencias(resultado.serie, '2026-12-01', '2027-02-01', { agora: AGORA }),
    ).toEqual([]);
  });

  it('não estende um fim já anterior', () => {
    const s = serie({ fim: '2026-12-31' });
    const resultado = excluirSerieEFuturas(s, [], '2027-01-10');
    expect(resultado.serie.fim).toBe('2026-12-31');
  });
});
