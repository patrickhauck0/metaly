import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarDays, CalendarRange, CheckCircle2, ChevronsLeft, ChevronsRight,
  Cloud, CloudOff, FolderOpen, Pause, Play, Plus, Search, Settings, Sun,
  Timer, TriangleAlert,
} from 'lucide-react';
import {
  alternarSubtarefa, arquivarMateria, cancelarRevisoesFuturas, capacidadeDoDiaMin,
  cargaDoDiaMin, concluirTarefa, confirmarProximoFoco, corrigirTempoSessaoEstudo,
  criarMateria, criarReforco, criarSubtarefa, criarTarefa, desarquivarMateria,
  editarOcorrenciaEFuturas, editarTarefa, encerrarSessaoFoco, excluirSerieEFuturas,
  gerarOcorrencias, gerarRevisoes, hojeLocal, iniciarSessaoFoco, listarAtrasadas,
  pausarSessaoFoco, reabrirTarefa, resolverPlanoRevisao, resumoHoras,
  retomarSessaoFoco, REVISAO_PADRAO, somarDias, tempoRestanteMs,
  type Alocacao, type Configuracoes, type Materia, type SerieRecorrente,
  type SessaoEstudo, type SessaoFoco, type Subtarefa, type Tarefa,
} from '@estudos/core';
import type { ClienteAuth, Sessao, Usuario } from '../adaptadores/auth';
import type { CofreToken } from '../adaptadores/cofre-token';
import { MotorSync, type SnapshotSync } from '../sync/index';
import { monitorarSoltar, type DadosAlvoSoltar } from './arrastar';
import {
  criarAdaptadorNotificacao, criarAdaptadorSistema,
  type AdaptadorSistema,
} from '../adaptadores/sistema';
import {
  estenderCincoMinutos, formatarTimer, pularPausa, reconciliarFoco,
  ROTULO_FASE,
} from '../foco/pomodoro-cliente';
import {
  AgendadorNotificacoes, montarItensNotificacao,
  type AdaptadorNotificacao,
} from '../notificacoes/agendador';
import { campo, formatarData, formatarDuracao, Modal, rotuloCampo } from './comum';
import { PainelFoco } from './Foco';
import { Concluidas } from './Concluidas';
import {
  configuracoesPadrao, ModalConfiguracoes, ModalOnboarding,
} from './Configuracoes';
import { Detalhes } from './Detalhes';
import { Calendario } from './Calendario';
import { Hoje } from './Hoje';
import { Login } from './Login';
import { Logo } from './Logo';
import { Materias, type DadosMateria } from './Materias';
import type { ResultadoParser } from './parser';
import { alocacoesDeDesfazer, ModalRedistribuir } from './Redistribuir';
import { Semana } from './Semana';
import {
  ehIgnorada, lerIgnoradas, salvarIgnoradas, type AtrasadaIgnorada,
} from './ignoradas';
import { ModalNovaSerie, type DadosSerie } from './Serie';
import {
  aplicarPreferencias, lerPreferencias, salvarPreferencias,
  type PreferenciasUi,
} from './tema';

export interface DependenciasApp {
  auth: ClienteAuth;
  cofre: CofreToken;
  /** Abre o motor da conta (loja isolada por usuário). */
  abrirMotor: (usuario: Usuario, token: string) => Promise<MotorSync>;
  /** Adaptadores do SO; padrão = Tauri (no-op fora dele). Injetável em teste. */
  sistema?: AdaptadorSistema;
  notificacao?: AdaptadorNotificacao;
  /** Liga o WebSocket de avisos (ticket) ao motor; devolve desligar. */
  conectarAvisos?: (
    motor: MotorSync, usuario: Usuario, token: string,
  ) => () => void;
}

type Visao = 'hoje' | 'semana' | 'materias' | 'concluidas' | 'calendario';

const CHAVE_ULTIMO_USUARIO = 'metaly-ultimo-usuario';
/** Janela de materialização das ocorrências recorrentes. */
const JANELA_OCORRENCIAS_DIAS = 60;
const CAMPOS_MODELO = [
  'titulo', 'materiaId', 'horario', 'duracaoEstimadaMin', 'prioridade', 'notas', 'links',
] as const;

function rotuloStatus(snapshot: SnapshotSync): { texto: string; icone: 'ok' | 'off' | 'alerta' } {
  switch (snapshot.status) {
    case 'sincronizado': return { texto: 'Sincronizado', icone: 'ok' };
    case 'pendente':
      return { texto: `Aguardando sincronizar (${snapshot.pendentes})`, icone: 'ok' };
    case 'offline': return { texto: 'Offline — alterações salvas aqui', icone: 'off' };
    case 'sessao-expirada': return { texto: 'Sessão expirada — entre de novo', icone: 'alerta' };
    default: return { texto: 'Erro ao sincronizar', icone: 'alerta' };
  }
}

