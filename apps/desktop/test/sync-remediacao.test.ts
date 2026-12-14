import { describe, expect, it } from 'vitest';
import type { Tarefa } from '@estudos/core';
import type {
  Mudanca,
  OperacaoPush,
  PullResponse,
  PushResponse,
  Relogio,
} from '@estudos/protocol';
import {
  ArmazenamentoMemoria,
  ErroEstadoPersistido,
  ErroTransporte,
  MotorSync,
  TETO_CONTADOR_RELOGIO,
  criarFonteAvisosWebSocket,
  criarTransporteFetch,
  type ArmazenamentoSync,
  type EstadoPersistido,
  type FonteAvisos,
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

class TransporteFake implements TransporteSync {
  pushes: OperacaoPush[][] = [];
  pulls: number[] = [];
  aoPush: ((ops: OperacaoPush[]) => Promise<PushResponse>) | null = null;
  aoPull: ((cursor: number) => Promise<PullResponse>) | null = null;

  async push(_deviceId: string, ops: OperacaoPush[]): Promise<PushResponse> {
    this.pushes.push(ops);
    if (this.aoPush) return this.aoPush(ops);
    return { aceitas: ops.map((op) => op.opId), cursor: 0 };
  }

  async pull(cursor: number): Promise<PullResponse> {
    this.pulls.push(cursor);
    if (this.aoPull) return this.aoPull(cursor);
    return { mudancas: [], cursor, temMais: false };
  }
}

/** Armazenamento que falha os próximos N salvamentos, sob demanda. */
class ArmazenamentoQueFalha implements ArmazenamentoSync {
  readonly memoria = new ArmazenamentoMemoria();
  falharProximos = 0;
  salvamentos = 0;

  carregar(): Promise<EstadoPersistido | null> {
    return this.memoria.carregar();
  }

  async salvar(estado: EstadoPersistido): Promise<void> {
    this.salvamentos += 1;
    if (this.falharProximos > 0) {
      this.falharProximos -= 1;
      throw new Error('disco cheio');
    }
    await this.memoria.salvar(estado);
  }

  apagar(): Promise<void> {
    return this.memoria.apagar();
  }
}

function idsDeterministicos(): () => string {
  let n = 0;
  return () => `id-${++n}`;
}

async function criarMotor(
  transporte: TransporteSync = new TransporteFake(),
  armazenamento: ArmazenamentoSync = new ArmazenamentoMemoria(),
  extras: Partial<Parameters<typeof MotorSync.criar>[0]> = {},
): Promise<MotorSync> {
  return MotorSync.criar({
    contaId: 'conta-1',
    armazenamento,
    transporte,
    gerarId: idsDeterministicos(),
    agora: () => '2026-12-10T15:00:00.000Z',
    sleep: async () => undefined,
    aleatorio: () => 1,
    ...extras,
  });
}

function mudancaTarefa(
  dados: Tarefa,
  contador: number,
  deviceId: string,
  seq: number,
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
  } as unknown as Mudanca;
}

