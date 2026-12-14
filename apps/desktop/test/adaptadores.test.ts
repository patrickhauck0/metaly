// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { criarAdaptadorSistema } from '../src/adaptadores/sistema';

describe('opener: http/https alinhados no adaptador e na capability', () => {
  it('adaptador abre http e https e recusa outros protocolos', async () => {
    const abrir = vi.fn(() => null);
    vi.stubGlobal('open', abrir);
    const sistema = criarAdaptadorSistema();

    await sistema.abrirUrlExterna('http://exemplo.test/material');
    await sistema.abrirUrlExterna('https://exemplo.test/material');
    expect(abrir).toHaveBeenCalledTimes(2);

    await expect(
      sistema.abrirUrlExterna('file:///C:/segredo.txt'),
    ).rejects.toThrow('Só links http/https podem ser abertos.');
    vi.unstubAllGlobals();
  });

  it('capability permite http://** e https://** no opener', () => {
    // jsdom troca import.meta.url p/ http; resolve a partir do cwd
    // (raiz do monorepo ou apps/desktop, conforme onde o vitest roda).
    const candidatos = [
      join(process.cwd(), 'apps/desktop/src-tauri/capabilities/default.json'),
      join(process.cwd(), 'src-tauri/capabilities/default.json'),
    ];
    const caminho = candidatos.find((c) => existsSync(c)) as string;
    const capability = JSON.parse(readFileSync(caminho, 'utf8')) as {
      permissions: (
        | string
        | { identifier: string; allow?: { url: string }[] }
      )[];
    };
    const opener = capability.permissions.find(
      (permissao) =>
        typeof permissao !== 'string' &&
        permissao.identifier === 'opener:allow-open-url',
    );
    expect(opener).toMatchObject({
      allow: [{ url: 'https://**' }, { url: 'http://**' }],
    });
  });
});
