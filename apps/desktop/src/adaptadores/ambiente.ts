import { isTauri } from '@tauri-apps/api/core';

/** True dentro do WebView Tauri; false no navegador de desenvolvimento. */
export function ehTauri(): boolean {
  try { return isTauri(); } catch { return false; }
}

export const URL_API_PADRAO = 'https://focusmind-api.studyplanner024.workers.dev';

export function urlApi(): string {
  const configurada = import.meta.env.VITE_API_URL as string | undefined;
  return (configurada && configurada.trim() !== '' ? configurada : URL_API_PADRAO)
    .replace(/\/+$/, '');
}
