import { ehTauri } from './ambiente';

/** Cofre do token de sessão. Componentes nunca chamam invoke direto. */
export interface CofreToken {
  guardar(usuarioId: string, token: string): Promise<void>;
  ler(usuarioId: string): Promise<string | null>;
  limpar(usuarioId: string): Promise<void>;
}

/** Tauri: comandos Rust token_* sobre o keyring do sistema operacional. */
export class CofreTokenKeyring implements CofreToken {
  private async invocar<T>(comando: string, args: Record<string, unknown>): Promise<T> {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<T>(comando, args);
  }
  async guardar(usuarioId: string, token: string): Promise<void> {
    await this.invocar('token_set', { usuarioId, token });
  }
  async ler(usuarioId: string): Promise<string | null> {
    return this.invocar<string | null>('token_get', { usuarioId });
  }
  async limpar(usuarioId: string): Promise<void> {
    await this.invocar('token_clear', { usuarioId });
  }
}

/** Fallback só para desenvolver UI no navegador; nunca no app instalado. */
export class CofreTokenDev implements CofreToken {
  private chave(id: string): string { return `metaly-dev-token-${id}`; }
  async guardar(id: string, token: string): Promise<void> {
    localStorage.setItem(this.chave(id), token);
  }
  async ler(id: string): Promise<string | null> {
    return localStorage.getItem(this.chave(id));
  }
  async limpar(id: string): Promise<void> {
    localStorage.removeItem(this.chave(id));
  }
}

export function criarCofreToken(): CofreToken {
  return ehTauri() ? new CofreTokenKeyring() : new CofreTokenDev();
}
