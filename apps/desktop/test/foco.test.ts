import { describe, expect, it, vi } from 'vitest';
import {
  iniciarSessaoFoco,
  POMODORO_PADRAO,
  type SessaoFoco,
  type Tarefa,
} from '@estudos/core';
import {
  criarClienteAuth,
  codigoDoDeepLink,
  gerarPkce,
} from '../src/adaptadores/auth';
import {
  estenderCincoMinutos,
  pularPausa,
  reconciliarFoco,
} from '../src/foco/pomodoro-cliente';
import {
  AgendadorNotificacoes,
  instanteLocalMs,
  montarItensNotificacao,
  type AdaptadorNotificacao,
  type ItemAgendado,
} from '../src/notificacoes/agendador';
import { criarObterUrlWsTicket } from '../src/sync/transporte';

const T0 = '2026-12-10T12:00:00.000Z';

function sessaoRodando(pausaAutomatica = false): SessaoFoco {
  return iniciarSessaoFoco({
    tarefaId: 't1',
    agora: T0,
    config: { ...POMODORO_PADRAO, pausaAutomatica },
    sessaoExistente: null,
  });
}

describe('pomodoro cliente', () => {
  it('foco expirado com app fechado reconcilia e registra uma vez', () => {
    const sessao = sessaoRodando();
    const depois = '2026-12-10T13:00:00.000Z'; // 35 min após o fim
    const resultado = reconciliarFoco(sessao, depois);
    expect(resultado.fasesConcluidas).toEqual(['foco']);
    expect(resultado.sessao.fase).toBe('pausa-curta');
    expect(resultado.sessao.status).toBe('aguardando');
    expect(resultado.sessoesEstudo).toHaveLength(1);
    expect(resultado.sessoesEstudo[0].duracaoLiquidaMin).toBe(25);
    // Reabrir/reconciliar de novo gera o MESMO id determinístico.
    const deNovo = reconciliarFoco(sessao, depois);
    expect(deNovo.sessoesEstudo[0].id).toBe(resultado.sessoesEstudo[0].id);
    // Estado já reconciliado não gera outro registro.
    const estavel = reconciliarFoco(resultado.sessao, depois);
    expect(estavel.sessoesEstudo).toHaveLength(0);
    expect(estavel.fasesConcluidas).toEqual([]);
  });

  it('pausa automática expirada também reconcilia até aguardar o próximo foco', () => {
    const sessao = sessaoRodando(true);
    // Foco 25 + pausa 5: às 12:40 os dois já passaram.
    const resultado = reconciliarFoco(sessao, '2026-12-10T12:40:00.000Z');
    expect(resultado.fasesConcluidas).toEqual(['foco', 'pausa-curta']);
    expect(resultado.sessao.fase).toBe('foco');
    expect(resultado.sessao.status).toBe('aguardando');
    expect(resultado.sessoesEstudo).toHaveLength(1);
  });

  it('não expirada fica intacta; +5min estende fase e config; pular pausa aguarda foco', () => {
    const sessao = sessaoRodando();
    expect(reconciliarFoco(sessao, '2026-12-10T12:10:00.000Z').sessao).toBe(sessao);

    const estendida = estenderCincoMinutos(sessao);
    expect(estendida.config.focoMin).toBe(30);
    expect(estendida.fimPrevistoEm).toBe('2026-12-10T12:30:00.000Z');

    const emPausa: SessaoFoco = {
      ...sessao, fase: 'pausa-curta', status: 'rodando',
      inicioFaseEm: '2026-12-10T12:25:00.000Z',
      fimPrevistoEm: '2026-12-10T12:30:00.000Z', ciclosCompletos: 1,
    };
    const pulada = pularPausa(emPausa, '2026-12-10T12:27:00.000Z');
    expect(pulada.fase).toBe('foco');
    expect(pulada.status).toBe('aguardando');
  });
});

