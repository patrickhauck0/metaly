import {
  ErroEstadoPersistido,
  validarEstadoPersistido,
  type ArmazenamentoSync,
  type EstadoPersistido,
} from '../sync/index';
import { ehTauri } from './ambiente';

/**
 * Adaptador SQLite (plugin-sql) da loja de UMA conta:
 * arquivo `sqlite:conta-<userId>.db`, tabelas records/ops_queue/meta/
 * quarentena mapeando o EstadoPersistido do motor.
 *
 * Gravação do estado inteiro serializada FIFO: cada salvar() entra numa
 * fila e executa como UM único execute() com BEGIN..COMMIT embutidos na
 * mesma chamada (nada de BEGIN/COMMIT soltos entre chamadas, que o pool
 * do plugin poderia intercalar). Assim registro, fila, cursor e contador
 * nunca dessincronizam entre si após crash.
 *
 * As tabelas são criadas com CREATE TABLE IF NOT EXISTS na abertura: o
 * nome do arquivo depende da conta, então não dá para pré-registrar
 * migrations por nome no Rust (add_migrations é por arquivo exato).
 */
const DDL = [
  `CREATE TABLE IF NOT EXISTS records (
     entity TEXT NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL,
     PRIMARY KEY (entity, id))`,
  `CREATE TABLE IF NOT EXISTS ops_queue (
     pos INTEGER PRIMARY KEY, json TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS meta (
     chave TEXT PRIMARY KEY, valor TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS quarentena (
     pos INTEGER PRIMARY KEY, json TEXT NOT NULL)`,
];

function literal(valor: string): string {
  return `'${valor.replace(/'/g, "''")}'`;
}

interface BancoMinimo {
  execute(sql: string, valores?: unknown[]): Promise<unknown>;
  select<T>(sql: string, valores?: unknown[]): Promise<T>;
}

export class ArmazenamentoSqlite implements ArmazenamentoSync {
  private banco: BancoMinimo | null = null;
  private fila: Promise<unknown> = Promise.resolve();

  constructor(private readonly contaId: string) {}

  private async abrir(): Promise<BancoMinimo> {
    if (this.banco) return this.banco;
    const { default: Database } = await import('@tauri-apps/plugin-sql');
    const db = await Database.load(`sqlite:conta-${this.contaId}.db`);
    for (const ddl of DDL) await db.execute(ddl);
    this.banco = db as unknown as BancoMinimo;
    return this.banco;
  }

  /** Todas as operações passam pela mesma FIFO: carregar/salvar/apagar. */
  private enfileirar<T>(tarefa: () => Promise<T>): Promise<T> {
    const resultado = this.fila.then(tarefa, tarefa);
    this.fila = resultado.catch(() => undefined);
    return resultado;
  }

  carregar(): Promise<EstadoPersistido | null> {
    return this.enfileirar(async () => {
      const db = await this.abrir();
      // Uma única leitura (um SELECT): snapshot coerente de meta,
      // registros, fila e quarentena, sem janela entre tabelas.
      const linhas = await db.select<
        { tipo: string; pos: number; chave: string; valor: string }[]
      >(
        `SELECT tipo, pos, chave, valor FROM (
           SELECT 'meta' AS tipo, 0 AS pos, chave, valor FROM meta
           UNION ALL
           SELECT 'records', 0, entity || ':' || id, json FROM records
           UNION ALL
           SELECT 'fila', pos, '', json FROM ops_queue
           UNION ALL
           SELECT 'quarentena', pos, '', json FROM quarentena
         ) ORDER BY tipo, pos`,
      );
      const meta = new Map<string, string>();
      const registrosBrutos: string[] = [];
      const filaBruta: string[] = [];
      const quarentenaBruta: string[] = [];
      for (const linha of linhas) {
        if (linha.tipo === 'meta') meta.set(linha.chave, linha.valor);
        else if (linha.tipo === 'records') registrosBrutos.push(linha.valor);
        else if (linha.tipo === 'fila') filaBruta.push(linha.valor);
        else if (linha.tipo === 'quarentena') {
          quarentenaBruta.push(linha.valor);
        }
      }
      if (!meta.has('contaId')) return null;
      const parse = (bruto: string, onde: string): unknown => {
        try {
          return JSON.parse(bruto) as unknown;
        } catch {
          throw new ErroEstadoPersistido([`JSON ilegível em ${onde}`]);
        }
      };
      // Validação completa: contador/cursor NaN, JSON quebrado ou registro
      // fragmentado viram ErroEstadoPersistido recuperável, não brick.
      return validarEstadoPersistido({
        versao: 1,
        contaId: meta.get('contaId'),
        deviceId: meta.get('deviceId'),
        contador: Number(meta.get('contador')),
        cursor: Number(meta.get('cursor')),
        registros: registrosBrutos.map((json) => parse(json, 'records')),
        fila: filaBruta.map((json) => parse(json, 'ops_queue')),
        quarentena: quarentenaBruta.map((json) => parse(json, 'quarentena')),
        ultimaSincronizacaoEm: meta.get('ultimaSincronizacaoEm') || null,
      });
    });
  }