describe('A4: falha ao persistir faz rollback e retry grava de verdade', () => {
  it('gravar: memória volta atrás e repetir persiste', async () => {
    const armazenamento = new ArmazenamentoQueFalha();
    const motor = await criarMotor(new TransporteFake(), armazenamento);
    armazenamento.falharProximos = 1;

    await expect(motor.gravar('tarefa', tarefa('t1'))).rejects.toMatchObject({
      codigo: 'persistencia',
    });
    expect(motor.snapshot().registros.tarefa).toHaveLength(0);
    expect(motor.snapshot().pendentes).toBe(0);

    await motor.gravar('tarefa', tarefa('t1'));
    expect(motor.snapshot().registros.tarefa).toHaveLength(1);
    expect(motor.snapshot().pendentes).toBe(1);
    const gravado = await armazenamento.carregar();
    expect(gravado?.fila).toHaveLength(1);
    expect(gravado?.registros).toHaveLength(1);
  });

  it('atualizar e excluir: rollback mantém valor e registro anteriores', async () => {
    const armazenamento = new ArmazenamentoQueFalha();
    const motor = await criarMotor(new TransporteFake(), armazenamento);
    await motor.gravar('tarefa', tarefa('t1', 'Original'));

    armazenamento.falharProximos = 1;
    await expect(
      motor.atualizar('tarefa', 't1', { titulo: 'Novo' }),
    ).rejects.toMatchObject({ codigo: 'persistencia' });
    expect(motor.snapshot().registros.tarefa[0]?.titulo).toBe('Original');
    expect(motor.snapshot().pendentes).toBe(1);

    await motor.atualizar('tarefa', 't1', { titulo: 'Novo' });
    expect(motor.snapshot().registros.tarefa[0]?.titulo).toBe('Novo');
    expect(motor.snapshot().pendentes).toBe(2);

    armazenamento.falharProximos = 1;
    await expect(motor.excluir('tarefa', 't1')).rejects.toMatchObject({
      codigo: 'persistencia',
    });
    expect(motor.snapshot().registros.tarefa).toHaveLength(1);

    await motor.excluir('tarefa', 't1');
    expect(motor.snapshot().registros.tarefa).toHaveLength(0);
    expect(motor.snapshot().pendentes).toBe(3);
  });

  it('materializarGeradas: lote inteiro volta atrás', async () => {
    const armazenamento = new ArmazenamentoQueFalha();
    const motor = await criarMotor(new TransporteFake(), armazenamento);
    armazenamento.falharProximos = 1;

    await expect(
      motor.materializarGeradas([tarefa('g1'), tarefa('g2')]),
    ).rejects.toMatchObject({ codigo: 'persistencia' });
    expect(motor.snapshot().registros.tarefa).toHaveLength(0);
    expect(motor.snapshot().pendentes).toBe(0);

    const novas = await motor.materializarGeradas([tarefa('g1'), tarefa('g2')]);
    expect(novas).toHaveLength(2);
    expect(motor.snapshot().pendentes).toBe(2);
  });

  it('pull: página não aplicada nem cursor avançado se persistir falhar; retry aplica', async () => {
    const armazenamento = new ArmazenamentoQueFalha();
    const transporte = new TransporteFake();
    transporte.aoPull = async () => ({
      mudancas: [mudancaTarefa(tarefa('remota'), 5, 'dev-b', 1)],
      cursor: 1,
      temMais: false,
    });
    const motor = await criarMotor(transporte, armazenamento, {
      maxTentativas: 2,
    });
    armazenamento.falharProximos = 1;

    const resultado = await motor.sincronizar();
    expect(resultado.ok).toBe(true);
    expect(resultado.tentativas).toBe(2);
    expect(motor.snapshot().cursor).toBe(1);
    expect(motor.snapshot().registros.tarefa.map((t) => t.id)).toEqual([
      'remota',
    ]);
  });
});

