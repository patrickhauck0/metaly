import {
  useEffect, useId, useRef, useState, type ReactNode,
} from 'react';
import {
  CalendarClock, Check, Clock, Flag, GripVertical, MoveRight, Repeat, RotateCcw, X,
} from 'lucide-react';
import { somarDias, type Materia, type Tarefa } from '@estudos/core';
import { useAlvoSoltar, useArrastavel } from './arrastar';

/** Paleta dessaturada das matérias (valor sincronizado em `materia.cor`). */
export const CORES_MATERIA: { nome: string; valor: string }[] = [
  { nome: 'Musgo', valor: '#3F6B4F' },
  { nome: 'Terracota', valor: '#B65435' },
  { nome: 'Petróleo', valor: '#25636B' },
  { nome: 'Ocre', valor: '#8A5E0B' },
  { nome: 'Ameixa', valor: '#6B4F8A' },
  { nome: 'Rosa queimado', valor: '#8A3F5C' },
];

export const campo = 'w-full rounded-medio border border-transparent bg-superficie-2 px-3.5 py-2.5 text-sm placeholder:text-texto-suave focus:border-destaque focus:bg-superficie focus:shadow-[0_0_0_3px_var(--anel-foco)] focus:outline-none';
export const botaoPrimario = 'inline-flex items-center justify-center gap-1.5 rounded-pill bg-destaque px-4 py-2 text-sm font-medium text-sobre-destaque shadow-sm hover:bg-destaque-hover active:scale-[0.98] disabled:opacity-60';
export const botaoSecundario = 'inline-flex items-center justify-center gap-1.5 rounded-pill bg-superficie-2 px-4 py-2 text-sm font-medium hover:bg-hover active:scale-[0.98] disabled:opacity-60';
export const rotuloCampo = 'mb-1 block text-xs font-semibold text-texto-suave';

export function formatarDuracao(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const resto = min % 60;
  return resto === 0 ? `${h}h` : `${h}h${String(resto).padStart(2, '0')}`;
}

export function formatarData(data: string): string {
  return data.split('-').reverse().join('/');
}

/** Modal próprio acessível (substitui prompt/confirm): foco, Esc, aria. */
export function Modal({
  titulo, aoFechar, largura = 520, children,
}: {
  titulo: string;
  aoFechar: () => void;
  largura?: number;
  children: ReactNode;
}) {
  const tituloId = useId();
  const painelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const anterior = document.activeElement as HTMLElement | null;
    const painel = painelRef.current;
    const focavel = painel?.querySelector<HTMLElement>(
      'input, select, textarea, button:not([data-fechar])',
    );
    (focavel ?? painel)?.focus();
    return () => anterior?.focus?.();
  }, []);

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => { if (e.target === e.currentTarget) aoFechar(); }}>
      <div ref={painelRef} role="dialog" aria-modal="true" aria-labelledby={tituloId}
        tabIndex={-1}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); aoFechar(); } }}
        className="anim-modal max-h-[90vh] w-full overflow-y-auto rounded-modal bg-elevado p-6 shadow-lg"
        style={{ maxWidth: largura }}>
        <div className="mb-4 flex items-start justify-between gap-3">
          <h2 id={tituloId} className="text-base font-semibold">{titulo}</h2>
          <button type="button" data-fechar onClick={aoFechar} aria-label="Fechar"
            className="rounded-full p-1.5 text-texto-suave hover:bg-hover">
            <X size={18} strokeWidth={1.8} aria-hidden />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Alternativa acessível ao arrastar: menu "Mover para…" de toda tarefa. */
