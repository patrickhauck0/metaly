import { useRef, useState } from 'react';
import {
  ChevronDown, ChevronLeft, ChevronRight, EyeOff, LayoutGrid, List, Plus, Shuffle, TriangleAlert,
} from 'lucide-react';
import {
  buscarTarefas, capacidadeDoDiaMin, cargaDoDiaMin, diaDaSemana, hojeLocal,
  somarDias, tarefaAtrasada, type Disponibilidade, type Materia, type Tarefa,
} from '@estudos/core';
import { useAlvoSoltar } from './arrastar';
import { formatarData, formatarDuracao, LinhaTarefa, type AcoesLinha } from './comum';
import { ehIgnorada, type AtrasadaIgnorada } from './ignoradas';

export interface AcoesSemana extends AcoesLinha {
  criarNoDia: (data: string) => void;
  redistribuir: () => void;
  /** Ignora as atrasadas visíveis até amanhã (preferência local). */
  ignorarAtrasadas: (itens: AtrasadaIgnorada[]) => void;
  /** Volta a mostrar atrasadas ignoradas hoje. */
  mostrarAtrasadas: (itens: AtrasadaIgnorada[]) => void;
}

const NOMES_DIA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

function ColunaDia({
  data, hoje, tarefas, materias, agora, fuso, selecionadaId, disponibilidade, acoes, empilhada,
}: {
  data: string; hoje: string; tarefas: Tarefa[]; materias: Map<string, Materia>;
  agora: string; fuso: string; selecionadaId: string | null;
  disponibilidade: Disponibilidade; acoes: AcoesSemana; empilhada: boolean;
}) {
  const ref = useRef<HTMLElement | null>(null);
  const [sobre, setSobre] = useState(false);
  useAlvoSoltar(ref, { data, rotulo: formatarData(data) }, (borda) => setSobre(borda !== null));
  const carga = cargaDoDiaMin(tarefas, data);
  const capacidade = capacidadeDoDiaMin(data, disponibilidade);
  const estourou = capacidade >= 0 && carga > capacidade && carga > 0;
  const ehHoje = data === hoje;
  const doDia = tarefas
    .filter((t) => t.data === data)
    .sort((a, b) => (a.horario ?? '99').localeCompare(b.horario ?? '99')
      || a.titulo.localeCompare(b.titulo, 'pt-BR'));

  return (
    <section ref={ref} aria-label={`${NOMES_DIA[diaDaSemana(data)]} ${formatarData(data)}`}
      onClick={(e) => { if (e.target === e.currentTarget) acoes.criarNoDia(data); }}
      className={`flex min-h-40 flex-col rounded-grande p-3 ${
        ehHoje ? 'bg-superficie shadow-md ring-2 ring-destaque' : 'bg-superficie shadow-sm'} ${
        sobre ? 'outline-2 outline-dashed outline-destaque outline-offset-2' : ''} ${
        empilhada ? '' : 'min-w-44 flex-1'}`}>
      <header className="mb-2 flex items-baseline gap-2 px-0.5">
        <h3 className="text-sm font-semibold capitalize">
          {NOMES_DIA[diaDaSemana(data)]}
          {ehHoje && <span className="ml-1.5 rounded-pill bg-destaque px-2 py-0.5 text-[11px] font-semibold text-sobre-destaque">hoje</span>}
        </h3>
        <span className="text-xs text-texto-suave">{formatarData(data)}</span>
        <button type="button" onClick={() => acoes.criarNoDia(data)}
          aria-label={`Nova tarefa em ${formatarData(data)}`}
          className="ml-auto rounded-full p-1 text-texto-suave hover:bg-hover hover:text-destaque">
          <Plus size={15} strokeWidth={1.8} aria-hidden />
        </button>
      </header>
      <p className={`mb-2 flex items-center gap-1 px-0.5 text-xs ${estourou ? 'font-semibold text-aviso' : 'text-texto-suave'}`}>
        {estourou && <TriangleAlert size={13} strokeWidth={1.8} aria-hidden />}
        {formatarDuracao(carga)} de {formatarDuracao(capacidade)}
        {estourou ? ' · acima da capacidade' : ''}
      </p>
      <ul className="space-y-0.5">
        {doDia.map((t) => (
          <LinhaTarefa key={t.id} tarefa={t}
            materia={t.materiaId ? materias.get(t.materiaId) : undefined}
            atrasada={tarefaAtrasada(t, agora, fuso)}
            selecionada={t.id === selecionadaId}
            hoje={hoje} acoes={acoes} />
        ))}
      </ul>
      <button type="button" onClick={() => acoes.criarNoDia(data)}
        className="mt-2 rounded-nav border border-dashed border-borda-forte px-2 py-1.5 text-xs text-texto-suave hover:border-destaque hover:bg-destaque-suave hover:text-destaque">
        + Nova tarefa neste dia
      </button>
    </section>
  );
}

