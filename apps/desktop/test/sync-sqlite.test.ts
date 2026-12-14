import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ArmazenamentoSqlite } from '../src/adaptadores/armazenamento-sqlite';
import {
  ErroEstadoPersistido,
  type EstadoPersistido,
} from '../src/sync/index';

interface Linha {
  tipo: string;
  pos: number;
  chave: string;
  valor: string;
}

const banco = vi.hoisted(() => ({
  linhas: [] as Linha[],
  selects: [] as string[],
  executes: [] as string[],
  eventos: [] as string[],
  falharEm: null as string | null,
  atrasoSalvarMs: 0,
}));

vi.mock('@tauri-apps/plugin-sql', () => ({
  default: {
    load: async () => ({
      select: async (sql: string) => {
        banco.selects.push(sql);
        banco.eventos.push('select');
        return banco.linhas;
      },
      execute: async (sql: string) => {
        banco.executes.push(sql);
        const rotulo = sql.includes('INSERT INTO meta')
          ? 'salvar'
          : sql.startsWith('BEGIN; DELETE')
            ? 'apagar'
            : sql;
        banco.eventos.push(`inicio:${rotulo}`);
        if (rotulo === 'salvar' && banco.atrasoSalvarMs > 0) {
          await new Promise((resolve) =>
            setTimeout(resolve, banco.atrasoSalvarMs),
          );
        }
        banco.eventos.push(`fim:${rotulo}`);
        if (banco.falharEm !== null && sql.includes(banco.falharEm)) {
          throw new Error('falha simulada no execute');
        }
        return { rowsAffected: 0 };
      },
    }),
  },
}));

function estadoValido(): EstadoPersistido {
  return {
    versao: 1,
    contaId: 'conta-1',
    deviceId: 'dev-1',
    contador: 3,
    cursor: 2,
    registros: [],
    fila: [],
    quarentena: [],
    ultimaSincronizacaoEm: null,
  };
}

function linhasMeta(contador = '3'): Linha[] {
  return [
    { tipo: 'meta', pos: 0, chave: 'contaId', valor: 'conta-1' },
    { tipo: 'meta', pos: 0, chave: 'deviceId', valor: 'dev-1' },
    { tipo: 'meta', pos: 0, chave: 'contador', valor: contador },
    { tipo: 'meta', pos: 0, chave: 'cursor', valor: '2' },
    { tipo: 'meta', pos: 0, chave: 'ultimaSincronizacaoEm', valor: '' },
  ];
}

beforeEach(() => {
  banco.linhas = [];
  banco.selects = [];
  banco.executes = [];
  banco.eventos = [];
  banco.falharEm = null;
  banco.atrasoSalvarMs = 0;
});

describe('ArmazenamentoSqlite', () => {
  it('carregar faz uma única leitura coerente e valida o estado', async () => {
    banco.linhas = linhasMeta();
    const armazenamento = new ArmazenamentoSqlite('conta-1');
    const estado = await armazenamento.carregar();
    expect(estado).toMatchObject({ contaId: 'conta-1', contador: 3, cursor: 2 });
    expect(banco.selects).toHaveLength(1);
    expect(banco.selects[0]).toContain('UNION ALL');
  });

  it('contador corrompido vira ErroEstadoPersistido, não NaN', async () => {
    banco.linhas = linhasMeta('abc');
    const armazenamento = new ArmazenamentoSqlite('conta-1');
    await expect(armazenamento.carregar()).rejects.toBeInstanceOf(
      ErroEstadoPersistido,
    );
  });

  it('salvar com erro executa ROLLBACK e propaga', async () => {
    const armazenamento = new ArmazenamentoSqlite('conta-1');
    await armazenamento.carregar();
    banco.executes = [];
    banco.falharEm = 'INSERT INTO meta';

    await expect(armazenamento.salvar(estadoValido())).rejects.toThrow(
      'falha simulada',
    );
    expect(banco.executes).toHaveLength(2);
    expect(banco.executes[1]).toBe('ROLLBACK');
  });

  it('apagar entra na mesma FIFO do salvar', async () => {
    const armazenamento = new ArmazenamentoSqlite('conta-1');
    await armazenamento.carregar();
    banco.eventos = [];
    banco.atrasoSalvarMs = 20;

    const salvar = armazenamento.salvar(estadoValido());
    const apagar = armazenamento.apagar();
    await Promise.all([salvar, apagar]);

    expect(banco.eventos).toEqual([
      'inicio:salvar',
      'fim:salvar',
      'inicio:apagar',
      'fim:apagar',
    ]);
  });
});
