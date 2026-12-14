export type PreferenciaTema = 'sistema' | 'claro' | 'escuro';

/** Cor padrão (antigo preset musgo) para quem nunca escolheu cor. */
export const COR_PADRAO = '#3f6b4f';

/** Presets antigos: migração mapeia o nome salvo para o hex equivalente. */
const CORES_PRESET_LEGADO: Record<string, string> = {
  musgo: '#3f6b4f',
  terracota: '#b65435',
  petroleo: '#25636b',
  ocre: '#8a5e0b',
  violeta: '#6d4ac8',
  rosa: '#c2437e',
  azul: '#2563b8',
  grafite: '#525a63',
};

export interface PreferenciasUi {
  tema: PreferenciaTema;
  /** Cor de destaque escolhida pelo usuário (hex #rrggbb). */
  corPersonalizada: string;
  /** Últimas cores definidas pelo usuário, máx. 3, recente primeiro. */
  coresRecentes: string[];
  /** Fechar a janela minimiza para a bandeja (só neste aparelho). */
  fecharParaBandeja: boolean;
  /** Atalho global de nova tarefa rápida (formato do plugin). */
  atalhoGlobal: string;
  /** Notificações locais ligadas neste aparelho. */
  notificacoes: boolean;
  /** Dicas de atalho (kbd) visíveis na interface; desligado = mais limpo. */
  dicasAtalhos: boolean;
  /** Sidebar minimalista recolhida, só ícones. */
  sidebarRecolhida: boolean;
}

export const ATALHO_GLOBAL_PADRAO = 'CommandOrControl+Shift+N';

const CHAVE = 'metaly-ui';
export const PREFERENCIAS_PADRAO: PreferenciasUi = {
  tema: 'sistema',
  corPersonalizada: COR_PADRAO,
  coresRecentes: [],
  fecharParaBandeja: false,
  atalhoGlobal: ATALHO_GLOBAL_PADRAO,
  notificacoes: true,
  dicasAtalhos: false,
  sidebarRecolhida: false,
};