export function Semana({
  tarefas, materias, busca, filtroMateriaId, selecionadaId, disponibilidade,
  ignoradas, acoes,
}: {
  tarefas: Tarefa[];
  materias: Materia[];
  busca: string;
  filtroMateriaId: string | null;
  selecionadaId: string | null;
  disponibilidade: Disponibilidade;
  ignoradas: AtrasadaIgnorada[];
  acoes: AcoesSemana;
}) {
  const [deslocamento, setDeslocamento] = useState(0);
  const [empilhada, setEmpilhada] = useState(false);
  const [atrasadasAbertas, setAtrasadasAbertas] = useState(false);
  const agora = new Date().toISOString();
  const fuso = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo';
  const hoje = hojeLocal(agora, fuso);
  const mapaMaterias = new Map(materias.map((m) => [m.id, m]));

  let visiveis = buscarTarefas(tarefas, busca);
  if (filtroMateriaId) visiveis = visiveis.filter((t) => t.materiaId === filtroMateriaId);
  const atrasadasTodas = visiveis.filter((t) => tarefaAtrasada(t, agora, fuso));
  const atrasadas = atrasadasTodas.filter((t) => !ehIgnorada(ignoradas, t.id, t.data));
  const atrasadasIgnoradas = atrasadasTodas.filter((t) => ehIgnorada(ignoradas, t.id, t.data));

  const desdeSegunda = (diaDaSemana(hoje) + 6) % 7;
  const segunda = somarDias(hoje, -desdeSegunda + deslocamento * 7);
  const dias = Array.from({ length: 7 }, (_, i) => somarDias(segunda, i));

  return (
    <div className="anim-surgir w-full px-6 py-6">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-0.5 rounded-pill bg-superficie p-1 shadow-sm">
          <button type="button" onClick={() => setDeslocamento((d) => d - 1)}
            aria-label="Semana anterior"
            className="rounded-full p-1.5 hover:bg-hover active:scale-95">
            <ChevronLeft size={16} strokeWidth={1.8} aria-hidden />
          </button>
          <button type="button" onClick={() => setDeslocamento(0)}
            className="rounded-pill px-3 py-1.5 text-sm font-medium hover:bg-hover active:scale-[0.98]">
            Hoje
          </button>
          <button type="button" onClick={() => setDeslocamento((d) => d + 1)}
            aria-label="Semana seguinte"
            className="rounded-full p-1.5 hover:bg-hover active:scale-95">
            <ChevronRight size={16} strokeWidth={1.8} aria-hidden />
          </button>
        </div>
        <p className="text-sm text-texto-suave" aria-live="polite">
          {formatarData(dias[0])} a {formatarData(dias[6])}
        </p>
        <div className="ml-auto flex gap-0.5 rounded-pill bg-superficie-2 p-1" role="group" aria-label="Layout da semana">
          <button type="button" aria-pressed={!empilhada} onClick={() => setEmpilhada(false)}
            className={`inline-flex items-center gap-1 rounded-pill px-3 py-1.5 text-sm ${
              !empilhada ? 'bg-superficie font-semibold shadow-sm' : 'text-texto-suave hover:text-texto'}`}>
            <LayoutGrid size={15} strokeWidth={1.8} aria-hidden /> Colunas
          </button>
          <button type="button" aria-pressed={empilhada} onClick={() => setEmpilhada(true)}
            className={`inline-flex items-center gap-1 rounded-pill px-3 py-1.5 text-sm ${
              empilhada ? 'bg-superficie font-semibold shadow-sm' : 'text-texto-suave hover:text-texto'}`}>
            <List size={15} strokeWidth={1.8} aria-hidden /> Lista
          </button>
        </div>
      </div>

      {atrasadas.length > 0 && (
        <section aria-label="Tarefas atrasadas"
          className="mb-4 rounded-grande bg-aviso-suave px-4 py-3 shadow-sm">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" aria-expanded={atrasadasAbertas}
              onClick={() => setAtrasadasAbertas((v) => !v)}
              className="inline-flex items-center gap-1 text-sm font-semibold text-aviso">
              <ChevronDown size={15} strokeWidth={1.8} aria-hidden
                className={atrasadasAbertas ? 'rotate-180' : ''} />
              Atrasadas ({atrasadas.length})
            </button>
            <div className="ml-auto flex items-center gap-2">
              <button type="button" onClick={acoes.redistribuir}
                className="inline-flex items-center gap-1 rounded-pill bg-superficie px-3.5 py-1.5 text-sm font-semibold text-aviso shadow-sm hover:shadow-md active:scale-[0.98]">
                <Shuffle size={14} strokeWidth={1.8} aria-hidden /> Redistribuir atrasadas
              </button>
              <button type="button"
                onClick={() => acoes.ignorarAtrasadas(
                  atrasadas.map((t) => ({ id: t.id, data: t.data })))}
                title="Esconde estas atrasadas até amanhã"
                className="inline-flex items-center gap-1 rounded-pill px-3.5 py-1.5 text-sm font-semibold text-aviso hover:bg-superficie/70 active:scale-[0.98]">
                <EyeOff size={14} strokeWidth={1.8} aria-hidden /> Ignorar
              </button>
            </div>
          </div>
          {atrasadasAbertas && (
            <ul className="mt-3 space-y-0.5">
              {atrasadas.map((t) => (
                <LinhaTarefa key={t.id} tarefa={t}
                  materia={t.materiaId ? mapaMaterias.get(t.materiaId) : undefined}
                  atrasada selecionada={t.id === selecionadaId}
                  hoje={hoje} acoes={acoes} mostrarData />
              ))}
            </ul>
          )}
        </section>
      )}
      {atrasadasIgnoradas.length > 0 && (
        <p className="mb-4 text-xs text-texto-suave">
          {atrasadasIgnoradas.length === 1
            ? '1 atrasada ignorada hoje'
            : `${atrasadasIgnoradas.length} atrasadas ignoradas hoje`}
          {' · '}
          <button type="button"
            onClick={() => acoes.mostrarAtrasadas(
              atrasadasIgnoradas.map((t) => ({ id: t.id, data: t.data })))}
            className="font-semibold text-destaque hover:underline">
            Mostrar
          </button>
        </p>
      )}

      <div className={empilhada ? 'mx-auto max-w-3xl space-y-3' : 'flex gap-3 overflow-x-auto pb-2'}>
        {dias.map((data) => (
          <ColunaDia key={data} data={data} hoje={hoje} tarefas={visiveis}
            materias={mapaMaterias} agora={agora} fuso={fuso}
            selecionadaId={selecionadaId} disponibilidade={disponibilidade}
            acoes={acoes} empilhada={empilhada} />
        ))}
      </div>
      <p className="mt-3 text-xs text-texto-suave">
        Arraste tarefas entre os dias ou use “Mover para…”. Soltar numa tarefa com
        horário adota aquele horário; passar da capacidade só avisa, não bloqueia.
      </p>
    </div>
  );
}
