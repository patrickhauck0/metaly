import { z } from 'zod';
import type {
  Configuracoes,
  Materia,
  SerieRecorrente,
  SessaoEstudo,
  SessaoFoco,
  Subtarefa,
  Tarefa,
} from '@estudos/core';

/** Limite de operações aceitas num único push. */
export const MAX_OPS_POR_PUSH = 100;

/** Id fixo do singleton de configurações. */
export const ID_CONFIGURACOES = 'configuracoes';

export const entidadeSchema = z.enum([
  'materia',
  'tarefa',
  'subtarefa',
  'serie',
  'sessao-estudo',
  'sessao-foco',
  'configuracoes',
]);
export type EntidadeSincronizavel = z.infer<typeof entidadeSchema>;

/**
 * Relógio lógico de um campo: `[contador, deviceId]`. Contador maior
 * vence; em empate, o `deviceId` lexicograficamente maior vence.
 */
export const relogioSchema = z.tuple([
  z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  z.string().min(1).max(128),
]);
export type Relogio = z.infer<typeof relogioSchema>;

/** Compara dois relógios: negativo se `a < b`, zero se iguais, positivo se `a > b`. */
export function compararRelogios(a: Relogio, b: Relogio): number {
  if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1;
  if (a[1] === b[1]) return 0;
  return a[1] < b[1] ? -1 : 1;
}

const idSchema = z.string().min(1).max(128);
const textoCurtoSchema = z
  .string()
  .max(500)
  .refine((valor) => valor.trim().length > 0, 'texto obrigatório');
const notasSchema = z.string().max(20_000);
const linksSchema = z.array(z.string().min(1).max(2_048)).max(50);
const ordemSchema = z.number().int().min(0).max(1_000_000);
const duracaoMinSchema = z.number().positive().max(10_080);
const prioridadeSchema = z.enum(['baixa', 'normal', 'alta']);

const dataLocalSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((valor) => {
    const [ano, mes, dia] = valor.split('-').map(Number);
    const data = new Date(Date.UTC(ano, mes - 1, dia));
    return (
      data.getUTCFullYear() === ano &&
      data.getUTCMonth() === mes - 1 &&
      data.getUTCDate() === dia
    );
  }, 'data inexistente');

const horarioLocalSchema = z
  .string()
  .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);

const instanteSchema = z
  .string()
  .max(64)
  .refine(
    (valor) => valor.endsWith('Z') && !Number.isNaN(Date.parse(valor)),
    'instante ISO UTC inválido',
  );

export const planoRevisaoSchema = z.strictObject({
  intervalosDias: z
    .array(z.number().int().min(1).max(3_650))
    .min(1)
    .max(50)
    .refine(
      (intervalos) => new Set(intervalos).size === intervalos.length,
      'intervalos de revisão duplicados',
    ),
  duracaoMin: z.number().int().positive().max(1_440),
});

export const configPomodoroSchema = z.strictObject({
  focoMin: z.number().int().positive().max(1_440),
  pausaCurtaMin: z.number().int().positive().max(1_440),
  pausaLongaMin: z.number().int().positive().max(1_440),
  ciclosAtePausaLonga: z.number().int().positive().max(100),
  pausaAutomatica: z.boolean(),
});

export const disponibilidadeSchema = z.strictObject({
  janelas: z
    .array(
      z
        .strictObject({
          diaSemana: z.number().int().min(0).max(6),
          inicio: horarioLocalSchema,
          fim: horarioLocalSchema,
        })
        .refine((janela) => janela.inicio < janela.fim, 'janela invertida'),
    )
    .max(49),
  limiteDiarioMin: z.number().int().min(0).max(1_440),
});

export const materiaSchema = z.strictObject({
  id: idSchema,
  nome: textoCurtoSchema,
  cor: z.string().max(64),
  ordem: ordemSchema,
  arquivada: z.boolean(),
  planoRevisao: planoRevisaoSchema.nullable(),
});

const tarefaBaseSchema = z.strictObject({
  id: idSchema,
  titulo: textoCurtoSchema,
  materiaId: idSchema.nullable(),
  data: dataLocalSchema,
  horario: horarioLocalSchema.nullable(),
  prazo: dataLocalSchema.nullable(),
  duracaoEstimadaMin: duracaoMinSchema.nullable(),
  prioridade: prioridadeSchema,
  notas: notasSchema,
  links: linksSchema,
  concluidaEm: instanteSchema.nullable(),
  origem: z.enum(['manual', 'ocorrencia', 'revisao', 'reforco']),
  serieId: idSchema.nullable(),
  origemTarefaId: idSchema.nullable(),
  criadaEm: instanteSchema,
});

