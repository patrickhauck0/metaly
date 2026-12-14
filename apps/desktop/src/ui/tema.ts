export type PreferenciaTema = 'sistema' | 'claro' | 'escuro';
export type PresetCor = 'musgo' | 'terracota' | 'petroleo' | 'ocre';

export interface PreferenciasUi {
  tema: PreferenciaTema;
  preset: PresetCor;
  /** Fechar a janela minimiza para a bandeja (só neste aparelho). */
  fecharParaBandeja: boolean;
  /** Atalho global de nova tarefa rápida (formato do plugin). */
  atalhoGlobal: string;
  /** Notificações locais ligadas neste aparelho. */
  notificacoes: boolean;
}

export const ATALHO_GLOBAL_PADRAO = 'CommandOrControl+Shift+N';

const CHAVE = 'metaly-ui';
export const PREFERENCIAS_PADRAO: PreferenciasUi = {
  tema: 'sistema',
  preset: 'musgo',
  fecharParaBandeja: false,
  atalhoGlobal: ATALHO_GLOBAL_PADRAO,
  notificacoes: true,
};

/**
 * Preferência de UI local (fora do sync nesta fatia; as configurações
 * sincronizadas entram depois). Persistida em localStorage.
 */
export function lerPreferencias(): PreferenciasUi {
  try {
    const bruto = localStorage.getItem(CHAVE);
    if (!bruto) return PREFERENCIAS_PADRAO;
    const parsed = JSON.parse(bruto) as Partial<PreferenciasUi>;
    return {
      tema: ['sistema', 'claro', 'escuro'].includes(parsed.tema ?? '')
        ? (parsed.tema as PreferenciaTema) : 'sistema',
      preset: ['musgo', 'terracota', 'petroleo', 'ocre'].includes(parsed.preset ?? '')
        ? (parsed.preset as PresetCor) : 'musgo',
      fecharParaBandeja: parsed.fecharParaBandeja === true,
      atalhoGlobal: typeof parsed.atalhoGlobal === 'string'
        && parsed.atalhoGlobal.trim() !== ''
        ? parsed.atalhoGlobal : ATALHO_GLOBAL_PADRAO,
      notificacoes: parsed.notificacoes !== false,
    };
  } catch {
    return PREFERENCIAS_PADRAO;
  }
}

export function salvarPreferencias(p: PreferenciasUi): void {
  try { localStorage.setItem(CHAVE, JSON.stringify(p)); } catch { /* sem persistência */ }
}

export function aplicarPreferencias(p: PreferenciasUi): void {
  const escuroSistema =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
  const resolvido = p.tema === 'sistema' ? (escuroSistema ? 'escuro' : 'claro') : p.tema;
  document.documentElement.dataset.theme = resolvido;
  document.documentElement.dataset.preset = p.preset;
}