describe('agendador de notificações', () => {
  function cenario() {
    const notificadas: string[] = [];
    const adaptador: AdaptadorNotificacao = {
      permissaoConcedida: async () => true,
      pedirPermissao: async () => true,
      notificar: async (n) => { notificadas.push(n.id); },
    };
    let agora = 1_000_000;
    const timers = new Map<number, { fn: () => void; ms: number }>();
    let proximo = 1;
    const agendador = new AgendadorNotificacoes({
      adaptador,
      agora: () => agora,
      setTimeoutFn: (fn, ms) => {
        const id = proximo++;
        timers.set(id, { fn, ms });
        return id;
      },
      clearTimeoutFn: (handle) => { timers.delete(handle as number); },
    });
    return {
      agendador, notificadas, timers,
      avancar: (ms: number) => { agora += ms; },
      dispararTimers: () => {
        for (const [id, timer] of [...timers]) {
          timers.delete(id);
          timer.fn();
        }
      },
    };
  }

  const item = (id: string, instanteMs: number): ItemAgendado => ({
    id, instanteMs, titulo: id, corpo: '',
  });

  it('agenda, dispara no instante e não repete ao reconciliar', () => {
    const c = cenario();
    c.agendador.reconciliar([item('a', 1_060_000)]);
    expect(c.timers.size).toBe(1);
    c.avancar(60_000);
    c.dispararTimers();
    expect(c.notificadas).toEqual(['a']);
    c.agendador.reconciliar([item('a', 1_060_000)]);
    expect(c.notificadas).toEqual(['a']);
    expect(c.timers.size).toBe(0);
  });

  it('cancela obsoleto e rearma quando o instante muda', () => {
    const c = cenario();
    c.agendador.reconciliar([item('a', 1_060_000), item('b', 1_120_000)]);
    expect(c.timers.size).toBe(2);
    // b some (tarefa concluída/excluída), a muda de horário.
    c.agendador.reconciliar([item('a', 1_180_000)]);
    expect(c.timers.size).toBe(1);
    const [timer] = [...c.timers.values()];
    expect(timer.ms).toBe(180_000);
    c.agendador.cancelarTudo();
    expect(c.timers.size).toBe(0);
  });

  it('vencido recente dispara ao reconciliar; vencido demais é ignorado', () => {
    const c = cenario();
    c.agendador.reconciliar([
      item('recente', 1_000_000 - 5 * 60_000),
      item('antigo', 1_000_000 - 2 * 60 * 60_000),
    ]);
    expect(c.notificadas).toEqual(['recente']);
  });

  it('monta lembrete/atraso/fim de foco com ids estáveis e fuso', () => {
    const tarefa: Tarefa = {
      id: 't1', titulo: 'Matemática', materiaId: null, data: '2026-12-10',
      horario: '14:00', prazo: null, duracaoEstimadaMin: 30,
      prioridade: 'normal', notas: '', links: [], concluidaEm: null,
      origem: 'manual', serieId: null, origemTarefaId: null, criadaEm: T0,
    };
    const concluida = { ...tarefa, id: 't2', concluidaEm: T0 };
    const itens = montarItensNotificacao({
      tarefas: [tarefa, concluida],
      sessaoFoco: sessaoRodando(),
      fusoHorario: 'America/Sao_Paulo',
    });
    expect(itens.map((i) => i.id)).toEqual([
      'lembrete:t1:2026-12-10T14:00',
      'atraso:t1:2026-12-10T14:00',
      `foco:${T0}:foco`,
    ]);
    // 14:00 em São Paulo (UTC-3) = 17:00Z; lembrete 15 min antes.
    expect(itens[0].instanteMs).toBe(Date.parse('2026-12-10T16:45:00.000Z'));
    expect(itens[1].instanteMs).toBe(Date.parse('2026-12-10T17:15:00.000Z'));
    expect(instanteLocalMs('2026-12-10', '14:00', 'America/Sao_Paulo'))
      .toBe(Date.parse('2026-12-10T17:00:00.000Z'));
  });
});