export function App({ dependencias }: { dependencias: DependenciasApp }) {
  const [usuario, setUsuario] = useState<Usuario | null>(null);
  const [motor, setMotor] = useState<MotorSync | null>(null);
  const [snapshot, setSnapshot] = useState<SnapshotSync | null>(null);
  const [restaurando, setRestaurando] = useState(true);
  const [visao, setVisao] = useState<Visao>('hoje');
  const [busca, setBusca] = useState('');
  const [filtroMateriaId, setFiltroMateriaId] = useState<string | null>(null);
  const [selecionadaId, setSelecionadaId] = useState<string | null>(null);
  const [preferencias, setPreferencias] = useState<PreferenciasUi>(() => lerPreferencias());
  const [configAberta, setConfigAberta] = useState(false);
  const [anuncio, setAnuncio] = useState('');
  const [exclusoesPendentes, setExclusoesPendentes] = useState<Tarefa[]>([]);
  const [subtarefasPendentes, setSubtarefasPendentes] = useState<Subtarefa[]>([]);
  const [redistribuirAberto, setRedistribuirAberto] = useState(false);
  const [ignoradas, setIgnoradas] = useState<AtrasadaIgnorada[]>([]);
  const [criarMateriaAberto, setCriarMateriaAberto] = useState(false);
  const [serieBase, setSerieBase] = useState<Tarefa | 'nova' | null>(null);
  const [alcanceEdicao, setAlcanceEdicao] = useState<
    { tarefa: Tarefa; patch: Partial<Tarefa> } | null
  >(null);
  const [excluirSeriePendente, setExcluirSeriePendente] = useState<Tarefa | null>(null);
  const [criarNoDia, setCriarNoDia] = useState<{ data: string; horario: string | null } | null>(null);
  const [tituloNovoDia, setTituloNovoDia] = useState('');
  const [toast, setToast] = useState<
    { texto: string; desfazer?: () => void; aviso?: boolean } | null
  >(null);
  const [onboardingDispensado, setOnboardingDispensado] = useState(false);
  const [tokenSessao, setTokenSessao] = useState<string | null>(null);
  const [focoAberto, setFocoAberto] = useState(false);
  const [agoraMs, setAgoraMs] = useState(() => Date.now());
  const [autostart, setAutostart] = useState(false);
  const [perguntaConcluirId, setPerguntaConcluirId] = useState<string | null>(null);
  const entradaTarefaRef = useRef<HTMLInputElement | null>(null);
  const buscaRef = useRef<HTMLInputElement | null>(null);
  const timerSync = useRef<number | undefined>(undefined);
  const timersExclusao = useRef(new Map<string, number>());
  const timersSubtarefa = useRef(new Map<string, number>());
  const timerToast = useRef<number | undefined>(undefined);
  /** Geração da sessão: callbacks da conta anterior não gravam na nova. */
  const geracaoRef = useRef(0);
  const motorRef = useRef<MotorSync | null>(null);
  const desligarAvisosRef = useRef<(() => void) | null>(null);
  const salvandoSerieRef = useRef(false);
  const criandoNoDiaRef = useRef(false);
  const materializandoRef = useRef(false);
  const [retryMaterializacao, setRetryMaterializacao] = useState(0);
  const assinaturaSeries = useRef('');
  const sistemaRef = useRef<AdaptadorSistema>(
    dependencias.sistema ?? criarAdaptadorSistema(),
  );
  const agendadorRef = useRef<AgendadorNotificacoes | null>(null);
  if (agendadorRef.current === null) {
    agendadorRef.current = new AgendadorNotificacoes({
      adaptador: dependencias.notificacao ?? criarAdaptadorNotificacao(),
    });
  }
  const reconciliandoFocoRef = useRef('');
  const alternarFocoBandejaRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    aplicarPreferencias(preferencias);
    salvarPreferencias(preferencias);
  }, [preferencias]);

  useEffect(() => {
    if (preferencias.tema !== 'sistema') return;
    const midia = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!midia) return;
    const aoMudar = () => aplicarPreferencias(preferencias);
    midia.addEventListener?.('change', aoMudar);
    return () => midia.removeEventListener?.('change', aoMudar);
  }, [preferencias]);

  const agendarSync = useCallback((m: MotorSync) => {
    if (motorRef.current !== m) return; // motor de conta anterior: ignora
    window.clearTimeout(timerSync.current);
    timerSync.current = window.setTimeout(() => {
      if (motorRef.current === m) void m.sincronizar();
    }, 800);
  }, []);

  const mostrarToast = useCallback((novo: NonNullable<typeof toast>) => {
    const geracao = geracaoRef.current;
    setToast(novo.desfazer
      ? {
          ...novo,
          desfazer: () => {
            if (geracaoRef.current === geracao) novo.desfazer?.();
          },
        }
      : novo);
    window.clearTimeout(timerToast.current);
    timerToast.current = window.setTimeout(() => setToast(null), 8000);
  }, []);

  const abrirSessao = useCallback(async (sessao: Sessao) => {
    // Geração nova já na entrada: se outra abertura (ou a saída) começar
    // enquanto esta espera, esta perde e para o motor que abriu, em vez
    // de vazar uma segunda instância viva sobre a mesma loja.
    geracaoRef.current += 1;
    const geracao = geracaoRef.current;
    await dependencias.cofre.guardar(sessao.usuario.id, sessao.token);
    try { localStorage.setItem(CHAVE_ULTIMO_USUARIO, sessao.usuario.id); } catch { /* ok */ }
    const m = await dependencias.abrirMotor(sessao.usuario, sessao.token);
    if (geracaoRef.current !== geracao) {
      await m.parar();
      return;
    }
    const motorAnterior = motorRef.current;
    motorRef.current = m;
    setExclusoesPendentes([]);
    setSubtarefasPendentes([]);
    setToast(null);
    setTokenSessao(sessao.token);
    setUsuario(sessao.usuario);
    setMotor(m);
    setSnapshot(m.snapshot());
    setOnboardingDispensado(false);
    assinaturaSeries.current = '';
    // Chamada repetida (restauração + login, efeito duplicado): o motor
    // anterior para antes de o novo sincronizar — nunca dois vivos.
    if (motorAnterior && motorAnterior !== m) {
      window.clearTimeout(timerSync.current);
      await motorAnterior.parar();
    }
    if (motorRef.current === m) void m.sincronizar();
  }, [dependencias]);

  useEffect(() => {
    let cancelado = false;
    (async () => {
      try {
        const ultimoId = localStorage.getItem(CHAVE_ULTIMO_USUARIO);
        if (ultimoId) {
          const token = await dependencias.cofre.ler(ultimoId);
          if (token) {
            const eu = await dependencias.auth.eu(token);
            if (!cancelado) await abrirSessao({ usuario: eu, token });
          }
        }
      } catch {
        // Sessão inválida/offline na abertura: cai para o login.
      } finally {
        if (!cancelado) setRestaurando(false);
      }
    })();
    return () => { cancelado = true; };
  }, [dependencias, abrirSessao]);

  useEffect(() => {
    if (!motor) return;
    setSnapshot(motor.snapshot());
    return motor.subscribe(setSnapshot);
  }, [motor]);

  useEffect(() => {
    let desouvir: (() => void) | undefined;
    let cancelado = false;
    sistemaRef.current.ouvirNovaTarefa?.(() => {
      setVisao('hoje');
      entradaTarefaRef.current?.focus();
    }).then((fn) => {
      if (cancelado) fn();
      else desouvir = fn;
    }).catch(() => undefined);
    return () => { cancelado = true; desouvir?.(); };
  }, []);

  const sair = useCallback(async (opcoes?: { revogar?: boolean }) => {
    const motorAnterior = motorRef.current;
    const usuarioAnterior = usuario;
    const tokenAnterior = tokenSessao;
    // Invalida callbacks/timers da conta antes de qualquer await: nada
    // da conta anterior grava, avisa ou aparece na próxima.
    geracaoRef.current += 1;
    motorRef.current = null;
    window.clearTimeout(timerSync.current);
    window.clearTimeout(timerToast.current);
    for (const t of timersExclusao.current.values()) window.clearTimeout(t);
    timersExclusao.current.clear();
    for (const t of timersSubtarefa.current.values()) window.clearTimeout(t);
    timersSubtarefa.current.clear();
    desligarAvisosRef.current?.();
    desligarAvisosRef.current = null;
    agendadorRef.current?.limpar();
    setExclusoesPendentes([]);
    setSubtarefasPendentes([]);
    setToast(null);
    setAnuncio('');
    setPerguntaConcluirId(null);
    setFocoAberto(false);
    setSelecionadaId(null);
    setFiltroMateriaId(null);
    setBusca('');
    setVisao('hoje');
    setConfigAberta(false);
    setRedistribuirAberto(false);
    setCriarMateriaAberto(false);
    setSerieBase(null);
    setAlcanceEdicao(null);
    setExcluirSeriePendente(null);
    setCriarNoDia(null);
    assinaturaSeries.current = '';
    reconciliandoFocoRef.current = '';
    setMotor(null);
    setSnapshot(null);
    setUsuario(null);
    setTokenSessao(null);
    void sistemaRef.current.atualizarBandeja({ pendentesHoje: 0, foco: null })
      .catch(() => undefined);
    // Para o motor (se a versão dele expõe parar/encerrar) sem depender
    // da assinatura: chamada opcional e defensiva.
    try {
      const parar = (motorAnterior as unknown as {
        parar?: () => unknown; encerrar?: () => unknown;
      } | null)?.parar ?? (motorAnterior as unknown as {
        encerrar?: () => unknown;
      } | null)?.encerrar;
      await parar?.call(motorAnterior);
    } catch { /* sair local não depende disso */ }
    // Revoga a sessão no servidor antes de limpar o token local; falha
    // de rede não impede sair localmente.
    if (opcoes?.revogar !== false && tokenAnterior) {
      try { await dependencias.auth.sair?.(tokenAnterior); } catch { /* ok */ }
    }
    if (usuarioAnterior) {
      await dependencias.cofre.limpar(usuarioAnterior.id).catch(() => undefined);
    }
    try { localStorage.removeItem(CHAVE_ULTIMO_USUARIO); } catch { /* ok */ }
  }, [dependencias, usuario, tokenSessao]);

  useEffect(() => {
    function aoTeclar(e: KeyboardEvent) {
      const alvo = e.target as HTMLElement | null;
      const digitando = alvo && ['INPUT', 'TEXTAREA', 'SELECT'].includes(alvo.tagName);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault(); setVisao('hoje'); entradaTarefaRef.current?.focus();
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey
        && e.key.toLowerCase() === 'p') {
        e.preventDefault(); setFocoAberto((v) => !v);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault(); buscaRef.current?.focus();
      } else if ((e.ctrlKey || e.metaKey) && e.key === '\\') {
        e.preventDefault();
        setPreferencias((p) => ({ ...p, sidebarRecolhida: !p.sidebarRecolhida }));
      } else if ((e.ctrlKey || e.metaKey) && ['1', '2', '3', '4', '5'].includes(e.key)) {
        e.preventDefault();
        setVisao((['hoje', 'semana', 'materias', 'concluidas', 'calendario'] as Visao[])[Number(e.key) - 1]);
      } else if (e.key === 'Escape' && !digitando) {
        setSelecionadaId(null);
      }
    }
    window.addEventListener('keydown', aoTeclar);
    return () => window.removeEventListener('keydown', aoTeclar);
  }, []);

  const tarefas = useMemo(
    () => (snapshot?.registros.tarefa ?? []).filter(
      (t) => !exclusoesPendentes.some((e) => e.id === t.id),
    ),
    [snapshot, exclusoesPendentes],
  );
  const materias = useMemo(
    () => [...(snapshot?.registros.materia ?? [])].sort((a, b) => a.ordem - b.ordem),
    [snapshot],
  );
  const series = useMemo(() => snapshot?.registros.serie ?? [], [snapshot]);
  const subtarefas = (snapshot?.registros.subtarefa ?? []).filter(
    (sub) => !subtarefasPendentes.some((e) => e.id === sub.id),
  );
  const selecionada = tarefas.find((t) => t.id === selecionadaId) ?? null;
  const fusoSistema = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo';
  const configuracoesSalvas = snapshot?.registros.configuracoes[0] ?? null;
  const configuracoes: Configuracoes = configuracoesSalvas ?? configuracoesPadrao(fusoSistema);
  const fuso = configuracoes.fusoHorario || fusoSistema;
  const hoje = hojeLocal(new Date().toISOString(), fuso);

  // Atrasadas ignoradas: preferência local por conta, só até amanhã
  // (ver ignoradas.ts; sync entre aparelhos fica para depois).
  useEffect(() => {
    setIgnoradas(usuario ? lerIgnoradas(usuario.id, hoje) : []);
  }, [usuario, hoje]);
  useEffect(() => {
    // Limpa itens de tarefas que sumiram ou mudaram de data.
    if (!usuario || !snapshot || ignoradas.length === 0) return;
    const validas = ignoradas.filter((i) =>
      tarefas.some((t) => t.id === i.id && t.data === i.data));
    if (validas.length !== ignoradas.length) {
      setIgnoradas(validas);
      salvarIgnoradas(usuario.id, hoje, validas);
    }
  }, [usuario, snapshot, tarefas, ignoradas, hoje]);
  const ignorarAtrasadas = (itens: AtrasadaIgnorada[]) => {
    if (!usuario || itens.length === 0) return;
    const anteriores = ignoradas;
    const novas = [...anteriores, ...itens.filter(
      (i) => !ehIgnorada(anteriores, i.id, i.data))];
    setIgnoradas(novas);
    salvarIgnoradas(usuario.id, hoje, novas);
    mostrarToast({
      texto: itens.length === 1
        ? 'Atrasada ignorada até amanhã.'
        : `${itens.length} atrasadas ignoradas até amanhã.`,
      desfazer: () => {
        setIgnoradas(anteriores);
        salvarIgnoradas(usuario.id, hoje, anteriores);
      },
    });
  };
  const mostrarAtrasadas = (itens: AtrasadaIgnorada[]) => {
    if (!usuario) return;
    const restantes = ignoradas.filter((i) => !ehIgnorada(itens, i.id, i.data));
    setIgnoradas(restantes);
    salvarIgnoradas(usuario.id, hoje, restantes);
  };
  const sessaoFoco: SessaoFoco | null = snapshot?.registros['sessao-foco'][0] ?? null;
  const sessoesEstudo: SessaoEstudo[] = snapshot?.registros['sessao-estudo'] ?? [];
  const focoAtivo = sessaoFoco !== null && sessaoFoco.status !== 'encerrada';
  const pendentesHoje = tarefas.filter(
    (t) => t.concluidaEm === null
      && (t.data === hoje
        || listarAtrasadas([t], new Date().toISOString(), fuso).length > 0),
  ).length;

  // Permissão de notificação contextual: pede no primeiro uso relevante
  // (tarefa com horário / iniciar foco); recusa não bloqueia nada.
  const garantirPermissaoNotificacao = useCallback(() => {
    if (!preferencias.notificacoes) return;
    try {
      if (localStorage.getItem('metaly-notificacao-pedida')) return;
      localStorage.setItem('metaly-notificacao-pedida', '1');
    } catch { /* segue sem marcar */ }
    const adaptador = dependencias.notificacao ?? criarAdaptadorNotificacao();
    void adaptador.pedirPermissao().catch(() => false);
  }, [dependencias, preferencias.notificacoes]);

  // Tick de 1s só com foco rodando/painel aberto: timer e reconciliação
  // derivam dos instantes absolutos, não de contagem acumulada.
  useEffect(() => {
    if (!focoAtivo && !focoAberto) return;
    setAgoraMs(Date.now());
    const id = window.setInterval(() => setAgoraMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [focoAtivo, focoAberto]);

  // Reconcilia fase expirada (inclusive com o app fechado/bandeja):
  // registra a Sessão de estudo determinística uma vez e avança o estado.
  useEffect(() => {
    if (!motor || !sessaoFoco || sessaoFoco.status !== 'rodando') return;
    if (Date.now() < Date.parse(sessaoFoco.fimPrevistoEm)) return;
    const assinatura = `${sessaoFoco.inicioFaseEm}:${sessaoFoco.fimPrevistoEm}`;
    if (reconciliandoFocoRef.current === assinatura) return;
    reconciliandoFocoRef.current = `em-andamento:${assinatura}`;
    const geracao = geracaoRef.current;
    void (async () => {
      try {
        // Relê o singleton fresco: se outro aparelho já avançou a fase,
        // não grava por cima com o objeto do render.
        const fresco = motor.snapshot().registros['sessao-foco'][0] ?? null;
        if (!fresco || fresco.status !== 'rodando'
          || fresco.inicioFaseEm !== sessaoFoco.inicioFaseEm
          || fresco.fimPrevistoEm !== sessaoFoco.fimPrevistoEm) {
          reconciliandoFocoRef.current = '';
          return;
        }
        const resultado = reconciliarFoco(fresco, new Date().toISOString());
        const existentes = new Set(
          motor.snapshot().registros['sessao-estudo'].map((r) => r.id),
        );
        for (const registro of resultado.sessoesEstudo) {
          if (!existentes.has(registro.id)) {
            await motor.gravar('sessao-estudo', registro);
          }
        }
        await motor.gravar('sessao-foco', resultado.sessao);
        if (geracaoRef.current !== geracao) return;
        // Assinatura anti-duplicação só depois de gravar com sucesso.
        reconciliandoFocoRef.current = assinatura;
        agendarSync(motor);
        if (resultado.fasesConcluidas.includes('foco')) {
          setAnuncio('Foco concluído. Tempo registrado.');
          const tarefa = tarefas.find((t) => t.id === fresco.tarefaId);
          if (tarefa && tarefa.concluidaEm === null) {
            setPerguntaConcluirId(tarefa.id);
          }
        } else if (resultado.fasesConcluidas.length > 0) {
          setAnuncio('Pausa concluída. Confirme o próximo foco quando estiver pronto.');
        }
      } catch {
        // Falhou: limpa a assinatura para o próximo tick tentar de novo.
        if (reconciliandoFocoRef.current === `em-andamento:${assinatura}`) {
          reconciliandoFocoRef.current = '';
        }
      }
    })();
  }, [motor, sessaoFoco, sessoesEstudo, tarefas, agoraMs, agendarSync]);

  // Notificações: reconcilia a cada mudança de estado (criar/editar/
  // excluir/concluir/sincronizar) e ao retomar o foco da janela.
  useEffect(() => {
    const agendador = agendadorRef.current;
    if (!agendador) return;
    if (!usuario || !preferencias.notificacoes) {
      agendador.cancelarTudo();
      return;
    }
    const reconciliar = () => agendador.reconciliar(montarItensNotificacao({
      tarefas,
      sessaoFoco,
      fusoHorario: fuso,
    }));
    reconciliar();
    const aoRetomar = () => reconciliar();
    window.addEventListener('focus', aoRetomar);
    document.addEventListener('visibilitychange', aoRetomar);
    return () => {
      window.removeEventListener('focus', aoRetomar);
      document.removeEventListener('visibilitychange', aoRetomar);
    };
  }, [usuario, preferencias.notificacoes, tarefas, sessaoFoco, fuso]);

  // Bandeja reflete pendentes de hoje e o estado do Pomodoro.
  useEffect(() => {
    void sistemaRef.current.atualizarBandeja({
      pendentesHoje: usuario ? pendentesHoje : 0,
      foco: focoAtivo && sessaoFoco
        ? (sessaoFoco.status === 'pausada' ? 'pausada' : 'rodando')
        : null,
    }).catch(() => undefined);
  }, [usuario, pendentesHoje, focoAtivo, sessaoFoco]);

  useEffect(() => {
    let desouvir: (() => void) | undefined;
    let cancelado = false;
    sistemaRef.current.ouvirBandejaPomodoro?.(() => {
      alternarFocoBandejaRef.current?.();
    }).then((fn) => {
      if (cancelado) fn();
      else desouvir = fn;
    }).catch(() => undefined);
    return () => { cancelado = true; desouvir?.(); };
  }, []);

  // Fechar para a bandeja e autostart (preferência deste aparelho).
  useEffect(() => {
    void sistemaRef.current
      .definirFecharParaBandeja(preferencias.fecharParaBandeja)
      .catch(() => undefined);
  }, [preferencias.fecharParaBandeja]);

  useEffect(() => {
    if (!usuario) return;
    void sistemaRef.current.autostartAtivo()
      .then(setAutostart)
      .catch(() => undefined);
  }, [usuario]);

  // Atalho global de nova tarefa rápida: registra sem duplicar e
  // reporta conflito em pt-BR mantendo o uso do app.
  useEffect(() => {
    if (!usuario) return;
    const atalho = preferencias.atalhoGlobal;
    let cancelado = false;
    void sistemaRef.current.registrarAtalhoGlobal(atalho, () => {
      void sistemaRef.current.mostrarJanela().catch(() => undefined);
      setVisao('hoje');
      entradaTarefaRef.current?.focus();
    }).catch((e: unknown) => {
      if (!cancelado) {
        mostrarToast({
          texto: e instanceof Error ? e.message : 'Atalho global indisponível.',
          aviso: true,
        });
      }
    });
    return () => {
      cancelado = true;
      void sistemaRef.current.desregistrarAtalhoGlobal(atalho)
        .catch(() => undefined);
    };
  }, [usuario, preferencias.atalhoGlobal, mostrarToast]);

  // WebSocket de avisos com ticket de uso único (reconecta sozinho).
  useEffect(() => {
    if (!motor || !usuario || !tokenSessao || !dependencias.conectarAvisos) {
      return;
    }
    const desligar = dependencias.conectarAvisos(motor, usuario, tokenSessao);
    desligarAvisosRef.current = desligar;
    return () => {
      if (desligarAvisosRef.current === desligar) {
        desligarAvisosRef.current = null;
      }
      desligar();
    };
  }, [motor, usuario, tokenSessao, dependencias]);

  // Ação da bandeja (pausar/retomar) sempre com o estado mais recente.
  alternarFocoBandejaRef.current = () => {
    if (!motor) return;
    void (async () => {
      const fresco = motor.snapshot().registros['sessao-foco'][0] ?? null;
      if (!fresco) return;
      const agora = new Date().toISOString();
      if (fresco.status === 'rodando') {
        await motor.gravar('sessao-foco', pausarSessaoFoco(fresco, agora));
      } else if (fresco.status === 'pausada') {
        await motor.gravar('sessao-foco', retomarSessaoFoco(fresco, agora));
      } else {
        return;
      }
      agendarSync(motor);
    })();
  };

  // Materializa ocorrências das séries numa janela de 60 dias. Existente
  // vence e tombstone não ressuscita (contrato do motor/core). A
  // assinatura anti-duplicação só é marcada após gravar com sucesso;
  // falha agenda nova tentativa.
  useEffect(() => {
    if (!motor || series.length === 0 || materializandoRef.current) return;
    const assinatura = `${hoje}|${JSON.stringify(series)}`;
    if (assinaturaSeries.current === assinatura) return;
    materializandoRef.current = true;
    let timerRetry: number | undefined;
    void (async () => {
      try {
        const geradas = series.flatMap((serie) => {
          try {
            return gerarOcorrencias(serie, hoje, somarDias(hoje, JANELA_OCORRENCIAS_DIAS), {
              agora: new Date().toISOString(),
            });
          } catch {
            return []; // série encerrada/inválida não gera ocorrência
          }
        });
        const novas = await motor.materializarGeradas(geradas);
        assinaturaSeries.current = assinatura;
        if (novas.length > 0) agendarSync(motor);
      } catch {
        timerRetry = window.setTimeout(
          () => setRetryMaterializacao((n) => n + 1), 10_000,
        );
      } finally {
        materializandoRef.current = false;
      }
    })();
    return () => window.clearTimeout(timerRetry);
  }, [motor, series, hoje, agendarSync, retryMaterializacao]);

  // Refs para o monitor de arrastar (registrado uma vez por motor).
  const estadoRef = useRef({ tarefas, configuracoes, hoje, subtarefas });
  estadoRef.current = { tarefas, configuracoes, hoje, subtarefas };

  /** Registro mais fresco do motor (não o objeto capturado no render). */
  const tarefaFresca = useCallback((id: string): Tarefa | null => {
    if (!motor) return null;
    return motor.snapshot().registros.tarefa.find((t) => t.id === id) ?? null;
  }, [motor]);

  const moverTarefa = useCallback(async (
    tarefa: Tarefa, data: string, horario?: string | null,
    duracaoEstimadaMin?: number,
  ) => {
    if (!motor) return;
    const fresca = motor.snapshot().registros.tarefa.find((t) => t.id === tarefa.id);
    if (!fresca) return;
    const patch: Partial<Tarefa> = { data };
    if (horario !== undefined) patch.horario = horario;
    if (duracaoEstimadaMin !== undefined) patch.duracaoEstimadaMin = duracaoEstimadaMin;
    if (fresca.data === data && (horario === undefined || fresca.horario === horario)
      && (duracaoEstimadaMin === undefined
        || fresca.duracaoEstimadaMin === duracaoEstimadaMin)) return;
    editarTarefa(fresca, patch); // valida sem gravar o objeto inteiro
    // Patch parcial: só data/horário mudam; edição remota em outro
    // campo nunca é revertida por objeto stale do render.
    await motor.atualizar('tarefa', fresca.id, patch);
    agendarSync(motor);
    const { tarefas: atuais, configuracoes: config, hoje: hojeAtual } = estadoRef.current;
    if (data < hojeAtual) {
      // Mover para o passado nunca é silencioso: avisa e oferece desfazer.
      const anterior = { data: fresca.data, horario: fresca.horario };
      mostrarToast({
        texto: `“${fresca.titulo}” movida para ${formatarData(data)}, no passado.`,
        aviso: true,
        desfazer: () => {
          void (async () => {
            await motor.atualizar('tarefa', fresca.id, anterior);
            agendarSync(motor);
            setToast(null);
          })();
        },
      });
    } else {
      const cargaDepois = cargaDoDiaMin(
        atuais.map((t) => (t.id === fresca.id ? { ...t, data } : t)), data,
      );
      const capacidade = capacidadeDoDiaMin(data, config.disponibilidade);
      if (cargaDepois > capacidade) {
        mostrarToast({
          texto: `“${fresca.titulo}” movida para ${formatarData(data)}, acima da capacidade do dia.`,
          aviso: true,
        });
      }
    }
    setAnuncio(`Tarefa movida para ${formatarData(data)}: ${fresca.titulo}`);
  }, [motor, agendarSync, mostrarToast]);

  useEffect(() => {
    if (!motor) return;
    return monitorarSoltar((tarefaId, alvo: DadosAlvoSoltar) => {
      const tarefa = estadoRef.current.tarefas.find((t) => t.id === tarefaId);
      if (tarefa) void moverTarefa(tarefa, alvo.data, alvo.horario);
    });
  }, [motor, moverTarefa]);

  if (restaurando) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-fundo">
        <p className="text-sm text-texto-suave">Abrindo o Metaly…</p>
      </main>
    );
  }
  if (!usuario || !motor || !snapshot) {
    return <Login auth={dependencias.auth} aoEntrar={abrirSessao} />;
  }

  const dataExtenso = new Intl.DateTimeFormat('pt-BR', {
    weekday: 'long', day: 'numeric', month: 'long',
  }).format(new Date());
  const status = rotuloStatus(snapshot);
  const atrasadas = listarAtrasadas(tarefas, new Date().toISOString(), fuso)
    .filter((t) => !ehIgnorada(ignoradas, t.id, t.data));
  // Onboarding só depois da primeira sincronização: antes disso as
  // configurações podem ainda estar a caminho de outro aparelho.
  const mostrarOnboarding = !configuracoesSalvas && !onboardingDispensado
    && snapshot.ultimaSincronizacaoEm !== null;

  async function criarRapida(resultado: ResultadoParser, abrirDetalhes: boolean) {
    const tarefa = criarTarefa(
      {
        titulo: resultado.titulo,
        data: resultado.data ?? hoje,
        materiaId: resultado.materiaId ?? filtroMateriaId,
        horario: resultado.horario,
        duracaoEstimadaMin: resultado.duracaoMin,
        prioridade: resultado.prioridade ?? 'normal',
      },
      { id: crypto.randomUUID(), agora: new Date().toISOString() },
    );
    await motor!.gravar('tarefa', tarefa);
    if (tarefa.horario) garantirPermissaoNotificacao();
    agendarSync(motor!);
    if (abrirDetalhes) setSelecionadaId(tarefa.id);
  }

  async function alternarConclusao(tarefa: Tarefa) {
    const fresca = tarefaFresca(tarefa.id) ?? tarefa;
    const agora = new Date().toISOString();
    if (fresca.concluidaEm !== null) {
      reabrirTarefa(fresca);
      await motor!.atualizar('tarefa', fresca.id, { concluidaEm: null });
      setAnuncio(`Tarefa reaberta: ${fresca.titulo}`);
      agendarSync(motor!);
      return;
    }
    const concluida = concluirTarefa(fresca, agora);
    await motor!.atualizar('tarefa', fresca.id, { concluidaEm: concluida.concluidaEm });
    setAnuncio(`Tarefa concluída: ${fresca.titulo}`);
    if (fresca.origem === 'manual' || fresca.origem === 'ocorrencia') {
      const materia = materias.find((m) => m.id === fresca.materiaId) ?? null;
      const plano = resolverPlanoRevisao(materia, configuracoes);
      if (plano) {
        const revisoes = gerarRevisoes(concluida, plano, { fusoHorario: fuso, agora });
        const novas = await motor!.materializarGeradas(revisoes);
        if (novas.length > 0) {
          setAnuncio(`Tarefa concluída: ${fresca.titulo}. ${novas.length} revisão(ões) agendada(s).`);
        }
      }
    }
    agendarSync(motor!);
  }

  async function reforcar(tarefa: Tarefa) {
    // criarReforco exige origem concluída: numa revisão ainda pendente,
    // a origem é a tarefa raiz já concluída; a sequência fica intacta.
    const raiz = tarefa.concluidaEm !== null
      ? tarefa
      : tarefas.find((t) => t.id === tarefa.origemTarefaId && t.concluidaEm !== null);
    if (!raiz) {
      mostrarToast({
        texto: 'Conclua a tarefa de origem antes de pedir reforço.',
        aviso: true,
      });
      return;
    }
    const materia = materias.find((m) => m.id === tarefa.materiaId) ?? null;
    const plano = resolverPlanoRevisao(materia, configuracoes);
    const reforco = criarReforco(raiz, hoje, plano, {
      id: crypto.randomUUID(), agora: new Date().toISOString(),
    });
    await motor!.gravar('tarefa', reforco);
    agendarSync(motor!);
    setAnuncio(`Reforço agendado para amanhã: ${reforco.titulo}`);
  }

  /**
   * Excluir com desfazer: o delete sincronizado é irreversível
   * (tombstone), então a exclusão é ATRASADA 5s. Várias exclusões
   * pendentes coexistem, cada uma com seu desfazer independente. Ao
   * executar, exclui subtarefas e cancela revisões/reforços futuros da
   * origem (com as subtarefas deles, sem órfãs). Excluir ocorrência não
   * exclui a série — a materialização respeita o tombstone.
   */
  function excluirComDesfazer(tarefa: Tarefa) {
    if (!motor) return;
    const motorDaConta = motor;
    const geracao = geracaoRef.current;
    setSelecionadaId((atual) => (atual === tarefa.id ? null : atual));
    setExclusoesPendentes((atuais) =>
      atuais.some((t) => t.id === tarefa.id) ? atuais : [...atuais, tarefa]);
    const antigo = timersExclusao.current.get(tarefa.id);
    if (antigo) window.clearTimeout(antigo);
    const timer = window.setTimeout(() => {
      timersExclusao.current.delete(tarefa.id);
      if (geracaoRef.current !== geracao || motorRef.current !== motorDaConta) return;
      void (async () => {
        const snap = motorDaConta.snapshot();
        const atuais = snap.registros.tarefa;
        const { canceladasIds } = cancelarRevisoesFuturas(atuais, tarefa.id, hoje);
        const idsExcluir = [tarefa.id, ...canceladasIds];
        for (const sub of snap.registros.subtarefa) {
          if (idsExcluir.includes(sub.tarefaId)) {
            await motorDaConta.excluir('subtarefa', sub.id);
          }
        }
        for (const id of canceladasIds) await motorDaConta.excluir('tarefa', id);
        await motorDaConta.excluir('tarefa', tarefa.id);
        setExclusoesPendentes((atuais2) => atuais2.filter((t) => t.id !== tarefa.id));
        agendarSync(motorDaConta);
      })();
    }, 5000);
    timersExclusao.current.set(tarefa.id, timer);
  }

  function desfazerExclusao(id: string) {
    const timer = timersExclusao.current.get(id);
    if (timer) window.clearTimeout(timer);
    timersExclusao.current.delete(id);
    setExclusoesPendentes((atuais) => atuais.filter((t) => t.id !== id));
  }

  /** Subtarefa também exclui com desfazer (mesma janela de 5s). */
  function excluirSubtarefaComDesfazer(sub: Subtarefa) {
    if (!motor) return;
    const motorDaConta = motor;
    const geracao = geracaoRef.current;
    setSubtarefasPendentes((atuais) =>
      atuais.some((x) => x.id === sub.id) ? atuais : [...atuais, sub]);
    const antigo = timersSubtarefa.current.get(sub.id);
    if (antigo) window.clearTimeout(antigo);
    const timer = window.setTimeout(() => {
      timersSubtarefa.current.delete(sub.id);
      if (geracaoRef.current !== geracao || motorRef.current !== motorDaConta) return;
      void (async () => {
        await motorDaConta.excluir('subtarefa', sub.id);
        setSubtarefasPendentes((atuais) => atuais.filter((x) => x.id !== sub.id));
        agendarSync(motorDaConta);
      })();
    }, 5000);
    timersSubtarefa.current.set(sub.id, timer);
  }

  function desfazerExclusaoSubtarefa(id: string) {
    const timer = timersSubtarefa.current.get(id);
    if (timer) window.clearTimeout(timer);
    timersSubtarefa.current.delete(id);
    setSubtarefasPendentes((atuais) => atuais.filter((x) => x.id !== id));
  }

  async function aplicarRedistribuicao(alocacoes: Alocacao[]) {
    for (const alocacao of alocacoes) {
      if (tarefaFresca(alocacao.tarefaId)) {
        await motor!.atualizar('tarefa', alocacao.tarefaId, { data: alocacao.para });
      }
    }
    agendarSync(motor!);
    setAnuncio(`${alocacoes.length} tarefa(s) redistribuída(s).`);
    // Desfazer grava as datas anteriores como novas ops (sem reescrever
    // o histórico de sincronização).
    mostrarToast({
      texto: `${alocacoes.length} tarefa(s) redistribuída(s).`,
      desfazer: () => {
        void (async () => {
          for (const inversa of alocacoesDeDesfazer(alocacoes)) {
            if (tarefaFresca(inversa.tarefaId)) {
              await motor!.atualizar('tarefa', inversa.tarefaId, { data: inversa.para });
            }
          }
          agendarSync(motor!);
          setToast(null);
        })();
      },
    });
  }

  async function salvarSerie(dados: DadosSerie) {
    if (salvandoSerieRef.current) return; // duplo submit não duplica
    salvandoSerieRef.current = true;
    try {
    const serie: SerieRecorrente = { id: crypto.randomUUID(), ...dados };
    await motor!.gravar('serie', serie);
    const geradas = gerarOcorrencias(serie, hoje, somarDias(hoje, JANELA_OCORRENCIAS_DIAS), {
      agora: new Date().toISOString(),
    });
    await motor!.materializarGeradas(geradas);
    // Converter uma tarefa manual em série: a original sai para não
    // duplicar com a primeira ocorrência.
    if (serieBase !== null && serieBase !== 'nova' && serieBase.origem === 'manual') {
      // Escolha documentada: original + subtarefas são excluídas; o
      // modal avisa explicitamente antes de confirmar.
      for (const sub of motor!.snapshot().registros.subtarefa
        .filter((s) => s.tarefaId === serieBase.id)) {
        await motor!.excluir('subtarefa', sub.id);
      }
      await motor!.excluir('tarefa', serieBase.id);
      setSelecionadaId(null);
    }
    agendarSync(motor!);
    setAnuncio(`Recorrência criada: ${dados.modelo.titulo}`);
    } finally {
      salvandoSerieRef.current = false;
    }
  }

  async function salvarDetalhes(tarefa: Tarefa, patch: Partial<Tarefa>) {
    const tocaModelo = CAMPOS_MODELO.some((campo) => campo in patch);
    if (tarefa.origem === 'ocorrencia' && tarefa.serieId && tocaModelo) {
      setAlcanceEdicao({ tarefa, patch });
      return;
    }
    const fresca = tarefaFresca(tarefa.id) ?? tarefa;
    editarTarefa(fresca, patch);
    await motor!.atualizar('tarefa', fresca.id, patch);
    if (patch.horario) garantirPermissaoNotificacao();
    agendarSync(motor!);
  }

  async function aplicarAlcanceEdicao(alcance: 'esta' | 'futuras') {
    if (!alcanceEdicao) return;
    const { tarefa, patch } = alcanceEdicao;
    setAlcanceEdicao(null);
    const fresca = tarefaFresca(tarefa.id) ?? tarefa;
    if (alcance === 'esta') {
      editarTarefa(fresca, patch);
      await motor!.atualizar('tarefa', fresca.id, patch);
    } else {
      const serie = motor!.snapshot().registros.serie
        .find((x) => x.id === fresca.serieId);
      if (!serie) return;
      const patchModelo = Object.fromEntries(
        CAMPOS_MODELO.filter((c) => c in patch).map((c) => [c, patch[c]]),
      ) as Partial<SerieRecorrente['modelo']>;
      const tarefasFrescas = motor!.snapshot().registros.tarefa;
      const resultado = editarOcorrenciaEFuturas(serie, tarefasFrescas, fresca.id, patchModelo);
      // Patch parcial na série: só o modelo mesclado sobre o fresco.
      await motor!.atualizar('serie', serie.id, { modelo: resultado.serie.modelo });
      for (const ocorrencia of resultado.ocorrencias) {
        const anterior = tarefasFrescas.find((t) => t.id === ocorrencia.id);
        if (!anterior) continue;
        const diff = Object.fromEntries(
          (Object.keys(ocorrencia) as (keyof Tarefa)[])
            .filter((c) => JSON.stringify(anterior[c]) !== JSON.stringify(ocorrencia[c]))
            .map((c) => [c, ocorrencia[c]]),
        ) as Partial<Tarefa>;
        if (Object.keys(diff).length > 0) {
          await motor!.atualizar('tarefa', ocorrencia.id, diff);
        }
      }
      const resto = { ...patch };
      for (const c of CAMPOS_MODELO) delete resto[c];
      if (Object.keys(resto).length > 0) {
        await motor!.atualizar('tarefa', fresca.id, resto);
      }
      assinaturaSeries.current = '';
    }
    agendarSync(motor!);
  }

  async function excluirSerie(ocorrencia: Tarefa) {
    const snap = motor!.snapshot();
    const serie = snap.registros.serie.find((x) => x.id === ocorrencia.serieId);
    setExcluirSeriePendente(null);
    if (!serie) return;
    const tarefasFrescas = snap.registros.tarefa;
    const resultado = excluirSerieEFuturas(serie, tarefasFrescas, hoje);
    const mantidas = new Set(resultado.ocorrencias.map((t) => t.id));
    const removidas = tarefasFrescas.filter(
      (t) => t.serieId === serie.id && !mantidas.has(t.id),
    );
    // Subtarefas das ocorrências canceladas saem junto (sem órfãs).
    for (const sub of snap.registros.subtarefa) {
      if (removidas.some((t) => t.id === sub.tarefaId)) {
        await motor!.excluir('subtarefa', sub.id);
      }
    }
    for (const t of removidas) await motor!.excluir('tarefa', t.id);
    if (resultado.serie.fim !== null && resultado.serie.fim < resultado.serie.inicio) {
      await motor!.excluir('serie', serie.id);
    } else {
      await motor!.atualizar('serie', serie.id, { fim: resultado.serie.fim });
    }
    setSelecionadaId(null);
    agendarSync(motor!);
    setAnuncio('Série encerrada: ocorrências futuras canceladas, histórico mantido.');
  }

  const acoesLinha = {
    alternarConclusao: (t: Tarefa) => { void alternarConclusao(t); },
    selecionar: (t: Tarefa) => setSelecionadaId(t.id),
    mover: (t: Tarefa, data: string) => { void moverTarefa(t, data); },
    reforcar: (t: Tarefa) => { void reforcar(t); },
  };

  const acoesMaterias = {
    criar: async (dados: DadosMateria) => {
      const materia = criarMateria(
        { ...dados, ordem: materias.length },
        { id: crypto.randomUUID() },
      );
      await motor!.gravar('materia', materia);
      agendarSync(motor!);
    },
    editar: async (materia: Materia, dados: DadosMateria) => {
      await motor!.atualizar('materia', materia.id, dados);
      agendarSync(motor!);
    },
    arquivar: async (materia: Materia) => {
      await motor!.atualizar('materia', materia.id, {
        arquivada: arquivarMateria(materia).arquivada,
      });
      agendarSync(motor!);
    },
    desarquivar: async (materia: Materia) => {
      await motor!.atualizar('materia', materia.id, {
        arquivada: desarquivarMateria(materia).arquivada,
      });
      agendarSync(motor!);
    },
    excluir: async (materia: Materia) => {
      // Padrão aprovado: excluir matéria desvincula as tarefas.
      for (const t of motor!.snapshot().registros.tarefa.filter((t) => t.materiaId === materia.id)) {
        await motor!.atualizar('tarefa', t.id, { materiaId: null });
      }
      await motor!.excluir('materia', materia.id);
      if (filtroMateriaId === materia.id) setFiltroMateriaId(null);
      agendarSync(motor!);
    },
    abrir: (materia: Materia) => { setFiltroMateriaId(materia.id); setVisao('hoje'); },
  };

  async function gravarFoco(sessao: SessaoFoco) {
    await motor!.gravar('sessao-foco', sessao);
    agendarSync(motor!);
  }

  /** Singleton fresco do motor: ações de foco nunca partem do render. */
  function focoFresco(): SessaoFoco | null {
    return motor?.snapshot().registros['sessao-foco'][0] ?? null;
  }

  function trocaDeTarefaBloqueada(sessao: SessaoFoco): boolean {
    // Foco rodando/pausado já acumulou tempo da tarefa atual: trocar
    // reatribuiria o decorrido. Só troca em pausa/aguardando.
    return sessao.fase === 'foco' && sessao.status !== 'aguardando'
      && sessao.status !== 'encerrada';
  }

  async function iniciarFoco(tarefaId: string | null) {
    setFocoAberto(true);
    setSelecionadaId(null);
    const fresco = focoFresco();
    if (fresco && fresco.status !== 'encerrada') {
      if (tarefaId !== null && fresco.tarefaId !== tarefaId) {
        if (trocaDeTarefaBloqueada(fresco)) {
          mostrarToast({
            texto: 'Foco em andamento: conclua ou encerre para trocar a tarefa. O tempo decorrido fica na tarefa atual.',
            aviso: true,
          });
          return;
        }
        await gravarFoco({ ...fresco, tarefaId });
      }
      return;
    }
    garantirPermissaoNotificacao();
    const sessao = iniciarSessaoFoco({
      tarefaId,
      agora: new Date().toISOString(),
      config: configuracoes.pomodoro,
      sessaoExistente: fresco,
    });
    await gravarFoco(sessao);
    setAnuncio('Foco iniciado.');
  }

  const acoesFoco = {
    iniciar: iniciarFoco,
    pausar: async () => {
      const fresco = focoFresco();
      if (fresco?.status === 'rodando') {
        await gravarFoco(pausarSessaoFoco(fresco, new Date().toISOString()));
      }
    },
    retomar: async () => {
      const fresco = focoFresco();
      if (fresco?.status === 'pausada') {
        await gravarFoco(retomarSessaoFoco(fresco, new Date().toISOString()));
      }
    },
    encerrar: async () => {
      const fresco = focoFresco();
      if (!fresco || fresco.status === 'encerrada') return;
      const resultado = encerrarSessaoFoco(fresco, new Date().toISOString());
      if (resultado.sessaoEstudo
        && !motor!.snapshot().registros['sessao-estudo']
          .some((r) => r.id === resultado.sessaoEstudo?.id)) {
        await motor!.gravar('sessao-estudo', resultado.sessaoEstudo);
      }
      await gravarFoco(resultado.sessao);
      setAnuncio('Sessão de foco encerrada.');
      const tarefa = tarefas.find((t) => t.id === fresco.tarefaId);
      if (resultado.sessaoEstudo && tarefa && tarefa.concluidaEm === null) {
        setPerguntaConcluirId(tarefa.id);
      }
    },
    estender: async () => {
      const fresco = focoFresco();
      if (fresco) await gravarFoco(estenderCincoMinutos(fresco));
    },
    pularPausa: async () => {
      const fresco = focoFresco();
      if (fresco) await gravarFoco(pularPausa(fresco, new Date().toISOString()));
    },
    confirmarProxima: async () => {
      const fresco = focoFresco();
      if (fresco?.status === 'aguardando') {
        await gravarFoco(confirmarProximoFoco(fresco, new Date().toISOString()));
      }
    },
    vincularTarefa: async (tarefaId: string | null) => {
      const fresco = focoFresco();
      if (!fresco || fresco.tarefaId === tarefaId) return;
      if (trocaDeTarefaBloqueada(fresco)) {
        mostrarToast({
          texto: 'Foco em andamento: conclua ou encerre para trocar a tarefa. O tempo decorrido fica na tarefa atual.',
          aviso: true,
        });
        return;
      }
      await gravarFoco({ ...fresco, tarefaId });
    },
    corrigirSessaoEstudo: async (registro: SessaoEstudo, minutos: number) => {
      const fresco = motor!.snapshot().registros['sessao-estudo']
        .find((r) => r.id === registro.id) ?? registro;
      corrigirTempoSessaoEstudo(fresco, minutos); // valida
      await motor!.atualizar('sessao-estudo', fresco.id, {
        duracaoLiquidaMin: minutos,
      });
      agendarSync(motor!);
      setAnuncio('Tempo corrigido na mesma sessão.');
    },
    fechar: () => setFocoAberto(false),
  };

  async function exportarDados() {
    if (!tokenSessao) return;
    const dados = await dependencias.auth.exportar(tokenSessao);
    const blob = new Blob([JSON.stringify(dados, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `metaly-export-${hoje}.json`;
    link.click();
    URL.revokeObjectURL(url);
    mostrarToast({ texto: 'Dados exportados em JSON.' });
  }

  async function excluirConta(senhaAtual?: string) {
    if (!tokenSessao || !usuario) return;
    await dependencias.auth.excluirConta(tokenSessao, senhaAtual);
    // Servidor apagou: limpa token do cofre e a loja local da conta.
    await motor!.apagarLojaLocal().catch(() => undefined);
    setConfigAberta(false);
    await sair({ revogar: false }); // conta já apagada no servidor
  }

  const resumo = resumoHoras(sessoesEstudo, tarefas, fuso);
  const ultimos7Dias = Array.from({ length: 7 }, (_, i) => somarDias(hoje, -i));
  const resumoHorasUi = {
    hoje: formatarDuracao(Math.round(resumo.porDia.get(hoje) ?? 0)),
    semana: formatarDuracao(Math.round(
      ultimos7Dias.reduce((total, dia) => total + (resumo.porDia.get(dia) ?? 0), 0),
    )),
    porMateria: [...resumo.porMateria.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([materiaId, minutos]) => {
        const nome = materias.find((m) => m.id === materiaId)?.nome ?? 'Sem matéria';
        return `${nome}: ${formatarDuracao(Math.round(minutos))}`;
      }),
  };

  const recolhida = preferencias.sidebarRecolhida;
  const dicas = preferencias.dicasAtalhos;
  const itemNav = (v: Visao, rotulo: string, Icone: typeof Sun, atalho: string) => (
    <button type="button" onClick={() => { setVisao(v); if (v === 'hoje') setFiltroMateriaId(null); }}
      aria-current={visao === v ? 'page' : undefined}
      aria-label={recolhida ? rotulo : undefined}
      title={recolhida ? rotulo : undefined}
      className={`group flex h-9 w-full items-center rounded-nav text-sm ${
        recolhida ? 'justify-center px-0' : 'gap-2.5 px-3'} ${
        visao === v
          ? 'bg-lateral-ativo font-semibold text-lateral-texto'
          : 'text-lateral-suave hover:bg-lateral-hover hover:text-lateral-texto'}`}>
      <Icone size={18} strokeWidth={1.8} aria-hidden />
      {!recolhida && <span className="flex-1 text-left">{rotulo}</span>}
      {!recolhida && dicas && (
        <kbd className="rounded border border-lateral-suave/30 bg-lateral-hover px-1 py-px text-[10px] font-medium text-lateral-suave opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100">{atalho}</kbd>
      )}
    </button>
  );

  return (
    <div className="flex h-screen bg-fundo text-texto">
      <div aria-live="polite" className="sr-only">{anuncio}</div>
      <div aria-live="polite" className="sr-only">
        {snapshot.status === 'erro' || snapshot.status === 'offline'
          ? `Sincronização: ${status.texto}` : ''}
      </div>

      <nav className={`flex shrink-0 flex-col bg-lateral text-lateral-texto transition-[width,background-color] duration-200 ${
        recolhida ? 'w-16 p-2.5' : 'w-[232px] p-4'}`}
        aria-label="Navegação principal">
        <div className={`mb-5 flex items-center pt-1 ${
          recolhida ? 'flex-col gap-2' : 'gap-2.5 px-2'}`}>
          <Logo tamanho={recolhida ? 30 : 28} />
          {!recolhida && (
            <span className="flex-1 text-[15px] font-semibold tracking-tight">Metaly</span>
          )}
          <button type="button"
            aria-label={recolhida ? 'Expandir sidebar' : 'Recolher sidebar'}
            aria-expanded={!recolhida}
            title={recolhida ? 'Expandir sidebar' : 'Recolher sidebar'}
            onClick={() => setPreferencias(
              { ...preferencias, sidebarRecolhida: !recolhida },
            )}
            className="rounded-full p-1.5 text-lateral-suave hover:bg-lateral-hover hover:text-lateral-texto">
            {recolhida
              ? <ChevronsRight size={16} strokeWidth={1.8} aria-hidden />
              : <ChevronsLeft size={16} strokeWidth={1.8} aria-hidden />}
          </button>
        </div>
        <button type="button"
          aria-label="Nova tarefa" title={recolhida ? 'Nova tarefa' : undefined}
          onClick={() => { setVisao('hoje'); entradaTarefaRef.current?.focus(); }}
          className={`mb-5 flex items-center justify-center bg-lateral-acao font-semibold text-lateral-acao-texto shadow-md hover:bg-lateral-acao-hover hover:shadow-lg active:scale-[0.98] ${
            recolhida
              ? 'mx-auto h-10 w-10 rounded-full'
              : 'h-10 w-full gap-2 rounded-pill px-3 text-sm'}`}>
          <Plus size={16} strokeWidth={1.8} aria-hidden />
          {!recolhida && <>Nova tarefa</>}
          {!recolhida && dicas && (
            <kbd className="rounded bg-lateral-acao-texto/10 px-1 py-px text-[10px] font-medium opacity-80">Ctrl+N</kbd>
          )}
        </button>

        <div className="space-y-0.5">
          {itemNav('hoje', 'Hoje', Sun, 'Ctrl+1')}
          {itemNav('semana', 'Semana', CalendarDays, 'Ctrl+2')}
          {itemNav('materias', 'Matérias', FolderOpen, 'Ctrl+3')}
          {itemNav('concluidas', 'Concluídas', CheckCircle2, 'Ctrl+4')}
          {itemNav('calendario', 'Calendário', CalendarRange, 'Ctrl+5')}
        </div>

        {!recolhida && (
          <h2 className="mb-1.5 mt-6 px-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-lateral-suave">
            Matérias
          </h2>
        )}
        <ul className={`space-y-0.5 overflow-y-auto ${recolhida ? 'mt-6' : ''}`}>
          {materias.filter((m) => !m.arquivada).map((m) => {
            const contador = tarefas.filter(
              (t) => t.materiaId === m.id && t.concluidaEm === null).length;
            return (
              <li key={m.id}>
                <button type="button"
                  onClick={() => { setFiltroMateriaId(m.id); setVisao('hoje'); }}
                  aria-pressed={filtroMateriaId === m.id}
                  aria-label={recolhida ? `${m.nome}, ${contador} pendentes` : undefined}
                  title={recolhida ? `${m.nome} (${contador})` : undefined}
                  className={`flex h-8 w-full items-center rounded-nav text-sm ${
                    recolhida ? 'justify-center px-0' : 'gap-2.5 px-3'} ${
                    filtroMateriaId === m.id
                      ? 'bg-lateral-ativo font-semibold text-lateral-texto'
                      : 'text-lateral-suave hover:bg-lateral-hover hover:text-lateral-texto'}`}>
                  <span aria-hidden className={`shrink-0 rounded-full ${
                    recolhida ? 'h-3 w-3' : 'h-2.5 w-2.5'}`}
                    style={{ background: m.cor || 'var(--accent)' }} />
                  {!recolhida && (
                    <>
                      <span className="flex-1 truncate text-left">{m.nome}</span>
                      <span className="rounded-pill bg-lateral-hover px-1.5 py-px text-[11px] font-medium tabular-nums text-lateral-suave">{contador}</span>
                    </>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
        <button type="button" onClick={() => { setVisao('materias'); setCriarMateriaAberto(true); }}
          aria-label="Nova matéria" title={recolhida ? 'Nova matéria' : undefined}
          className={`mt-1 flex h-8 items-center rounded-nav text-sm text-lateral-suave hover:bg-lateral-hover hover:text-lateral-texto ${
            recolhida ? 'justify-center px-0' : 'gap-2 px-3'}`}>
          <Plus size={15} strokeWidth={1.8} aria-hidden />
          {!recolhida && <>Nova matéria</>}
        </button>

        {focoAtivo && sessaoFoco && (
          <button type="button" onClick={() => setFocoAberto(true)}
            className={`mt-4 flex w-full items-center rounded-grande bg-lateral-hover text-left ring-1 ring-lateral-suave/20 hover:bg-lateral-ativo ${
              recolhida ? 'justify-center px-0 py-2.5' : 'gap-2.5 px-3.5 py-3'}`}
            aria-label={`Foco ativo: ${ROTULO_FASE[sessaoFoco.fase]}, abrir painel`}
            title={recolhida ? `Foco: ${ROTULO_FASE[sessaoFoco.fase]}` : undefined}>
            {sessaoFoco.status === 'pausada'
              ? <Pause size={16} strokeWidth={1.8} aria-hidden className="anim-pulso text-toast-destaque" />
              : <Play size={16} strokeWidth={1.8} aria-hidden className="anim-pulso text-toast-destaque" />}
            {!recolhida && (
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold tabular-nums">
                  {formatarTimer(tempoRestanteMs(sessaoFoco, new Date(agoraMs).toISOString()))}
                </span>
                <span className="block truncate text-xs text-lateral-suave">
                  {ROTULO_FASE[sessaoFoco.fase]}
                  {sessaoFoco.status === 'pausada' && ' · pausado'}
                  {sessaoFoco.status === 'aguardando' && ' · aguardando você'}
                </span>
              </span>
            )}
          </button>
        )}

        <div className="mt-auto pt-4">
          {recolhida ? (
            <p className="flex justify-center" title={status.texto}
              aria-label={`Sincronização: ${status.texto}`}>
              <span aria-hidden className={`h-2.5 w-2.5 rounded-full ${
                status.icone === 'ok' ? 'bg-toast-destaque'
                  : status.icone === 'alerta' ? 'bg-perigo' : 'bg-lateral-suave'}`} />
            </p>
          ) : (
            <p className="inline-flex items-center gap-1.5 rounded-pill bg-lateral-hover px-2.5 py-1 text-xs text-lateral-suave">
              {status.icone === 'ok' && <Cloud size={14} strokeWidth={1.8} aria-hidden />}
              {status.icone === 'off' && <CloudOff size={14} strokeWidth={1.8} aria-hidden />}
              {status.icone === 'alerta' && <TriangleAlert size={14} strokeWidth={1.8} aria-hidden />}
              {status.texto}
            </p>
          )}
          {!recolhida && snapshot.quarentena.length > 0 && (
            <p className="mt-2 px-1 text-xs text-toast-destaque">
              {snapshot.quarentena.length} alteração(ões) recusada(s) pelo servidor.
            </p>
          )}
          <div className={`mt-3 flex items-center ${
            recolhida ? 'flex-col gap-2' : 'gap-2 px-1'}`}>
            <span aria-hidden title={recolhida ? usuario.email : undefined}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-lateral-ativo text-sm font-semibold text-lateral-texto">
              {(usuario.nome || usuario.email).trim().charAt(0).toUpperCase()}
            </span>
            {!recolhida && (
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{usuario.nome || usuario.email}</span>
                <span className="block truncate text-xs text-lateral-suave">{usuario.email}</span>
              </span>
            )}
            <button type="button" aria-label="Configurações"
              title={recolhida ? 'Configurações' : undefined}
              onClick={() => setConfigAberta(true)}
              className="rounded-full p-2 text-lateral-suave hover:bg-lateral-hover hover:text-lateral-texto">
              <Settings size={17} strokeWidth={1.8} aria-hidden />
            </button>
          </div>
        </div>
      </nav>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center gap-4 px-6">
          <div className="min-w-0">
            <h1 className="truncate text-xl font-semibold capitalize tracking-tight">
              {visao === 'hoje' ? 'Hoje' : visao === 'semana' ? 'Semana' : visao === 'materias' ? 'Matérias' : visao === 'calendario' ? 'Calendário' : 'Concluídas'}
            </h1>
            <p className="truncate text-xs capitalize text-texto-suave">{dataExtenso}</p>
          </div>
          <button type="button" onClick={() => {
            setSelecionadaId(null);
            setFocoAberto((v) => !v);
          }}
            aria-expanded={focoAberto}
            className="ml-auto inline-flex h-9 shrink-0 items-center gap-2 rounded-pill bg-superficie px-4 text-sm font-medium shadow-sm hover:shadow-md active:scale-[0.98]">
            <Timer size={16} strokeWidth={1.8} aria-hidden /> Foco
            {dicas && (
              <kbd className="rounded bg-superficie-2 px-1 py-px text-[10px] font-medium text-texto-suave">Ctrl+Shift+P</kbd>
            )}
          </button>
          <div className="relative w-72 max-w-full">
            <Search size={16} strokeWidth={1.8} aria-hidden
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-texto-suave" />
            <label htmlFor="busca" className="sr-only">Buscar tarefas</label>
            <input id="busca" ref={buscaRef} value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar…"
              className={`h-9 w-full rounded-pill border border-transparent bg-superficie-2 py-2 pl-9 text-sm placeholder:text-texto-suave focus:border-destaque focus:bg-superficie focus:shadow-md focus:outline-none ${
                dicas ? 'pr-16' : 'pr-4'}`} />
            {dicas && (
              <kbd aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded bg-superficie px-1.5 py-px text-[10px] font-medium text-texto-suave shadow-sm">Ctrl+K</kbd>
            )}
          </div>
        </header>

        <main className={`min-h-0 flex-1 ${visao === 'calendario' ? 'overflow-hidden' : 'overflow-y-auto'}`}>
          {visao === 'hoje' && (
            <Hoje tarefas={tarefas} materias={materias} busca={busca}
              filtroMateriaId={filtroMateriaId} selecionadaId={selecionadaId}
              disponibilidade={configuracoes.disponibilidade}
              entradaRef={entradaTarefaRef}
              acoes={{
                ...acoesLinha,
                criarRapida,
                redistribuir: () => setRedistribuirAberto(true),
                novaSerie: () => setSerieBase('nova'),
              }} />
          )}
          {visao === 'semana' && (
            <Semana tarefas={tarefas} materias={materias} busca={busca}
              filtroMateriaId={filtroMateriaId} selecionadaId={selecionadaId}
              disponibilidade={configuracoes.disponibilidade}
              ignoradas={ignoradas}
              acoes={{
                ...acoesLinha,
                criarNoDia: (data) => { setTituloNovoDia(''); setCriarNoDia({ data, horario: null }); },
                redistribuir: () => setRedistribuirAberto(true),
                ignorarAtrasadas,
                mostrarAtrasadas,
              }} />
          )}
          {visao === 'materias' && (
            <Materias materias={materias} tarefas={tarefas} acoes={acoesMaterias}
              criarAberto={criarMateriaAberto}
              aoFecharCriar={() => setCriarMateriaAberto(false)} />
          )}
          {visao === 'concluidas' && (
            <Concluidas tarefas={tarefas} materias={materias} busca={busca}
              filtroMateriaId={filtroMateriaId} selecionadaId={selecionadaId}
              acoes={acoesLinha} />
          )}
          {visao === 'calendario' && (
            <Calendario tarefas={tarefas} materias={materias} busca={busca}
              filtroMateriaId={filtroMateriaId} selecionadaId={selecionadaId}
              disponibilidade={configuracoes.disponibilidade} fuso={fuso}
              acoes={{
                selecionar: (t) => setSelecionadaId(t.id),
                criarEm: (data, horario) => {
                  setTituloNovoDia('');
                  setCriarNoDia({ data, horario });
                },
                mover: (t, data, horario, duracao) => {
                  void moverTarefa(t, data, horario, duracao);
                },
              }} />
          )}
        </main>
      </div>

      {selecionada && (
        <Detalhes tarefa={selecionada} materias={materias} subtarefas={subtarefas}
          configuracoes={configuracoes}
          acoes={{
            salvar: salvarDetalhes,
            excluir: excluirComDesfazer,
            adicionarSubtarefa: async (t, titulo) => {
              const sub = criarSubtarefa(
                { tarefaId: t.id, titulo, ordem: subtarefas.filter((s) => s.tarefaId === t.id).length },
                { id: crypto.randomUUID() },
              );
              await motor.gravar('subtarefa', sub);
              agendarSync(motor);
            },
            alternarSubtarefa: async (sub: Subtarefa) => {
              const fresca = motor.snapshot().registros.subtarefa
                .find((x) => x.id === sub.id) ?? sub;
              await motor.atualizar('subtarefa', fresca.id, {
                concluida: alternarSubtarefa(fresca).concluida,
              });
              agendarSync(motor);
            },
            excluirSubtarefa: async (sub: Subtarefa) => {
              excluirSubtarefaComDesfazer(sub);
            },
            fechar: () => setSelecionadaId(null),
            novaSerie: (t) => setSerieBase(t),
            excluirSerie: (t) => setExcluirSeriePendente(t),
            reforcar: (t) => { void reforcar(t); },
            iniciarFoco: (t) => { void iniciarFoco(t.id); },
            ativarPlanoMateria: async (t) => {
              const materia = materias.find((m) => m.id === t.materiaId);
              if (!materia) return;
              await motor.atualizar('materia', materia.id, {
                planoRevisao: {
                  intervalosDias: [...REVISAO_PADRAO.intervalosDias],
                  duracaoMin: REVISAO_PADRAO.duracaoMin,
                },
              });
              agendarSync(motor);
            },
          }} />
      )}

      {focoAberto && (
        <PainelFoco sessao={sessaoFoco} tarefas={tarefas} materias={materias}
          sessoesEstudo={sessoesEstudo} agoraMs={agoraMs} acoes={acoesFoco} />
      )}

      {perguntaConcluirId && (() => {
        const tarefa = tarefas.find((t) => t.id === perguntaConcluirId);
        if (!tarefa || tarefa.concluidaEm !== null) return null;
        return (
          <div role="status"
            className="anim-toast fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-4 rounded-pill bg-toast py-3 pl-5 pr-4 text-toast-texto shadow-lg">
            <span className="text-sm">
              Tempo registrado. Concluir “{tarefa.titulo}”?
            </span>
            <button type="button"
              className="text-sm font-semibold text-toast-destaque hover:underline"
              onClick={() => {
                setPerguntaConcluirId(null);
                void alternarConclusao(tarefa);
              }}>
              Concluir
            </button>
            <button type="button" className="text-sm text-toast-texto/70 hover:text-toast-texto"
              onClick={() => setPerguntaConcluirId(null)}>
              Agora não
            </button>
          </div>
        );
      })()}

      {(exclusoesPendentes.length > 0 || subtarefasPendentes.length > 0) && (
        <div className="fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 flex-col gap-2">
          {exclusoesPendentes.map((t) => (
            <div key={t.id} role="status"
              className="anim-surgir flex items-center gap-4 rounded-pill bg-toast py-3 pl-5 pr-4 text-toast-texto shadow-lg">
              <span className="text-sm">
                {t.origem === 'ocorrencia'
                  ? `Ocorrência “${t.titulo}” excluída. A série continua.`
                  : `Tarefa “${t.titulo}” excluída.`}
              </span>
              <button type="button" onClick={() => desfazerExclusao(t.id)}
                aria-label={`Desfazer exclusão de ${t.titulo}`}
                className="text-sm font-semibold text-toast-destaque hover:underline">Desfazer</button>
            </div>
          ))}
          {subtarefasPendentes.map((sub) => (
            <div key={sub.id} role="status"
              className="anim-surgir flex items-center gap-4 rounded-pill bg-toast py-3 pl-5 pr-4 text-toast-texto shadow-lg">
              <span className="text-sm">Subtarefa “{sub.titulo}” excluída.</span>
              <button type="button" onClick={() => desfazerExclusaoSubtarefa(sub.id)}
                aria-label={`Desfazer exclusão da subtarefa ${sub.titulo}`}
                className="text-sm font-semibold text-toast-destaque hover:underline">Desfazer</button>
            </div>
          ))}
        </div>
      )}

      {toast && exclusoesPendentes.length === 0 && subtarefasPendentes.length === 0 && (
        <div role="status"
          className={`anim-toast fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-4 rounded-pill py-3 pl-5 pr-4 shadow-lg ${
            toast.aviso ? 'bg-aviso-suave text-aviso' : 'bg-toast text-toast-texto'}`}>
          <span className="text-sm">{toast.texto}</span>
          {toast.desfazer && (
            <button type="button" onClick={toast.desfazer}
              className="text-sm font-semibold text-toast-destaque hover:underline">Desfazer</button>
          )}
          <button type="button" onClick={() => setToast(null)} aria-label="Fechar aviso"
            className="rounded-full px-1 text-sm opacity-70 hover:opacity-100">✕</button>
        </div>
      )}

      {redistribuirAberto && (
        <ModalRedistribuir atrasadas={atrasadas} tarefas={tarefas} hoje={hoje}
          disponibilidade={configuracoes.disponibilidade}
          aoAplicar={aplicarRedistribuicao}
          aoFechar={() => setRedistribuirAberto(false)} />
      )}

      {serieBase !== null && (
        <ModalNovaSerie
          tarefaBase={serieBase === 'nova' ? null : serieBase}
          quantidadeSubtarefas={serieBase !== 'nova'
            ? subtarefas.filter((sub) => sub.tarefaId === serieBase.id).length
            : 0}
          materias={materias} hoje={hoje}
          aoSalvar={salvarSerie}
          aoFechar={() => setSerieBase(null)} />
      )}

      {alcanceEdicao && (
        <Modal titulo="Editar ocorrência recorrente" aoFechar={() => setAlcanceEdicao(null)}>
          <p className="text-sm text-texto-suave">
            “{alcanceEdicao.tarefa.titulo}” faz parte de uma série. Aplicar a
            alteração só nesta ocorrência ou nesta e nas futuras? Passadas e
            concluídas nunca são alteradas.
          </p>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => setAlcanceEdicao(null)}
              className="rounded-pill px-4 py-2 text-sm font-medium text-texto-suave hover:bg-hover">
              Cancelar
            </button>
            <button type="button" onClick={() => void aplicarAlcanceEdicao('esta')}
              className="rounded-pill bg-superficie-2 px-4 py-2 text-sm font-medium hover:bg-hover active:scale-[0.98]">
              Somente esta
            </button>
            <button type="button" onClick={() => void aplicarAlcanceEdicao('futuras')}
              className="rounded-pill bg-destaque shadow-sm hover:bg-destaque-hover active:scale-[0.98] px-4 py-2 text-sm font-medium text-sobre-destaque">
              Esta e futuras
            </button>
          </div>
        </Modal>
      )}

      {excluirSeriePendente && (
        <Modal titulo="Excluir série e ocorrências futuras?"
          aoFechar={() => setExcluirSeriePendente(null)}>
          <p className="text-sm text-texto-suave">
            As ocorrências futuras não concluídas de
            “{excluirSeriePendente.titulo}” serão canceladas. O histórico
            (passadas e concluídas) é mantido.
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" onClick={() => setExcluirSeriePendente(null)}
              className="rounded-pill px-4 py-2 text-sm font-medium text-texto-suave hover:bg-hover">
              Cancelar
            </button>
            <button type="button" onClick={() => void excluirSerie(excluirSeriePendente)}
              className="rounded-pill bg-perigo px-4 py-2 text-sm font-medium text-sobre-perigo">
              Excluir série e futuras
            </button>
          </div>
        </Modal>
      )}

      {criarNoDia && (
        <Modal titulo={`Nova tarefa em ${formatarData(criarNoDia.data)}${criarNoDia.horario ? ` às ${criarNoDia.horario}` : ''}`}
          aoFechar={() => setCriarNoDia(null)}>
          <form onSubmit={(e) => {
            e.preventDefault();
            if (criandoNoDiaRef.current) return;
            const titulo = tituloNovoDia.trim();
            if (!titulo) return;
            criandoNoDiaRef.current = true;
            const { data, horario } = criarNoDia;
            setCriarNoDia(null);
            void (async () => {
              const tarefa = criarTarefa(
                { titulo, data, horario, duracaoEstimadaMin: horario ? 30 : null, materiaId: filtroMateriaId },
                { id: crypto.randomUUID(), agora: new Date().toISOString() },
              );
              try {
                await motor.gravar('tarefa', tarefa);
                agendarSync(motor);
              } finally {
                criandoNoDiaRef.current = false;
              }
            })();
          }} className="space-y-4">
            <div>
              <label htmlFor="novo-dia-titulo" className={rotuloCampo}>Título</label>
              <input id="novo-dia-titulo" className={campo} value={tituloNovoDia} autoFocus
                onChange={(e) => setTituloNovoDia(e.target.value)} />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setCriarNoDia(null)}
                className="rounded-pill px-4 py-2 text-sm font-medium text-texto-suave hover:bg-hover">
                Cancelar
              </button>
              <button type="submit"
                className="rounded-pill bg-destaque shadow-sm hover:bg-destaque-hover active:scale-[0.98] px-4 py-2 text-sm font-medium text-sobre-destaque">
                Criar tarefa
              </button>
            </div>
          </form>
        </Modal>
      )}

      {configAberta && (
        <ModalConfiguracoes configuracoes={configuracoes}
          preferencias={preferencias}
          aoMudarPreferencias={setPreferencias}
          aoSalvar={async (config) => {
            // Singleton: relê o fresco e preserva campos que o modal
            // não edita (tema/preset) se mudaram remotamente.
            const fresca = motor.snapshot().registros.configuracoes[0];
            await motor.gravar('configuracoes', fresca
              ? { ...config, tema: fresca.tema, presetCor: fresca.presetCor }
              : config);
            agendarSync(motor);
          }}
          aparelho={{
            fecharParaBandeja: preferencias.fecharParaBandeja,
            notificacoes: preferencias.notificacoes,
            atalhoGlobal: preferencias.atalhoGlobal,
            autostart,
            aoMudarFecharParaBandeja: (ligado) => setPreferencias(
              { ...preferencias, fecharParaBandeja: ligado },
            ),
            aoMudarNotificacoes: (ligado) => {
              setPreferencias({ ...preferencias, notificacoes: ligado });
              if (ligado) garantirPermissaoNotificacao();
            },
            aoMudarAtalhoGlobal: (atalho) => {
              if (atalho) setPreferencias({ ...preferencias, atalhoGlobal: atalho });
            },
            aoMudarAutostart: async (ligado) => {
              try {
                await sistemaRef.current.definirAutostart(ligado);
                setAutostart(ligado);
              } catch {
                mostrarToast({
                  texto: 'Não foi possível mudar o início com o Windows.',
                  aviso: true,
                });
              }
            },
          }}
          conta={{
            email: usuario.email,
            aoExportar: exportarDados,
            aoExcluir: excluirConta,
            aoSair: async () => { setConfigAberta(false); await sair(); },
          }}
          resumoHoras={resumoHorasUi}
          aoFechar={() => setConfigAberta(false)} />
      )}

      {mostrarOnboarding && (
        <ModalOnboarding fusoHorario={fusoSistema}
          aoConcluir={async (config) => {
            if (!motor.snapshot().registros.configuracoes[0]) {
              await motor.gravar('configuracoes', config);
            }
            setOnboardingDispensado(true);
            agendarSync(motor);
          }}
          aoPular={async () => {
            // Pular grava os padrões do core, se nada chegou de outro aparelho.
            if (!motor.snapshot().registros.configuracoes[0]) {
              await motor.gravar('configuracoes', configuracoesPadrao(fusoSistema));
            }
            setOnboardingDispensado(true);
            agendarSync(motor);
          }} />
      )}
    </div>
  );
}
