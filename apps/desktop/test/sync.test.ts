import { describe, expect, it } from 'vitest';
import type { Configuracoes, Tarefa } from '@estudos/core';
import type {
  Mudanca,
  OperacaoPush,
  PullResponse,
  PushResponse,
  Relogio,
} from '@estudos/protocol';
import {
  ArmazenamentoMemoria,
  ErroSyncLocal,
  ErroTransporte,
  MotorSync,
  criarFonteAvisosWebSocket,
  criarTransporteFetch,
  type SocketAvisos,
  type TransporteSync,
} from '../src/sync/index';

function tarefa(id: string, titulo = 'Estudar'): Tarefa {
  return {
    id,
    titulo,
    materiaId: null,
    data: '2026-12-11',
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
}

const configuracoes: Configuracoes = {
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

/** Transporte fake roteirizável; por padrão aceita tudo e não puxa nada. */
class TransporteFake implements TransporteSync {
  pushes: { deviceId: string; ops: OperacaoPush[] }[] = [];
  pulls: number[] = [];
  aoPush: ((ops: OperacaoPush[]) => Promise<PushResponse>) | null = null;
  aoPull: ((cursor: number) => Promise<PullResponse>) | null = null;

  async push(deviceId: string, ops: OperacaoPush[]): Promise<PushResponse> {
    this.pushes.push({ deviceId, ops });
    if (this.aoPush) return this.aoPush(ops);
    return { aceitas: ops.map((op) => op.opId), cursor: 0 };
  }

  async pull(cursor: number): Promise<PullResponse> {
    this.pulls.push(cursor);
    if (this.aoPull) return this.aoPull(cursor);
    return { mudancas: [], cursor, temMais: false };
  }
}

function idsDeterministicos(): () => string {
  let n = 0;
  return () => `id-${++n}`;
}

async function criarMotor(
  transporte: TransporteSync = new TransporteFake(),
  armazenamento = new ArmazenamentoMemoria(),
  extras: Partial<Parameters<typeof MotorSync.criar>[0]> = {},
): Promise<{ motor: MotorSync; armazenamento: ArmazenamentoMemoria }> {
  const motor = await MotorSync.criar({
    contaId: 'conta-1',
    armazenamento,
    transporte,
    gerarId: idsDeterministicos(),
    agora: () => '2026-12-10T15:00:00.000Z',
    sleep: async () => undefined,
    aleatorio: () => 1,
    ...extras,
  });
  return { motor, armazenamento };
}

function mudancaTarefa(
  dados: Tarefa,
  contador: number,
  deviceId: string,
  seq: number,
  sobrescrever: Partial<Mudanca> = {},
): Mudanca {
  const relogio: Relogio = [contador, deviceId];
  return {
    entity: 'tarefa',
    id: dados.id,
    data: dados,
    fieldClocks: Object.fromEntries(
      Object.keys(dados).map((campo) => [campo, relogio]),
    ),
    deleted: false,
    version: null,
    seq,
    ...sobrescrever,
  } as Mudanca;
}

describe('escrita local e reinício', () => {
  it('escreve offline, persiste fila/contador/deviceId e restaura sem perder nada', async () => {
    const { motor, armazenamento } = await criarMotor();
    await motor.gravar('tarefa', tarefa('t1'));
    await motor.atualizar('tarefa', 't1', { titulo: 'Estudar mais' });

    const antes = motor.snapshot();
    expect(antes.pendentes).toBe(2);
    expect(antes.status).toBe('pendente');
    expect(antes.registros.tarefa[0]?.titulo).toBe('Estudar mais');

    // Reinício simulado: nova loja a partir do JSON gravado.
    const restaurado = new ArmazenamentoMemoria(armazenamento.serializar());
    const { motor: motor2 } = await criarMotor(new TransporteFake(), restaurado);
    const depois = motor2.snapshot();
    expect(depois.deviceId).toBe(antes.deviceId);
    expect(depois.pendentes).toBe(2);
    expect(depois.registros.tarefa[0]?.titulo).toBe('Estudar mais');

    // Contador não reutiliza: a próxima escrita usa relógio maior que o das ops restauradas.
    await motor2.atualizar('tarefa', 't1', { notas: 'depois do reinício' });
    const estado = JSON.parse(restaurado.serializar()) as {
      fila: OperacaoPush[];
    };
    const relogios = estado.fila.flatMap((op) =>
      'fieldClocks' in op ? Object.values(op.fieldClocks) : [op.clock],
    );
    const contadores = relogios.map(([contador]) => contador);
    expect(Math.max(...contadores)).toBe(3);
  });

  it('recusa dados completos inválidos sem enfileirar', async () => {
    const { motor } = await criarMotor();
    const invalida = { ...tarefa('t1'), titulo: '   ' };
    await expect(motor.gravar('tarefa', invalida)).rejects.toBeInstanceOf(
      ErroSyncLocal,
    );
    expect(motor.snapshot().pendentes).toBe(0);
    expect(motor.snapshot().registros.tarefa).toHaveLength(0);
  });

  it('patch só enfileira campos alterados; sem mudança não gera op', async () => {
    const { motor, armazenamento } = await criarMotor();
    await motor.gravar('tarefa', tarefa('t1'));
    await motor.gravar('tarefa', tarefa('t1'));
    expect(motor.snapshot().pendentes).toBe(1);

    await motor.atualizar('tarefa', 't1', { titulo: 'Novo', notas: '' });
    const estado = JSON.parse(armazenamento.serializar()) as {
      fila: OperacaoPush[];
    };
    const patch = estado.fila[1];
    expect(patch?.type).toBe('upsert');
    if (patch?.type === 'upsert' && 'fields' in patch) {
      expect(Object.keys(patch.fields)).toEqual(['titulo']);
    }
  });

  it('loja de outra conta é recusada', async () => {
    const { armazenamento } = await criarMotor();
    await expect(
      MotorSync.criar({
        contaId: 'outra-conta',
        armazenamento,
        transporte: new TransporteFake(),
      }),
    ).rejects.toMatchObject({ codigo: 'conta-divergente' });
  });
});

describe('push e pull', () => {
  it('push aceita, limpa a fila e marca sincronizado', async () => {
    const transporte = new TransporteFake();
    const { motor } = await criarMotor(transporte);
    await motor.gravar('tarefa', tarefa('t1'));
    const resultado = await motor.sincronizar();
    expect(resultado.ok).toBe(true);
    expect(motor.snapshot().pendentes).toBe(0);
    expect(motor.snapshot().status).toBe('sincronizado');
    expect(motor.snapshot().ultimaSincronizacaoEm).toBe(
      '2026-12-10T15:00:00.000Z',
    );
    expect(transporte.pushes[0]?.deviceId).toBe(motor.snapshot().deviceId);
  });

  it('replay idempotente: servidor aceita de novo sem duplicar local', async () => {
    const transporte = new TransporteFake();
    const { motor } = await criarMotor(transporte);
    await motor.gravar('tarefa', tarefa('t1'));
    await motor.sincronizar();
    // Segundo sync sem escrita nova não empurra nada e não duplica registro.
    await motor.sincronizar();
    expect(transporte.pushes).toHaveLength(1);
    expect(motor.snapshot().registros.tarefa).toHaveLength(1);
  });

  it('push em lotes de no máximo 100 ops', async () => {
    const transporte = new TransporteFake();
    const { motor } = await criarMotor(transporte);
    for (let i = 0; i < 205; i++) {
      await motor.gravar('tarefa', tarefa(`t${i}`));
    }
    await motor.sincronizar();
    expect(transporte.pushes.map((push) => push.ops.length)).toEqual([
      100, 100, 5,
    ]);
    expect(motor.snapshot().pendentes).toBe(0);
  });

  it('pull paginado aplica remoto e avança o cursor página a página', async () => {
    const transporte = new TransporteFake();
    transporte.aoPull = async (cursor) => {
      if (cursor === 0) {
        return {
          mudancas: [mudancaTarefa(tarefa('remota-1'), 5, 'dev-b', 1)],
          cursor: 1,
          temMais: true,
        };
      }
      return {
        mudancas: [mudancaTarefa(tarefa('remota-2'), 6, 'dev-b', 2)],
        cursor: 2,
        temMais: false,
      };
    };
    const { motor } = await criarMotor(transporte);
    await motor.sincronizar();
    expect(transporte.pulls).toEqual([0, 1]);
    expect(motor.snapshot().cursor).toBe(2);
    expect(
      motor.snapshot().registros.tarefa.map((t) => t.id).sort(),
    ).toEqual(['remota-1', 'remota-2']);
  });

  it('conflito campo a campo: relógio maior vence por campo', async () => {
    const transporte = new TransporteFake();
    const { motor } = await criarMotor(transporte);
    await motor.gravar('tarefa', tarefa('t1', 'Local'));
    await motor.sincronizar();

    // Remoto com relógio alto só no título; notas remotas com relógio baixo.
    const remota = mudancaTarefa(
      { ...tarefa('t1', 'Remoto'), notas: 'nota remota velha' },
      1,
      'dev-b',
      10,
    );
    if ('fieldClocks' in remota) {
      remota.fieldClocks.titulo = [50, 'dev-b'];
    }
    transporte.aoPull = async () => ({
      mudancas: [remota],
      cursor: 10,
      temMais: false,
    });
    await motor.sincronizar();

    const registro = motor.snapshot().registros.tarefa[0];
    expect(registro?.titulo).toBe('Remoto');
    expect(registro?.notas).toBe('');
    // Contador local avançou com o relógio remoto recebido.
    await motor.atualizar('tarefa', 't1', { notas: 'nova' });
    const estado = motor.snapshot();
    expect(estado.pendentes).toBe(1);
  });

  it('tombstone remoto apaga e tombstone local não ressuscita no pull', async () => {
    const transporte = new TransporteFake();
    const { motor } = await criarMotor(transporte);
    await motor.gravar('tarefa', tarefa('t1'));
    await motor.gravar('tarefa', tarefa('t2'));
    await motor.sincronizar();
    await motor.excluir('tarefa', 't2');

    transporte.aoPull = async () => ({
      mudancas: [
        mudancaTarefa(tarefa('t1'), 9, 'dev-b', 5, {
          data: null,
          deleted: true,
        } as Partial<Mudanca>),
        // Mudança viva antiga da t2 chegando depois da exclusão local.
        mudancaTarefa(tarefa('t2', 'Zumbi'), 9, 'dev-b', 6),
      ],
      cursor: 6,
      temMais: false,
    });
    await motor.sincronizar();
    expect(motor.snapshot().registros.tarefa).toHaveLength(0);

    await expect(motor.gravar('tarefa', tarefa('t1'))).rejects.toMatchObject({
      codigo: 'registro-excluido',
    });
  });

  it('singleton versionado: remoto mais novo vence, mais velho é ignorado', async () => {
    const transporte = new TransporteFake();
    const { motor } = await criarMotor(transporte);
    await motor.gravar('configuracoes', configuracoes);
    await motor.sincronizar();

    const mudancaConfig = (tema: 'claro' | 'escuro', contador: number, seq: number): Mudanca =>
      ({
        entity: 'configuracoes',
        id: 'configuracoes',
        data: { ...configuracoes, tema },
        fieldClocks: {},
        deleted: false,
        version: [contador, 'dev-b'],
        seq,
      }) as Mudanca;

    transporte.aoPull = async () => ({
      mudancas: [mudancaConfig('claro', 40, 3)],
      cursor: 3,
      temMais: false,
    });
    await motor.sincronizar();
    expect(motor.snapshot().registros.configuracoes[0]?.tema).toBe('claro');

    transporte.aoPull = async () => ({
      mudancas: [mudancaConfig('escuro', 2, 4)],
      cursor: 4,
      temMais: false,
    });
    await motor.sincronizar();
    expect(motor.snapshot().registros.configuracoes[0]?.tema).toBe('claro');

    await expect(
      motor.excluir('configuracoes', 'configuracoes'),
    ).rejects.toMatchObject({ codigo: 'delete-de-singleton' });
  });

  it('tombstone remoto de singleton é ignorado e não bricka gravar', async () => {
    const transporte = new TransporteFake();
    const { motor } = await criarMotor(transporte);
    const tombstone = (entity: string, seq: number): Mudanca =>
      ({
        entity,
        id: entity,
        data: null,
        fieldClocks: {},
        deleted: true,
        version: null,
        seq,
      }) as Mudanca;

    // Sem registro local: tombstone não cria registro excluído.
    transporte.aoPull = async () => ({
      mudancas: [tombstone('configuracoes', 1), tombstone('sessao-foco', 2)],
      cursor: 2,
      temMais: false,
    });
    await motor.sincronizar();
    await motor.gravar('configuracoes', configuracoes);
    await motor.gravar('sessao-foco', {
      id: 'sessao-foco',
      tarefaId: null,
      fase: 'foco',
      status: 'encerrada',
      inicioFaseEm: '2026-12-10T15:00:00.000Z',
      fimPrevistoEm: '2026-12-10T15:25:00.000Z',
      restanteMs: null,
      ciclosCompletos: 0,
      config: configuracoes.pomodoro,
    });
    expect(motor.snapshot().registros.configuracoes).toHaveLength(1);
    expect(motor.snapshot().registros['sessao-foco']).toHaveLength(1);

    // Com registro local vivo: tombstone não apaga nem trava a escrita.
    transporte.aoPull = async () => ({
      mudancas: [tombstone('configuracoes', 3)],
      cursor: 3,
      temMais: false,
    });
    await motor.sincronizar();
    expect(motor.snapshot().registros.configuracoes[0]?.tema).toBe('escuro');
    await motor.gravar('configuracoes', { ...configuracoes, tema: 'claro' });
    expect(motor.snapshot().registros.configuracoes[0]?.tema).toBe('claro');
  });
});

describe('falhas, backoff e quarentena', () => {
  it('erro de rede repete com backoff exponencial e mantém a fila', async () => {
    const transporte = new TransporteFake();
    let chamadas = 0;
    transporte.aoPush = async (ops) => {
      chamadas += 1;
      if (chamadas < 3) throw new ErroTransporte('rede indisponível');
      return { aceitas: ops.map((op) => op.opId), cursor: 0 };
    };
    const esperas: number[] = [];
    const { motor } = await criarMotor(transporte, new ArmazenamentoMemoria(), {
      sleep: async (ms) => {
        esperas.push(ms);
      },
      backoffBaseMs: 1_000,
      backoffTetoMs: 30_000,
    });
    await motor.gravar('tarefa', tarefa('t1'));
    const resultado = await motor.sincronizar();
    expect(resultado).toMatchObject({ ok: true, tentativas: 3 });
    // aleatorio()=1 => jitter cheio: 1000, depois 2000.
    expect(esperas).toEqual([1_000, 2_000]);
    expect(motor.snapshot().pendentes).toBe(0);
  });

  it('offline após esgotar tentativas: fila intacta e status offline', async () => {
    const transporte = new TransporteFake();
    transporte.aoPush = async () => {
      throw new ErroTransporte('rede indisponível');
    };
    const { motor } = await criarMotor(transporte, new ArmazenamentoMemoria(), {
      maxTentativas: 2,
    });
    await motor.gravar('tarefa', tarefa('t1'));
    const resultado = await motor.sincronizar();
    expect(resultado.ok).toBe(false);
    expect(motor.snapshot().status).toBe('offline');
    expect(motor.snapshot().pendentes).toBe(1);
  });

  it('401 vira sessao-expirada sem retry e sem perder a fila', async () => {
    const transporte = new TransporteFake();
    let chamadas = 0;
    transporte.aoPush = async () => {
      chamadas += 1;
      throw new ErroTransporte('não autenticado', { status: 401 });
    };
    const { motor } = await criarMotor(transporte);
    await motor.gravar('tarefa', tarefa('t1'));
    const resultado = await motor.sincronizar();
    expect(resultado).toMatchObject({ ok: false, tentativas: 1 });
    expect(chamadas).toBe(1);
    expect(motor.snapshot().status).toBe('sessao-expirada');
    expect(motor.snapshot().pendentes).toBe(1);
  });

  it('op recusada (400) vai para quarentena e não trava o restante da fila', async () => {
    const transporte = new TransporteFake();
    const { motor } = await criarMotor(transporte);
    await motor.gravar('tarefa', tarefa('ruim'));
    await motor.gravar('tarefa', tarefa('boa'));

    let primeira = true;
    transporte.aoPush = async (ops) => {
      if (primeira) {
        primeira = false;
        throw new ErroTransporte('registro mesclado inválido', {
          status: 400,
          opId: ops[0]?.opId,
        });
      }
      return { aceitas: ops.map((op) => op.opId), cursor: 0 };
    };
    const resultado = await motor.sincronizar();
    expect(resultado.ok).toBe(true);
    const snapshot = motor.snapshot();
    expect(snapshot.pendentes).toBe(0);
    expect(snapshot.quarentena).toHaveLength(1);
    expect(snapshot.quarentena[0]?.status).toBe(400);
    expect(snapshot.quarentena[0]?.op.entityId).toBe('ruim');
  });
});

describe('materialização', () => {
  it('enfileira só as novas e não ressuscita excluída', async () => {
    const { motor } = await criarMotor();
    await motor.gravar('tarefa', tarefa('serie-1:2026-12-11', 'Editada'));
    await motor.gravar('tarefa', tarefa('serie-1:2026-12-12'));
    await motor.excluir('tarefa', 'serie-1:2026-12-12');
    await motor.sincronizar();
    expect(motor.snapshot().pendentes).toBe(0);

    const novas = await motor.materializarGeradas([
      tarefa('serie-1:2026-12-11', 'Gerada de novo'),
      tarefa('serie-1:2026-12-12', 'Excluída'),
      tarefa('serie-1:2026-12-13', 'Nova'),
    ]);
    expect(novas.map((t) => t.id)).toEqual(['serie-1:2026-12-13']);
    expect(motor.snapshot().pendentes).toBe(1);
    const titulos = motor
      .snapshot()
      .registros.tarefa.map((t) => t.titulo)
      .sort();
    expect(titulos).toEqual(['Editada', 'Nova']);
  });
});

describe('transporte fetch e avisos', () => {
  it('fetch monta push/pull com Bearer e traduz 409 com opId', async () => {
    const chamadas: { url: string; init: RequestInit }[] = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      chamadas.push({ url, init });
      if (url.endsWith('/sync/push')) {
        return new Response(
          JSON.stringify({ erro: 'opId reusado', opId: 'op-1' }),
          { status: 409, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({ mudancas: [], cursor: 7, temMais: false }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const transporte = criarTransporteFetch({
      baseUrl: 'https://exemplo.test/',
      obterToken: () => 'token-assinado',
      fetchFn,
    });
    await expect(
      transporte.push('dev-1', [
        {
          opId: 'op-1',
          entity: 'tarefa',
          entityId: 't1',
          type: 'delete',
          clock: [1, 'dev-1'],
        },
      ]),
    ).rejects.toMatchObject({ status: 409, opId: 'op-1', repetivel: false });

    const pull = await transporte.pull(3);
    expect(pull.cursor).toBe(7);
    expect(chamadas[1]?.url).toBe('https://exemplo.test/sync/pull?cursor=3');
    const headers = chamadas[0]?.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer token-assinado');
  });

  it('aviso WS dispara pull, ignora conteúdo e reconecta com backoff', async () => {
    const sockets: SocketAvisos[] = [];
    const esperas: number[] = [];
    const fonte = criarFonteAvisosWebSocket({
      obterUrl: () => 'wss://exemplo.test/ws',
      criarSocket: () => {
        const socket: SocketAvisos = {
          onopen: null,
          onmessage: null,
          onclose: null,
          onerror: null,
          close() {
            this.onclose?.();
          },
        };
        sockets.push(socket);
        return socket;
      },
      sleep: async (ms) => {
        esperas.push(ms);
      },
      aleatorio: () => 1,
      backoffBaseMs: 500,
    });

    const transporte = new TransporteFake();
    const { motor } = await criarMotor(transporte);
    const desligar = motor.conectarAvisos(fonte);
    await Promise.resolve();
    expect(sockets).toHaveLength(1);

    sockets[0]?.onmessage?.();
    await motor.sincronizar();
    expect(transporte.pulls.length).toBeGreaterThan(0);

    sockets[0]?.onclose?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(esperas).toEqual([500]);
    expect(sockets).toHaveLength(2);

    desligar();
  });

  it('subscribe recebe snapshot a cada escrita', async () => {
    const { motor } = await criarMotor();
    const vistos: number[] = [];
    const cancelar = motor.subscribe((snapshot) => {
      vistos.push(snapshot.pendentes);
    });
    await motor.gravar('tarefa', tarefa('t1'));
    cancelar();
    await motor.gravar('tarefa', tarefa('t2'));
    expect(vistos).toEqual([1]);
  });
});