describe('ticket WS no cliente', () => {
  it('busca ticket novo e monta wss com ticket, sem token de sessão', async () => {
    const fetchFn = vi.fn(async () => new Response(
      JSON.stringify({ ticket: 'u1.abc', expiraEm: T0 }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ));
    const obterUrl = criarObterUrlWsTicket({
      baseUrl: 'https://api.exemplo.test',
      obterToken: () => 'token-assinado',
      fetchFn: fetchFn as unknown as typeof fetch,
    });
    const url = await obterUrl();
    expect(url).toBe('wss://api.exemplo.test/ws?ticket=u1.abc');
    expect(url).not.toContain('token-assinado');
    const [, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization)
      .toBe('Bearer token-assinado');
  });
});

describe('google desktop no cliente', () => {
  it('PKCE S256 e extração do código do deep link', async () => {
    const { verifier, challenge } = await gerarPkce();
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    const digest = await crypto.subtle.digest(
      'SHA-256', new TextEncoder().encode(verifier),
    );
    expect(challenge).toBe(Buffer.from(digest).toString('base64url'));
    expect(codigoDoDeepLink('metaly://auth/callback?token=abc'))
      .toBe('abc');
    expect(codigoDoDeepLink('https://exemplo.test/auth/callback?token=abc'))
      .toBeNull();
  });

  it('fluxo completo: proxy, deep link, troca e bearer do header', async () => {
    let ouvir: ((urls: string[]) => void) | null = null;
    let urlAberta = '';
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toContain('/api/auth/electron/token');
      const corpo = JSON.parse(String(init?.body)) as Record<string, string>;
      expect(corpo.token).toBe('codigo-uso-unico');
      expect(corpo.code_verifier.length).toBeGreaterThanOrEqual(43);
      return new Response(
        JSON.stringify({ user: { id: 'u1', name: 'Patrick', email: 'p@exemplo.test' } }),
        {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'set-auth-token': 'bearer-assinado',
          },
        },
      );
    });
    const auth = criarClienteAuth(
      'https://api.exemplo.test',
      fetchFn as unknown as typeof fetch,
      {
        abrirUrlExterna: async (url) => {
          urlAberta = url;
          const state = new URL(url).searchParams.get('state');
          const codigo = Buffer.from(JSON.stringify({
            identifier: 'codigo-uso-unico', state,
          })).toString('base64url');
          ouvir?.([`metaly://auth/callback?token=${codigo}`]);
        },
        ouvirDeepLink: async (aoReceber) => {
          ouvir = aoReceber;
          return () => undefined;
        },
      },
    );
    const sessao = await auth.entrarComGoogle();
    expect(urlAberta).toContain('/auth/google-desktop?state=');
    expect(urlAberta).toContain('code_challenge=');
    expect(sessao.token).toBe('bearer-assinado');
    expect(sessao.usuario.email).toBe('p@exemplo.test');
  });

  it('timeout do Google cancela com erro em pt-BR', async () => {
    const auth = criarClienteAuth(
      'https://api.exemplo.test',
      fetch,
      {
        abrirUrlExterna: async () => undefined,
        ouvirDeepLink: async () => () => undefined,
        timeoutMs: 10,
      },
    );
    await expect(auth.entrarComGoogle()).rejects.toThrow(/demorou demais/);
  });

  it('exportar e excluir conta chamam as rotas com bearer', async () => {
    const chamadas: [string, RequestInit][] = [];
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      chamadas.push([url, init ?? {}]);
      return new Response(JSON.stringify({ registros: [] }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    });
    const auth = criarClienteAuth(
      'https://api.exemplo.test',
      fetchFn as unknown as typeof fetch,
    );
    await auth.exportar('tok');
    await auth.excluirConta('tok', 'senha-atual');
    expect(chamadas[0][0]).toContain('/conta/exportar');
    expect(chamadas[1][0]).toContain('/conta');
    expect(chamadas[1][1].method).toBe('DELETE');
    expect(JSON.parse(String(chamadas[1][1].body))).toEqual({
      confirmar: true, senhaAtual: 'senha-atual',
    });
  });
});
