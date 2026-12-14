import { urlApi } from './ambiente';

export interface Usuario {
  id: string;
  nome: string;
  email: string;
}

export interface Sessao {
  usuario: Usuario;
  /** Token ASSINADO (header set-auth-token). O token cru do corpo não serve. */
  token: string;
}

export class ErroAuth extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = 'ErroAuth';
  }
}

export interface ClienteAuth {
  entrar(email: string, senha: string): Promise<Sessao>;
  cadastrar(nome: string, email: string, senha: string): Promise<Sessao>;
  eu(token: string): Promise<Usuario>;
  /**
   * Login Google do desktop: PKCE S256 gerado aqui, navegador do
   * sistema na página proxy do Worker, deep link de volta com código
   * de uso único e troca no endpoint do plugin electron. O código
   * nunca é logado; timeout/cancelamento limpam o listener.
   */
  entrarComGoogle(): Promise<Sessao>;
  /**
   * Se o app foi aberto pelo deep link de retorno (estava fechado),
   * retoma a troca com o PKCE pendente guardado; senão devolve null.
   */
  retomarGooglePendente?(): Promise<Sessao | null>;
  exportar(token: string): Promise<unknown>;
  excluirConta(token: string, senhaAtual?: string): Promise<void>;
  /**
   * Revoga a sessão no servidor (sign-out). Opcional na interface para
   * fakes antigos; o cliente real implementa. Falha de rede não deve
   * impedir a saída local — quem chama trata o erro.
   */
  sair?(token: string): Promise<void>;
}

/** Dependências do fluxo Google, injetáveis para teste. */
export interface DependenciasGoogle {
  abrirUrlExterna: (url: string) => Promise<void>;
  ouvirDeepLink: (aoReceber: (urls: string[]) => void) => Promise<() => void>;
  deepLinkInicial?: () => Promise<string[]>;
  timeoutMs?: number;
}

const CHAVE_GOOGLE_PENDENTE = 'metaly-google-pendente';
/** TTL curto do PKCE pendente: retorno velho não retoma login. */
export const TTL_GOOGLE_PENDENTE_MS = 10 * 60_000;

function limparGooglePendente(): void {
  try { sessionStorage.removeItem(CHAVE_GOOGLE_PENDENTE); } catch { /* ok */ }
}

function base64Url(bytes: Uint8Array): string {
  let binario = '';
  for (const b of bytes) binario += String.fromCharCode(b);
  return btoa(binario).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function aleatorioBase64Url(tamanhoBytes: number): string {
  const bytes = new Uint8Array(tamanhoBytes);
  crypto.getRandomValues(bytes);
  return base64Url(bytes);
}

/** Par PKCE S256 (verifier fica só neste aparelho, nunca sai daqui). */
export async function gerarPkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = aleatorioBase64Url(48);
  const digest = await crypto.subtle.digest(
    'SHA-256', new TextEncoder().encode(verifier),
  );
  return { verifier, challenge: base64Url(new Uint8Array(digest)) };
}

/** Extrai o código de uso único de metaly://auth/callback?token=.. */
export function codigoDoDeepLink(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'metaly:') return null;
    if (!parsed.pathname.endsWith('/auth/callback')
      && parsed.hostname !== 'auth') return null;
    return parsed.searchParams.get('token');
  } catch {
    return null;
  }
}

interface CorpoUsuario { id?: unknown; name?: unknown; email?: unknown }

function lerUsuario(bruto: unknown): Usuario {
  const u = (bruto ?? {}) as CorpoUsuario;
  if (typeof u.id !== 'string' || typeof u.email !== 'string') {
    throw new ErroAuth('Resposta inesperada do servidor. Tente de novo.');
  }
  return { id: u.id, nome: typeof u.name === 'string' ? u.name : '', email: u.email };
}

function mensagemDeErro(status: number, corpo: unknown): string {
  const detalhe =
    typeof corpo === 'object' && corpo !== null
      ? (corpo as { message?: unknown; erro?: unknown })
      : {};
  if (status === 401) return 'E-mail ou senha incorretos.';
  if (status === 422 || status === 400) {
    return typeof detalhe.message === 'string'
      ? 'Confira os dados e tente de novo.'
      : 'Confira os dados e tente de novo.';
  }
  if (status === 429) return 'Muitas tentativas. Aguarde um pouco e tente de novo.';
  return 'Algo deu errado no servidor. Tente de novo em instantes.';
}

