import {
  pullResponseSchema,
  pushResponseSchema,
  type OperacaoPush,
  type PullResponse,
  type PushResponse,
} from '@estudos/protocol';

/**
 * Erro de transporte já classificado para o motor decidir:
 * - `status` ausente = rede caiu (offline), repetível;
 * - 401 = sessão expirada, NÃO repetível (exige login de novo);
 * - 400/409 com `opId` = op recusada pelo servidor (quarentena);
 * - 408/429/5xx = repetível com backoff.
 */
export class ErroTransporte extends Error {
  readonly status: number | null;
  readonly opId: string | null;
  readonly repetivel: boolean;

  constructor(
    mensagem: string,
    opcoes: {
      status?: number | null;
      opId?: string | null;
      repetivel?: boolean;
    } = {},
  ) {
    super(mensagem);
    this.name = 'ErroTransporte';
    this.status = opcoes.status ?? null;
    this.opId = opcoes.opId ?? null;
    this.repetivel =
      opcoes.repetivel ??
      (this.status === null ||
        this.status === 408 ||
        this.status === 429 ||
        this.status >= 500);
  }
}

/** Transporte de sync atrás de interface: o motor nunca fala HTTP direto. */
export interface TransporteSync {
  push(deviceId: string, ops: OperacaoPush[]): Promise<PushResponse>;
  pull(cursor: number): Promise<PullResponse>;
}

export interface OpcoesTransporteFetch {
  /** Ex.: `https://focusmind-api.studyplanner024.workers.dev` (sem barra final). */
  baseUrl: string;
  /** Token Bearer assinado da sessão; `null` manda sem header (vai dar 401). */
  obterToken: () => string | null | Promise<string | null>;
  /** Injetável para teste; padrão é o `fetch` global. */
  fetchFn?: typeof fetch;
  /**
   * Timeout de cada requisição em ms (token + fetch + corpo); injetável
   * para teste. Padrão 30s. Estourar vira erro repetível de rede.
   */
  timeoutMs?: number;
}

const TIMEOUT_PADRAO_MS = 30_000;

/**
 * Roda uma requisição com prazo: aborta o fetch via AbortSignal e também
 * rejeita por corrida, para token/corpo travados não pendurarem o sync.
 */
