// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  iniciarSessaoFoco, POMODORO_PADRAO, type Tarefa,
} from '@estudos/core';
import { criarClienteAuth, type ClienteAuth, type Sessao } from '../src/adaptadores/auth';
import type { CofreToken } from '../src/adaptadores/cofre-token';
import { ArmazenamentoMemoria, MotorSync, type TransporteSync } from '../src/sync/index';
import { App, type DependenciasApp } from '../src/ui/App';
import { configuracoesPadrao, ModalConfiguracoes } from '../src/ui/Configuracoes';
import { Detalhes } from '../src/ui/Detalhes';
import { PainelFoco, type AcoesFoco } from '../src/ui/Foco';
import { parsearCriacaoRapida } from '../src/ui/parser';
import { ModalNovaSerie } from '../src/ui/Serie';

afterEach(() => cleanup());
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

const hoje = '2026-12-10';

describe('parser: falsos positivos e limites', () => {
  const materias = [
    { id: 'm1', nome: 'Matemática' },
    { id: 'm2', nome: 'Matriz' },
  ];
  it('"ter que" e "segunda revisão" não viram data', () => {
    const a = parsearCriacaoRapida('Ter que estudar cálculo', { hoje, materias });
    expect(a.data).toBeNull();
    expect(a.titulo).toBe('Ter que estudar cálculo');
    const b = parsearCriacaoRapida('Fazer segunda revisão de cálculo', { hoje, materias });
    expect(b.data).toBeNull();
    expect(b.titulo).toContain('segunda revisão');
    // Dia da semana de verdade continua reconhecido.
    expect(parsearCriacaoRapida('Estudar segunda', { hoje, materias }).data)
      .toBe('2026-12-14');
  });
  it('99h não vira duração absurda', () => {
    const r = parsearCriacaoRapida('Maratona 99h', { hoje, materias });
    expect(r.duracaoMin).toBeNull();
    expect(r.horario).toBeNull();
    expect(r.titulo).toBe('Maratona 99h');
  });
  it('prefixo # ambíguo não casa; único casa', () => {
    expect(parsearCriacaoRapida('Revisar #mat', { hoje, materias }).materiaId).toBeNull();
    expect(parsearCriacaoRapida('Revisar #matem', { hoje, materias }).materiaId).toBe('m1');
  });
});

describe('auth: sign-out e PKCE com TTL/limpeza', () => {
  it('sair revoga a sessão no servidor com bearer', async () => {
    const chamadas: [string, RequestInit][] = [];
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      chamadas.push([url, init ?? {}]);
      return new Response('{}', { status: 200 });
    });
    const auth = criarClienteAuth(
      'https://api.exemplo.test', fetchFn as unknown as typeof fetch,
    );
    await auth.sair?.('tok-assinado');
    expect(chamadas[0][0]).toContain('/api/auth/sign-out');
    expect((chamadas[0][1].headers as Record<string, string>).Authorization)
      .toBe('Bearer tok-assinado');
  });

  it('timeout do Google limpa o PKCE pendente', async () => {
    const auth = criarClienteAuth('https://api.exemplo.test', fetch, {
      abrirUrlExterna: async () => undefined,
      ouvirDeepLink: async () => () => undefined,
      timeoutMs: 10,
    });
    await expect(auth.entrarComGoogle()).rejects.toThrow(/demorou demais/);
    expect(sessionStorage.getItem('metaly-google-pendente')).toBeNull();
  });

  it('PKCE pendente expirado não retoma e é limpo', async () => {
    sessionStorage.setItem('metaly-google-pendente', JSON.stringify({
      verifier: 'v', state: 's', criadoEm: Date.now() - 11 * 60_000,
    }));
    const auth = criarClienteAuth('https://api.exemplo.test', fetch, {
      abrirUrlExterna: async () => undefined,
      ouvirDeepLink: async () => () => undefined,
      deepLinkInicial: async () => ['metaly://auth/callback?token=abc'],
    });
    await expect(auth.retomarGooglePendente?.()).resolves.toBeNull();
    expect(sessionStorage.getItem('metaly-google-pendente')).toBeNull();
  });
});

