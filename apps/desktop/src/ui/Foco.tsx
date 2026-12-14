import { useState } from 'react';
import {
  Pause, Play, Plus, SkipForward, Square, Timer, X,
} from 'lucide-react';
import {
  tempoRestanteMs,
  type Materia,
  type SessaoEstudo,
  type SessaoFoco,
  type Tarefa,
} from '@estudos/core';
import {
  duracaoFaseMs, formatarTimer, ROTULO_FASE,
} from '../foco/pomodoro-cliente';
import { campo, formatarDuracao, rotuloCampo } from './comum';

export interface AcoesFoco {
  iniciar: (tarefaId: string | null) => Promise<void>;
  pausar: () => Promise<void>;
  retomar: () => Promise<void>;
  encerrar: () => Promise<void>;
  estender: () => Promise<void>;
  pularPausa: () => Promise<void>;
  confirmarProxima: () => Promise<void>;
  vincularTarefa: (tarefaId: string | null) => Promise<void>;
  corrigirSessaoEstudo: (sessao: SessaoEstudo, minutos: number) => Promise<void>;
  fechar: () => void;
}

const botaoSecundario = 'inline-flex items-center gap-1.5 rounded-pill bg-superficie-2 px-4 py-2 text-sm font-medium hover:bg-hover active:scale-[0.98]';
const botaoPrimario = 'inline-flex items-center gap-1.5 rounded-pill bg-destaque shadow-sm hover:bg-destaque-hover active:scale-[0.98] px-4 py-2 text-sm font-medium text-sobre-destaque';

/**
 * Painel de foco (360px). O timer é derivado dos instantes absolutos da
 * sessão singleton — fechar/reabrir não perde nem ganha tempo. O texto
 * do timer não é anunciado a cada segundo (aria-live desligado); só a
 * fase é descrita para leitores de tela.
 */
