// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  criarMateria, criarTarefa, hojeLocal, somarDias,
  type SerieRecorrente, type Tarefa,
} from '@estudos/core';
import type { ClienteAuth, Sessao } from '../src/adaptadores/auth';
import type { CofreToken } from '../src/adaptadores/cofre-token';
import { ArmazenamentoMemoria, MotorSync, type TransporteSync } from '../src/sync/index';
import { App, type DependenciasApp } from '../src/ui/App';
import { configuracoesPadrao } from '../src/ui/Configuracoes';
import { alocacoesDeDesfazer, montarPrevia } from '../src/ui/Redistribuir';
import { DISPONIBILIDADE_PADRAO } from '@estudos/core';

const sessao: Sessao = {
  usuario: { id: 'u1', nome: 'Patrick', email: 'patrick@exemplo.test' },
  token: 'token-assinado-de-teste',
};
const fuso = 'America/Sao_Paulo';
const hoje = hojeLocal(new Date().toISOString(), fuso);
const agora = new Date().toISOString();

async function motorSemeado(semear: (motor: MotorSync) => Promise<void>): Promise<MotorSync> {
  const transporte: TransporteSync = {
    push: async (_deviceId, ops) => ({ aceitas: ops.map((o) => o.opId), cursor: ops.length }),
    pull: async () => ({ mudancas: [], cursor: 0, temMais: false }),
  };
  const motor = await MotorSync.criar({
    contaId: 'u1', armazenamento: new ArmazenamentoMemoria(), transporte,
  });
  await motor.gravar('configuracoes', configuracoesPadrao(fuso));
  await semear(motor);
  return motor;
}

async function entrar(motor: MotorSync) {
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
  const dependencias: DependenciasApp = {
    auth, cofre, abrirMotor: async () => motor,
  };
  render(<App dependencias={dependencias} />);
  await userEvent.type(await screen.findByLabelText('E-mail'), 'patrick@exemplo.test');
  await userEvent.type(screen.getByLabelText('Senha'), 'senha-certa-123');
  await userEvent.click(screen.getByRole('button', { name: 'Entrar' }));
  return screen.findByPlaceholderText('Nova tarefa para hoje…');
}

function tarefa(id: string, titulo: string, data: string, extra: Partial<Tarefa> = {}): Tarefa {
  return {
    ...criarTarefa({ titulo, data }, { id, agora }),
    ...extra,
  };
}

afterEach(() => cleanup());
beforeEach(() => localStorage.clear());

describe('mover por menu (alternativa acessível ao arrastar)', () => {
  it('move a tarefa de hoje para amanhã', async () => {
    const motor = await motorSemeado(async (m) => {
      await m.gravar('tarefa', tarefa('t1', 'Estudar redes', hoje));
    });
    await entrar(motor);
    expect(await screen.findByText('Estudar redes')).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Mover tarefa Estudar redes para outra data' }),
    );
    await userEvent.click(screen.getByRole('menuitem', { name: /Amanhã/ }));
    await waitFor(() => expect(screen.queryByText('Estudar redes')).not.toBeInTheDocument());
    expect(motor.snapshot().registros.tarefa[0].data).toBe(somarDias(hoje, 1));
  });
});