function tarefaBase(patch: Partial<Tarefa> = {}): Tarefa {
  return {
    id: 't1', titulo: 'Original', materiaId: null, data: hoje, horario: null,
    prazo: null, duracaoEstimadaMin: null, prioridade: 'normal', notas: 'nota',
    links: [], concluidaEm: null, origem: 'manual', serieId: null,
    origemTarefaId: null, criadaEm: '2026-12-10T12:00:00.000Z', ...patch,
  };
}

describe('detalhes ressincroniza sem atropelar digitação', () => {
  it('campo limpo segue o remoto; campo sujo é preservado', async () => {
    const acoes = {
      salvar: vi.fn(async () => undefined),
      excluir: vi.fn(),
      adicionarSubtarefa: vi.fn(async () => undefined),
      alternarSubtarefa: vi.fn(async () => undefined),
      excluirSubtarefa: vi.fn(async () => undefined),
      fechar: vi.fn(),
      novaSerie: vi.fn(),
      excluirSerie: vi.fn(),
      reforcar: vi.fn(),
      ativarPlanoMateria: vi.fn(async () => undefined),
    };
    const config = configuracoesPadrao('America/Sao_Paulo');
    const { rerender } = render(
      <Detalhes tarefa={tarefaBase()} materias={[]} subtarefas={[]}
        configuracoes={config} acoes={acoes} />,
    );
    rerender(
      <Detalhes tarefa={tarefaBase({ titulo: 'Remoto', notas: 'nota remota' })}
        materias={[]} subtarefas={[]} configuracoes={config} acoes={acoes} />,
    );
    expect(screen.getByLabelText('Título')).toHaveValue('Remoto');
    expect(screen.getByLabelText('Notas')).toHaveValue('nota remota');

    const titulo = screen.getByLabelText('Título');
    await userEvent.clear(titulo);
    await userEvent.type(titulo, 'Digitando');
    rerender(
      <Detalhes tarefa={tarefaBase({ titulo: 'Outro remoto', notas: 'nota 2' })}
        materias={[]} subtarefas={[]} configuracoes={config} acoes={acoes} />,
    );
    expect(screen.getByLabelText('Título')).toHaveValue('Digitando');
    expect(screen.getByLabelText('Notas')).toHaveValue('nota 2');
  });
});