export function PainelFoco({
  sessao, tarefas, materias, sessoesEstudo, agoraMs, acoes,
}: {
  sessao: SessaoFoco | null;
  tarefas: Tarefa[];
  materias: Materia[];
  sessoesEstudo: SessaoEstudo[];
  agoraMs: number;
  acoes: AcoesFoco;
}) {
  const [tarefaEscolhida, setTarefaEscolhida] = useState('');
  const ativa = sessao !== null && sessao.status !== 'encerrada';
  const pendentes = tarefas.filter((t) => t.concluidaEm === null);
  const agoraIso = new Date(agoraMs).toISOString();
  const restante = ativa && sessao ? tempoRestanteMs(sessao, agoraIso) : 0;
  const total = ativa && sessao ? duracaoFaseMs(sessao) : 1;
  const progresso = ativa ? Math.min(1, Math.max(0, 1 - restante / total)) : 0;
  const raio = 100;
  const circunferencia = 2 * Math.PI * raio;
  const cicloAtual = sessao
    ? Math.min(
      sessao.ciclosCompletos + (sessao.fase === 'foco' ? 1 : 0),
      sessao.config.ciclosAtePausaLonga,
    )
    : 0;
  const recentes = [...sessoesEstudo]
    .sort((a, b) => b.inicioEm.localeCompare(a.inicioEm))
    .slice(0, 5);
  const nomeMateria = (tarefaId: string | null): string => {
    const tarefa = tarefas.find((t) => t.id === tarefaId);
    const materia = materias.find((m) => m.id === tarefa?.materiaId);
    return materia?.nome ?? tarefa?.titulo ?? 'Sem tarefa';
  };

  return (
    <aside className="anim-painel flex w-[360px] shrink-0 flex-col overflow-y-auto bg-superficie p-5 sombra-painel"
      aria-label="Painel de foco Pomodoro">
      <div className="mb-4 flex items-start justify-between gap-2">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Timer size={18} strokeWidth={1.8} aria-hidden /> Foco
        </h2>
        <button type="button" onClick={acoes.fechar} aria-label="Fechar painel de foco"
          className="rounded-full p-1.5 text-texto-suave hover:bg-hover">
          <X size={18} strokeWidth={1.8} aria-hidden />
        </button>
      </div>

      {!ativa && (
        <div className="space-y-4">
          <p className="text-sm text-texto-suave">
            Sessão de foco opcional: o tempo líquido é registrado ao fim de
            cada foco e a tarefa nunca é concluída automaticamente.
          </p>
          <div>
            <label htmlFor="foco-tarefa" className={rotuloCampo}>
              Tarefa vinculada (opcional)
            </label>
            <select id="foco-tarefa" className={campo} value={tarefaEscolhida}
              onChange={(e) => setTarefaEscolhida(e.target.value)}>
              <option value="">Sem tarefa</option>
              {pendentes.map((t) => (
                <option key={t.id} value={t.id}>{t.titulo}</option>
              ))}
            </select>
          </div>
          <button type="button" className={`${botaoPrimario} w-full justify-center`}
            onClick={() => void acoes.iniciar(tarefaEscolhida || null)}>
            <Play size={16} strokeWidth={1.8} aria-hidden /> Iniciar foco
          </button>
        </div>
      )}

      {ativa && sessao && (
        <div className="space-y-5">
          <div className="relative mx-auto h-[220px] w-[220px]">
            <svg viewBox="0 0 220 220" className="h-full w-full -rotate-90" aria-hidden>
              <circle cx="110" cy="110" r={raio} fill="none" strokeWidth="10"
                className="stroke-suave" />
              <circle cx="110" cy="110" r={raio} fill="none" strokeWidth="10"
                strokeLinecap="round" className="stroke-destaque transition-[stroke-dashoffset] duration-1000 ease-linear"
                strokeDasharray={circunferencia}
                strokeDashoffset={circunferencia * (1 - progresso)} />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span role="timer" aria-live="off"
                aria-label={`${ROTULO_FASE[sessao.fase]}, ${formatarTimer(restante)} restantes`}
                className="text-[52px] font-semibold leading-none tabular-nums tracking-tight">
                {formatarTimer(restante)}
              </span>
              <span className="mt-2.5 rounded-pill bg-destaque-suave px-3 py-1 text-xs font-semibold text-destaque">
                {ROTULO_FASE[sessao.fase]}
                {sessao.status === 'pausada' && ' · pausado'}
                {sessao.status === 'aguardando' && ' · aguardando você'}
              </span>
              <span className="mt-2 text-xs text-texto-suave">
                Ciclo {Math.max(1, cicloAtual)} de {sessao.config.ciclosAtePausaLonga}
              </span>
            </div>
          </div>

          <div>
            <label htmlFor="foco-tarefa-ativa" className={rotuloCampo}>
              Tarefa vinculada
            </label>
            <select id="foco-tarefa-ativa" className={campo}
              value={sessao.tarefaId ?? ''}
              disabled={sessao.fase === 'foco' && sessao.status !== 'aguardando'}
              onChange={(e) => void acoes.vincularTarefa(e.target.value || null)}>
              <option value="">Sem tarefa</option>
              {pendentes.map((t) => (
                <option key={t.id} value={t.id}>{t.titulo}</option>
              ))}
              {sessao.tarefaId && !pendentes.some((t) => t.id === sessao.tarefaId) && (
                <option value={sessao.tarefaId}>
                  {tarefas.find((t) => t.id === sessao.tarefaId)?.titulo ?? 'Tarefa'}
                </option>
              )}
            </select>
            {sessao.fase === 'foco' && sessao.status !== 'aguardando' && (
              <p className="mt-1 text-xs text-texto-suave">
                Para trocar a tarefa, conclua ou encerre este foco — o tempo
                já decorrido fica na tarefa atual.
              </p>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            {sessao.status === 'rodando' && (
              <button type="button" className={botaoPrimario}
                onClick={() => void acoes.pausar()}>
                <Pause size={16} strokeWidth={1.8} aria-hidden /> Pausar
              </button>
            )}
            {sessao.status === 'pausada' && (
              <button type="button" className={botaoPrimario}
                onClick={() => void acoes.retomar()}>
                <Play size={16} strokeWidth={1.8} aria-hidden /> Retomar
              </button>
            )}
            {sessao.status === 'aguardando' && (
              <button type="button" className={botaoPrimario}
                onClick={() => void acoes.confirmarProxima()}>
                <Play size={16} strokeWidth={1.8} aria-hidden />
                {sessao.fase === 'foco' ? 'Iniciar próximo foco' : 'Iniciar pausa'}
              </button>
            )}
            {(sessao.status === 'rodando' || sessao.status === 'pausada') && (
              <button type="button" className={botaoSecundario}
                onClick={() => void acoes.estender()}>
                <Plus size={15} strokeWidth={1.8} aria-hidden /> 5 min
              </button>
            )}
            {sessao.fase !== 'foco' && (
              <button type="button" className={botaoSecundario}
                onClick={() => void acoes.pularPausa()}>
                <SkipForward size={15} strokeWidth={1.8} aria-hidden /> Pular pausa
              </button>
            )}
            <button type="button"
              className="inline-flex items-center gap-1.5 rounded-pill bg-perigo-suave px-4 py-2 text-sm font-medium text-perigo hover:shadow-sm active:scale-[0.98]"
              onClick={() => void acoes.encerrar()}>
              <Square size={15} strokeWidth={1.8} aria-hidden /> Encerrar
            </button>
          </div>
        </div>
      )}

      {recentes.length > 0 && (
        <section aria-label="Tempo estudado recente" className="mt-8">
          <h3 className={rotuloCampo}>Tempo registrado (corrigível)</h3>
          <ul className="space-y-2">
            {recentes.map((registro) => (
              <LinhaCorrecao key={registro.id} registro={registro}
                rotulo={nomeMateria(registro.tarefaId)}
                aoCorrigir={acoes.corrigirSessaoEstudo} />
            ))}
          </ul>
        </section>
      )}
    </aside>
  );
}

function LinhaCorrecao({
  registro, rotulo, aoCorrigir,
}: {
  registro: SessaoEstudo;
  rotulo: string;
  aoCorrigir: (sessao: SessaoEstudo, minutos: number) => Promise<void>;
}) {
  const [minutos, setMinutos] = useState(String(Math.round(registro.duracaoLiquidaMin)));
  const dia = new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit', month: '2-digit',
  }).format(new Date(registro.inicioEm));
  return (
    <li className="flex items-center gap-2 rounded-nav px-2.5 py-2 hover:bg-superficie-2 focus-within:bg-superficie-2">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm">{rotulo}</span>
        <span className="block text-xs text-texto-suave">
          {dia} · {formatarDuracao(Math.round(registro.duracaoLiquidaMin))}
        </span>
      </span>
      <label className="sr-only" htmlFor={`corr-${registro.id}`}>
        Corrigir minutos de {rotulo}
      </label>
      <input id={`corr-${registro.id}`} type="number" min={1}
        className="w-20 rounded-nav border border-transparent bg-superficie-2 px-2.5 py-1.5 text-sm focus:border-destaque focus:bg-superficie focus:outline-none"
        value={minutos} onChange={(e) => setMinutos(e.target.value)} />
      <button type="button" className="text-sm font-semibold text-destaque"
        onClick={() => {
          const valor = Number(minutos);
          if (Number.isFinite(valor) && valor > 0) void aoCorrigir(registro, valor);
        }}>
        Salvar
      </button>
    </li>
  );
}
