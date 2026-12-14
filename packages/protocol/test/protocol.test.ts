import { describe, expect, it } from 'vitest';
import {
  aplicarOp,
  compararRelogios,
  materiaSchema,
  mudancaSchema,
  operacaoPushSchema,
  pushRequestSchema,
  registroSchema,
  serieSchema,
  sessaoEstudoSchema,
  tarefaSchema,
  validarDadosCompletos,
  type OperacaoPush,
  type RegistroSincronizado,
  type Relogio,
} from '../src/index';

const relogio = (contador: number, deviceId = 'dev-a'): Relogio => [
  contador,
  deviceId,
];

function opTarefa(
  fields: Record<string, unknown>,
  fieldClocks: Record<string, Relogio>,
  opId = 'op-1',
): OperacaoPush {
  return operacaoPushSchema.parse({
    opId,
    entity: 'tarefa',
    entityId: 't1',
    type: 'upsert',
    fields,
    fieldClocks,
  });
}

const configuracoes = {
  fusoHorario: 'America/Sao_Paulo',
  disponibilidade: {
    janelas: [{ diaSemana: 1, inicio: '08:00', fim: '12:00' }],
    limiteDiarioMin: 480,
  },
  pomodoro: {
    focoMin: 25,
    pausaCurtaMin: 5,
    pausaLongaMin: 15,
    ciclosAtePausaLonga: 4,
    pausaAutomatica: false,
  },
  revisaoPadrao: null,
  tema: 'escuro',
  presetCor: 'padrao',
};

describe('validação de borda', () => {
  it('aceita push válido', () => {
    const resultado = pushRequestSchema.safeParse({
      deviceId: 'dev-a',
      ops: [
        {
          opId: 'op-1',
          entity: 'tarefa',
          entityId: 't1',
          type: 'upsert',
          fields: { titulo: 'Matemática' },
          fieldClocks: { titulo: relogio(1) },
        },
      ],
    });
    expect(resultado.success).toBe(true);
  });

  it('recusa campo desconhecido e chave extra na operação', () => {
    expect(
      operacaoPushSchema.safeParse({
        opId: 'op-1',
        entity: 'tarefa',
        entityId: 't1',
        type: 'upsert',
        fields: { campoInventado: 1 },
        fieldClocks: { campoInventado: relogio(1) },
      }).success,
    ).toBe(false);
    expect(
      operacaoPushSchema.safeParse({
        opId: 'op-1',
        entity: 'tarefa',
        entityId: 't1',
        type: 'delete',
        clock: relogio(1),
        fields: { titulo: 'x' },
      }).success,
    ).toBe(false);
  });

  it('recusa relógio inválido', () => {
    for (const clock of [[-1, 'dev-a'], [1.5, 'dev-a'], [1, ''], [1]]) {
      expect(
        operacaoPushSchema.safeParse({
          opId: 'op-1',
          entity: 'tarefa',
          entityId: 't1',
          type: 'delete',
          clock,
        }).success,
      ).toBe(false);
    }
  });

  it('recusa singleton com id errado e upsert parcial de singleton', () => {
    expect(
      operacaoPushSchema.safeParse({
        opId: 'op-1',
        entity: 'configuracoes',
        entityId: 'outro-id',
        type: 'upsert',
        fields: configuracoes,
        clock: relogio(1),
      }).success,
    ).toBe(false);
    expect(
      operacaoPushSchema.safeParse({
        opId: 'op-1',
        entity: 'configuracoes',
        entityId: 'configuracoes',
        type: 'upsert',
        fields: { tema: 'claro' },
        clock: relogio(1),
      }).success,
    ).toBe(false);
  });

  it('recusa fields e fieldClocks descasados e data inexistente', () => {
    expect(
      operacaoPushSchema.safeParse({
        opId: 'op-1',
        entity: 'tarefa',
        entityId: 't1',
        type: 'upsert',
        fields: { titulo: 'x' },
        fieldClocks: { notas: relogio(1) },
      }).success,
    ).toBe(false);
    expect(
      operacaoPushSchema.safeParse({
        opId: 'op-1',
        entity: 'tarefa',
        entityId: 't1',
        type: 'upsert',
        fields: { data: '2026-02-30' },
        fieldClocks: { data: relogio(1) },
      }).success,
    ).toBe(false);
  });

  it('recusa push acima do limite de operações', () => {
    const op = {
      entity: 'tarefa',
      entityId: 't1',
      type: 'delete',
      clock: relogio(1),
    };
    const ops = Array.from({ length: 101 }, (_, i) => ({
      ...op,
      opId: `op-${i}`,
    }));
    expect(
      pushRequestSchema.safeParse({ deviceId: 'dev-a', ops }).success,
    ).toBe(false);
  });

  it('aceita mudança de pull com seq e tombstone', () => {
    expect(
      mudancaSchema.safeParse({
        entity: 'tarefa',
        id: 't1',
        data: null,
        fieldClocks: {},
        deleted: true,
        version: null,
        seq: 42,
      }).success,
    ).toBe(true);
  });
});