describe('configurações: mescla remota, validação e guarda', () => {
  it('salvar não reverte seção alterada remotamente com modal aberto', async () => {
    const base = configuracoesPadrao('America/Sao_Paulo');
    const aoSalvar = vi.fn(async (_config: ReturnType<typeof configuracoesPadrao>) => undefined);
    const { rerender } = render(
      <ModalConfiguracoes configuracoes={base} aoSalvar={aoSalvar} aoFechar={vi.fn()} />,
    );
    const remota = {
      ...base,
      pomodoro: { ...base.pomodoro, focoMin: 50 },
    };
    rerender(
      <ModalConfiguracoes configuracoes={remota} aoSalvar={aoSalvar} aoFechar={vi.fn()} />,
    );
    const limite = screen.getByLabelText('Limite diário (min)');
    await userEvent.clear(limite);
    await userEvent.type(limite, '300');
    await userEvent.click(screen.getByRole('button', { name: 'Salvar configurações' }));
    await waitFor(() => expect(aoSalvar).toHaveBeenCalledTimes(1));
    const salvo = aoSalvar.mock.calls[0][0];
    expect(salvo.pomodoro.focoMin).toBe(50); // remoto preservado
    expect(salvo.disponibilidade.limiteDiarioMin).toBe(300); // edição local aplicada
  });

  it('pomodoro inválido mostra erro em pt-BR e não salva', async () => {
    const aoSalvar = vi.fn(async () => undefined);
    render(
      <ModalConfiguracoes configuracoes={configuracoesPadrao('America/Sao_Paulo')}
        aoSalvar={aoSalvar} aoFechar={vi.fn()} />,
    );
    const foco = screen.getByLabelText('Foco (min)');
    await userEvent.clear(foco);
    await userEvent.type(foco, '0');
    await userEvent.click(screen.getByRole('button', { name: 'Salvar configurações' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Pomodoro inválido/);
    expect(aoSalvar).not.toHaveBeenCalled();
  });

  it('duplo submit salva uma vez só', async () => {
    let liberar: () => void = () => undefined;
    const aoSalvar = vi.fn(() => new Promise<void>((r) => { liberar = r; }));
    render(
      <ModalConfiguracoes configuracoes={configuracoesPadrao('America/Sao_Paulo')}
        aoSalvar={aoSalvar} aoFechar={vi.fn()} />,
    );
    const botao = screen.getByRole('button', { name: 'Salvar configurações' });
    await userEvent.click(botao);
    await userEvent.click(botao);
    expect(aoSalvar).toHaveBeenCalledTimes(1);
    liberar();
  });
});

describe('série: aviso de conversão e guarda de submit', () => {
  it('avisa exclusão de original e subtarefas; duplo submit não duplica', async () => {
    let liberar: () => void = () => undefined;
    const aoSalvar = vi.fn(() => new Promise<void>((r) => { liberar = r; }));
    render(
      <ModalNovaSerie tarefaBase={tarefaBase()} quantidadeSubtarefas={2}
        materias={[]} hoje={hoje} aoSalvar={aoSalvar} aoFechar={vi.fn()} />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/2 subtarefa\(s\) serão excluídas/);
    const botao = screen.getByRole('button', { name: 'Criar recorrência' });
    await userEvent.click(botao);
    await userEvent.click(botao);
    expect(aoSalvar).toHaveBeenCalledTimes(1);
    liberar();
  });
});

describe('foco: troca de tarefa bloqueada durante o foco', () => {
  it('select desabilitado com foco rodando', () => {
    const sessao = iniciarSessaoFoco({
      tarefaId: 't1', agora: '2026-12-10T12:00:00.000Z',
      config: { ...POMODORO_PADRAO }, sessaoExistente: null,
    });
    const acoes: AcoesFoco = {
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
    render(
      <PainelFoco sessao={sessao} tarefas={[tarefaBase()]} materias={[]}
        sessoesEstudo={[]} agoraMs={Date.parse('2026-12-10T12:10:00.000Z')}
        acoes={acoes} />,
    );
    expect(screen.getByLabelText('Tarefa vinculada')).toBeDisabled();
    expect(screen.getByText(/tempo\s+já decorrido fica na tarefa atual/)).toBeInTheDocument();
  });
});

describe('app: patch parcial e saída limpa', () => {
  const sessao: Sessao = {
    usuario: { id: 'u1', nome: 'Patrick', email: 'patrick@exemplo.test' },
    token: 'token-assinado',
  };

  function montar() {
    const auth: ClienteAuth = {
      entrar: vi.fn(async () => sessao),
      cadastrar: vi.fn(async () => sessao),
      eu: vi.fn(async () => sessao.usuario),
      entrarComGoogle: vi.fn(async () => sessao),
      exportar: vi.fn(async () => ({})),
      excluirConta: vi.fn(async () => undefined),
      sair: vi.fn(async () => undefined),
    };
    const cofre: CofreToken = {
      guardar: vi.fn(async () => undefined),
      ler: vi.fn(async () => 'token-assinado'),
      limpar: vi.fn(async () => undefined),
    };
    const transporte: TransporteSync = {
      push: async (_d, ops) => ({ aceitas: ops.map((o) => o.opId), cursor: ops.length }),
      pull: async () => ({ mudancas: [], cursor: 0, temMais: false }),
    };
    let motor: MotorSync | null = null;
    const motores: MotorSync[] = [];
    const armazenamento = new ArmazenamentoMemoria();
    const dependencias: DependenciasApp = {
      auth,
      cofre,
      abrirMotor: async (usuario) => {
        motor = await MotorSync.criar({
          contaId: usuario.id, armazenamento, transporte,
        });
        vi.spyOn(motor, 'parar');
        motores.push(motor);
        return motor;
      },
    };
    return { auth, dependencias, motores, motor: () => motor as MotorSync };
  }

  async function entrar(deps: DependenciasApp) {
    await userEvent.type(await screen.findByLabelText('E-mail'), 'patrick@exemplo.test');
    await userEvent.type(screen.getByLabelText('Senha'), 'senha-certa-123');
    await userEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    const entrada = await screen.findByPlaceholderText('Nova tarefa para hoje…');
    const pular = screen.queryByRole('button', { name: 'Pular por enquanto' });
    if (pular) await userEvent.click(pular);
    return entrada;
  }

  it('concluir usa patch parcial e não reverte título remoto', async () => {
    const { dependencias, motor } = montar();
    render(<App dependencias={dependencias} />);
    const entrada = await entrar(dependencias);
    await userEvent.type(entrada, 'Estudar cálculo{Enter}');
    await screen.findByText('Estudar cálculo');
    const tarefa = motor().snapshot().registros.tarefa[0];
    // Edição remota chega depois do render.
    await motor().atualizar('tarefa', tarefa.id, { titulo: 'Título remoto' });
    await screen.findByText('Título remoto');
    await userEvent.click(
      screen.getByRole('button', { name: 'Concluir tarefa Título remoto' }),
    );
    await waitFor(() => {
      const atual = motor().snapshot().registros.tarefa[0];
      expect(atual.titulo).toBe('Título remoto');
      expect(atual.concluidaEm).not.toBeNull();
    });
  });

  it('sair revoga no servidor, cancela exclusão pendente e limpa a UI', async () => {
    const { auth, dependencias, motor } = montar();
    render(<App dependencias={dependencias} />);
    const entrada = await entrar(dependencias);
    await userEvent.type(entrada, 'Tarefa A{Enter}');
    await userEvent.type(entrada, 'Tarefa B{Enter}');
    await screen.findByText('Tarefa A');
    await screen.findByText('Tarefa B');

    // Exclui as duas: desfazeres independentes coexistem.
    await userEvent.click(screen.getByText('Tarefa A'));
    await userEvent.click(await screen.findByRole('button', { name: 'Excluir tarefa' }));
    await userEvent.click(screen.getByText('Tarefa B'));
    await userEvent.click(await screen.findByRole('button', { name: 'Excluir tarefa' }));
    expect(screen.getByRole('button', { name: 'Desfazer exclusão de Tarefa A' }))
      .toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Desfazer exclusão de Tarefa B' }))
      .toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Desfazer exclusão de Tarefa A' }),
    );
    expect(await screen.findByText('Tarefa A')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Desfazer exclusão de Tarefa B' }))
      .toBeInTheDocument();

    // Sair fica só em Configurações (fora da sidebar).
    expect(screen.queryByRole('button', { name: 'Sair' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Aparência e tema/ }))
      .not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Configurações' }));
    // Sair com exclusão pendente: revoga, some o banner e nada executa.
    await userEvent.click(screen.getByRole('button', { name: 'Sair da conta' }));
    expect(await screen.findByLabelText('E-mail')).toBeInTheDocument();
    expect(auth.sair).toHaveBeenCalledWith('token-assinado');
    expect(screen.queryByText(/excluída/)).not.toBeInTheDocument();

    // Entrar de novo: Tarefa B continua existindo (timer foi cancelado).
    await entrar(dependencias);
    expect(await screen.findByText('Tarefa B')).toBeInTheDocument();
    expect(motor().snapshot().registros.tarefa).toHaveLength(2);
  });

  it('abrirSessao de novo para o motor anterior', async () => {
    const { dependencias, motores } = montar();
    const { rerender } = render(<App dependencias={dependencias} />);
    await entrar(dependencias);
    expect(motores).toHaveLength(1);

    // Dependências novas disparam a restauração de sessão outra vez,
    // com o primeiro motor ainda vivo: ele tem que parar.
    rerender(<App dependencias={{ ...dependencias }} />);
    await waitFor(() => expect(motores).toHaveLength(2));
    await waitFor(() => expect(motores[0].parar).toHaveBeenCalled());
    expect(motores[1].parar).not.toHaveBeenCalled();
    expect(await screen.findByPlaceholderText('Nova tarefa para hoje…'))
      .toBeInTheDocument();
  });
});
