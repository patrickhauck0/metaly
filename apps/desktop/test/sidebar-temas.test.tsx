// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClienteAuth, Sessao } from '../src/adaptadores/auth';
import type { CofreToken } from '../src/adaptadores/cofre-token';
import { ArmazenamentoMemoria, MotorSync, type TransporteSync } from '../src/sync/index';
import { App, type DependenciasApp } from '../src/ui/App';
import { configuracoesPadrao, ModalConfiguracoes } from '../src/ui/Configuracoes';
import { Logo } from '../src/ui/Logo';
import {
  aplicarPreferencias, contraste, derivarTokens, lerPreferencias,
  normalizarHex, PREFERENCIAS_PADRAO, registrarCorRecente, salvarPreferencias,
} from '../src/ui/tema';

const sessao: Sessao = {
  usuario: { id: 'u1', nome: 'Patrick', email: 'patrick@exemplo.test' },
  token: 'token-assinado',
};

afterEach(() => cleanup());
beforeEach(() => localStorage.clear());

async function entrar() {
  const transporte: TransporteSync = {
    push: async (_deviceId, ops) => ({ aceitas: ops.map((o) => o.opId), cursor: ops.length }),
    pull: async () => ({ mudancas: [], cursor: 0, temMais: false }),
  };
  const motor = await MotorSync.criar({
    contaId: 'u1', armazenamento: new ArmazenamentoMemoria(), transporte,
  });
  await motor.gravar('configuracoes', configuracoesPadrao('America/Sao_Paulo'));
  const auth: ClienteAuth = {
    entrar: vi.fn(async () => sessao),
    cadastrar: vi.fn(async () => sessao),
    eu: vi.fn(async () => sessao.usuario),
    entrarComGoogle: vi.fn(async () => sessao),
    exportar: vi.fn(async () => ({})),
    excluirConta: vi.fn(async () => undefined),
  };
  const cofre: CofreToken = {
    guardar: vi.fn(async () => undefined),
    ler: vi.fn(async () => null),
    limpar: vi.fn(async () => undefined),
  };
  const dependencias: DependenciasApp = { auth, cofre, abrirMotor: async () => motor };
  render(<App dependencias={dependencias} />);
  await userEvent.type(await screen.findByLabelText('E-mail'), 'patrick@exemplo.test');
  await userEvent.type(screen.getByLabelText('Senha'), 'senha-certa-123');
  await userEvent.click(screen.getByRole('button', { name: 'Entrar' }));
  await screen.findByPlaceholderText('Nova tarefa para hoje…');
}

