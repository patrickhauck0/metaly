// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  iniciarSessaoFoco,
  POMODORO_PADRAO,
  type SessaoEstudo,
} from '@estudos/core';
import { configuracoesPadrao, ModalConfiguracoes } from '../src/ui/Configuracoes';
import { PainelFoco, type AcoesFoco } from '../src/ui/Foco';

afterEach(() => cleanup());

function acoesFoco(): AcoesFoco {
  return {
    iniciar: vi.fn(async () => undefined),
    pausar: vi.fn(async () => undefined),
    retomar: vi.fn(async () => undefined),
    encerrar: vi.fn(async () => undefined),
    estender: vi.fn(async () => undefined),
    pularPausa: vi.fn(async () => undefined),
    confirmarProxima: vi.fn(async () => undefined),
    vincularTarefa: vi.fn(async () => undefined),
    corrigirSessaoEstudo: vi.fn(async () => undefined),
    fechar: vi.fn(),
  };
}

describe('painel de foco', () => {
  it('timer derivado dos instantes, ciclo e ações', async () => {
    const sessao = iniciarSessaoFoco({
      tarefaId: null,
      agora: '2026-12-10T12:00:00.000Z',
      config: { ...POMODORO_PADRAO },
      sessaoExistente: null,
    });
    const acoes = acoesFoco();
    render(
      <PainelFoco sessao={sessao} tarefas={[]} materias={[]}
        sessoesEstudo={[]}
        agoraMs={Date.parse('2026-12-10T12:10:00.000Z')}
        acoes={acoes} />,
    );
    expect(screen.getByRole('timer')).toHaveTextContent('15:00');
    expect(screen.getByText(/Ciclo 1 de 4/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Pausar/ }));
    expect(acoes.pausar).toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: /5 min/ }));
    expect(acoes.estender).toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: /Encerrar/ }));
    expect(acoes.encerrar).toHaveBeenCalled();
  });

  it('correção manual ajusta a mesma sessão de estudo', async () => {
    const registro: SessaoEstudo = {
      id: 'sessao-foco:2026-12-10T12:00:00.000Z',
      tarefaId: null,
      inicioEm: '2026-12-10T12:00:00.000Z',
      fimEm: '2026-12-10T12:25:00.000Z',
      duracaoLiquidaMin: 25,
      origem: 'pomodoro',
    };
    const acoes = acoesFoco();
    render(
      <PainelFoco sessao={null} tarefas={[]} materias={[]}
        sessoesEstudo={[registro]} agoraMs={Date.now()} acoes={acoes} />,
    );
    const campoMinutos = screen.getByLabelText(/Corrigir minutos/);
    await userEvent.clear(campoMinutos);
    await userEvent.type(campoMinutos, '20');
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(acoes.corrigirSessaoEstudo).toHaveBeenCalledWith(registro, 20);
  });
});

describe('configurações: conta', () => {
  it('exportar chama a ação; excluir exige EXCLUIR e manda a senha', async () => {
    const aoExportar = vi.fn(async () => undefined);
    const aoExcluir = vi.fn(async () => undefined);
    render(
      <ModalConfiguracoes
        configuracoes={configuracoesPadrao('America/Sao_Paulo')}
        aoSalvar={vi.fn(async () => undefined)}
        aoFechar={vi.fn()}
        conta={{ email: 'p@exemplo.test', aoExportar, aoExcluir }}
        resumoHoras={{ hoje: '25 min', semana: '1h', porMateria: [] }}
      />,
    );
    expect(screen.getByText(/Hoje: 25 min/)).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: /Exportar meus dados/ }),
    );
    expect(aoExportar).toHaveBeenCalled();

    const botaoExcluir = screen.getByRole('button', { name: 'Excluir minha conta' });
    expect(botaoExcluir).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Confirmação'), 'EXCLUIR');
    await userEvent.type(
      screen.getByLabelText(/Senha atual/), 'senha-atual',
    );
    expect(botaoExcluir).toBeEnabled();
    await userEvent.click(botaoExcluir);
    expect(aoExcluir).toHaveBeenCalledWith('senha-atual');
  });
});
