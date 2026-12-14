import {
  operacaoPushSchema,
  registroSchema,
  validarDadosCompletos,
  type OperacaoPush,
  type RegistroSincronizado,
} from '@estudos/protocol';

/** Operação recusada pelo servidor (400/409), guardada fora da fila. */
export interface OperacaoRejeitada {
  op: OperacaoPush;
  status: number;
  mensagem: string;
  rejeitadaEm: string;
}

/**
 * Estado completo da loja local de UMA conta.
 *
 * É o contrato de persistência do motor: o adaptador SQLite (fatia 3.2,
 * um arquivo por conta) pode mapear isto para tabelas, mas precisa gravar
 * o estado inteiro de forma atômica e serializada (FIFO) — registro, fila,
 * cursor e contador do relógio nunca podem ficar dessincronizados entre si
 * após um crash, senão o relógio reutiliza contador ou a fila perde op já
 * aplicada localmente.
 */
export interface EstadoPersistido {
  versao: 1;
  contaId: string;
  /** Estável por aparelho: gerado uma vez, na primeira abertura da loja. */
  deviceId: string;
  /** Contador do relógio lógico; só cresce, nunca reutiliza após reinício. */
  contador: number;
  /** Cursor do pull: última mudança remota já persistida localmente. */
  cursor: number;
  registros: RegistroSincronizado[];
  /** Ops locais ainda não aceitas pelo servidor, em ordem de escrita. */
  fila: OperacaoPush[];
  /** Ops recusadas pelo servidor; visíveis, nunca descartadas em silêncio. */
  quarentena: OperacaoRejeitada[];
  ultimaSincronizacaoEm: string | null;
}

/**
 * Interface de armazenamento da loja local. O motor não conhece Tauri nem
 * SQLite: nesta fatia só existe a implementação em memória serializável
 * (testes); o adaptador SQLite entra na 3.2 atrás desta mesma interface.
 */
export interface ArmazenamentoSync {
  /** Estado gravado, ou `null` na primeira abertura desta conta. */
  carregar(): Promise<EstadoPersistido | null>;
  /** Grava o estado inteiro atomicamente. */
  salvar(estado: EstadoPersistido): Promise<void>;
  /** Apaga a loja local da conta (exclusão de conta). Opcional. */
  apagar?(): Promise<void>;
}

/**
 * Erro tipado e recuperável de estado persistido inválido/corrompido.
 * Quem abre a loja pode oferecer apagar e recriar a loja local em vez de
 * o app brickar (ex.: contador NaN vindo de meta corrompida).
 */
export class ErroEstadoPersistido extends Error {
  readonly codigo = 'estado-invalido' as const;
  readonly erros: string[];

  constructor(erros: string[]) {
    super(`estado persistido inválido: ${erros.join('; ')}`);
    this.name = 'ErroEstadoPersistido';
    this.erros = erros;
  }
}

function ehObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === 'object' && valor !== null && !Array.isArray(valor);
}

function ehInteiroNaoNegativo(valor: unknown): valor is number {
  return (
    typeof valor === 'number' &&
    Number.isSafeInteger(valor) &&
    valor >= 0
  );
}

/**
 * Valida um valor desconhecido como `EstadoPersistido` e devolve uma cópia
 * normalizada pelos schemas do protocolo. Lança `ErroEstadoPersistido`
 * listando todos os problemas encontrados. Contador acima do teto do
 * protocolo NÃO é inválido aqui: o motor faz clamp na abertura para uma
 * loja envenenada por relógio remoto não brickar a escrita local.
 */
