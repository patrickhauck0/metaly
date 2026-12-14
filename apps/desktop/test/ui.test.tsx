// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClienteAuth, Sessao } from '../src/adaptadores/auth';
import { ErroAuth } from '../src/adaptadores/auth';
import type { CofreToken } from '../src/adaptadores/cofre-token';
import { ArmazenamentoMemoria, MotorSync, type TransporteSync } from '../src/sync/index';
import { App, type DependenciasApp } from '../src/ui/App';

const sessao: Sessao = {
  usuario: { id: 'u1', nome: 'Patrick', email: 'patrick@exemplo.test' },
  token: 'token-assinado-de-teste',
};

function dependencias(auth: ClienteAuth): DependenciasApp {
  const cofre: CofreToken = {
    guardar: vi.fn(async () => undefined),
    ler: vi.fn(async () => null),
    limpar: vi.fn(async () => undefined),
  };
  const transporte: TransporteSync = {
    push: async (_deviceId, ops) => ({ aceitas: ops.map((o) => o.opId), cursor: ops.length }),
    pull: async () => ({ mudancas: [], cursor: 0, temMais: false }),
  };
  return {
    auth,
    cofre,
    abrirMotor: (usuario) =>
      MotorSync.criar({
        contaId: usuario.id,
        armazenamento: new ArmazenamentoMemoria(),
        transporte,
      }),
  };
}

function authOk(): ClienteAuth {
  return {
    entrar: vi.fn(async () => sessao),
    cadastrar: vi.fn(async () => sessao),
    eu: vi.fn(async () => sessao.usuario),
    entrarComGoogle: vi.fn(async () => sessao),
    exportar: vi.fn(async () => ({})),
    excluirConta: vi.fn(async () => undefined),
  };
}

afterEach(() => cleanup());

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('login', () => {
  it('mostra erro em pt-BR quando as credenciais falham', async () => {
    const auth = authOk();
    auth.entrar = vi.fn(async () => { throw new ErroAuth('E-mail ou senha incorretos.'); });
    render(<App dependencias={dependencias(auth)} />);
    await userEvent.type(await screen.findByLabelText('E-mail'), 'patrick@exemplo.test');
    await userEvent.type(screen.getByLabelText('Senha'), 'senha-errada');
    await userEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('E-mail ou senha incorretos.');
  });

  it('login com sucesso abre a visão Hoje', async () => {
    render(<App dependencias={dependencias(authOk())} />);
    await userEvent.type(await screen.findByLabelText('E-mail'), 'patrick@exemplo.test');
    await userEvent.type(screen.getByLabelText('Senha'), 'senha-certa-123');
    await userEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    expect(await screen.findByPlaceholderText('Nova tarefa para hoje…')).toBeInTheDocument();
    expect(screen.getByText('patrick@exemplo.test')).toBeInTheDocument();
  });
});

describe('tarefas e matérias', () => {
  async function entrar() {
    render(<App dependencias={dependencias(authOk())} />);
    await userEvent.type(await screen.findByLabelText('E-mail'), 'patrick@exemplo.test');
    await userEvent.type(screen.getByLabelText('Senha'), 'senha-certa-123');
    await userEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    const entrada = await screen.findByPlaceholderText('Nova tarefa para hoje…');
    // Primeiro login sem configurações: onboarding pulável aparece.
    const pular = await screen.findByRole('button', { name: 'Pular por enquanto' });
    await userEvent.click(pular);
    return entrada;
  }

  it('criar tarefa aparece em Hoje e concluir risca/anuncia', async () => {
    const entrada = await entrar();
    await userEvent.type(entrada, 'Estudar Power Apps{Enter}');
    expect(await screen.findByText('Estudar Power Apps')).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole('button', { name: 'Concluir tarefa Estudar Power Apps' }),
    );
    await waitFor(() =>
      expect(screen.getByText(/Tarefa concluída: Estudar Power Apps/)).toBeInTheDocument(),
    );
    expect(
      screen.getByRole('button', { name: 'Reabrir tarefa Estudar Power Apps' }),
    ).toBeInTheDocument();
  });

  it('criar matéria e vincular à tarefa pelos detalhes', async () => {
    const entrada = await entrar();
    await userEvent.type(entrada, 'Revisar fórmulas{Enter}');
    await screen.findByText('Revisar fórmulas');

    await userEvent.click(screen.getAllByRole('button', { name: /Nova matéria/ })[0]);
    await userEvent.type(await screen.findByLabelText('Nome'), 'Matemática');
    await userEvent.click(screen.getByRole('button', { name: 'Criar matéria' }));
    expect((await screen.findAllByRole('button', { name: /Matemática/ })).length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole('button', { name: /Hoje/ }));

    await userEvent.click(screen.getByText('Revisar fórmulas'));
    const select = await screen.findByLabelText('Matéria');
    const opcao = screen.getByRole('option', { name: 'Matemática' }) as HTMLOptionElement;
    await userEvent.selectOptions(select, opcao.value);
    await waitFor(() =>
      expect((screen.getByLabelText('Matéria') as HTMLSelectElement).value).toBe(opcao.value),
    );
  });
});