/** Cliente de auth via fetch. Base configurável por VITE_API_URL. */
export function criarClienteAuth(
  base: string = urlApi(),
  fetchFn: typeof fetch = fetch,
  depsGoogle?: DependenciasGoogle,
): ClienteAuth {
  async function post(caminho: string, corpo: unknown): Promise<Response> {
    let resposta: Response;
    try {
      resposta = await fetchFn(`${base}${caminho}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(corpo),
      });
    } catch {
      throw new ErroAuth('Sem conexão com o servidor. Confira sua internet.');
    }
    if (!resposta.ok) {
      throw new ErroAuth(mensagemDeErro(resposta.status, await resposta.json().catch(() => null)));
    }
    return resposta;
  }

  async function sessaoDe(resposta: Response): Promise<Sessao> {
    const token = resposta.headers.get('set-auth-token');
    const corpo: unknown = await resposta.json().catch(() => null);
    if (!token) {
      throw new ErroAuth('O servidor não devolveu a sessão. Tente entrar de novo.');
    }
    const usuarioBruto =
      typeof corpo === 'object' && corpo !== null
        ? (corpo as { user?: unknown }).user
        : null;
    return { usuario: lerUsuario(usuarioBruto), token };
  }

  async function trocarCodigoGoogle(
    codigo: string, verifier: string, state: string,
  ): Promise<Sessao> {
    // O código é base64url de {identifier, state} (plugin electron):
    // confere o state antes de trocar; código nunca vai para log.
    let identifier: string;
    try {
      const decodificado = JSON.parse(
        atob(codigo.replace(/-/g, '+').replace(/_/g, '/')),
      ) as { identifier?: unknown; state?: unknown };
      if (typeof decodificado.identifier !== 'string'
        || decodificado.state !== state) {
        throw new Error('state divergente');
      }
      identifier = decodificado.identifier;
    } catch {
      limparGooglePendente();
      throw new ErroAuth('Retorno do login inválido. Tente entrar de novo.');
    }

    let resposta: Response;
    try {
      resposta = await fetchFn(`${base}/api/auth/electron/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: identifier,
          state,
          code_verifier: verifier,
        }),
      });
    } catch {
      limparGooglePendente();
      throw new ErroAuth('Sem conexão com o servidor. Confira sua internet.');
    }
    if (!resposta.ok) {
      limparGooglePendente();
      throw new ErroAuth(
        'O login com Google não foi concluído. Tente de novo.',
      );
    }
    try {
      const sessao = await sessaoDe(resposta);
      limparGooglePendente();
      return sessao;
    } catch (e) {
      limparGooglePendente();
      throw e;
    }
  }

  return {
    async entrar(email, senha) {
      return sessaoDe(await post('/api/auth/sign-in/email', { email, password: senha }));
    },
    async cadastrar(nome, email, senha) {
      return sessaoDe(
        await post('/api/auth/sign-up/email', { name: nome, email, password: senha }),
      );
    },
    async eu(token) {
      let resposta: Response;
      try {
        resposta = await fetchFn(`${base}/me`, {
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        throw new ErroAuth('Sem conexão com o servidor. Confira sua internet.');
      }
      if (!resposta.ok) throw new ErroAuth('Sua sessão expirou. Entre de novo.');
      const corpo: unknown = await resposta.json().catch(() => null);
      // /me devolve {id,email,name} direto.
      return lerUsuario(corpo);
    },
    async entrarComGoogle() {
      const deps = depsGoogle ?? (await dependenciasGooglePadrao());
      const { verifier, challenge } = await gerarPkce();
      const state = aleatorioBase64Url(24);
      try {
        sessionStorage.setItem(
          CHAVE_GOOGLE_PENDENTE, JSON.stringify({ verifier, state, criadoEm: Date.now() }),
        );
      } catch { /* sem persistência: fluxo com app aberto segue normal */ }
      const urlProxy = `${base}/auth/google-desktop`
        + `?state=${encodeURIComponent(state)}`
        + `&code_challenge=${encodeURIComponent(challenge)}`;

      let codigo: string;
      try {
        codigo = await new Promise<string>((resolve, reject) => {
        let cancelar: (() => void) | undefined;
        let encerrado = false;
        const terminar = (fn: () => void) => {
          if (encerrado) return;
          encerrado = true;
          clearTimeout(timer);
          cancelar?.();
          fn();
        };
        const timer = setTimeout(() => {
          terminar(() => reject(new ErroAuth(
            'O login com Google demorou demais e foi cancelado. Tente de novo.',
          )));
        }, deps.timeoutMs ?? 5 * 60_000);
        deps.ouvirDeepLink((urls) => {
          for (const url of urls) {
            const recebido = codigoDoDeepLink(url);
            if (recebido) {
              terminar(() => resolve(recebido));
              return;
            }
          }
        }).then((cancelarFn) => {
          cancelar = cancelarFn;
          if (encerrado) cancelarFn();
        }).catch(() => {
          terminar(() => reject(new ErroAuth(
            'Não foi possível escutar o retorno do login. Tente de novo.',
          )));
        });
        deps.abrirUrlExterna(urlProxy).catch(() => {
          terminar(() => reject(new ErroAuth(
            'Não foi possível abrir o navegador para o login com Google.',
          )));
        });
        });
      } catch (e) {
        // Timeout/erro: o PKCE pendente não fica para uma retomada velha.
        limparGooglePendente();
        throw e;
      }

      return trocarCodigoGoogle(codigo, verifier, state);
    },
    async retomarGooglePendente() {
      const deps = depsGoogle ?? (await dependenciasGooglePadrao());
      let pendente: { verifier: string; state: string; criadoEm?: number } | null = null;
      try {
        const bruto = sessionStorage.getItem(CHAVE_GOOGLE_PENDENTE);
        pendente = bruto
          ? JSON.parse(bruto) as { verifier: string; state: string; criadoEm?: number }
          : null;
      } catch { pendente = null; }
      if (!pendente?.verifier || !pendente.state) {
        limparGooglePendente();
        return null;
      }
      if (typeof pendente.criadoEm !== 'number'
        || Date.now() - pendente.criadoEm > TTL_GOOGLE_PENDENTE_MS) {
        limparGooglePendente();
        return null;
      }
      const urls = await deps.deepLinkInicial?.().catch(() => []) ?? [];
      for (const url of urls) {
        const codigo = codigoDoDeepLink(url);
        if (codigo) {
          return trocarCodigoGoogle(codigo, pendente.verifier, pendente.state);
        }
      }
      return null;
    },
    async exportar(token) {
      let resposta: Response;
      try {
        resposta = await fetchFn(`${base}/conta/exportar`, {
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        throw new ErroAuth('Sem conexão com o servidor. Confira sua internet.');
      }
      if (!resposta.ok) {
        throw new ErroAuth('Não foi possível exportar seus dados. Tente de novo.');
      }
      return resposta.json();
    },
    async sair(token) {
      // Revoga a sessão no servidor; erro propaga para quem chama
      // decidir (a saída local acontece de qualquer forma).
      let resposta: Response;
      try {
        resposta = await fetchFn(`${base}/api/auth/sign-out`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: '{}',
        });
      } catch {
        throw new ErroAuth('Sem conexão com o servidor. Confira sua internet.');
      }
      if (!resposta.ok) {
        throw new ErroAuth('Não foi possível revogar a sessão no servidor.');
      }
    },
    async excluirConta(token, senhaAtual) {
      let resposta: Response;
      try {
        resposta = await fetchFn(`${base}/conta`, {
          method: 'DELETE',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            confirmar: true,
            ...(senhaAtual ? { senhaAtual } : {}),
          }),
        });
      } catch {
        throw new ErroAuth('Sem conexão com o servidor. Confira sua internet.');
      }
      if (!resposta.ok) {
        const corpo: unknown = await resposta.json().catch(() => null);
        const detalhe = typeof corpo === 'object' && corpo !== null
          ? (corpo as { erro?: unknown }).erro
          : null;
        throw new ErroAuth(
          typeof detalhe === 'string'
            ? detalhe
            : 'Não foi possível excluir a conta. Tente de novo.',
        );
      }
    },
  };
}

async function dependenciasGooglePadrao(): Promise<DependenciasGoogle> {
  const { criarAdaptadorSistema } = await import('./sistema');
  const sistema = criarAdaptadorSistema();
  return {
    abrirUrlExterna: (url) => sistema.abrirUrlExterna(url),
    ouvirDeepLink: (aoReceber) => sistema.ouvirDeepLink(aoReceber),
    deepLinkInicial: () => sistema.deepLinkInicial(),
  };
}