export function validarEstadoPersistido(valor: unknown): EstadoPersistido {
  const erros: string[] = [];
  if (!ehObjeto(valor)) {
    throw new ErroEstadoPersistido(['estado não é um objeto']);
  }
  if (valor.versao !== 1) erros.push('versao precisa ser 1');
  if (typeof valor.contaId !== 'string' || valor.contaId === '') {
    erros.push('contaId ausente ou vazio');
  }
  if (typeof valor.deviceId !== 'string' || valor.deviceId === '') {
    erros.push('deviceId ausente ou vazio');
  }
  if (!ehInteiroNaoNegativo(valor.contador)) {
    erros.push('contador precisa ser inteiro >= 0');
  }
  if (!ehInteiroNaoNegativo(valor.cursor)) {
    erros.push('cursor precisa ser inteiro >= 0');
  }
  if (
    valor.ultimaSincronizacaoEm !== null &&
    typeof valor.ultimaSincronizacaoEm !== 'string'
  ) {
    erros.push('ultimaSincronizacaoEm precisa ser string ou null');
  }

  const registros: RegistroSincronizado[] = [];
  if (!Array.isArray(valor.registros)) {
    erros.push('registros precisa ser uma lista');
  } else {
    const chaves = new Set<string>();
    valor.registros.forEach((bruto, indice) => {
      const resultado = registroSchema.safeParse(bruto);
      if (!resultado.success) {
        erros.push(`registros[${indice}] inválido para o protocolo`);
        return;
      }
      const registro = resultado.data;
      const chaveRegistro = `${registro.entity}:${registro.id}`;
      if (chaves.has(chaveRegistro)) {
        erros.push(`registro duplicado: ${chaveRegistro}`);
        return;
      }
      chaves.add(chaveRegistro);
      // Registro local vivo é sempre completo (create completo numa op só);
      // fragmentado em disco é corrupção, não estado válido.
      if (!registro.deleted && registro.data !== null) {
        const completo = validarDadosCompletos(registro.entity, registro.data);
        if (!completo.ok) {
          erros.push(
            `registros[${indice}] (${chaveRegistro}) com dados incompletos/inválidos`,
          );
          return;
        }
      }
      registros.push(registro);
    });
  }

  const fila: OperacaoPush[] = [];
  if (!Array.isArray(valor.fila)) {
    erros.push('fila precisa ser uma lista');
  } else {
    const opIds = new Set<string>();
    valor.fila.forEach((bruto, indice) => {
      const resultado = operacaoPushSchema.safeParse(bruto);
      if (!resultado.success) {
        erros.push(`fila[${indice}] inválida para o protocolo`);
        return;
      }
      if (opIds.has(resultado.data.opId)) {
        erros.push(`opId duplicado na fila: ${resultado.data.opId}`);
        return;
      }
      opIds.add(resultado.data.opId);
      fila.push(resultado.data);
    });
  }

  const quarentena: OperacaoRejeitada[] = [];
  if (!Array.isArray(valor.quarentena)) {
    erros.push('quarentena precisa ser uma lista');
  } else {
    valor.quarentena.forEach((bruto, indice) => {
      if (!ehObjeto(bruto)) {
        erros.push(`quarentena[${indice}] não é um objeto`);
        return;
      }
      const op = operacaoPushSchema.safeParse(bruto.op);
      if (!op.success) {
        erros.push(`quarentena[${indice}].op inválida para o protocolo`);
        return;
      }
      if (!ehInteiroNaoNegativo(bruto.status) || bruto.status === 0) {
        erros.push(`quarentena[${indice}].status inválido`);
        return;
      }
      if (typeof bruto.mensagem !== 'string') {
        erros.push(`quarentena[${indice}].mensagem inválida`);
        return;
      }
      if (typeof bruto.rejeitadaEm !== 'string') {
        erros.push(`quarentena[${indice}].rejeitadaEm inválida`);
        return;
      }
      quarentena.push({
        op: op.data,
        status: bruto.status,
        mensagem: bruto.mensagem,
        rejeitadaEm: bruto.rejeitadaEm,
      });
    });
  }

  if (erros.length > 0) throw new ErroEstadoPersistido(erros);
  return {
    versao: 1,
    contaId: valor.contaId as string,
    deviceId: valor.deviceId as string,
    contador: valor.contador as number,
    cursor: valor.cursor as number,
    registros,
    fila,
    quarentena,
    ultimaSincronizacaoEm: valor.ultimaSincronizacaoEm as string | null,
  };
}

function clonar<T>(valor: T): T {
  return structuredClone(valor);
}

/**
 * Armazenamento em memória, serializável para JSON. Serve aos testes e à
 * simulação de reinício: `new ArmazenamentoMemoria(antigo.serializar())`
 * restaura exatamente o que estava gravado.
 */
export class ArmazenamentoMemoria implements ArmazenamentoSync {
  private estado: EstadoPersistido | null;

  constructor(serializado?: string) {
    if (serializado === undefined) {
      this.estado = null;
      return;
    }
    let bruto: unknown;
    try {
      bruto = JSON.parse(serializado) as unknown;
    } catch {
      throw new ErroEstadoPersistido(['JSON serializado ilegível']);
    }
    this.estado = bruto === null ? null : validarEstadoPersistido(bruto);
  }

  async carregar(): Promise<EstadoPersistido | null> {
    return this.estado === null
      ? null
      : validarEstadoPersistido(clonar(this.estado));
  }

  async salvar(estado: EstadoPersistido): Promise<void> {
    // Sem validar a cada gravação (custo O(loja) por escrita); a validação
    // completa acontece na abertura/carregar.
    this.estado = clonar(estado);
  }

  async apagar(): Promise<void> {
    this.estado = null;
  }

  /** JSON do estado gravado (`null` serializa como a string "null"). */
  serializar(): string {
    return JSON.stringify(this.estado);
  }
}