describe('compararRelogios', () => {
  it('contador maior vence e deviceId desempata', () => {
    expect(compararRelogios(relogio(2, 'dev-a'), relogio(1, 'dev-z'))).toBeGreaterThan(0);
    expect(compararRelogios(relogio(1, 'dev-b'), relogio(1, 'dev-a'))).toBeGreaterThan(0);
    expect(compararRelogios(relogio(1), relogio(1))).toBe(0);
  });
});

describe('merge por campo', () => {
  it('campos diferentes de aparelhos diferentes são preservados', () => {
    const criado = aplicarOp(
      null,
      opTarefa({ titulo: 'Matemática' }, { titulo: relogio(1, 'dev-a') }),
    );
    const editado = aplicarOp(
      criado.registro,
      opTarefa({ notas: 'cap. 3' }, { notas: relogio(1, 'dev-b') }, 'op-2'),
    );
    expect(editado.mudou).toBe(true);
    expect(editado.registro.data).toMatchObject({
      titulo: 'Matemática',
      notas: 'cap. 3',
    });
  });

  it('mesmo campo resolve por relógio e desempate de deviceId', () => {
    const criado = aplicarOp(
      null,
      opTarefa({ titulo: 'A' }, { titulo: relogio(5, 'dev-a') }),
    );
    const maisNovo = aplicarOp(
      criado.registro,
      opTarefa({ titulo: 'B' }, { titulo: relogio(5, 'dev-b') }, 'op-2'),
    );
    expect(maisNovo.registro.data).toMatchObject({ titulo: 'B' });

    const maisVelho = aplicarOp(
      maisNovo.registro,
      opTarefa({ titulo: 'C' }, { titulo: relogio(4, 'dev-z') }, 'op-3'),
    );
    expect(maisVelho.mudou).toBe(false);
    expect(maisVelho.registro.data).toMatchObject({ titulo: 'B' });
  });

  it('upsert parcial não apaga campos ausentes', () => {
    const criado = aplicarOp(
      null,
      opTarefa(
        { titulo: 'A', notas: 'n' },
        { titulo: relogio(1), notas: relogio(1) },
      ),
    );
    const editado = aplicarOp(
      criado.registro,
      opTarefa({ titulo: 'B' }, { titulo: relogio(2) }, 'op-2'),
    );
    expect(editado.registro.data).toEqual({ titulo: 'B', notas: 'n' });
  });
});

describe('delete sempre vence', () => {
  const deleteTarefa = (contador: number, opId = 'op-del'): OperacaoPush =>
    operacaoPushSchema.parse({
      opId,
      entity: 'tarefa',
      entityId: 't1',
      type: 'delete',
      clock: relogio(contador),
    });

  it('cria tombstone sem registro prévio e ignora upsert posterior', () => {
    const excluido = aplicarOp(null, deleteTarefa(1));
    expect(excluido.mudou).toBe(true);
    expect(excluido.registro).toMatchObject({ deleted: true, data: null });

    const tentativa = aplicarOp(
      excluido.registro,
      opTarefa({ titulo: 'ressuscita?' }, { titulo: relogio(99) }, 'op-2'),
    );
    expect(tentativa.mudou).toBe(false);
    expect(tentativa.registro.deleted).toBe(true);
  });

  it('delete vence mesmo com relógio menor e repetido não muda', () => {
    const criado = aplicarOp(
      null,
      opTarefa({ titulo: 'A' }, { titulo: relogio(50) }),
    );
    const excluido = aplicarOp(criado.registro, deleteTarefa(1));
    expect(excluido.mudou).toBe(true);
    expect(excluido.registro.deleted).toBe(true);

    const repetido = aplicarOp(excluido.registro, deleteTarefa(2, 'op-del-2'));
    expect(repetido.mudou).toBe(false);
    expect(repetido.registro).toBe(excluido.registro);
  });
});

