import { DurableObject } from 'cloudflare:workers';
import type { PushRequest, PushResponse } from '@estudos/protocol';
import { criarDbNeon } from './db/client';
import { exigir } from './env';
import type { Env } from './env';
import {
  ErroPush,
  HEADER_SESSAO_EXPIRA_INTERNO,
  HEADER_USUARIO_INTERNO,
  processarPush,
} from './sync-service';
import type { PushRecusado } from './sync-service';
import {
  gerarTicketWs,
  hashTicketWs,
  ticketWsValido,
  type RegistroTicketWs,
} from './ws-ticket';

interface AttachmentSocket {
  userId: string;
  sessionExpiresAt: string;
}

/**
 * Durable Object por usuário: sequenciador do push e notificador
 * WebSocket no mesmo objeto. Single-threaded por conta, então pushes
 * concorrentes de aparelhos diferentes são serializados aqui.
 *
 * O socket só avisa "há mudanças, faça pull" — nunca carrega dados.
 * Não existe rota pública de notify: quem notifica é o próprio push.
 */
export class SyncDO extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Ping/pong de protocolo sem acordar o objeto hibernado.
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair('ping', 'pong'),
    );
  }

  /** RPC chamada pelo Worker após validar a sessão. */
  async push(
    userId: string,
    request: PushRequest,
  ): Promise<PushResponse | PushRecusado> {
    const db = criarDbNeon(exigir(this.env, 'DATABASE_URL'));
    let resultado;
    try {
      resultado = await processarPush(db, userId, request);
    } catch (err) {
      // Erro tipado não atravessa o RPC: devolve a forma serializável.
      if (err instanceof ErroPush) {
        return { erro: err.message, status: err.status, opId: err.opId };
      }
      throw err;
    }
    if (resultado.mudou) {
      this.notificar(resultado.cursor, request.deviceId);
    }
    return { aceitas: resultado.aceitas, cursor: resultado.cursor };
  }

  /**
   * Emite ticket de WebSocket para a sessão já validada pelo Worker.
   * Guardado pelo hash, com expiração curta; o valor só existe na
   * resposta ao cliente e nunca é logado.
   */
  async emitirTicketWs(
    userId: string,
    sessaoExpiraEm: string,
  ): Promise<{ ticket: string; expiraEm: string }> {
    const agora = Date.now();
    await this.limparTicketsExpirados(agora);
    const { ticket, hash, expiraEm } = await gerarTicketWs(userId, agora, exigir(this.env, 'BETTER_AUTH_SECRET'));
    const registro: RegistroTicketWs = {
      sessaoExpiraEm,
      expiraEmMs: Date.parse(expiraEm),
    };
    await this.ctx.storage.put(`ws-ticket:${hash}`, registro);
    return { ticket, expiraEm };
  }

  /**
   * Consome o ticket (uso único: apaga antes de validar a expiração,
   * então reusar — válido ou não — nunca funciona na segunda vez).
   * Devolve a expiração da sessão de origem ou `null` se recusado.
   */
  async consumirTicketWs(ticket: string): Promise<string | null> {
    if (!ticket || ticket.length > 128) return null;
    const chave = `ws-ticket:${await hashTicketWs(ticket)}`;
    const registro = await this.ctx.storage.get<RegistroTicketWs>(chave);
    if (registro !== undefined) await this.ctx.storage.delete(chave);
    if (!ticketWsValido(registro, Date.now())) return null;
    return registro.sessaoExpiraEm;
  }

  private async limparTicketsExpirados(agoraMs: number): Promise<void> {
    const todos = await this.ctx.storage.list<RegistroTicketWs>({
      prefix: 'ws-ticket:',
    });
    const expirados = [...todos.entries()]
      .filter(([, registro]) => !ticketWsValido(registro, agoraMs))
      .map(([chave]) => chave);
    if (expirados.length > 0) await this.ctx.storage.delete(expirados);
  }

  /**
   * Só upgrade WebSocket interno. O usuário e a expiração da sessão vêm
   * dos headers internos definidos pelo Worker, nunca do cliente.
   */
  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('expected websocket upgrade', { status: 426 });
    }
    const userId = request.headers.get(HEADER_USUARIO_INTERNO);
    const sessionExpiresAt = request.headers.get(HEADER_SESSAO_EXPIRA_INTERNO);
    if (!userId || !sessionExpiresAt) {
      return new Response('forbidden', { status: 403 });
    }

    const par = new WebSocketPair();
    const [cliente, servidor] = Object.values(par);
    this.ctx.acceptWebSocket(servidor);
    const attachment: AttachmentSocket = { userId, sessionExpiresAt };
    servidor.serializeAttachment(attachment);
    return new Response(null, { status: 101, webSocket: cliente });
  }

  private notificar(cursor: number, deviceIdOrigem: string): void {
    const aviso = JSON.stringify({
      type: 'changes-available',
      cursor,
      deviceIdOrigem,
    });
    const agora = Date.now();
    for (const socket of this.ctx.getWebSockets()) {
      const attachment = socket.deserializeAttachment() as AttachmentSocket | null;
      const expiraEm = attachment ? Date.parse(attachment.sessionExpiresAt) : NaN;
      if (!attachment || Number.isNaN(expiraEm) || expiraEm <= agora) {
        try {
          socket.close(1008, 'sessão expirada');
        } catch {
          // Socket já morto; o runtime limpa.
        }
        continue;
      }
      try {
        socket.send(aviso);
      } catch {
        try {
          socket.close(1011, 'falha ao notificar');
        } catch {
          // Idem.
        }
      }
    }
  }

  webSocketMessage(socket: WebSocket, mensagem: string | ArrayBuffer): void {
    // Ping textual já é respondido pelo auto-response; aceita também JSON.
    if (typeof mensagem === 'string') {
      try {
        const parsed: unknown = JSON.parse(mensagem);
        if (
          typeof parsed === 'object' &&
          parsed !== null &&
          (parsed as { type?: unknown }).type === 'ping'
        ) {
          socket.send(JSON.stringify({ type: 'pong' }));
        }
      } catch {
        // Mensagem não-JSON é ignorada: o socket é só de aviso.
      }
    }
  }

  webSocketClose(): void {}

  webSocketError(socket: WebSocket): void {
    try {
      socket.close(1011, 'erro no socket');
    } catch {
      // Idem.
    }
  }
}