  apagar(): Promise<void> {
    // Mesma FIFO do salvar: apagar nunca intercala com uma gravação.
    return this.enfileirar(async () => {
      const db = await this.abrir();
      try {
        await db.execute(
          'BEGIN; DELETE FROM records; DELETE FROM ops_queue;'
          + ' DELETE FROM quarentena; DELETE FROM meta; COMMIT',
        );
      } catch (erro) {
        await db.execute('ROLLBACK').catch(() => undefined);
        throw erro;
      }
    });
  }

  salvar(estado: EstadoPersistido): Promise<void> {
    // Validação completa é na abertura (carregar), não a cada gravação.
    const copia = JSON.parse(JSON.stringify(estado)) as EstadoPersistido;
    return this.enfileirar(async () => {
      const db = await this.abrir();
      const partes: string[] = [
        'BEGIN',
        'DELETE FROM records',
        'DELETE FROM ops_queue',
        'DELETE FROM quarentena',
        'DELETE FROM meta',
      ];
      for (const r of copia.registros) {
        partes.push(
          `INSERT INTO records (entity, id, json) VALUES (${literal(r.entity)}, ${literal(r.id)}, ${literal(JSON.stringify(r))})`,
        );
      }
      copia.fila.forEach((op, pos) => {
        partes.push(
          `INSERT INTO ops_queue (pos, json) VALUES (${pos}, ${literal(JSON.stringify(op))})`,
        );
      });
      copia.quarentena.forEach((item, pos) => {
        partes.push(
          `INSERT INTO quarentena (pos, json) VALUES (${pos}, ${literal(JSON.stringify(item))})`,
        );
      });
      const meta: Record<string, string> = {
        contaId: copia.contaId,
        deviceId: copia.deviceId,
        contador: String(copia.contador),
        cursor: String(copia.cursor),
        ultimaSincronizacaoEm: copia.ultimaSincronizacaoEm ?? '',
      };
      for (const [chave, valor] of Object.entries(meta)) {
        partes.push(
          `INSERT INTO meta (chave, valor) VALUES (${literal(chave)}, ${literal(valor)})`,
        );
      }
      partes.push('COMMIT');
      try {
        await db.execute(partes.join(';\n'));
      } catch (erro) {
        // Sem ROLLBACK a transação ficaria aberta na conexão e o próximo
        // BEGIN falharia; o estado anterior permanece intacto.
        await db.execute('ROLLBACK').catch(() => undefined);
        throw erro;
      }
    });
  }
}

/**
 * Fallback fora do Tauri (desenvolvimento da UI no navegador):
 * memória + localStorage por conta. Nunca usado no app instalado.
 */
export class ArmazenamentoDev implements ArmazenamentoSync {
  constructor(private readonly contaId: string) {}
  private chave(): string { return `metaly-dev-loja-${this.contaId}`; }
  async carregar(): Promise<EstadoPersistido | null> {
    const bruto = localStorage.getItem(this.chave());
    if (!bruto) return null;
    let valor: unknown;
    try {
      valor = JSON.parse(bruto) as unknown;
    } catch {
      throw new ErroEstadoPersistido(['JSON ilegível na loja dev']);
    }
    return validarEstadoPersistido(valor);
  }
  async salvar(estado: EstadoPersistido): Promise<void> {
    localStorage.setItem(this.chave(), JSON.stringify(estado));
  }
  async apagar(): Promise<void> {
    localStorage.removeItem(this.chave());
  }
}

export function criarArmazenamento(contaId: string): ArmazenamentoSync {
  return ehTauri() ? new ArmazenamentoSqlite(contaId) : new ArmazenamentoDev(contaId);
}