describe('singleton versionado', () => {
  const opConfig = (tema: string, contador: number, opId: string) =>
    operacaoPushSchema.parse({
      opId,
      entity: 'configuracoes',
      entityId: 'configuracoes',
      type: 'upsert',
      fields: { ...configuracoes, tema },
      clock: relogio(contador),
    });

  it('só aplica clock maior que a version, entidade inteira', () => {
    const criado = aplicarOp(null, opConfig('escuro', 2, 'op-1'));
    expect(criado.mudou).toBe(true);
    expect(criado.registro.version).toEqual(relogio(2));
    expect(criado.registro.fieldClocks).toEqual({});

    const velho = aplicarOp(criado.registro, opConfig('claro', 1, 'op-2'));
    expect(velho.mudou).toBe(false);
    expect(velho.registro.data).toMatchObject({ tema: 'escuro' });

    const novo = aplicarOp(criado.registro, opConfig('claro', 3, 'op-3'));
    expect(novo.mudou).toBe(true);
    expect(novo.registro.data).toMatchObject({ tema: 'claro' });
    expect(novo.registro.version).toEqual(relogio(3));
  });

  it('registro de outra entidade/id é erro do chamador', () => {
    const criado = aplicarOp(null, opConfig('escuro', 1, 'op-1'));
    expect(() =>
      aplicarOp(
        criado.registro as RegistroSincronizado,
        opTarefa({ titulo: 'x' }, { titulo: relogio(1) }),
      ),
    ).toThrow(TypeError);
  });
});

describe('delete de singleton não existe', () => {
  it('schema recusa delete de sessao-foco e configuracoes', () => {
    for (const [entity, entityId] of [
      ['sessao-foco', 'sessao-foco'],
      ['configuracoes', 'configuracoes'],
    ] as const) {
      expect(
        operacaoPushSchema.safeParse({
          opId: 'op-del',
          entity,
          entityId,
          type: 'delete',
          clock: relogio(1),
        }).success,
      ).toBe(false);
    }
    // Delete das demais entidades continua válido.
    expect(
      operacaoPushSchema.safeParse({
        opId: 'op-del',
        entity: 'tarefa',
        entityId: 't1',
        type: 'delete',
        clock: relogio(1),
      }).success,
    ).toBe(true);
  });

  it('registro de singleton não aceita tombstone', () => {
    expect(
      registroSchema.safeParse({
        entity: 'configuracoes',
        id: 'configuracoes',
        data: null,
        fieldClocks: {},
        deleted: true,
        version: relogio(1),
      }).success,
    ).toBe(false);
  });

  it('aplicarOp recusa delete de singleton mesmo furando o schema', () => {
    const deleteSingleton = {
      opId: 'op-del',
      entity: 'configuracoes',
      entityId: 'configuracoes',
      type: 'delete',
      clock: relogio(9),
    } as unknown as OperacaoPush;
    expect(() => aplicarOp(null, deleteSingleton)).toThrow(TypeError);

    const criado = aplicarOp(
      null,
      operacaoPushSchema.parse({
        opId: 'op-1',
        entity: 'configuracoes',
        entityId: 'configuracoes',
        type: 'upsert',
        fields: configuracoes,
        clock: relogio(1),
      }),
    );
    expect(() => aplicarOp(criado.registro, deleteSingleton)).toThrow(
      TypeError,
    );
    expect(criado.registro.deleted).toBe(false);
  });
});

const tarefaCompleta = {
  id: 't1',
  titulo: 'Matemática',
  materiaId: null,
  data: '2026-12-14',
  horario: null,
  prazo: null,
  duracaoEstimadaMin: 30,
  prioridade: 'normal',
  notas: '',
  links: [],
  concluidaEm: null,
  origem: 'manual',
  serieId: null,
  origemTarefaId: null,
  criadaEm: '2026-12-10T12:00:00.000Z',
};

const serieCompleta = {
  id: 's1',
  frequencia: 'dias-semana',
  diasSemana: [1, 3],
  inicio: '2026-12-14',
  fim: null,
  modelo: {
    titulo: 'Revisão',
    materiaId: null,
    horario: '08:00',
    duracaoEstimadaMin: 25,
    prioridade: 'normal',
    notas: '',
    links: [],
  },
};