describe('A5: progresso de push/pull e 400 sem opId', () => {
  it('aceitas só com ids fora do lote: erro com backoff, sem loop', async () => {
    const transporte = new TransporteFake();
    transporte.aoPush = async () => ({ aceitas: ['estrangeira'], cursor: 0 });
    const motor = await criarMotor(transporte, new ArmazenamentoMemoria(), {
      maxTentativas: 2,
    });
    await motor.gravar('tarefa', tarefa('t1'));

    const resultado = await motor.sincronizar();
    expect(resultado).toMatchObject({ ok: false, tentativas: 2 });
    expect(transporte.pushes).toHaveLength(2);
    expect(motor.snapshot().pendentes).toBe(1);
    expect(motor.snapshot().status).toBe('erro');
  });

  it('temMais com cursor parado: erro com backoff, sem loop nem aplicar', async () => {
    const transporte = new TransporteFake();
    transporte.aoPull = async (cursor) => ({
      mudancas: [mudancaTarefa(tarefa('remota'), 5, 'dev-b', 1)],
      cursor,
      temMais: true,
    });
    const motor = await criarMotor(transporte, new ArmazenamentoMemoria(), {
      maxTentativas: 2,
    });

    const resultado = await motor.sincronizar();
    expect(resultado).toMatchObject({ ok: false, tentativas: 2 });
    expect(transporte.pulls).toHaveLength(2);
    expect(motor.snapshot().cursor).toBe(0);
    expect(motor.snapshot().registros.tarefa).toHaveLength(0);
    expect(motor.snapshot().status).toBe('erro');
  });

  it('400 sem opId: bissecção isola a op ofensora, pull continua, quarentena visível', async () => {
    const transporte = new TransporteFake();
    transporte.aoPush = async (ops) => {
      if (ops.some((op) => op.entityId === 'ruim')) {
        throw new ErroTransporte('lote recusado', { status: 400 });
      }
      return { aceitas: ops.map((op) => op.opId), cursor: 0 };
    };
    const motor = await criarMotor(transporte);
    await motor.gravar('tarefa', tarefa('boa-1'));
    await motor.gravar('tarefa', tarefa('ruim'));
    await motor.gravar('tarefa', tarefa('boa-2'));

    const resultado = await motor.sincronizar();
    expect(resultado.ok).toBe(true);
    expect(transporte.pulls).toHaveLength(1);
    const snapshot = motor.snapshot();
    expect(snapshot.pendentes).toBe(0);
    expect(snapshot.quarentena.map((q) => q.op.entityId)).toEqual(['ruim']);
    // Quarentena pendente: status divergente, nunca 'sincronizado'.
    expect(snapshot.status).toBe('erro');

    await motor.sincronizar();
    expect(motor.snapshot().status).toBe('erro');
    expect(motor.snapshot().quarentena).toHaveLength(1);
  });
});

describe('A6: parar e apagarLojaLocal', () => {
  it('parar cancela avisos, invalida a instância e nada mais persiste', async () => {
    const armazenamento = new ArmazenamentoQueFalha();
    const transporte = new TransporteFake();
    const motor = await criarMotor(transporte, armazenamento);
    let paradas = 0;
    const fonte: FonteAvisos = {
      iniciar: () => undefined,
      parar: () => {
        paradas += 1;
      },
    };
    motor.conectarAvisos(fonte);
    await motor.gravar('tarefa', tarefa('t1'));

    await motor.parar();
    await motor.parar();
    expect(paradas).toBe(1);
    const salvamentos = armazenamento.salvamentos;

    await expect(motor.gravar('tarefa', tarefa('t2'))).rejects.toMatchObject({
      codigo: 'motor-parado',
    });
    const resultado = await motor.sincronizar();
    expect(resultado).toMatchObject({ ok: false, tentativas: 0 });
    expect(transporte.pushes).toHaveLength(0);
    expect(armazenamento.salvamentos).toBe(salvamentos);
  });

  it('apagarLojaLocal com sync em andamento não recria a loja', async () => {
    const armazenamento = new ArmazenamentoQueFalha();
    const transporte = new TransporteFake();
    const controle: { liberar: (() => void) | null } = { liberar: null };
    transporte.aoPush = (ops) =>
      new Promise<PushResponse>((resolve) => {
        controle.liberar = () =>
          resolve({ aceitas: ops.map((op) => op.opId), cursor: 0 });
      });
    const motor = await criarMotor(transporte, armazenamento);
    await motor.gravar('tarefa', tarefa('t1'));

    const sync = motor.sincronizar();
    await Promise.resolve();
    const apagar = motor.apagarLojaLocal();
    controle.liberar?.();
    await sync;
    await apagar;

    expect(await armazenamento.carregar()).toBeNull();
    const salvamentos = armazenamento.salvamentos;
    await expect(motor.gravar('tarefa', tarefa('t2'))).rejects.toMatchObject({
      codigo: 'motor-parado',
    });
    expect(armazenamento.salvamentos).toBe(salvamentos);
    expect(await armazenamento.carregar()).toBeNull();
  });
});

