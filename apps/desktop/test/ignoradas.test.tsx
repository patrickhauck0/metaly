// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { criarTarefa, hojeLocal, somarDias, type Tarefa } from '@estudos/core';
import type { ClienteAuth, Sessao } from '../src/adaptadores/auth';
import type { CofreToken } from '../src/adaptadores/cofre-token';
import { ArmazenamentoMemoria, MotorSync, type TransporteSync } from '../src/sync/index';
import { App, type DependenciasApp } from '../src/ui/App';
import { configuracoesPadrao } from '../src/ui/Configuracoes';
import { chaveIgnoradas } from '../src/ui/ignoradas';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const caminhoCss = [
  join(process.cwd(), 'apps/desktop/src/estilos.css'),
  join(process.cwd(), 'src/estilos.css'),
].find((c) => existsSync(c))!;
const css = readFileSync(caminhoCss, 'utf8');

const sessao: Sessao = {
  usuario: { id: 'u1', nome: 'Patrick', email: 'patrick@exemplo.test' },
  token: 'token-teste',
};
const fuso = 'America/Sao_Paulo';
const hoje = hojeLocal(new Date().toISOString(), fuso);
const ontem = somarDias(hoje, -1);
const agora = new Date().toISOString();

function tarefa(id: string, titulo: string, data: string): Tarefa {
  return criarTarefa({ titulo, data }, { id, agora });
}

async function motorComAtrasadas(): Promise<MotorSync> {
  const transporte: TransporteSync = {
    push: async (_deviceId, ops) => ({ aceitas: ops.map((o) => o.opId), cursor: ops.length }),
    pull: async () => ({ mudancas: [], cursor: 0, temMais: false }),
  };
  const motor = await MotorSync.criar({
    contaId: 'u1', armazenamento: new ArmazenamentoMemoria(), transporte,
  });
  await motor.gravar('configuracoes', configuracoesPadrao(fuso));
  await motor.gravar('tarefa', tarefa('t1', 'Revisar limites', ontem));
  await motor.gravar('tarefa', tarefa('t2', 'Exercícios de álgebra', ontem));
  return motor;
}

async function entrarNaSemana(motor: MotorSync) {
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
  const resultado = render(<App dependencias={dependencias} />);
  await userEvent.type(await screen.findByLabelText('E-mail'), 'patrick@exemplo.test');
  await userEvent.type(screen.getByLabelText('Senha'), 'senha-certa-123');
  await userEvent.click(screen.getByRole('button', { name: 'Entrar' }));
  await screen.findByPlaceholderText('Nova tarefa para hoje…');
  await userEvent.click(screen.getByRole('button', { name: /Semana/ }));
  return resultado;
}

beforeEach(() => localStorage.clear());
afterEach(() => cleanup());

describe('ignorar atrasadas na Semana', () => {
  it('ignorar some com o card, deixa linha discreta e persiste ao remontar', async () => {
    const motor = await motorComAtrasadas();
    const primeira = await entrarNaSemana(motor);
    expect(await screen.findByRole('button', { name: /Atrasadas \(2\)/ })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Ignorar' }));

    expect(screen.queryByRole('button', { name: /Atrasadas \(/ })).not.toBeInTheDocument();
    expect(screen.getByText(/2 atrasadas ignoradas hoje/)).toBeInTheDocument();
    expect(localStorage.getItem(chaveIgnoradas('u1'))).toContain(hoje);

    primeira.unmount();
    await entrarNaSemana(motor);
    expect(await screen.findByText(/2 atrasadas ignoradas hoje/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Atrasadas \(/ })).not.toBeInTheDocument();
  });

  it('desfazer do toast e Mostrar restauram as atrasadas', async () => {
    const motor = await motorComAtrasadas();
    await entrarNaSemana(motor);
    await screen.findByRole('button', { name: /Atrasadas \(2\)/ });

    await userEvent.click(screen.getByRole('button', { name: 'Ignorar' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Desfazer' }));
    expect(await screen.findByRole('button', { name: /Atrasadas \(2\)/ })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Ignorar' }));
    await userEvent.click(screen.getByRole('button', { name: 'Mostrar' }));
    expect(await screen.findByRole('button', { name: /Atrasadas \(2\)/ })).toBeInTheDocument();
    expect(localStorage.getItem(chaveIgnoradas('u1'))).toBeNull();
  });

  it('registro de ontem expira: no dia seguinte as atrasadas voltam', async () => {
    localStorage.setItem(chaveIgnoradas('u1'), JSON.stringify({
      dia: ontem,
      itens: [{ id: 't1', data: ontem }, { id: 't2', data: ontem }],
    }));
    const motor = await motorComAtrasadas();
    await entrarNaSemana(motor);
    expect(await screen.findByRole('button', { name: /Atrasadas \(2\)/ })).toBeInTheDocument();
    expect(screen.queryByText(/ignoradas hoje/)).not.toBeInTheDocument();
  });

  it('atrasada nova depois do ignorar aparece normalmente', async () => {
    const motor = await motorComAtrasadas();
    await entrarNaSemana(motor);
    await screen.findByRole('button', { name: /Atrasadas \(2\)/ });
    await userEvent.click(screen.getByRole('button', { name: 'Ignorar' }));
    expect(screen.getByText(/2 atrasadas ignoradas hoje/)).toBeInTheDocument();

    await motor.gravar('tarefa', tarefa('t3', 'Leitura atrasada nova', ontem));

    expect(await screen.findByRole('button', { name: /Atrasadas \(1\)/ })).toBeInTheDocument();
    expect(screen.getByText(/2 atrasadas ignoradas hoje/)).toBeInTheDocument();
    await waitFor(() => expect(
      screen.getByRole('button', { name: 'Ignorar' }),
    ).toBeInTheDocument());
  });
});

describe('sidebar acompanha tema e preset', () => {
  it('tokens --sidebar definidos nos 16 combos preset x tema, todos distintos', () => {
    const combos = [...css.matchAll(
      /^\[data-preset="(\w+)"\] \{ --sidebar: (#[0-9A-Fa-f]{6});/gm,
    )];
    const escuros = [...css.matchAll(
      /\[data-theme="escuro"\]\[data-preset="(\w+)"\] \{ --sidebar: (#[0-9A-Fa-f]{6});/g,
    )];
    const presets = [
      'azul', 'grafite', 'musgo', 'ocre',
      'petroleo', 'rosa', 'terracota', 'violeta',
    ];
    expect(combos.map((m) => m[1]).sort()).toEqual(presets);
    expect(escuros.map((m) => m[1]).sort()).toEqual(presets);
    const valores = [...combos, ...escuros].map((m) => m[2].toLowerCase());
    expect(new Set(valores).size).toBe(16);
  });
});
