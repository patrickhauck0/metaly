import { useMemo, useRef, useState, type RefObject } from 'react';
import { Plus, Repeat, SearchX, Shuffle, Sun, X } from 'lucide-react';
import {
  buscarTarefas, capacidadeDoDiaMin, cargaDoDiaMin, diaDaSemana, hojeLocal, tarefaAtrasada,
  type Disponibilidade, type Materia, type Tarefa,
} from '@estudos/core';
import { useAlvoSoltar, type DadosAlvoSoltar } from './arrastar';
import { EstadoVazio, formatarDuracao, LinhaTarefa, type AcoesLinha } from './comum';
import { chaveToken, parsearCriacaoRapida, type ResultadoParser } from './parser';

export interface AcoesHoje extends AcoesLinha {
  criarRapida: (resultado: ResultadoParser, abrirDetalhes: boolean) => Promise<void>;
  redistribuir: () => void;
  novaSerie: () => void;
}

function Secao({
  titulo, tarefas, materias, agora, fuso, hoje, selecionadaId, acoes,
  recolhida = false, alvo, cabecalhoExtra,
}: {
  titulo: string; tarefas: Tarefa[]; materias: Map<string, Materia>;
  agora: string; fuso: string; hoje: string; selecionadaId: string | null;
  acoes: AcoesHoje; recolhida?: boolean; alvo?: DadosAlvoSoltar;
  cabecalhoExtra?: React.ReactNode;
}) {
  const ref = useRef<HTMLElement | null>(null);
  const [sobre, setSobre] = useState(false);
  useAlvoSoltar(ref, alvo ?? { data: hoje, rotulo: titulo }, (borda) => setSobre(borda !== null));
  if (tarefas.length === 0 && !alvo) return null;
  const lista = (
    <ul className="space-y-0.5">
      {tarefas.map((t) => (
        <LinhaTarefa key={t.id} tarefa={t}
          materia={t.materiaId ? materias.get(t.materiaId) : undefined}
          atrasada={tarefaAtrasada(t, agora, fuso)}
          selecionada={t.id === selecionadaId}
          hoje={hoje} acoes={acoes} />
      ))}
      {tarefas.length === 0 && (
        <li className="rounded-medio border border-dashed border-borda-forte px-3 py-2.5 text-xs text-texto-suave">
          Solte uma tarefa aqui para mover para esta seção.
        </li>
      )}
    </ul>
  );
  if (recolhida) {
    return (
      <details className="mt-6">
        <summary className="flex cursor-pointer items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.06em] text-texto-suave">
          {titulo}
          <span className="rounded-pill bg-superficie-2 px-1.5 py-px text-[11px] font-medium normal-case tracking-normal tabular-nums">{tarefas.length}</span>
        </summary>
        <div className="mt-2">{lista}</div>
      </details>
    );
  }
  return (
    <section ref={ref} aria-label={titulo}
      className={`mt-6 rounded-medio ${sobre && alvo ? 'outline-2 outline-dashed outline-destaque outline-offset-4' : ''}`}>
      <div className="mb-2 flex items-center gap-3">
        <h2 className="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.06em] text-texto-suave">
          {titulo}
          <span className="rounded-pill bg-superficie-2 px-1.5 py-px text-[11px] font-medium tabular-nums">{tarefas.length}</span>
        </h2>
        {cabecalhoExtra}
      </div>
      {lista}
    </section>
  );
}