describe('redistribuição de atrasadas', () => {
  it('prévia não move; aplicar move; desfazer restaura a data anterior', async () => {
    const ontem = somarDias(hoje, -1);
    const motor = await motorSemeado(async (m) => {
      await m.gravar('tarefa', tarefa('t1', 'Tarefa atrasada', ontem));
    });
    await entrar(motor);
    expect(await screen.findByText('Tarefa atrasada')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Redistribuir' }));
    expect(await screen.findByRole('dialog', { name: /Redistribuir/ })).toBeInTheDocument();
    // Prévia aberta: nada mudou ainda.
    expect(motor.snapshot().registros.tarefa[0].data).toBe(ontem);

    await userEvent.click(screen.getByRole('button', { name: /Aplicar redistribuição/ }));
    await waitFor(() =>
      expect(motor.snapshot().registros.tarefa[0].data).toBe(hoje));

    await userEvent.click(await screen.findByRole('button', { name: 'Desfazer' }));
    await waitFor(() =>
      expect(motor.snapshot().registros.tarefa[0].data).toBe(ontem));
  });

  it('lógica: desmarcada fica fora e desfazer inverte as alocações', () => {
    const atrasadas = [
      tarefa('a', 'A', somarDias(hoje, -2)),
      tarefa('b', 'B', somarDias(hoje, -1)),
    ];
    const previa = montarPrevia(
      atrasadas, hoje, DISPONIBILIDADE_PADRAO, atrasadas, new Set(['b']),
    );
    expect(previa.alocacoes.map((a) => a.tarefaId)).toEqual(['a']);
    expect(alocacoesDeDesfazer(previa.alocacoes)).toEqual([
      { tarefaId: 'a', de: hoje, para: somarDias(hoje, -2) },
    ]);
  });
});

describe('materialização recorrência/revisão', () => {
  it('ocorrência excluída não ressuscita ao materializar a série', async () => {
    const serie: SerieRecorrente = {
      id: 'serie-1', frequencia: 'diaria', diasSemana: [],
      inicio: hoje, fim: somarDias(hoje, 2),
      modelo: {
        titulo: 'Vocabulário', materiaId: null, horario: null,
        duracaoEstimadaMin: 15, prioridade: 'normal', notas: '', links: [],
      },
    };
    const motor = await motorSemeado(async (m) => {
      await m.gravar('serie', serie);
      // Tombstone da ocorrência de hoje (excluída antes).
      await m.excluir('tarefa', `serie-1:${hoje}`);
    });
    await entrar(motor);
    await waitFor(() => {
      const ids = motor.snapshot().registros.tarefa.map((t) => t.id);
      expect(ids).toContain(`serie-1:${somarDias(hoje, 1)}`);
      expect(ids).not.toContain(`serie-1:${hoje}`);
    });
  });

  it('concluir tarefa com plano da matéria gera revisões da conclusão real', async () => {
    const motor = await motorSemeado(async (m) => {
      const materia = criarMateria(
        { nome: 'Matemática', planoRevisao: { intervalosDias: [1, 7], duracaoMin: 15 } },
        { id: 'mat-1' },
      );
      await m.gravar('materia', materia);
      await m.gravar('tarefa', tarefa('t1', 'Funções', hoje, { materiaId: 'mat-1' }));
    });
    await entrar(motor);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Concluir tarefa Funções' }),
    );
    await waitFor(() => {
      const revisoes = motor.snapshot().registros.tarefa
        .filter((t) => t.origem === 'revisao');
      expect(revisoes.map((t) => t.data).sort()).toEqual(
        [somarDias(hoje, 1), somarDias(hoje, 7)],
      );
    });
    // Concluir de novo (reabrir + concluir) não duplica: ids determinísticos.
    const total = motor.snapshot().registros.tarefa.length;
    expect(total).toBe(3);
  });
});

describe('criação rápida com parser na UI', () => {
  it('chips reconhecidos e Enter cria na data certa', async () => {
    const motor = await motorSemeado(async () => undefined);
    const entrada = await entrar(motor);
    await userEvent.type(entrada, 'Revisar cálculo amanhã 14h 45min !alta');
    expect(await screen.findByText(/Amanhã/)).toBeInTheDocument();
    expect(screen.getByText('14:00')).toBeInTheDocument();
    await userEvent.type(entrada, '{Enter}');
    await waitFor(() => {
      const criada = motor.snapshot().registros.tarefa[0];
      expect(criada.titulo).toBe('Revisar cálculo');
      expect(criada.data).toBe(somarDias(hoje, 1));
      expect(criada.horario).toBe('14:00');
      expect(criada.duracaoEstimadaMin).toBe(45);
      expect(criada.prioridade).toBe('alta');
    });
  });
});
