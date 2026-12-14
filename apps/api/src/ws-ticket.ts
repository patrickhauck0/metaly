/**
 * Ticket de WebSocket: credencial aleatória de uso único e vida curta
 * (≤60s) emitida para uma sessão já autenticada por Bearer. O cliente
 * conecta em `GET /ws?ticket=...` — o token de sessão nunca vai em
 * query string. O ticket em si também não é guardado: só o hash
 * SHA-256 dele fica no Durable Object do usuário, então vazar o
 * armazenamento não entrega ticket utilizável.
 */

export const VALIDADE_TICKET_WS_MS = 60_000;

export interface TicketWs {
  /** Valor entregue ao cliente uma única vez; nunca persistido/logado. */
  ticket: string;
  /** Hash (hex) sob o qual o ticket fica guardado. */
  hash: string;
  expiraEm: string;
}

export interface RegistroTicketWs {
  sessaoExpiraEm: string;
  expiraEmMs: number;
}

function base64Url(bytes: Uint8Array): string {
  let binario = '';
  for (const b of bytes) binario += String.fromCharCode(b);
  return btoa(binario).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function hashTicketWs(ticket: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(ticket),
  );
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function assinarTicketWs(corpo: string, segredo: string): Promise<string> {
  const chave = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(segredo),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const assinatura = await crypto.subtle.sign(
    'HMAC',
    chave,
    new TextEncoder().encode(corpo),
  );
  return base64Url(new Uint8Array(assinatura));
}

/**
 * Confere formato e assinatura HMAC do ticket ANTES de rotear ao
 * Durable Object: prefixo forjado não instancia DO arbitrário. O uso
 * único continua valendo — quem consome é o DO, pelo hash.
 */
export async function assinaturaTicketWsValida(
  ticket: string,
  segredo: string,
): Promise<boolean> {
  const partes = ticket.split('.');
  if (partes.length !== 3) return false;
  const [userId, aleatorio, assinatura] = partes as [string, string, string];
  if (!/^[A-Za-z0-9_-]+$/.test(userId)) return false;
  if (!/^[A-Za-z0-9_-]{43}$/.test(aleatorio)) return false;
  if (!/^[A-Za-z0-9_-]{43}$/.test(assinatura)) return false;
  const esperada = await assinarTicketWs(`${userId}.${aleatorio}`, segredo);
  if (esperada.length !== assinatura.length) return false;
  let diferenca = 0;
  for (let i = 0; i < esperada.length; i++) {
    diferenca |= esperada.charCodeAt(i) ^ assinatura.charCodeAt(i);
  }
  return diferenca === 0;
}

export async function gerarTicketWs(
  userId: string,
  agoraMs: number,
  segredo: string,
): Promise<TicketWs> {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  // O prefixo é o userId (não é segredo): é ele que roteia a conexão
  // para o Durable Object do usuário, onde o hash do ticket inteiro
  // fica guardado. A assinatura HMAC (segredo do servidor) é conferida
  // antes do roteamento, então prefixo forjado não instancia DO.
  const corpo = `${userId}.${base64Url(bytes)}`;
  const ticket = `${corpo}.${await assinarTicketWs(corpo, segredo)}`;
  return {
    ticket,
    hash: await hashTicketWs(ticket),
    expiraEm: new Date(agoraMs + VALIDADE_TICKET_WS_MS).toISOString(),
  };
}

/** Ticket válido = existe, não expirou e a sessão de origem segue viva. */
export function ticketWsValido(
  registro: RegistroTicketWs | undefined,
  agoraMs: number,
): registro is RegistroTicketWs {
  if (!registro) return false;
  if (registro.expiraEmMs <= agoraMs) return false;
  const sessaoExpiraMs = Date.parse(registro.sessaoExpiraEm);
  return !Number.isNaN(sessaoExpiraMs) && sessaoExpiraMs > agoraMs;
}

/** Extrai o userId de roteamento do ticket; `null` se malformado. */
export function usuarioDoTicketWs(ticket: string): string | null {
  const partes = ticket.split('.');
  if (partes.length !== 3) return null;
  const userId = partes[0] as string;
  return /^[A-Za-z0-9_-]+$/.test(userId) ? userId : null;
}