/**
 * Schema completo da tarefa, com a invariante origem×vínculos do core:
 * manual não tem vínculos, ocorrência exige `serieId` sem
 * `origemTarefaId`, revisão/reforço exigem `origemTarefaId` sem
 * `serieId`. Upsert parcial usa a base sem esta invariante cruzada;
 * quem a garante no registro mesclado é `validarDadosCompletos`.
 */
export const tarefaSchema = tarefaBaseSchema.superRefine((tarefa, ctx) => {
  const valida =
    tarefa.origem === 'manual'
      ? tarefa.serieId === null && tarefa.origemTarefaId === null
      : tarefa.origem === 'ocorrencia'
        ? tarefa.serieId !== null && tarefa.origemTarefaId === null
        : tarefa.origemTarefaId !== null && tarefa.serieId === null;
  if (!valida) {
    ctx.addIssue({
      code: 'custom',
      message: `vínculos incompatíveis com origem ${tarefa.origem}`,
      path: ['origem'],
    });
  }
});

export const subtarefaSchema = z.strictObject({
  id: idSchema,
  tarefaId: idSchema,
  titulo: textoCurtoSchema,
  ordem: ordemSchema,
  concluida: z.boolean(),
});

const serieBaseSchema = z.strictObject({
  id: idSchema,
  frequencia: z.enum(['diaria', 'semanal', 'dias-semana']),
  diasSemana: z
    .array(z.number().int().min(0).max(6))
    .max(7)
    .refine((dias) => new Set(dias).size === dias.length, 'dias duplicados'),
  inicio: dataLocalSchema,
  fim: dataLocalSchema.nullable(),
  modelo: z.strictObject({
    titulo: textoCurtoSchema,
    materiaId: idSchema.nullable(),
    horario: horarioLocalSchema.nullable(),
    duracaoEstimadaMin: duracaoMinSchema.nullable(),
    prioridade: prioridadeSchema,
    notas: notasSchema,
    links: linksSchema,
  }),
});

/** Schema completo da série: `fim >= inicio` e `dias-semana` exige dias. */
export const serieSchema = serieBaseSchema.superRefine((serie, ctx) => {
  if (serie.fim !== null && serie.fim < serie.inicio) {
    ctx.addIssue({
      code: 'custom',
      message: 'fim da série anterior ao início',
      path: ['fim'],
    });
  }
  if (serie.frequencia === 'dias-semana' && serie.diasSemana.length === 0) {
    ctx.addIssue({
      code: 'custom',
      message: 'frequência dias-semana exige diasSemana não-vazio',
      path: ['diasSemana'],
    });
  }
});

const sessaoEstudoBaseSchema = z.strictObject({
  id: idSchema,
  tarefaId: idSchema.nullable(),
  inicioEm: instanteSchema,
  fimEm: instanteSchema,
  duracaoLiquidaMin: z.number().positive().max(100_000),
  origem: z.enum(['pomodoro', 'manual']),
});

/** Schema completo da sessão de estudo: `fimEm >= inicioEm`. */
export const sessaoEstudoSchema = sessaoEstudoBaseSchema.superRefine(
  (sessao, ctx) => {
    if (Date.parse(sessao.fimEm) < Date.parse(sessao.inicioEm)) {
      ctx.addIssue({
        code: 'custom',
        message: 'fim da sessão anterior ao início',
        path: ['fimEm'],
      });
    }
  },
);

export const sessaoFocoSchema = z.strictObject({
  id: z.literal('sessao-foco'),
  tarefaId: idSchema.nullable(),
  fase: z.enum(['foco', 'pausa-curta', 'pausa-longa']),
  status: z.enum(['rodando', 'pausada', 'aguardando', 'encerrada']),
  inicioFaseEm: instanteSchema,
  fimPrevistoEm: instanteSchema,
  restanteMs: z.number().int().min(0).max(86_400_000).nullable(),
  ciclosCompletos: z.number().int().min(0).max(1_000_000),
  config: configPomodoroSchema,
});

/** Configurações não carregam `id` no core; o id fixo vive no registro/operação. */
export const configuracoesSchema = z.strictObject({
  fusoHorario: z
    .string()
    .min(1)
    .max(64)
    .refine((fuso) => {
      try {
        new Intl.DateTimeFormat('pt-BR', { timeZone: fuso });
        return true;
      } catch {
        return false;
      }
    }, 'fuso IANA inválido'),
  disponibilidade: disponibilidadeSchema,
  pomodoro: configPomodoroSchema,
  revisaoPadrao: planoRevisaoSchema.nullable(),
  tema: z.enum(['claro', 'escuro']),
  presetCor: z.string().max(64),
});

export type ResultadoValidacaoDadosCompletos =
  | { ok: true }
  | { ok: false; erros: string[] };