export function MenuMover({
  tarefa, hoje, aoMover,
}: {
  tarefa: Tarefa;
  hoje: string;
  aoMover: (tarefa: Tarefa, data: string) => void;
}) {
  const [aberto, setAberto] = useState(false);
  const [dataEscolhida, setDataEscolhida] = useState(tarefa.data);
  const menuId = useId();

  const opcao = (rotulo: string, data: string) => (
    <button type="button" role="menuitem"
      className="block w-full rounded-nav px-3 py-2 text-left text-sm hover:bg-hover"
      onClick={() => { setAberto(false); aoMover(tarefa, data); }}>
      {rotulo} <span className="text-texto-suave">· {formatarData(data)}</span>
    </button>
  );

  return (
    <div className="relative shrink-0">
      <button type="button" aria-haspopup="menu" aria-expanded={aberto}
        aria-controls={aberto ? menuId : undefined}
        aria-label={`Mover tarefa ${tarefa.titulo} para outra data`}
        onClick={() => { setDataEscolhida(tarefa.data); setAberto((v) => !v); }}
        className="inline-flex items-center gap-1 rounded-pill px-2 py-1 text-xs font-medium text-texto-suave opacity-0 hover:bg-hover focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100">
        <MoveRight size={14} strokeWidth={1.8} aria-hidden /> Mover para…
      </button>
      {aberto && (
        <div id={menuId} role="menu" aria-label={`Mover ${tarefa.titulo}`}
          onKeyDown={(e) => { if (e.key === 'Escape') setAberto(false); }}
          className="anim-surgir absolute right-0 z-30 mt-1.5 w-60 rounded-medio bg-elevado p-1.5 shadow-lg ring-1 ring-borda">
          {opcao('Hoje', hoje)}
          {opcao('Amanhã', somarDias(hoje, 1))}
          {opcao('Próxima semana', somarDias(hoje, 7))}
          <div className="mt-1 border-t border-borda px-2 pb-1 pt-2">
            <label htmlFor={`${menuId}-data`} className={rotuloCampo}>Escolher data</label>
            <div className="flex gap-1.5">
              <input id={`${menuId}-data`} type="date" value={dataEscolhida}
                onChange={(e) => setDataEscolhida(e.target.value)}
                className="min-w-0 flex-1 rounded-nav border border-transparent bg-superficie-2 px-2.5 py-1.5 text-sm focus:border-destaque focus:bg-superficie focus:outline-none" />
              <button type="button"
                className="rounded-pill bg-destaque px-3.5 py-1.5 text-sm font-medium text-sobre-destaque shadow-sm hover:bg-destaque-hover active:scale-[0.98] disabled:opacity-50"
                disabled={!dataEscolhida}
                onClick={() => { setAberto(false); aoMover(tarefa, dataEscolhida); }}>
                Mover
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export interface AcoesLinha {
  alternarConclusao: (tarefa: Tarefa) => void;
  selecionar: (tarefa: Tarefa) => void;
  mover: (tarefa: Tarefa, data: string) => void;
  /** "Preciso reforçar" (revisão/reforço); ausente esconde a ação. */
  reforcar?: (tarefa: Tarefa) => void;
}

/**
 * Linha de tarefa compartilhada (Hoje/Semana/Concluídas): arrastável e
 * alvo de soltar (linha de inserção na borda), menu Mover para… sempre
 * presente como alternativa acessível ao arrastar.
 */
export function LinhaTarefa({
  tarefa, materia, atrasada, selecionada, hoje, acoes, mostrarData = false,
}: {
  tarefa: Tarefa;
  materia: Materia | undefined;
  atrasada: boolean;
  selecionada: boolean;
  hoje: string;
  acoes: AcoesLinha;
  mostrarData?: boolean;
}) {
  const ref = useRef<HTMLLIElement | null>(null);
  const [borda, setBorda] = useState<'top' | 'bottom' | null>(null);
  const concluida = tarefa.concluidaEm !== null;
  useArrastavel(ref, tarefa.id, !concluida);
  useAlvoSoltar(
    ref,
    {
      // Soltar sobre tarefa atrasada mira hoje, nunca a data passada dela.
      data: tarefa.data < hoje ? hoje : tarefa.data,
      horario: tarefa.horario,
      rotulo: formatarData(tarefa.data < hoje ? hoje : tarefa.data),
    },
    setBorda,
  );

  return (
    <li ref={ref}
      className={`group relative flex items-center gap-2.5 rounded-medio px-3 py-2.5 ${
        selecionada
          ? 'bg-destaque-suave shadow-sm before:absolute before:inset-y-2 before:left-0 before:w-[3px] before:rounded-full before:bg-destaque'
          : 'hover:bg-superficie hover:shadow-sm focus-within:bg-superficie focus-within:shadow-sm'}`}>
      {borda && (
        <span aria-hidden
          className={`absolute left-2 right-2 h-0.5 rounded bg-destaque ${
            borda === 'top' ? '-top-1' : '-bottom-1'}`} />
      )}
      {!concluida && (
        <span aria-hidden className="-ml-1 shrink-0 cursor-grab text-texto-suave opacity-0 group-hover:opacity-70 group-focus-within:opacity-70" title="Arraste para mover">
          <GripVertical size={15} strokeWidth={1.8} />
        </span>
      )}
      <button type="button" onClick={() => acoes.alternarConclusao(tarefa)}
        aria-label={concluida ? `Reabrir tarefa ${tarefa.titulo}` : `Concluir tarefa ${tarefa.titulo}`}
        aria-pressed={concluida}
        className={`flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full border-2 ${
          concluida
            ? 'anim-check border-destaque bg-destaque text-sobre-destaque'
            : 'border-borda-forte bg-transparent text-transparent hover:border-destaque hover:bg-destaque-suave'}`}>
        <Check size={14} strokeWidth={1.8} aria-hidden />
      </button>
      <button type="button" onClick={() => acoes.selecionar(tarefa)} className="min-w-0 flex-1 text-left">
        <span className={`block truncate text-[14.5px] font-medium leading-snug ${concluida ? 'text-texto-suave line-through' : ''}`}>
          {tarefa.titulo}
        </span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-texto-suave">
          {materia && (
            <span className="inline-flex items-center gap-1">
              <span aria-hidden className="h-2 w-2 rounded-full"
                style={{ background: materia.cor || 'var(--accent)' }} />
              {materia.nome}
            </span>
          )}
          {mostrarData && <span>{formatarData(tarefa.data)}</span>}
          {tarefa.horario && (
            <span className="inline-flex items-center gap-1">
              <Clock size={12} strokeWidth={1.8} aria-hidden /> {tarefa.horario}
            </span>
          )}
          {tarefa.duracaoEstimadaMin !== null && <span>{formatarDuracao(tarefa.duracaoEstimadaMin)}</span>}
          {tarefa.prazo && (
            <span className="inline-flex items-center gap-1">
              <CalendarClock size={12} strokeWidth={1.8} aria-hidden /> Prazo {formatarData(tarefa.prazo)}
            </span>
          )}
          {atrasada && !concluida && (
            <span className="rounded-pill bg-perigo-suave px-1.5 py-px text-[11px] font-medium text-perigo">
              Atrasada · {formatarData(tarefa.data)}
            </span>
          )}
          {tarefa.origem === 'revisao' && (
            <span className="inline-flex items-center gap-1 rounded-pill bg-info-suave px-1.5 py-px text-[11px] font-medium text-info">
              <RotateCcw size={12} strokeWidth={1.8} aria-hidden /> Revisão
            </span>
          )}
          {tarefa.origem === 'reforco' && (
            <span className="inline-flex items-center gap-1 rounded-pill bg-aviso-suave px-1.5 py-px text-[11px] font-medium text-aviso">
              <RotateCcw size={12} strokeWidth={1.8} aria-hidden /> Reforço
            </span>
          )}
          {tarefa.origem === 'ocorrencia' && (
            <span className="inline-flex items-center gap-1 rounded-pill bg-superficie-2 px-1.5 py-px text-[11px] font-medium text-texto-suave">
              <Repeat size={12} strokeWidth={1.8} aria-hidden /> Recorrente
            </span>
          )}
        </span>
      </button>
      {tarefa.prioridade === 'alta' && !concluida && (
        <span className="shrink-0 text-perigo" title="Prioridade alta">
          <Flag size={15} strokeWidth={1.8} aria-label="Prioridade alta" />
        </span>
      )}
      {acoes.reforcar && (tarefa.origem === 'revisao' || tarefa.origem === 'reforco') && (
        <button type="button" onClick={() => acoes.reforcar?.(tarefa)}
          className="shrink-0 rounded-pill bg-aviso-suave px-2.5 py-1 text-xs font-medium text-aviso hover:shadow-sm">
          Preciso reforçar
        </button>
      )}
      {!concluida && <MenuMover tarefa={tarefa} hoje={hoje} aoMover={acoes.mover} />}
    </li>
  );
}

/** Estado vazio: ícone em círculo accent-soft, título, texto e ação opcional. */
export function EstadoVazio({
  icone, titulo, texto, acao,
}: {
  icone: ReactNode;
  titulo: string;
  texto: string;
  acao?: ReactNode;
}) {
  return (
    <div className="anim-surgir mx-auto flex max-w-sm flex-col items-center px-6 py-14 text-center">
      <span aria-hidden className="mb-4 flex h-[72px] w-[72px] items-center justify-center rounded-full bg-destaque-suave text-destaque">
        {icone}
      </span>
      <h2 className="text-base font-semibold">{titulo}</h2>
      <p className="mt-1.5 text-sm leading-relaxed text-texto-suave">{texto}</p>
      {acao && <div className="mt-5">{acao}</div>}
    </div>
  );
}