describe('invariantes cruzadas', () => {
  it('tarefa origem×vínculos', () => {
    expect(tarefaSchema.safeParse(tarefaCompleta).success).toBe(true);
    expect(
      tarefaSchema.safeParse({ ...tarefaCompleta, serieId: 's1' }).success,
    ).toBe(false);
    expect(
      tarefaSchema.safeParse({ ...tarefaCompleta, origem: 'ocorrencia' })
        .success,
    ).toBe(false);
    expect(
      tarefaSchema.safeParse({
        ...tarefaCompleta,
        origem: 'ocorrencia',
        serieId: 's1',
      }).success,
    ).toBe(true);
    expect(
      tarefaSchema.safeParse({
        ...tarefaCompleta,
        origem: 'revisao',
        serieId: 's1',
        origemTarefaId: 't0',
      }).success,
    ).toBe(false);
    expect(
      tarefaSchema.safeParse({
        ...tarefaCompleta,
        origem: 'reforco',
        origemTarefaId: 't0',
      }).success,
    ).toBe(true);
  });

  it('planoRevisao com intervalos duplicados é recusado', () => {
    const planoDuplicado = { intervalosDias: [1, 7, 7], duracaoMin: 15 };
    expect(
      materiaSchema.safeParse({
        id: 'm1',
        nome: 'Matemática',
        cor: '',
        ordem: 0,
        arquivada: false,
        planoRevisao: planoDuplicado,
      }).success,
    ).toBe(false);
    expect(
      validarDadosCompletos('configuracoes', {
        ...configuracoes,
        revisaoPadrao: planoDuplicado,
      }).ok,
    ).toBe(false);
    // Também no upsert parcial: planoRevisao é campo-objeto inteiro.
    expect(
      operacaoPushSchema.safeParse({
        opId: 'op-1',
        entity: 'materia',
        entityId: 'm1',
        type: 'upsert',
        fields: { planoRevisao: planoDuplicado },
        fieldClocks: { planoRevisao: relogio(1) },
      }).success,
    ).toBe(false);
  });

  it('série fim>=inicio e dias-semana exige dias', () => {
    expect(serieSchema.safeParse(serieCompleta).success).toBe(true);
    expect(
      serieSchema.safeParse({ ...serieCompleta, fim: '2026-12-13' }).success,
    ).toBe(false);
    expect(
      serieSchema.safeParse({ ...serieCompleta, diasSemana: [] }).success,
    ).toBe(false);
    expect(
      serieSchema.safeParse({
        ...serieCompleta,
        frequencia: 'diaria',
        diasSemana: [],
      }).success,
    ).toBe(true);
  });

  it('sessão de estudo fim>=inicio', () => {
    const sessao = {
      id: 'e1',
      tarefaId: 't1',
      inicioEm: '2026-12-10T12:00:00.000Z',
      fimEm: '2026-12-10T12:25:00.000Z',
      duracaoLiquidaMin: 25,
      origem: 'pomodoro',
    };
    expect(sessaoEstudoSchema.safeParse(sessao).success).toBe(true);
    expect(
      sessaoEstudoSchema.safeParse({
        ...sessao,
        fimEm: '2026-12-10T11:59:00.000Z',
      }).success,
    ).toBe(false);
  });
});

describe('validarDadosCompletos', () => {
  it('aceita registro completo íntegro', () => {
    expect(validarDadosCompletos('tarefa', tarefaCompleta)).toEqual({
      ok: true,
    });
    expect(validarDadosCompletos('configuracoes', configuracoes)).toEqual({
      ok: true,
    });
  });

  it('recusa criação fragmentada com erros', () => {
    const resultado = validarDadosCompletos('tarefa', {
      titulo: 'só um fragmento',
    });
    expect(resultado.ok).toBe(false);
    if (!resultado.ok) expect(resultado.erros.length).toBeGreaterThan(0);
    expect(validarDadosCompletos('tarefa', null).ok).toBe(false);
  });

  it('upsert parcial sobre existente válido se o mesclado é íntegro', () => {
    const registroAtual = {
      entity: 'tarefa',
      id: 't1',
      data: tarefaCompleta,
      fieldClocks: { titulo: relogio(1) },
      deleted: false,
      version: null,
    } as unknown as RegistroSincronizado;
    const mesclado = aplicarOp(
      registroAtual,
      opTarefa({ titulo: 'Física' }, { titulo: relogio(2) }, 'op-2'),
    );
    expect(validarDadosCompletos('tarefa', mesclado.registro.data)).toEqual({
      ok: true,
    });

    // Parcial que quebra invariante no mesclado é recusado.
    const quebrado = aplicarOp(
      registroAtual,
      opTarefa({ origem: 'ocorrencia' }, { origem: relogio(2) }, 'op-3'),
    );
    expect(validarDadosCompletos('tarefa', quebrado.registro.data).ok).toBe(
      false,
    );
  });
});
