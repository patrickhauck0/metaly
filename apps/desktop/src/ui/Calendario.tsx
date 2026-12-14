import {
  useEffect, useMemo, useRef, useState, type PointerEvent as EventoPonteiro,
} from 'react';
import {
  CalendarClock, ChevronLeft, ChevronRight, Flag, Repeat, RotateCcw, TriangleAlert,
} from 'lucide-react';
import {
  buscarTarefas, diaDaSemana, hojeLocal, somarDias, tarefaAtrasada,
  type Disponibilidade, type Materia, type Tarefa,
} from '@estudos/core';
import {
  ALTURA_GRADE_PX, diasDaSemana, duracaoVisualMin, gradeDoMes, horarioDeMinutos,
  minutosDeHorario, minutosParaPx, navegarCalendario, NOMES_DIA, NOMES_DIA_CURTO,
  posicionarBlocos, pxParaMinutos, snapMinutos, tituloPeriodo,
  type VistaCalendario,
} from './calendario-logica';
import { formatarData, formatarDuracao } from './comum';

/**
 * Aba Calendário estilo grade de horários.
 *
 * Arrastar/redimensionar usa pointer events próprios (não o
 * pragmatic-drag-and-drop): a grade precisa de preview ao vivo seguindo
 * o ponteiro com snap de 15min e cálculo por coordenadas, que o DnD
 * HTML5 não entrega. Grava só ao soltar, via patch parcial (ações).
 */

export interface AcoesCalendario {
  selecionar: (tarefa: Tarefa) => void;
  /** Clique em slot vazio: criar tarefa no dia/horário (null = sem horário). */
  criarEm: (data: string, horario: string | null) => void;
  /** Patch parcial ao soltar: data/horário e, no redimensionar, duração. */
  mover: (
    tarefa: Tarefa, data: string, horario: string | null,
    duracaoEstimadaMin?: number,
  ) => void;
}

const VISTAS: { valor: VistaCalendario; rotulo: string }[] = [
  { valor: 'dia', rotulo: 'Dia' },
  { valor: 'semana', rotulo: 'Semana' },
  { valor: 'mes', rotulo: 'Mês' },
  { valor: 'agenda', rotulo: 'Agenda' },
];

const COR_SEGURA = /^#[0-9a-fA-F]{3,8}$/;
function corMateria(materia: Materia | undefined): string {
  return materia && COR_SEGURA.test(materia.cor) ? materia.cor : 'var(--accent)';
}
function fundoBloco(cor: string): string {
  return cor.startsWith('#')
    ? `color-mix(in srgb, ${cor} 16%, var(--surface))`
    : 'var(--accent-soft)';
}

interface Arrasto {
  tarefa: Tarefa;
  modo: 'mover' | 'redimensionar';
  origem: 'grade' | 'sem-horario' | 'mes';
  inicioX: number;
  inicioY: number;
  /** Deslocamento do ponteiro dentro do bloco (minutos desde o início). */
  agarreMin: number;
  dataAtual: string;
  /** null = faixa sem horário. */
  horarioAtual: string | null;
  duracaoAtual: number;
  moveu: boolean;
}

function IconeOrigem({ tarefa }: { tarefa: Tarefa }) {
  if (tarefa.origem === 'revisao' || tarefa.origem === 'reforco') {
    return <RotateCcw size={11} strokeWidth={1.8} aria-hidden className="shrink-0" />;
  }
  if (tarefa.origem === 'ocorrencia') {
    return <Repeat size={11} strokeWidth={1.8} aria-hidden className="shrink-0" />;
  }
  return null;
}

