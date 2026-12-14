/**
 * Atrasadas ignoradas na aba Semana: preferência LOCAL de exibição, por
 * conta e só até o dia seguinte (lembrete diário — não esconde para
 * sempre). Fora do core/protocol/sync de propósito: sincronizar entre
 * aparelhos fica para depois. Cada item é id + data planejada: se a
 * tarefa for reagendada para outra data passada, volta a aparecer.
 */
export interface AtrasadaIgnorada {
  id: string;
  data: string;
}

const PREFIXO = 'metaly-atrasadas-ignoradas:';

export function chaveIgnoradas(contaId: string): string {
  return `${PREFIXO}${contaId}`;
}

export function ehIgnorada(
  ignoradas: readonly AtrasadaIgnorada[], id: string, data: string,
): boolean {
  return ignoradas.some((i) => i.id === id && i.data === data);
}

/** Lê as ignoradas de hoje; registro de outro dia é descartado. */
export function lerIgnoradas(contaId: string, hoje: string): AtrasadaIgnorada[] {
  try {
    const bruto = localStorage.getItem(chaveIgnoradas(contaId));
    if (!bruto) return [];
    const parsed = JSON.parse(bruto) as { dia?: unknown; itens?: unknown };
    if (parsed.dia !== hoje || !Array.isArray(parsed.itens)) {
      localStorage.removeItem(chaveIgnoradas(contaId));
      return [];
    }
    return parsed.itens.filter(
      (i): i is AtrasadaIgnorada =>
        typeof i === 'object' && i !== null
        && typeof (i as AtrasadaIgnorada).id === 'string'
        && typeof (i as AtrasadaIgnorada).data === 'string',
    );
  } catch {
    return [];
  }
}

export function salvarIgnoradas(
  contaId: string, hoje: string, itens: readonly AtrasadaIgnorada[],
): void {
  try {
    if (itens.length === 0) localStorage.removeItem(chaveIgnoradas(contaId));
    else localStorage.setItem(chaveIgnoradas(contaId), JSON.stringify({ dia: hoje, itens }));
  } catch { /* sem persistência: vale só nesta sessão */ }
}