describe('sidebar minimalista, dicas e temas novos', () => {
  it('padrões: dicas desligadas e sidebar expandida', () => {
    expect(PREFERENCIAS_PADRAO.dicasAtalhos).toBe(false);
    expect(PREFERENCIAS_PADRAO.sidebarRecolhida).toBe(false);
    // Migração: preset antigo vira a cor equivalente.
    localStorage.setItem('metaly-ui', JSON.stringify({ preset: 'violeta' }));
    expect(lerPreferencias().corPersonalizada).toBe('#6d4ac8');
    expect(lerPreferencias().dicasAtalhos).toBe(false);
  });

  it('sem dicas por padrão; recolher vira só ícones e persiste', async () => {
    await entrar();
    // Dicas de atalho escondidas; atalhos em si seguem no handler.
    expect(screen.queryByText('Ctrl+K')).not.toBeInTheDocument();
    expect(screen.queryByText('Ctrl+N')).not.toBeInTheDocument();
    // Sem botão de aparência nem sair na sidebar.
    expect(screen.queryByRole('button', { name: /Aparência e tema/ }))
      .not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sair' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Recolher sidebar' }));
    expect(screen.getByRole('button', { name: 'Expandir sidebar' }))
      .toBeInTheDocument();
    // Navegação só com ícone, mas com nome acessível.
    expect(screen.getByRole('button', { name: 'Calendário' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Nova tarefa' })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('metaly-ui') ?? '{}'))
      .toMatchObject({ sidebarRecolhida: true });

    await userEvent.click(screen.getByRole('button', { name: 'Expandir sidebar' }));
    expect(screen.getByRole('button', { name: 'Recolher sidebar' }))
      .toBeInTheDocument();
  });

  it('configurações: toggles de interface e cor personalizada', async () => {
    const aoMudar = vi.fn();
    render(
      <ModalConfiguracoes
        configuracoes={configuracoesPadrao('America/Sao_Paulo')}
        preferencias={PREFERENCIAS_PADRAO} aoMudarPreferencias={aoMudar}
        aoSalvar={vi.fn(async () => undefined)} aoFechar={vi.fn()}
        conta={{
          email: 'patrick@exemplo.test',
          aoExportar: vi.fn(async () => undefined),
          aoExcluir: vi.fn(async () => undefined),
          aoSair: vi.fn(async () => undefined),
        }} />,
    );
    await userEvent.click(
      screen.getByLabelText('Mostrar dicas de atalhos de teclado'),
    );
    expect(aoMudar).toHaveBeenCalledWith(
      expect.objectContaining({ dicasAtalhos: true }),
    );
    await userEvent.click(screen.getByLabelText('Sidebar minimalista (só ícones)'));
    expect(aoMudar).toHaveBeenCalledWith(
      expect.objectContaining({ sidebarRecolhida: true }),
    );
    expect(screen.queryByRole('radio', { name: /Preset/ })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Escolher cor de destaque')).toBeInTheDocument();
    const hex = screen.getByLabelText('Cor de destaque em hexadecimal');
    await userEvent.clear(hex);
    await userEvent.type(hex, '#7c3aed');
    expect(aoMudar).toHaveBeenCalledWith(
      expect.objectContaining({ corPersonalizada: '#7c3aed' }),
    );
    await userEvent.tab();
    expect(aoMudar).toHaveBeenCalledWith(
      expect.objectContaining({ coresRecentes: ['#7c3aed'] }),
    );
    expect(screen.getByRole('button', { name: 'Sair da conta' }))
      .toBeInTheDocument();
  });

  it('logo é o M azul com cometa, sem folha', () => {
    const { container } = render(<Logo />);
    expect(screen.getByRole('img', { name: 'Metaly' })).toBeInTheDocument();
    expect(container.innerHTML).toContain('#1283E6');
    expect(container.innerHTML).not.toContain('currentColor');
  });
});

describe('cor personalizada RGB', () => {
  it('normaliza hex e recusa inválido', () => {
    expect(normalizarHex('#7C3AED')).toBe('#7c3aed');
    expect(normalizarHex('abc')).toBe('#aabbcc');
    expect(normalizarHex('#xyz')).toBeNull();
    expect(normalizarHex('#12345')).toBeNull();
    expect(normalizarHex('roxo')).toBeNull();
  });

  it('recentes: máx. 3, sem duplicar, recente primeiro, persiste', () => {
    let p = PREFERENCIAS_PADRAO;
    for (const cor of ['#111111', '#222222', '#333333', '#444444']) {
      p = registrarCorRecente(p, cor);
    }
    expect(p.coresRecentes).toEqual(['#444444', '#333333', '#222222']);
    p = registrarCorRecente(p, '#333333');
    expect(p.coresRecentes).toEqual(['#333333', '#444444', '#222222']);
    expect(registrarCorRecente(p, 'invalida')).toBe(p);
    salvarPreferencias(p);
    expect(lerPreferencias()).toMatchObject({
      corPersonalizada: '#333333',
      coresRecentes: ['#333333', '#444444', '#222222'],
    });
  });

  it('derivação: cor arbitrária legível no claro e no escuro', () => {
    for (const cor of ['#7c3aed', '#facc15', '#0ea5e9', '#111827', '#ffffff', '#000000']) {
      const claro = derivarTokens(cor, false);
      const escuro = derivarTokens(cor, true);
      expect(claro['--accent-base']).toBe(cor);
      expect(contraste(claro['--accent'], '#fffef9')).toBeGreaterThanOrEqual(3.2);
      expect(contraste(escuro['--accent'], '#141613')).toBeGreaterThanOrEqual(4.5);
      expect(contraste(claro['--on-accent'], claro['--accent'])).toBeGreaterThanOrEqual(3);
      expect(contraste(escuro['--on-accent'], escuro['--accent'])).toBeGreaterThanOrEqual(3);
      // Sidebar tingida e escura nos dois temas, textos legíveis sobre ela.
      for (const tokens of [claro, escuro]) {
        expect(contraste(tokens['--sidebar-texto'], tokens['--sidebar']))
          .toBeGreaterThanOrEqual(7);
        expect(contraste(tokens['--sidebar-suave'], tokens['--sidebar']))
          .toBeGreaterThanOrEqual(4.5);
      }
      if (cor !== '#000000') {
        expect(claro['--sidebar']).not.toBe(escuro['--sidebar']);
      }
    }
    // Cores diferentes geram sidebars diferentes.
    expect(derivarTokens('#7c3aed', false)['--sidebar'])
      .not.toBe(derivarTokens('#0ea5e9', false)['--sidebar']);
  });

  it('aplicarPreferencias grava variáveis inline e limpa data-preset', () => {
    document.documentElement.dataset.preset = 'musgo';
    aplicarPreferencias({ ...PREFERENCIAS_PADRAO, tema: 'claro', corPersonalizada: '#7c3aed' });
    const raiz = document.documentElement;
    expect(raiz.dataset.theme).toBe('claro');
    expect(raiz.dataset.preset).toBeUndefined();
    expect(raiz.style.getPropertyValue('--accent-base')).toBe('#7c3aed');
    expect(raiz.style.getPropertyValue('--sidebar'))
      .toBe(derivarTokens('#7c3aed', false)['--sidebar']);
  });

  it('hex inválido mostra erro e não aplica', async () => {
    const aoMudar = vi.fn();
    render(
      <ModalConfiguracoes
        configuracoes={configuracoesPadrao('America/Sao_Paulo')}
        preferencias={{ ...PREFERENCIAS_PADRAO, coresRecentes: ['#7c3aed', '#0ea5e9'] }}
        aoMudarPreferencias={aoMudar}
        aoSalvar={vi.fn(async () => undefined)} aoFechar={vi.fn()} />,
    );
    const hex = screen.getByLabelText('Cor de destaque em hexadecimal');
    await userEvent.clear(hex);
    await userEvent.type(hex, 'roxo');
    await userEvent.tab();
    expect(await screen.findByRole('alert')).toHaveTextContent(/hexadecimal/);
    expect(aoMudar).not.toHaveBeenCalledWith(
      expect.objectContaining({ corPersonalizada: 'roxo' }),
    );
    // Bolinha recente reaplica a cor.
    await userEvent.click(screen.getByRole('button', { name: 'Usar cor recente #0ea5e9' }));
    expect(aoMudar).toHaveBeenCalledWith(expect.objectContaining({
      corPersonalizada: '#0ea5e9',
      coresRecentes: ['#0ea5e9', '#7c3aed'],
    }));
  });
});