export function Hoje({
  tarefas, materias, busca, filtroMateriaId, selecionadaId, disponibilidade, acoes, entradaRef,
}: {
  tarefas: Tarefa[];
  materias: Materia[];
  busca: string;
  filtroMateriaId: string | null;
  selecionadaId: string | null;
  disponibilidade: Disponibilidade;
  acoes: AcoesHoje;
  entradaRef: RefObject<HTMLInputElement | null>;
}) {
  const [texto, setTexto] = useState('');
  const [removidos, setRemovidos] = useState<ReadonlySet<string>>(new Set());
  const agora = new Date().toISOString();
  const fuso = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo';
  const hoje = hojeLocal(agora, fuso);
  const mapaMaterias = new Map(materias.map((m) => [m.id, m]));

  const resultado = useMemo(
    () => parsearCriacaoRapida(texto, { hoje, materias, ignorar: removidos }),
    [texto, hoje, materias, removidos],
  );

  let visiveis = buscarTarefas(tarefas, busca);
  if (filtroMateriaId) visiveis = visiveis.filter((t) => t.materiaId === filtroMateriaId);

  const abertas = visiveis.filter((t) => t.concluidaEm === null);
  const revisoes = abertas.filter((t) => t.origem === 'revisao' && t.data <= hoje);
  const semRevisoes = abertas.filter((t) => !revisoes.includes(t));
  const atrasadas = semRevisoes.filter((t) => tarefaAtrasada(t, agora, fuso));
  const doDia = semRevisoes.filter((t) => t.data === hoje && !atrasadas.includes(t));
  const comHorario = doDia.filter((t) => t.horario !== null)
    .sort((a, b) => (a.horario as string).localeCompare(b.horario as string));
  const semHorario = doDia.filter((t) => t.horario === null);
  const concluidasHoje = visiveis.filter(
    (t) => t.concluidaEm !== null && hojeLocal(t.concluidaEm, fuso) === hoje,
  );

  const carga = cargaDoDiaMin(tarefas, hoje);
  const capacidade = capacidadeDoDiaMin(hoje, disponibilidade);
  const temDuracoes = tarefas.some(
    (t) => t.data === hoje && t.concluidaEm === null && t.duracaoEstimadaMin !== null,
  );
  const percentual = capacidade > 0 ? Math.min(100, Math.round((carga / capacidade) * 100)) : 0;
  const estourou = capacidade > 0 && carga > capacidade;

  async function criar(abrirDetalhes: boolean) {
    if (!resultado.titulo) return;
    setTexto('');
    setRemovidos(new Set());
    await acoes.criarRapida(resultado, abrirDetalhes);
  }

  const comum = { materias: mapaMaterias, agora, fuso, hoje, selecionadaId, acoes };
  const vazio = atrasadas.length + comHorario.length + semHorario.length +
    revisoes.length + concluidasHoje.length === 0;

  return (
    <div className="anim-surgir mx-auto w-full max-w-[760px] px-6 py-6">
      <form onSubmit={(e) => { e.preventDefault(); void criar(false); }} className="flex gap-2">
        <label htmlFor="nova-tarefa" className="sr-only">Nova tarefa para hoje</label>
        <input id="nova-tarefa" ref={entradaRef} value={texto}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && e.shiftKey) {
              e.preventDefault();
              void criar(true);
            } else if (e.key === 'Escape') {
              setTexto('');
              setRemovidos(new Set());
            }
          }}
          placeholder="Nova tarefa para hoje…"
          aria-describedby="ajuda-criacao-rapida"
          className="h-12 flex-1 rounded-pill border border-transparent bg-superficie px-5 text-sm shadow-sm placeholder:text-texto-suave focus:border-destaque focus:shadow-[0_0_0_3px_var(--anel-foco)] focus:outline-none" />
        <button type="submit"
          className="inline-flex h-12 items-center gap-1 rounded-pill bg-destaque px-5 text-sm font-semibold text-sobre-destaque shadow-sm hover:bg-destaque-hover hover:shadow-md active:scale-[0.98]">
          <Plus size={16} strokeWidth={1.8} aria-hidden /> Adicionar
        </button>
        <button type="button" onClick={acoes.novaSerie}
          className="inline-flex h-12 items-center gap-1 rounded-pill bg-superficie px-4 text-sm font-medium shadow-sm hover:shadow-md active:scale-[0.98]">
          <Repeat size={16} strokeWidth={1.8} aria-hidden /> Recorrente
        </button>
      </form>
      <p id="ajuda-criacao-rapida" className="mt-1.5 text-xs text-texto-suave">
        Criação rápida: “Revisar cálculo amanhã 14h 45min #matemática !alta”.
        Enter cria, Shift+Enter cria e abre detalhes, Esc cancela.
      </p>
      {resultado.tokens.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Reconhecido na criação rápida">
          {resultado.tokens.map((token) => (
            <li key={chaveToken(token.tipo, token.trecho)}
              className="inline-flex items-center gap-1 rounded-pill bg-destaque-suave py-1 pl-3 pr-1.5 text-xs font-medium text-destaque">
              {token.rotulo}
              <button type="button"
                aria-label={`Remover ${token.rotulo} da criação rápida`}
                onClick={() => setRemovidos((atual) =>
                  new Set(atual).add(chaveToken(token.tipo, token.trecho)))}
                className="rounded-full p-0.5 hover:bg-superficie">
                <X size={12} strokeWidth={1.8} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}

      {temDuracoes && (
        <div className="mt-4" aria-label={`Carga de hoje: ${formatarDuracao(carga)} de ${formatarDuracao(capacidade)}`}>
          <div className="flex justify-between text-xs text-texto-suave">
            <span>Carga planejada de hoje</span>
            <span className={estourou ? 'font-semibold text-aviso' : ''}>
              {formatarDuracao(carga)} de {formatarDuracao(capacidade)}
              {estourou ? ' · acima da capacidade' : ''}
            </span>
          </div>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-superficie-2" role="progressbar"
            aria-valuenow={percentual} aria-valuemin={0} aria-valuemax={100}>
            <div className={`h-full rounded-full transition-[width] duration-500 ${estourou ? 'bg-aviso' : 'bg-destaque'}`}
              style={{ width: `${percentual}%` }} />
          </div>
        </div>
      )}

      {vazio && (busca ? (
        <EstadoVazio icone={<SearchX size={40} strokeWidth={1.8} aria-hidden />}
          titulo="Nada encontrado"
          texto="Nenhuma tarefa encontrada para esta busca." />
      ) : (
        <EstadoVazio icone={<Sun size={40} strokeWidth={1.8} aria-hidden />}
          titulo="Dia livre por aqui"
          texto="Nada planejado para hoje. Adicione sua primeira tarefa acima e comece leve." />
      ))}

      <Secao titulo="Atrasadas" tarefas={atrasadas} {...comum}
        cabecalhoExtra={atrasadas.length > 0 ? (
          <button type="button" onClick={acoes.redistribuir}
            className="inline-flex items-center gap-1 rounded-pill bg-aviso-suave px-3 py-1 text-xs font-semibold normal-case tracking-normal text-aviso hover:shadow-sm">
            <Shuffle size={13} strokeWidth={1.8} aria-hidden /> Redistribuir
          </button>
        ) : undefined} />
      <Secao titulo="Com horário" tarefas={comHorario} {...comum}
        alvo={{
          data: hoje,
          // Sem horário imposto: usa o início da janela de hoje; sem
          // janela, preserva o horário atual da tarefa.
          horario: disponibilidade.janelas.find(
            (j) => j.diaSemana === diaDaSemana(hoje),
          )?.inicio,
          rotulo: 'hoje com horário',
        }} />
      <Secao titulo="Sem horário" tarefas={semHorario} {...comum}
        alvo={{ data: hoje, horario: null, rotulo: 'hoje sem horário' }} />
      <Secao titulo="Revisões" tarefas={revisoes} {...comum} />
      <Secao titulo="Concluídas hoje" tarefas={concluidasHoje} recolhida {...comum} />
    </div>
  );
}