const SCHEMAS_COMPLETOS: Record<EntidadeSincronizavel, z.ZodType> = {
  materia: materiaSchema,
  tarefa: tarefaSchema,
  subtarefa: subtarefaSchema,
  serie: serieSchema,
  'sessao-estudo': sessaoEstudoSchema,
  'sessao-foco': sessaoFocoSchema,
  configuracoes: configuracoesSchema,
};

/**
 * Valida o registro mesclado completo contra o schema cheio da
 * entidade, incluindo as invariantes cruzadas. É a checagem que o
 * serviço de sync faz antes de persistir: upsert parcial sobre
 * registro existente é válido se o resultado completo é íntegro;
 * criação fragmentada (sem registro prévio completo) é recusada.
 */
export function validarDadosCompletos(
  entity: EntidadeSincronizavel,
  data: unknown,
): ResultadoValidacaoDadosCompletos {
  const schema = SCHEMAS_COMPLETOS[entity] as z.ZodType | undefined;
  if (schema === undefined) {
    return { ok: false, erros: [`entidade desconhecida: ${String(entity)}`] };
  }
  const resultado = schema.safeParse(data);
  if (resultado.success) return { ok: true };
  return {
    ok: false,
    erros: resultado.error.issues.map((issue) =>
      issue.path.length > 0
        ? `${issue.path.join('.')}: ${issue.message}`
        : issue.message,
    ),
  };
}

// Compatibilidade em compile-time entre schemas e tipos do core.
type Igual<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const _compatMateria: Igual<z.infer<typeof materiaSchema>, Materia> = true;
const _compatTarefa: Igual<z.infer<typeof tarefaSchema>, Tarefa> = true;
const _compatSubtarefa: Igual<z.infer<typeof subtarefaSchema>, Subtarefa> = true;
const _compatSerie: Igual<z.infer<typeof serieSchema>, SerieRecorrente> = true;
const _compatSessaoEstudo: Igual<
  z.infer<typeof sessaoEstudoSchema>,
  SessaoEstudo
> = true;
const _compatSessaoFoco: Igual<z.infer<typeof sessaoFocoSchema>, SessaoFoco> =
  true;
const _compatConfiguracoes: Igual<
  z.infer<typeof configuracoesSchema>,
  Configuracoes
> = true;
void [
  _compatMateria,
  _compatTarefa,
  _compatSubtarefa,
  _compatSerie,
  _compatSessaoEstudo,
  _compatSessaoFoco,
  _compatConfiguracoes,
];

type SchemaDados = z.ZodObject<z.ZodRawShape>;

function chavesCasam(
  fields: Record<string, unknown>,
  fieldClocks: Record<string, Relogio>,
): boolean {
  const campos = Object.keys(fields).sort();
  const relogios = Object.keys(fieldClocks).sort();
  return (
    campos.length > 0 &&
    campos.length === relogios.length &&
    campos.every((campo, indice) => campo === relogios[indice])
  );
}

function operacaoUpsertComum<E extends EntidadeSincronizavel>(
  entity: E,
  dados: SchemaDados,
) {
  return z
    .strictObject({
      opId: idSchema,
      entity: z.literal(entity),
      entityId: idSchema,
      type: z.literal('upsert'),
      fields: dados.partial(),
      fieldClocks: z.record(z.string().min(1).max(64), relogioSchema),
    })
    .superRefine((op, ctx) => {
      if (!chavesCasam(op.fields, op.fieldClocks)) {
        ctx.addIssue({
          code: 'custom',
          message: 'fields e fieldClocks precisam ter exatamente as mesmas chaves',
        });
      }
      if ('id' in op.fields && op.fields.id !== op.entityId) {
        ctx.addIssue({
          code: 'custom',
          message: 'fields.id precisa ser igual a entityId',
        });
      }
    });
}

function operacaoUpsertSingleton<E extends EntidadeSincronizavel>(
  entity: E,
  entityId: string,
  dados: SchemaDados,
) {
  return z.strictObject({
    opId: idSchema,
    entity: z.literal(entity),
    entityId: z.literal(entityId),
    type: z.literal('upsert'),
    fields: dados,
    clock: relogioSchema,
  });
}

function operacaoDelete<E extends EntidadeSincronizavel>(entity: E) {
  return z.strictObject({
    opId: idSchema,
    entity: z.literal(entity),
    entityId: idSchema,
    type: z.literal('delete'),
    clock: relogioSchema,
  });
}

/**
 * Singleton (`sessao-foco`, `configuracoes`) NÃO tem delete no
 * protocolo: tombstone de singleton seria irreversível e mataria a
 * conta. Encerrar foco é upsert com status `encerrada`; configurações
 * só são substituídas por upsert versionado.
 */