async function comTimeout<T>(
  timeoutMs: number,
  executar: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controlador = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const prazo = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controlador.abort();
      reject(
        new ErroTransporte('tempo esgotado na requisição', {
          repetivel: true,
        }),
      );
    }, timeoutMs);
  });
  try {
    return await Promise.race([executar(controlador.signal), prazo]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Adaptador fino sobre `fetch`: monta as rotas do backend, anexa o Bearer,
 * valida as respostas com os schemas do protocolo e traduz HTTP para
 * `ErroTransporte` (incluindo o `opId` que o servidor devolve em 400/409).
 */
export function criarTransporteFetch(
  opcoes: OpcoesTransporteFetch,
): TransporteSync {
  const fetchFn = opcoes.fetchFn ?? fetch;
  const base = opcoes.baseUrl.replace(/\/+$/, '');

  async function requisitar(caminho: string, init: RequestInit): Promise<unknown> {
    const { resposta, corpo } = await comTimeout(
      opcoes.timeoutMs ?? TIMEOUT_PADRAO_MS,
      async (signal) => {
        const token = await opcoes.obterToken();
        let respostaFetch: Response;
        try {
          respostaFetch = await fetchFn(`${base}${caminho}`, {
            ...init,
            signal,
            headers: {
              'Content-Type': 'application/json',
              ...(token === null ? {} : { Authorization: `Bearer ${token}` }),
              ...(init.headers as Record<string, string> | undefined),
            },
          });
        } catch (erro) {
          if (erro instanceof ErroTransporte) throw erro;
          // Sem status: rede indisponível. Não vaza detalhe nem conteúdo.
          throw new ErroTransporte('rede indisponível');
        }
        const corpoFetch: unknown = await respostaFetch
          .json()
          .catch(() => null);
        return { resposta: respostaFetch, corpo: corpoFetch };
      },
    );
    if (!resposta.ok) {
      const detalhe =
        typeof corpo === 'object' && corpo !== null
          ? (corpo as { erro?: unknown; opId?: unknown })
          : {};
      throw new ErroTransporte(
        typeof detalhe.erro === 'string'
          ? detalhe.erro
          : `HTTP ${resposta.status}`,
        {
          status: resposta.status,
          opId: typeof detalhe.opId === 'string' ? detalhe.opId : null,
        },
      );
    }
    return corpo;
  }

  return {
    async push(deviceId, ops) {
      const corpo = await requisitar('/sync/push', {
        method: 'POST',
        body: JSON.stringify({ deviceId, ops }),
      });
      const resultado = pushResponseSchema.safeParse(corpo);
      if (!resultado.success) {
        throw new ErroTransporte('resposta de push inválida', {
          repetivel: false,
        });
      }
      return resultado.data;
    },
    async pull(cursor) {
      const corpo = await requisitar(`/sync/pull?cursor=${cursor}`, {
        method: 'GET',
      });
      const resultado = pullResponseSchema.safeParse(corpo);
      if (!resultado.success) {
        throw new ErroTransporte('resposta de pull inválida', {
          repetivel: false,
        });
      }
      return resultado.data;
    },
  };
}

/**
 * Fonte de avisos de mudança (WebSocket `/ws`). O aviso NUNCA carrega dados:
 * ele só dispara um pull no motor, que busca as mudanças pela rota normal.
 */
export interface FonteAvisos {
  iniciar(aoAvisar: () => void): void;
  parar(): void;
}

/** Recorte mínimo de WebSocket usado pelo adaptador (injetável em teste). */
export interface SocketAvisos {
  onopen: (() => void) | null;
  onmessage: (() => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
  close(): void;
}

export interface OpcoesFonteAvisosWebSocket {
  /**
   * URL do `/ws`, resolvida a cada (re)conexão — no desktop ela carrega
   * um ticket de uso único recém-emitido (ver criarObterUrlWsTicket);
   * o token de sessão nunca vai em query string.
   */
  obterUrl: () => string | Promise<string>;
  /** Injetável para teste; padrão é o `WebSocket` global. */
  criarSocket?: (url: string) => SocketAvisos;
  /** Injetável para teste (sem timers reais). */
  sleep?: (ms: number) => Promise<void>;
  /** Injetável para teste; padrão `Math.random`. */
  aleatorio?: () => number;
  backoffBaseMs?: number;
  backoffTetoMs?: number;
}

const sleepPadrao = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Adaptador WebSocket da fonte de avisos, com reconexão em backoff
 * exponencial com teto e jitter. Qualquer mensagem vira só "há mudança";
 * o conteúdo é ignorado por construção.
 */
export function criarFonteAvisosWebSocket(
  opcoes: OpcoesFonteAvisosWebSocket,
): FonteAvisos {
  const criarSocket =
    opcoes.criarSocket ??
    ((url: string) => new WebSocket(url) as unknown as SocketAvisos);
  const sleep = opcoes.sleep ?? sleepPadrao;
  const aleatorio = opcoes.aleatorio ?? Math.random;
  const baseMs = opcoes.backoffBaseMs ?? 1_000;
  const tetoMs = opcoes.backoffTetoMs ?? 30_000;

  let ativo = false;
  let socket: SocketAvisos | null = null;
  let tentativas = 0;
  let aoAvisar: (() => void) | null = null;
  // Geração invalida conectar/reconexão pendentes de um ciclo anterior:
  // parar()+iniciar() nunca vaza socket nem duplica conexão.
  let geracao = 0;

  async function conectar(minhaGeracao: number): Promise<void> {
    if (!ativo || minhaGeracao !== geracao) return;
    let url: string;
    try {
      url = await opcoes.obterUrl();
    } catch {
      agendarReconexao(minhaGeracao);
      return;
    }
    if (!ativo || minhaGeracao !== geracao) return;
    let atual: SocketAvisos;
    try {
      atual = criarSocket(url);
    } catch {
      agendarReconexao(minhaGeracao);
      return;
    }
    socket = atual;
    atual.onopen = () => {
      if (socket !== atual || !ativo) return;
      tentativas = 0;
      // (Re)conectou: sincroniza já, sem esperar o próximo aviso — pode
      // ter havido mudança enquanto o socket estava fora.
      aoAvisar?.();
    };
    atual.onmessage = () => {
      if (socket !== atual || !ativo) return;
      aoAvisar?.();
    };
    atual.onclose = () => {
      if (socket !== atual) return;
      socket = null;
      agendarReconexao(minhaGeracao);
    };
    atual.onerror = () => {
      if (socket === atual) atual.close();
    };
  }

  function agendarReconexao(minhaGeracao: number): void {
    if (!ativo || minhaGeracao !== geracao) return;
    tentativas += 1;
    const espera =
      Math.min(tetoMs, baseMs * 2 ** (tentativas - 1)) *
      (0.5 + aleatorio() * 0.5);
    void sleep(espera).then(() => conectar(minhaGeracao));
  }

  return {
    iniciar(callback) {
      aoAvisar = callback;
      if (ativo) return;
      ativo = true;
      geracao += 1;
      void conectar(geracao);
    },
    parar() {
      ativo = false;
      geracao += 1;
      aoAvisar = null;
      const atual = socket;
      socket = null;
      atual?.close();
    },
  };
}

/**
 * Resolve a URL do WebSocket buscando um ticket novo a cada conexão:
 * POST /ws/ticket com o Bearer da sessão, depois `wss://.../ws?ticket=`.
 * Ticket é de uso único e dura ≤60s, então reconexão sempre pede outro.
 */
export function criarObterUrlWsTicket(opcoes: OpcoesTransporteFetch): () => Promise<string> {
  const fetchFn = opcoes.fetchFn ?? fetch;
  const base = opcoes.baseUrl.replace(/\/+$/, '');
  return async () => {
    const { resposta, corpo } = await comTimeout(
      opcoes.timeoutMs ?? TIMEOUT_PADRAO_MS,
      async (signal) => {
        const token = await opcoes.obterToken();
        let respostaFetch: Response;
        try {
          respostaFetch = await fetchFn(`${base}/ws/ticket`, {
            method: 'POST',
            signal,
            headers: {
              'Content-Type': 'application/json',
              ...(token === null ? {} : { Authorization: `Bearer ${token}` }),
            },
          });
        } catch (erro) {
          if (erro instanceof ErroTransporte) throw erro;
          throw new ErroTransporte('rede indisponível');
        }
        const corpoFetch: unknown = await respostaFetch
          .json()
          .catch(() => null);
        return { resposta: respostaFetch, corpo: corpoFetch };
      },
    );
    const ticket = typeof corpo === 'object' && corpo !== null
      ? (corpo as { ticket?: unknown }).ticket
      : null;
    if (!resposta.ok || typeof ticket !== 'string' || ticket === '') {
      throw new ErroTransporte('não foi possível obter ticket do WebSocket', {
        status: resposta.status,
      });
    }
    const baseWs = base.replace(/^http/, 'ws');
    return `${baseWs}/ws?ticket=${encodeURIComponent(ticket)}`;
  };
}