export function Calendario({
  tarefas, materias, busca, filtroMateriaId, selecionadaId, disponibilidade,
  fuso, acoes,
}: {
  tarefas: Tarefa[];
  materias: Materia[];
  busca: string;
  filtroMateriaId: string | null;
  selecionadaId: string | null;
  disponibilidade: Disponibilidade;
  fuso: string;
  acoes: AcoesCalendario;
}) {
  const [vista, setVista] = useState<VistaCalendario>('semana');
  const [agora, setAgora] = useState(() => new Date());
  const hoje = hojeLocal(agora.toISOString(), fuso);
  const [referencia, setReferencia] = useState(hoje);
  const [arrasto, setArrasto] = useState<Arrasto | null>(null);
  const gradeRef = useRef<HTMLDivElement | null>(null);
  const rolagemRef = useRef<HTMLDivElement | null>(null);
  const faixaRef = useRef<HTMLDivElement | null>(null);
  const hojeAgendaRef = useRef<HTMLElement | null>(null);
  const diasGradeRef = useRef<string[]>([]);

  // Agulha do agora: atualiza a cada minuto.
  useEffect(() => {
    const timer = window.setInterval(() => setAgora(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const mapaMaterias = useMemo(
    () => new Map(materias.map((m) => [m.id, m])), [materias],
  );
  const visiveis = useMemo(() => {
    let lista = buscarTarefas(tarefas, busca);
    if (filtroMateriaId) lista = lista.filter((t) => t.materiaId === filtroMateriaId);
    return lista;
  }, [tarefas, busca, filtroMateriaId]);

  const diasGrade = vista === 'dia' ? [referencia] : diasDaSemana(referencia);
  diasGradeRef.current = diasGrade;

  // Abre a grade rolada para perto do agora (ou do início da
  // disponibilidade do dia) ao trocar de vista/período.
  useEffect(() => {
    if (vista !== 'dia' && vista !== 'semana') return;
    const rolagem = rolagemRef.current;
    if (!rolagem) return;
    const contemHoje = diasGradeRef.current.includes(hoje);
    let alvoMin: number;
    if (contemHoje) {
      alvoMin = agora.getHours() * 60 + agora.getMinutes() - 90;
    } else {
      const janela = disponibilidade.janelas
        .find((j) => j.diaSemana === diaDaSemana(diasGradeRef.current[0]));
      alvoMin = (janela ? minutosDeHorario(janela.inicio) : 8 * 60) - 30;
    }
    rolagem.scrollTop = Math.max(0, minutosParaPx(alvoMin));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vista, referencia]);

  useEffect(() => {
    if (vista === 'agenda') {
      hojeAgendaRef.current?.scrollIntoView?.({ block: 'start' });
    }
  }, [vista]);

  const minutosAgora = agora.getHours() * 60 + agora.getMinutes();

  /** Converte coordenadas do ponteiro em dia/minutos da grade (snap). */
  function alvoNaGrade(x: number, y: number): { data: string; minutos: number } | null {
    const grade = gradeRef.current;
    if (!grade) return null;
    const rect = grade.getBoundingClientRect();
    if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return null;
    const dias = diasGradeRef.current;
    const larguraColuna = rect.width / dias.length;
    const indice = Math.max(0, Math.min(dias.length - 1,
      Math.floor((x - rect.left) / larguraColuna)));
    return {
      data: dias[indice],
      minutos: snapMinutos(pxParaMinutos(y - rect.top)),
    };
  }

  function sobreFaixaSemHorario(x: number, y: number): string | null {
    const faixa = faixaRef.current;
    if (!faixa) return null;
    const rect = faixa.getBoundingClientRect();
    if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return null;
    const celula = document.elementFromPoint(x, y)
      ?.closest<HTMLElement>('[data-faixa-data]');
    return celula?.dataset.faixaData ?? diasGradeRef.current[0];
  }

  function iniciarArrasto(
    evento: EventoPonteiro, tarefa: Tarefa,
    modo: Arrasto['modo'], origem: Arrasto['origem'],
  ) {
    if (evento.button !== 0) return;
    evento.preventDefault();
    evento.stopPropagation();
    const rectBloco = (evento.currentTarget as HTMLElement).getBoundingClientRect();
    const agarreMin = origem === 'grade'
      ? Math.max(0, pxParaMinutos(evento.clientY - rectBloco.top))
      : 0;
    const inicial: Arrasto = {
      tarefa, modo, origem,
      inicioX: evento.clientX, inicioY: evento.clientY,
      agarreMin,
      dataAtual: tarefa.data,
      horarioAtual: tarefa.horario,
      duracaoAtual: tarefa.duracaoEstimadaMin ?? duracaoVisualMin(tarefa),
      moveu: false,
    };
    setArrasto(inicial);

    const aoMover = (e: PointerEvent) => {
      setArrasto((atual) => {
        if (!atual) return atual;
        const moveu = atual.moveu
          || Math.hypot(e.clientX - atual.inicioX, e.clientY - atual.inicioY) > 4;
        if (!moveu) return atual;
        if (atual.modo === 'redimensionar') {
          const grade = gradeRef.current;
          if (!grade) return { ...atual, moveu };
          const rect = grade.getBoundingClientRect();
          const fimMin = snapMinutos(pxParaMinutos(e.clientY - rect.top));
          const inicioMin = minutosDeHorario(atual.tarefa.horario as string);
          return {
            ...atual, moveu,
            duracaoAtual: Math.max(15, fimMin - inicioMin),
          };
        }
        if (atual.origem === 'mes') {
          const celula = document.elementFromPoint(e.clientX, e.clientY)
            ?.closest<HTMLElement>('[data-data-mes]');
          return celula
            ? { ...atual, moveu, dataAtual: celula.dataset.dataMes as string }
            : { ...atual, moveu };
        }
        const faixa = sobreFaixaSemHorario(e.clientX, e.clientY);
        if (faixa) {
          return { ...atual, moveu, dataAtual: faixa, horarioAtual: null };
        }
        const alvo = alvoNaGrade(e.clientX, e.clientY);
        if (!alvo) return { ...atual, moveu };
        const inicioMin = snapMinutos(alvo.minutos - atual.agarreMin);
        return {
          ...atual, moveu,
          dataAtual: alvo.data,
          horarioAtual: horarioDeMinutos(inicioMin),
        };
      });
    };
    const aoSoltar = () => {
      window.removeEventListener('pointermove', aoMover);
      window.removeEventListener('pointerup', aoSoltar);
      setArrasto((atual) => {
        if (atual) {
          if (!atual.moveu) {
            acoes.selecionar(atual.tarefa);
          } else if (atual.modo === 'redimensionar') {
            if (atual.duracaoAtual !== atual.tarefa.duracaoEstimadaMin) {
              acoes.mover(
                atual.tarefa, atual.tarefa.data, atual.tarefa.horario,
                atual.duracaoAtual,
              );
            }
          } else if (
            atual.dataAtual !== atual.tarefa.data
            || atual.horarioAtual !== atual.tarefa.horario
          ) {
            acoes.mover(atual.tarefa, atual.dataAtual, atual.horarioAtual);
          }
        }
        return null;
      });
    };
    window.addEventListener('pointermove', aoMover);
    window.addEventListener('pointerup', aoSoltar);
  }

  const rotuloBloco = (t: Tarefa) => {
    const materia = t.materiaId ? mapaMaterias.get(t.materiaId) : undefined;
    const partes = [
      t.titulo,
      materia ? `matéria ${materia.nome}` : null,
      t.horario ? `às ${t.horario}` : 'sem horário',
      t.duracaoEstimadaMin ? `duração ${formatarDuracao(t.duracaoEstimadaMin)}` : null,
      t.concluidaEm ? 'concluída' : null,
      t.origem === 'revisao' ? 'revisão' : t.origem === 'reforco' ? 'reforço'
        : t.origem === 'ocorrencia' ? 'recorrente' : null,
    ].filter(Boolean);
    return partes.join(', ');
  };

  function blocoGrade(tarefa: Tarefa, estilo: React.CSSProperties, previa = false) {
    const materia = tarefa.materiaId ? mapaMaterias.get(tarefa.materiaId) : undefined;
    const cor = corMateria(materia);
    const concluida = tarefa.concluidaEm !== null;
    const atrasada = !concluida
      && tarefaAtrasada(tarefa, agora.toISOString(), fuso);
    const selecionada = tarefa.id === selecionadaId;
    return (
      <div key={tarefa.id} role="button" tabIndex={0}
        aria-label={rotuloBloco(tarefa)}
        data-bloco-tarefa={tarefa.id}
        onPointerDown={(e) => iniciarArrasto(e, tarefa, 'mover', 'grade')}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            acoes.selecionar(tarefa);
          }
        }}
        className={`group absolute select-none overflow-hidden rounded-pequeno px-2 py-1 text-left ${
          previa
            ? 'sem-transicao z-20 scale-[1.02] cursor-grabbing opacity-95 shadow-lg ring-2 ring-destaque'
            : 'z-10 cursor-grab shadow-sm hover:z-20 hover:-translate-y-px hover:shadow-md'
        } ${selecionada ? 'ring-2 ring-destaque' : ''} ${concluida ? 'opacity-55' : ''}`}
        style={{
          ...estilo,
          background: fundoBloco(cor),
          borderLeft: `3px solid ${cor}`,
          touchAction: 'none',
        }}>
        <span className={`flex items-center gap-1 text-xs font-semibold leading-tight ${
          concluida ? 'line-through' : ''}`}>
          <IconeOrigem tarefa={tarefa} />
          <span className="truncate">{tarefa.titulo}</span>
          {tarefa.prioridade === 'alta' && !concluida && (
            <Flag size={11} strokeWidth={1.8} aria-hidden className="shrink-0 text-perigo" />
          )}
          {atrasada && (
            <TriangleAlert size={11} strokeWidth={1.8} aria-hidden className="shrink-0 text-perigo" />
          )}
        </span>
        <span className="block truncate text-[11px] leading-tight text-texto-suave">
          {tarefa.horario}
          {tarefa.duracaoEstimadaMin ? ` · ${formatarDuracao(tarefa.duracaoEstimadaMin)}` : ''}
          {materia ? ` · ${materia.nome}` : ''}
          {atrasada ? ' · atrasada' : ''}
        </span>
        {!concluida && (
          <span aria-hidden data-redimensionar={tarefa.id}
            onPointerDown={(e) => iniciarArrasto(e, tarefa, 'redimensionar', 'grade')}
            className="absolute inset-x-2 bottom-0.5 h-1.5 cursor-ns-resize rounded-full bg-current opacity-0 group-hover:opacity-25" />
        )}
      </div>
    );
  }

  function gradeHorarios() {
    const horas = Array.from({ length: 24 }, (_, h) => h);
    return (
      <div className="mx-4 mb-2 flex min-h-0 flex-1 flex-col overflow-hidden rounded-grande bg-superficie shadow-sm">
        {/* Cabeçalho dos dias + faixa sem horário */}
        <div className="flex shrink-0">
          <div className="w-14 shrink-0" />
          <div className="grid flex-1" style={{
            gridTemplateColumns: `repeat(${diasGrade.length}, minmax(0, 1fr))`,
          }}>
            {diasGrade.map((data) => (
              <div key={data} className="px-2 pb-1.5 pt-3 text-center">
                <span className={`block text-[11px] font-semibold uppercase tracking-[0.06em] ${
                  data === hoje ? 'text-destaque' : 'text-texto-suave'}`}>
                  {NOMES_DIA_CURTO[diaDaSemana(data)]}
                </span>
                <span className={`mx-auto mt-0.5 flex h-7 w-7 items-center justify-center rounded-full text-[15px] font-semibold tabular-nums ${
                  data === hoje ? 'bg-destaque text-sobre-destaque shadow-sm' : ''}`}>
                  {Number(data.split('-')[2])}
                  {data === hoje && <span className="sr-only"> (hoje)</span>}
                </span>
              </div>
            ))}
          </div>
        </div>
        <div ref={faixaRef} className="flex shrink-0 bg-superficie-2/60"
          aria-label="Tarefas sem horário">
          <div className="flex w-14 shrink-0 items-start justify-end pr-2 pt-1.5">
            <span className="text-[11px] text-texto-suave">sem hora</span>
          </div>
          <div className="grid flex-1" style={{
            gridTemplateColumns: `repeat(${diasGrade.length}, minmax(0, 1fr))`,
          }}>
            {diasGrade.map((data) => {
              const semHora = visiveis.filter(
                (t) => t.data === data && t.horario === null,
              );
              return (
                <div key={data} data-faixa-data={data}
                  className={`min-h-9 space-y-1 border-l border-borda/60 px-1.5 py-1.5 ${
                    data === hoje ? 'bg-destaque-suave/50' : ''} ${
                    arrasto?.moveu && arrasto.horarioAtual === null
                      && arrasto.dataAtual === data
                      ? 'outline-2 outline-dashed outline-destaque outline-offset-[-2px]' : ''}`}
                  onClick={(e) => {
                    if (e.target === e.currentTarget) acoes.criarEm(data, null);
                  }}>
                  {semHora.map((t) => {
                    const materia = t.materiaId ? mapaMaterias.get(t.materiaId) : undefined;
                    const cor = corMateria(materia);
                    const concluida = t.concluidaEm !== null;
                    return (
                      <div key={t.id} role="button" tabIndex={0}
                        aria-label={rotuloBloco(t)}
                        onPointerDown={(e) => iniciarArrasto(e, t, 'mover', 'sem-horario')}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            acoes.selecionar(t);
                          }
                        }}
                        className={`flex cursor-grab select-none items-center gap-1 truncate rounded-pill px-2.5 py-1 text-xs font-medium shadow-sm hover:shadow-md ${
                          concluida ? 'opacity-55 line-through' : ''} ${
                          arrasto?.tarefa.id === t.id && arrasto.moveu ? 'opacity-40' : ''}`}
                        style={{
                          background: fundoBloco(cor),
                          borderLeft: `3px solid ${cor}`,
                          touchAction: 'none',
                        }}>
                        <IconeOrigem tarefa={t} />
                        <span className="truncate">{t.titulo}</span>
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>

        {/* Grade rolável 00:00–24:00 */}
        <div ref={rolagemRef} className="min-h-0 flex-1 overflow-y-auto">
          <div className="flex" style={{ height: ALTURA_GRADE_PX }}>
            <div className="relative w-14 shrink-0" aria-hidden>
              {horas.map((h) => (
                <span key={h}
                  className="absolute right-2 -translate-y-1/2 text-[11px] tabular-nums text-texto-suave"
                  style={{ top: minutosParaPx(h * 60) }}>
                  {String(h).padStart(2, '0')}:00
                </span>
              ))}
            </div>
            <div ref={gradeRef} className="relative grid flex-1" style={{
              gridTemplateColumns: `repeat(${diasGrade.length}, minmax(0, 1fr))`,
            }}>
              {diasGrade.map((data) => {
                const doDia = visiveis.filter((t) => t.data === data);
                const blocos = posicionarBlocos(doDia);
                return (
                  <div key={data} data-coluna-data={data}
                    aria-label={`${NOMES_DIA[diaDaSemana(data)]}, ${formatarData(data)}`}
                    className={`relative border-l border-borda/60 ${
                      data === hoje ? 'bg-destaque-suave/40' : ''}`}
                    onClick={(e) => {
                      if (e.target !== e.currentTarget) return;
                      const rect = e.currentTarget.getBoundingClientRect();
                      const minutos = snapMinutos(pxParaMinutos(e.clientY - rect.top));
                      acoes.criarEm(data, horarioDeMinutos(minutos));
                    }}>
                    {horas.map((h) => (
                      <span key={h} aria-hidden
                        className="pointer-events-none absolute inset-x-0 border-t border-borda/80"
                        style={{ top: minutosParaPx(h * 60) }} />
                    ))}
                    {horas.map((h) => (
                      <span key={`meia-${h}`} aria-hidden
                        className="pointer-events-none absolute inset-x-0 border-t border-dashed border-borda/50"
                        style={{ top: minutosParaPx(h * 60 + 30) }} />
                    ))}
                    {blocos.map((bloco) => {
                      const arrastando = arrasto?.tarefa.id === bloco.tarefa.id
                        && arrasto.moveu;
                      if (arrastando && arrasto.modo === 'mover') {
                        // Original apagado; a prévia segue o ponteiro.
                        return blocoGrade(bloco.tarefa, {
                          top: minutosParaPx(bloco.inicioMin),
                          height: Math.max(20, minutosParaPx(bloco.fimMin - bloco.inicioMin)),
                          left: `calc(${(bloco.coluna / bloco.colunas) * 100}% + 2px)`,
                          width: `calc(${100 / bloco.colunas}% - 4px)`,
                          opacity: 0.35,
                        });
                      }
                      const duracao = arrastando && arrasto.modo === 'redimensionar'
                        ? arrasto.duracaoAtual
                        : bloco.fimMin - bloco.inicioMin;
                      return blocoGrade(
                        arrastando
                          ? { ...bloco.tarefa, duracaoEstimadaMin: duracao }
                          : bloco.tarefa,
                        {
                          top: minutosParaPx(bloco.inicioMin),
                          height: Math.max(20, minutosParaPx(duracao)),
                          left: `calc(${(bloco.coluna / bloco.colunas) * 100}% + 2px)`,
                          width: `calc(${100 / bloco.colunas}% - 4px)`,
                        },
                      );
                    })}
                    {/* Prévia do arrasto sobre esta coluna */}
                    {arrasto?.moveu && arrasto.modo === 'mover'
                      && arrasto.horarioAtual !== null
                      && arrasto.dataAtual === data && (
                      blocoGrade(
                        {
                          ...arrasto.tarefa,
                          data: arrasto.dataAtual,
                          horario: arrasto.horarioAtual,
                          duracaoEstimadaMin: arrasto.duracaoAtual,
                        },
                        {
                          top: minutosParaPx(minutosDeHorario(arrasto.horarioAtual)),
                          height: Math.max(20, minutosParaPx(arrasto.duracaoAtual)),
                          left: 2, right: 2,
                        },
                        true,
                      )
                    )}
                    {data === hoje && (
                      <div aria-hidden data-testid="agulha-agora"
                        className="pointer-events-none absolute inset-x-0 z-30 transition-[top] duration-1000 ease-linear"
                        style={{ top: minutosParaPx(minutosAgora) }}>
                        <span className="absolute -left-1.5 -top-[7px] h-3.5 w-3.5 rounded-full bg-perigo/25" />
                        <span className="absolute -left-1 -top-[5px] h-2.5 w-2.5 rounded-full bg-perigo shadow-sm" />
                        <span className="block border-t-2 border-perigo" />
                        <span className="absolute right-1 top-1 rounded-pill bg-perigo px-1.5 py-px text-[10px] font-semibold tabular-nums text-sobre-perigo shadow-sm">
                          {horarioDeMinutos(minutosAgora)}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
        <p className="shrink-0 px-5 py-2 text-xs text-texto-suave">
          Clique num horário vazio para criar; arraste blocos para mudar
          dia/horário e a borda inferior para a duração. Sem horário fica na
          faixa do topo — arraste para dentro ou fora da grade.
        </p>
      </div>
  );
}

function vistaMes() {
    const celulas = gradeDoMes(referencia);
    return (
      <div className="anim-surgir flex min-h-0 flex-1 flex-col px-4 pb-4">
        <div className="grid shrink-0 grid-cols-7">
          {[1, 2, 3, 4, 5, 6, 0].map((d) => (
            <span key={d} className="py-1.5 text-center text-xs font-semibold capitalize text-texto-suave">
              {NOMES_DIA_CURTO[d]}
            </span>
          ))}
        </div>
        <div className="grid min-h-0 flex-1 grid-cols-7 grid-rows-6 overflow-hidden rounded-grande bg-superficie shadow-sm">
          {celulas.map(({ data, doMes }) => {
            const doDia = visiveis
              .filter((t) => t.data === data)
              .sort((a, b) => (a.horario ?? '99').localeCompare(b.horario ?? '99'));
            const extras = doDia.length - 4;
            return (
              <div key={data} data-data-mes={data}
                className={`min-h-0 overflow-hidden border-b border-r border-borda/70 p-1.5 ${
                  doMes ? '' : 'bg-superficie-2/50 opacity-55'} ${
                  diaDaSemana(data) === 0 || diaDaSemana(data) === 6 ? 'bg-superficie-2/40' : ''} ${
                  data === hoje ? 'bg-destaque-suave/70' : ''} ${
                  arrasto?.origem === 'mes' && arrasto.moveu
                    && arrasto.dataAtual === data
                    ? 'outline-2 outline-dashed outline-destaque outline-offset-[-2px]' : ''}`}>
                <button type="button"
                  onClick={() => { setReferencia(data); setVista('dia'); }}
                  aria-label={`Abrir ${formatarData(data)} na vista Dia`}
                  className={`mb-1 flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold tabular-nums ${
                    data === hoje ? 'bg-destaque text-sobre-destaque shadow-sm' : 'hover:bg-hover'}`}>
                  {Number(data.split('-')[2])}
                </button>
                <div className="space-y-1">
                  {doDia.slice(0, 4).map((t) => {
                    const materia = t.materiaId ? mapaMaterias.get(t.materiaId) : undefined;
                    const cor = corMateria(materia);
                    const concluida = t.concluidaEm !== null;
                    return (
                      <div key={t.id} role="button" tabIndex={0}
                        aria-label={rotuloBloco(t)}
                        onPointerDown={(e) => iniciarArrasto(e, t, 'mover', 'mes')}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            acoes.selecionar(t);
                          }
                        }}
                        className={`flex cursor-grab select-none items-center gap-1 truncate rounded-[6px] px-1.5 py-0.5 text-[11px] font-medium hover:shadow-sm ${
                          concluida ? 'opacity-55 line-through' : ''} ${
                          arrasto?.tarefa.id === t.id && arrasto.moveu ? 'opacity-40' : ''}`}
                        style={{
                          background: fundoBloco(cor),
                          borderLeft: `3px solid ${cor}`,
                          touchAction: 'none',
                        }}>
                        {t.horario && (
                          <span className="shrink-0 tabular-nums text-texto-suave">{t.horario}</span>
                        )}
                        <IconeOrigem tarefa={t} />
                        <span className="truncate">{t.titulo}</span>
                      </div>
                    );
                  })}
                  {extras > 0 && (
                    <button type="button"
                      onClick={() => { setReferencia(data); setVista('dia'); }}
                      className="rounded-pill px-1.5 text-[11px] font-semibold text-destaque hover:bg-destaque-suave">
                      +{extras} mais
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  function vistaAgenda() {
    const inicio = somarDias(hoje, -7);
    const fim = somarDias(hoje, 60);
    const porDia = new Map<string, Tarefa[]>();
    for (const t of visiveis) {
      if (t.data < inicio || t.data > fim) continue;
      const lista = porDia.get(t.data) ?? [];
      lista.push(t);
      porDia.set(t.data, lista);
    }
    const dias = [...porDia.keys()].sort();
    if (!dias.includes(hoje)) dias.push(hoje);
    dias.sort();
    return (
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        <div className="mx-auto max-w-3xl space-y-6">
          {dias.map((data) => {
            const doDia = (porDia.get(data) ?? []).sort(
              (a, b) => (a.horario ?? '99').localeCompare(b.horario ?? '99')
                || a.titulo.localeCompare(b.titulo, 'pt-BR'),
            );
            return (
              <section key={data}
                ref={data === hoje ? hojeAgendaRef : undefined}
                aria-label={`${NOMES_DIA[diaDaSemana(data)]}, ${formatarData(data)}`}>
                <h3 className={`sticky top-0 z-10 -mx-2 mb-2 flex items-baseline gap-2 rounded-nav bg-fundo/85 px-2 py-1.5 text-sm font-semibold capitalize backdrop-blur-[2px] ${
                  data === hoje ? 'text-destaque' : ''}`}>
                  {NOMES_DIA[diaDaSemana(data)]}
                  <span className="text-xs font-normal text-texto-suave">
                    {formatarData(data)}{data === hoje ? ' · hoje' : ''}
                  </span>
                </h3>
                {doDia.length === 0 ? (
                  <p className="pl-20 text-sm text-texto-suave">Nada planejado.</p>
                ) : (
                  <ul className="space-y-1.5">
                    {doDia.map((t) => {
                      const materia = t.materiaId ? mapaMaterias.get(t.materiaId) : undefined;
                      const cor = corMateria(materia);
                      const concluida = t.concluidaEm !== null;
                      const atrasada = !concluida
                        && tarefaAtrasada(t, agora.toISOString(), fuso);
                      return (
                        <li key={t.id} className="flex items-stretch gap-3">
                          <span className="w-14 shrink-0 pt-2 text-right text-xs tabular-nums text-texto-suave">
                            {t.horario ?? 'sem hora'}
                          </span>
                          <span aria-hidden className="relative w-px shrink-0 bg-borda">
                            <span className="absolute -left-[4px] top-3 h-[9px] w-[9px] rounded-full border-2 bg-superficie shadow-sm"
                              style={{ borderColor: cor }} />
                          </span>
                          <button type="button" onClick={() => acoes.selecionar(t)}
                            aria-label={rotuloBloco(t)}
                            className={`min-w-0 flex-1 rounded-medio px-3.5 py-2.5 text-left shadow-sm hover:-translate-y-px hover:shadow-md ${
                              t.id === selecionadaId ? 'ring-2 ring-destaque' : ''} ${
                              concluida ? 'opacity-55' : ''}`}
                            style={{
                              background: fundoBloco(cor),
                              borderLeft: `3px solid ${cor}`,
                            }}>
                            <span className={`flex items-center gap-1.5 text-sm font-medium ${
                              concluida ? 'line-through' : ''}`}>
                              <IconeOrigem tarefa={t} />
                              <span className="truncate">{t.titulo}</span>
                              {t.prioridade === 'alta' && !concluida && (
                                <Flag size={12} strokeWidth={1.8} aria-hidden className="shrink-0 text-perigo" />
                              )}
                            </span>
                            <span className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-texto-suave">
                              {materia && <span>{materia.nome}</span>}
                              {t.duracaoEstimadaMin && (
                                <span>{formatarDuracao(t.duracaoEstimadaMin)}</span>
                              )}
                              {t.prazo && (
                                <span className="inline-flex items-center gap-1">
                                  <CalendarClock size={11} strokeWidth={1.8} aria-hidden />
                                  Prazo {formatarData(t.prazo)}
                                </span>
                              )}
                              {atrasada && (
                                <span className="font-medium text-perigo">Atrasada</span>
                              )}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="anim-surgir flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-3 px-4 py-3">
        <div className="flex items-center gap-0.5 rounded-pill bg-superficie p-1 shadow-sm">
          <button type="button" aria-label="Período anterior"
            onClick={() => setReferencia((r) => navegarCalendario(vista, r, -1))}
            className="rounded-full p-1.5 hover:bg-hover active:scale-95">
            <ChevronLeft size={16} strokeWidth={1.8} aria-hidden />
          </button>
          <button type="button" onClick={() => setReferencia(hoje)}
            className="rounded-pill px-3 py-1.5 text-sm font-medium hover:bg-hover active:scale-[0.98]">
            Hoje
          </button>
          <button type="button" aria-label="Próximo período"
            onClick={() => setReferencia((r) => navegarCalendario(vista, r, 1))}
            className="rounded-full p-1.5 hover:bg-hover active:scale-95">
            <ChevronRight size={16} strokeWidth={1.8} aria-hidden />
          </button>
        </div>
        <h2 className="text-[15px] font-semibold capitalize tracking-tight" aria-live="polite">
          {tituloPeriodo(vista, referencia)}
        </h2>
        <div className="ml-auto flex gap-0.5 rounded-pill bg-superficie-2 p-1"
          role="group" aria-label="Vista do calendário">
          {VISTAS.map((v) => (
            <button key={v.valor} type="button" aria-pressed={vista === v.valor}
              onClick={() => setVista(v.valor)}
              className={`rounded-pill px-3.5 py-1.5 text-sm ${
                vista === v.valor
                  ? 'bg-superficie font-semibold shadow-sm'
                  : 'text-texto-suave hover:text-texto'}`}>
              {v.rotulo}
            </button>
          ))}
        </div>
      </div>
      {(vista === 'dia' || vista === 'semana') && gradeHorarios()}
      {vista === 'mes' && vistaMes()}
      {vista === 'agenda' && vistaAgenda()}
    </div>
  );
}