export const operacaoPushSchema = z.union([
  operacaoUpsertComum('materia', materiaSchema),
  operacaoUpsertComum('tarefa', tarefaBaseSchema),
  operacaoUpsertComum('subtarefa', subtarefaSchema),
  operacaoUpsertComum('serie', serieBaseSchema),
  operacaoUpsertComum('sessao-estudo', sessaoEstudoBaseSchema),
  operacaoUpsertSingleton('sessao-foco', 'sessao-foco', sessaoFocoSchema),
  operacaoUpsertSingleton('configuracoes', ID_CONFIGURACOES, configuracoesSchema),
  operacaoDelete('materia'),
  operacaoDelete('tarefa'),
  operacaoDelete('subtarefa'),
  operacaoDelete('serie'),
  operacaoDelete('sessao-estudo'),
]);
export type OperacaoPush = z.infer<typeof operacaoPushSchema>;

function registroComum<E extends EntidadeSincronizavel>(
  entity: E,
  dados: SchemaDados,
  comSeq: boolean,
) {
  const camposConhecidos = new Set(Object.keys(dados.shape));
  return z
    .strictObject({
      entity: z.literal(entity),
      id: idSchema,
      data: dados.partial().nullable(),
      fieldClocks: z.record(z.string().min(1).max(64), relogioSchema),
      deleted: z.boolean(),
      version: z.null(),
      ...(comSeq ? { seq: z.number().int().positive() } : {}),
    })
    .superRefine((registro, ctx) => {
      if (registro.deleted !== (registro.data === null)) {
        ctx.addIssue({
          code: 'custom',
          message: 'registro excluído precisa ter data null e vice-versa',
        });
      }
      if (
        registro.data !== null &&
        'id' in registro.data &&
        registro.data.id !== registro.id
      ) {
        ctx.addIssue({
          code: 'custom',
          message: 'data.id precisa ser igual a id',
        });
      }
      for (const campo of Object.keys(registro.fieldClocks)) {
        if (!camposConhecidos.has(campo)) {
          ctx.addIssue({
            code: 'custom',
            message: `fieldClocks com campo desconhecido: ${campo}`,
          });
        }
      }
    });
}

function registroSingleton<E extends EntidadeSincronizavel>(
  entity: E,
  entityId: string,
  dados: SchemaDados,
  comSeq: boolean,
) {
  return z
    .strictObject({
      entity: z.literal(entity),
      id: z.literal(entityId),
      // Singleton não tem tombstone: data sempre presente, nunca excluído.
      data: dados,
      fieldClocks: z.record(z.string().min(1).max(64), relogioSchema),
      deleted: z.literal(false),
      version: relogioSchema.nullable(),
      ...(comSeq ? { seq: z.number().int().positive() } : {}),
    })
    .superRefine((registro, ctx) => {
      if (Object.keys(registro.fieldClocks).length > 0) {
        ctx.addIssue({
          code: 'custom',
          message: 'singleton usa version, não fieldClocks',
        });
      }
    });
}

function criarRegistroSchema(comSeq: boolean) {
  return z.union([
    registroComum('materia', materiaSchema, comSeq),
    registroComum('tarefa', tarefaBaseSchema, comSeq),
    registroComum('subtarefa', subtarefaSchema, comSeq),
    registroComum('serie', serieBaseSchema, comSeq),
    registroComum('sessao-estudo', sessaoEstudoBaseSchema, comSeq),
    registroSingleton('sessao-foco', 'sessao-foco', sessaoFocoSchema, comSeq),
    registroSingleton(
      'configuracoes',
      ID_CONFIGURACOES,
      configuracoesSchema,
      comSeq,
    ),
  ]);
}

export const registroSchema = criarRegistroSchema(false);
export type RegistroSincronizado = z.infer<typeof registroSchema>;

export const mudancaSchema = criarRegistroSchema(true);
export type Mudanca = z.infer<typeof mudancaSchema>;

export const pushRequestSchema = z.strictObject({
  deviceId: idSchema,
  ops: z.array(operacaoPushSchema).min(1).max(MAX_OPS_POR_PUSH),
});
export type PushRequest = z.infer<typeof pushRequestSchema>;

export const pushResponseSchema = z.strictObject({
  aceitas: z.array(idSchema).max(MAX_OPS_POR_PUSH),
  cursor: z.number().int().min(0),
});
export type PushResponse = z.infer<typeof pushResponseSchema>;

export const pullResponseSchema = z.strictObject({
  mudancas: z.array(mudancaSchema).max(1_000),
  cursor: z.number().int().min(0),
  temMais: z.boolean(),
});
export type PullResponse = z.infer<typeof pullResponseSchema>;