/** Normaliza '#rgb', 'rgb', '#rrggbb' ou 'rrggbb' para '#rrggbb'; senão null. */
export function normalizarHex(entrada: unknown): string | null {
  if (typeof entrada !== 'string') return null;
  const limpo = entrada.trim().replace(/^#/, '').toLowerCase();
  if (/^[0-9a-f]{3}$/.test(limpo)) {
    return `#${limpo.split('').map((c) => c + c).join('')}`;
  }
  if (/^[0-9a-f]{6}$/.test(limpo)) return `#${limpo}`;
  return null;
}

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function paraHex(r: number, g: number, b: number): string {
  const parte = (v: number) => Math.round(Math.min(255, Math.max(0, v)))
    .toString(16).padStart(2, '0');
  return `#${parte(r)}${parte(g)}${parte(b)}`;
}

/** Mistura `cor` com `outra` na proporção `peso` de `outra` (0..1). */
export function misturar(cor: string, outra: string, peso: number): string {
  const a = rgb(cor);
  const b = rgb(outra);
  return paraHex(
    a[0] + (b[0] - a[0]) * peso,
    a[1] + (b[1] - a[1]) * peso,
    a[2] + (b[2] - a[2]) * peso,
  );
}

/** Luminância relativa WCAG (0..1). */
export function luminancia(hex: string): number {
  const canal = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = rgb(hex);
  return 0.2126 * canal(r) + 0.7152 * canal(g) + 0.0722 * canal(b);
}

/** Razão de contraste WCAG entre duas cores (1..21). */
export function contraste(a: string, b: string): number {
  const la = luminancia(a);
  const lb = luminancia(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Ajusta a cor misturando com preto/branco até atingir o contraste alvo. */
function ajustarContraste(
  cor: string, fundo: string, alvo: number, direcao: 'preto' | 'branco',
): string {
  let atual = cor;
  for (let i = 0; i < 40 && contraste(atual, fundo) < alvo; i += 1) {
    atual = misturar(atual, direcao === 'preto' ? '#000000' : '#ffffff', 0.08);
  }
  return atual;
}

/**
 * Deriva os tokens de destaque e sidebar a partir de uma cor arbitrária.
 * Claro: accent escurece só o bastante p/ ler sobre o papel quente.
 * Escuro: accent clareia só o bastante p/ ler sobre a tinta escura.
 * Sidebar é sempre versão escura tingida da cor (mais profunda no escuro),
 * com textos clareados até contraste legível.
 */
export function derivarTokens(corEntrada: string, escuro: boolean): Record<string, string> {
  const base = normalizarHex(corEntrada) ?? COR_PADRAO;
  const accent = escuro
    ? ajustarContraste(base, '#141613', 4.5, 'branco')
    : ajustarContraste(base, '#fffef9', 3.2, 'preto');
  const accentHover = escuro
    ? misturar(accent, '#ffffff', 0.14)
    : misturar(accent, '#000000', 0.14);
  const accentSoft = escuro
    ? misturar(base, '#141613', 0.78)
    : misturar(base, '#fffef9', 0.86);
  const escuroTinta = misturar(base, '#000000', 0.82);
  const onAccent = contraste('#fffef9', accent) >= contraste(escuroTinta, accent)
    ? '#fffef9' : escuroTinta;
  const toastAccent = ajustarContraste(misturar(base, '#ffffff', 0.45), '#232a23', 4.5, 'branco');
  const sidebar = escuro ? misturar(base, '#000000', 0.84) : misturar(base, '#000000', 0.68);
  const sidebarTexto = ajustarContraste(misturar(base, '#ffffff', 0.88), sidebar, 7, 'branco');
  const sidebarSuave = ajustarContraste(misturar(base, '#ffffff', 0.55), sidebar, 4.5, 'branco');
  return {
    '--accent-base': base,
    '--accent': accent,
    '--accent-hover': accentHover,
    '--accent-soft': accentSoft,
    '--on-accent': onAccent,
    '--toast-accent': toastAccent,
    '--sidebar': sidebar,
    '--sidebar-texto': sidebarTexto,
    '--sidebar-suave': sidebarSuave,
  };
}

/** Aplica cor e registra no histórico (máx. 3, sem duplicar, recente 1º). */
export function registrarCorRecente(p: PreferenciasUi, corEntrada: string): PreferenciasUi {
  const cor = normalizarHex(corEntrada);
  if (!cor) return p;
  return {
    ...p,
    corPersonalizada: cor,
    coresRecentes: [cor, ...p.coresRecentes.filter((c) => c !== cor)].slice(0, 3),
  };
}

/**
 * Preferência de UI local (fora do sync nesta fatia; as configurações
 * sincronizadas entram depois). Persistida em localStorage.
 */
export function lerPreferencias(): PreferenciasUi {
  try {
    const bruto = localStorage.getItem(CHAVE);
    if (!bruto) return PREFERENCIAS_PADRAO;
    const parsed = JSON.parse(bruto) as Partial<PreferenciasUi> & { preset?: string };
    const cor = normalizarHex(parsed.corPersonalizada)
      ?? CORES_PRESET_LEGADO[parsed.preset ?? '']
      ?? COR_PADRAO;
    const recentes: string[] = [];
    if (Array.isArray(parsed.coresRecentes)) {
      for (const item of parsed.coresRecentes) {
        const normalizada = normalizarHex(item);
        if (normalizada && !recentes.includes(normalizada)) recentes.push(normalizada);
        if (recentes.length === 3) break;
      }
    }
    return {
      tema: ['sistema', 'claro', 'escuro'].includes(parsed.tema ?? '')
        ? (parsed.tema as PreferenciaTema) : 'sistema',
      corPersonalizada: cor,
      coresRecentes: recentes,
      fecharParaBandeja: parsed.fecharParaBandeja === true,
      atalhoGlobal: typeof parsed.atalhoGlobal === 'string'
        && parsed.atalhoGlobal.trim() !== ''
        ? parsed.atalhoGlobal : ATALHO_GLOBAL_PADRAO,
      notificacoes: parsed.notificacoes !== false,
      dicasAtalhos: parsed.dicasAtalhos === true,
      sidebarRecolhida: parsed.sidebarRecolhida === true,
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
  const raiz = document.documentElement;
  raiz.dataset.theme = resolvido;
  delete raiz.dataset.preset;
  const tokens = derivarTokens(p.corPersonalizada, resolvido === 'escuro');
  for (const [nome, valor] of Object.entries(tokens)) {
    raiz.style.setProperty(nome, valor);
  }
}