describe('médios do motor/transporte', () => {
  it('relógio remoto envenenado acima do teto não bricka a escrita local', async () => {
    const transporte = new TransporteFake();
    transporte.aoPull = async () => ({
      mudancas: [
        mudancaTarefa(tarefa('remota'), Number.MAX_SAFE_INTEGER, 'dev-b', 1),
      ],
      cursor: 1,
      temMais: false,
    });
    const armazenamento = new ArmazenamentoMemoria();
    const motor = await criarMotor(transporte, armazenamento);
    await motor.sincronizar();

    await motor.gravar('tarefa', tarefa('local'));
    expect(motor.snapshot().pendentes).toBe(1);
    const gravado = await armazenamento.carregar();
    expect(gravado?.contador).toBeLessThanOrEqual(TETO_CONTADOR_RELOGIO);
  });

  it('estado persistido corrompido lança erro tipado recuperável', async () => {
    const corrompido: ArmazenamentoSync = {
      carregar: async () =>
        ({
          versao: 1,
          contaId: 'conta-1',
          deviceId: 'dev-1',
          contador: Number.NaN,
          cursor: 0,
          registros: [],
          fila: [],
          quarentena: [],
          ultimaSincronizacaoEm: null,
        }) as EstadoPersistido,
      salvar: async () => undefined,
    };
    await expect(
      criarMotor(new TransporteFake(), corrompido),
    ).rejects.toBeInstanceOf(ErroEstadoPersistido);
    await expect(
      criarMotor(new TransporteFake(), corrompido),
    ).rejects.toMatchObject({ codigo: 'estado-invalido' });
  });

  it('fetch com timeout injetável vira erro repetível', async () => {
    const transporte = criarTransporteFetch({
      baseUrl: 'https://exemplo.test',
      obterToken: () => 'token',
      timeoutMs: 10,
      fetchFn: (() => new Promise<Response>(() => undefined)) as typeof fetch,
    });
    await expect(transporte.pull(0)).rejects.toMatchObject({
      repetivel: true,
    });
    await expect(transporte.pull(0)).rejects.toThrow('tempo esgotado');
  });

  it('WS sincroniza ao (re)conectar e parar/iniciar não vaza socket', async () => {
    const sockets: SocketAvisos[] = [];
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
      sleep: async () => undefined,
      aleatorio: () => 1,
    });

    let avisos = 0;
    fonte.iniciar(() => {
      avisos += 1;
    });
    fonte.iniciar(() => {
      avisos += 1;
    });
    await Promise.resolve();
    expect(sockets).toHaveLength(1);

    sockets[0]?.onopen?.();
    expect(avisos).toBe(1);

    fonte.parar();
    fonte.iniciar(() => {
      avisos += 1;
    });
    await Promise.resolve();
    expect(sockets).toHaveLength(2);

    // Socket antigo não avisa nem agenda reconexão.
    sockets[0]?.onmessage?.();
    sockets[0]?.onclose?.();
    await Promise.resolve();
    expect(avisos).toBe(1);
    expect(sockets).toHaveLength(2);

    sockets[1]?.onopen?.();
    expect(avisos).toBe(2);
    fonte.parar();
  });

  it('WS: parar durante obterUrl não cria socket do ciclo antigo', async () => {
    const sockets: SocketAvisos[] = [];
    const resolvers: ((url: string) => void)[] = [];
    const fonte = criarFonteAvisosWebSocket({
      obterUrl: () =>
        new Promise<string>((resolve) => {
          resolvers.push(resolve);
        }),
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
      sleep: async () => undefined,
    });

    fonte.iniciar(() => undefined);
    fonte.parar();
    fonte.iniciar(() => undefined);
    resolvers[1]?.('wss://exemplo.test/ws');
    await Promise.resolve();
    await Promise.resolve();
    expect(sockets).toHaveLength(1);

    resolvers[0]?.('wss://exemplo.test/ws');
    await Promise.resolve();
    await Promise.resolve();
    expect(sockets).toHaveLength(1);
    fonte.parar();
  });
});
