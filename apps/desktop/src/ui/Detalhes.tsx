import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Plus, Repeat, RotateCcw, Timer, Trash2, X } from 'lucide-react';
import {
  resolverPlanoRevisao, REVISAO_PADRAO,
  type Configuracoes, type Materia, type Prioridade, type Subtarefa, type Tarefa,
} from '@estudos/core';

export interface AcoesDetalhes {
  salvar: (tarefa: Tarefa, patch: Partial<Tarefa>) => Promise<void>;
  excluir: (tarefa: Tarefa) => void;
  adicionarSubtarefa: (tarefa: Tarefa, titulo: string) => Promise<void>;
  alternarSubtarefa: (sub: Subtarefa) => Promise<void>;
  excluirSubtarefa: (sub: Subtarefa) => Promise<void>;
  fechar: () => void;
  /** Criar série recorrente a partir desta tarefa. */
  novaSerie: (tarefa: Tarefa) => void;
  /** Excluir a série desta ocorrência e as futuras (com confirmação no App). */
  excluirSerie: (tarefa: Tarefa) => void;
  /** "Preciso reforçar" para revisão/reforço. */
  reforcar: (tarefa: Tarefa) => void;
  /** Ativar o plano padrão de revisão na matéria da tarefa. */
  ativarPlanoMateria: (tarefa: Tarefa) => Promise<void>;
  /** Abre o painel de foco vinculado a esta tarefa. */
  iniciarFoco?: (tarefa: Tarefa) => void;
}

const campo = 'w-full rounded-medio border border-transparent bg-superficie-2 px-3.5 py-2.5 text-sm focus:border-destaque focus:bg-superficie focus:shadow-[0_0_0_3px_var(--anel-foco)] focus:outline-none';
const rotulo = 'mb-1 block text-xs font-semibold text-texto-suave';

export function Detalhes({
  tarefa, materias, subtarefas, configuracoes, acoes,
}: {
  tarefa: Tarefa;
  materias: Materia[];
  subtarefas: Subtarefa[];
  configuracoes: Configuracoes;
  acoes: AcoesDetalhes;
}) {
  const [titulo, setTitulo] = useState(tarefa.titulo);
  const [notas, setNotas] = useState(tarefa.notas);
  const [links, setLinks] = useState(tarefa.links.join('\n'));
  const [novaSub, setNovaSub] = useState('');
  // Ressincroniza com o snapshot (edição remota) sem atropelar digitação:
  // campo focado ou sujo (difere da última base sincronizada) é preservado;
  // o salvamento é patch parcial, então o resto remoto nunca reverte.
  const baseRef = useRef({ id: tarefa.id, titulo: tarefa.titulo, notas: tarefa.notas, links: tarefa.links.join('\n') });
  const focadoRef = useRef<string | null>(null);

  useEffect(() => {
    const base = baseRef.current;
    if (base.id !== tarefa.id) {
      baseRef.current = { id: tarefa.id, titulo: tarefa.titulo, notas: tarefa.notas, links: tarefa.links.join('\n') };
      setTitulo(tarefa.titulo);
      setNotas(tarefa.notas);
      setLinks(tarefa.links.join('\n'));
      return;
    }
    if (focadoRef.current !== 'titulo' && titulo === base.titulo && tarefa.titulo !== base.titulo) {
      setTitulo(tarefa.titulo);
    }
    if (focadoRef.current !== 'notas' && notas === base.notas && tarefa.notas !== base.notas) {
      setNotas(tarefa.notas);
    }
    const linksRemotos = tarefa.links.join('\n');
    if (focadoRef.current !== 'links' && links === base.links && linksRemotos !== base.links) {
      setLinks(linksRemotos);
    }
    baseRef.current = { id: tarefa.id, titulo: tarefa.titulo, notas: tarefa.notas, links: linksRemotos };
    // titulo/notas/links locais são lidos para saber se estão sujos.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tarefa.id, tarefa.titulo, tarefa.notas, tarefa.links]);

  const minhasSubs = subtarefas
    .filter((s) => s.tarefaId === tarefa.id)
    .sort((a, b) => a.ordem - b.ordem);

  async function adicionarSub(evento: FormEvent) {
    evento.preventDefault();
    const limpo = novaSub.trim();
    if (!limpo) return;
    setNovaSub('');
    await acoes.adicionarSubtarefa(tarefa, limpo);
  }

  return (
    <aside className="anim-painel flex w-[360px] shrink-0 flex-col overflow-y-auto bg-superficie p-5 sombra-painel"
      aria-label={`Detalhes da tarefa ${tarefa.titulo}`}>
      <div className="mb-4 flex items-start justify-between gap-2">
        <h2 className="text-base font-semibold">Detalhes</h2>
        <button type="button" onClick={acoes.fechar} aria-label="Fechar detalhes"
          className="rounded-full p-1.5 text-texto-suave hover:bg-hover">
          <X size={18} strokeWidth={1.8} aria-hidden />
        </button>
      </div>

      <div className="space-y-4">
        <div>
          <label htmlFor="det-titulo" className={rotulo}>Título</label>
          <input id="det-titulo" value={titulo}
            className="-mx-2 w-[calc(100%+1rem)] rounded-nav border border-transparent bg-transparent px-2 py-1.5 text-lg font-semibold tracking-tight hover:bg-superficie-2 focus:border-destaque focus:bg-superficie focus:shadow-[0_0_0_3px_var(--anel-foco)] focus:outline-none" 
            onChange={(e) => setTitulo(e.target.value)}
            onFocus={() => { focadoRef.current = 'titulo'; }}
            onBlur={() => {
              focadoRef.current = null;
              if (titulo.trim() && titulo.trim() !== tarefa.titulo) {
                baseRef.current = { ...baseRef.current, titulo: titulo.trim() };
                void acoes.salvar(tarefa, { titulo: titulo.trim() });
              } else if (!titulo.trim()) {
                setTitulo(tarefa.titulo);
              }
            }} />
        </div>

        <div>
          <label htmlFor="det-materia" className={rotulo}>Matéria</label>
          <select id="det-materia" className={campo} value={tarefa.materiaId ?? ''}
            onChange={(e) => void acoes.salvar(tarefa, { materiaId: e.target.value || null })}>
            <option value="">Sem matéria</option>
            {materias.filter((m) => !m.arquivada || m.id === tarefa.materiaId).map((m) => (
              <option key={m.id} value={m.id}>{m.nome}{m.arquivada ? ' (arquivada)' : ''}</option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="det-data" className={rotulo}>Data planejada</label>
            <input id="det-data" type="date" className={campo} value={tarefa.data}
              onChange={(e) => { if (e.target.value) void acoes.salvar(tarefa, { data: e.target.value }); }} />
          </div>
          <div>
            <label htmlFor="det-horario" className={rotulo}>Horário (opcional)</label>
            <input id="det-horario" type="time" className={campo} value={tarefa.horario ?? ''}
              onChange={(e) => void acoes.salvar(tarefa, { horario: e.target.value || null })} />
          </div>
          <div>
            <label htmlFor="det-prazo" className={rotulo}>Prazo (opcional)</label>
            <input id="det-prazo" type="date" className={campo} value={tarefa.prazo ?? ''}
              onChange={(e) => void acoes.salvar(tarefa, { prazo: e.target.value || null })} />
          </div>
          <div>
            <label htmlFor="det-duracao" className={rotulo}>Duração estimada (min)</label>
            <input id="det-duracao" type="number" min={1} className={campo}
              value={tarefa.duracaoEstimadaMin ?? ''}
              onChange={(e) => {
                const v = e.target.value === '' ? null : Number(e.target.value);
                if (v === null || (Number.isFinite(v) && v > 0)) {
                  void acoes.salvar(tarefa, { duracaoEstimadaMin: v });
                }
              }} />
          </div>
        </div>

        <div>
          <label htmlFor="det-prioridade" className={rotulo}>Prioridade</label>
          <select id="det-prioridade" className={campo} value={tarefa.prioridade}
            onChange={(e) => void acoes.salvar(tarefa, { prioridade: e.target.value as Prioridade })}>
            <option value="baixa">Baixa</option>
            <option value="normal">Normal</option>
            <option value="alta">Alta</option>
          </select>
        </div>

        <div>
          <label htmlFor="det-notas" className={rotulo}>Notas</label>
          <textarea id="det-notas" className={campo} rows={4} value={notas}
            onChange={(e) => setNotas(e.target.value)}
            onFocus={() => { focadoRef.current = 'notas'; }}
            onBlur={() => {
              focadoRef.current = null;
              if (notas !== tarefa.notas) {
                baseRef.current = { ...baseRef.current, notas };
                void acoes.salvar(tarefa, { notas });
              }
            }} />
        </div>

        <div>
          <label htmlFor="det-links" className={rotulo}>Links (um por linha)</label>
          <textarea id="det-links" className={campo} rows={3} value={links}
            onChange={(e) => setLinks(e.target.value)}
            onFocus={() => { focadoRef.current = 'links'; }}
            onBlur={() => {
              focadoRef.current = null;
              const lista = links.split('\n').map((l) => l.trim()).filter(Boolean);
              if (lista.join('\n') !== tarefa.links.join('\n')) {
                baseRef.current = { ...baseRef.current, links: lista.join('\n') };
                void acoes.salvar(tarefa, { links: lista });
              }
            }} />
        </div>

        <section aria-label="Subtarefas">
          <h3 className={rotulo}>Subtarefas</h3>
          <ul className="space-y-1.5">
            {minhasSubs.map((sub) => (
              <li key={sub.id} className="group flex items-center gap-2 rounded-nav px-2.5 py-2 hover:bg-superficie-2 focus-within:bg-superficie-2">
                <input type="checkbox" checked={sub.concluida}
                  aria-label={`Marcar subtarefa ${sub.titulo}`}
                  onChange={() => void acoes.alternarSubtarefa(sub)} />
                <span className={`flex-1 text-sm ${sub.concluida ? 'text-texto-suave line-through' : ''}`}>
                  {sub.titulo}
                </span>
                <button type="button" aria-label={`Excluir subtarefa ${sub.titulo}`}
                  onClick={() => void acoes.excluirSubtarefa(sub)}
                  className="rounded-full p-1 text-texto-suave opacity-0 hover:bg-hover hover:text-perigo focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100">
                  <Trash2 size={14} strokeWidth={1.8} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
          <form onSubmit={adicionarSub} className="mt-2 flex gap-2">
            <label htmlFor="nova-subtarefa" className="sr-only">Nova subtarefa</label>
            <input id="nova-subtarefa" className={campo} value={novaSub}
              placeholder="Nova subtarefa…"
              onChange={(e) => setNovaSub(e.target.value)} />
            <button type="submit" aria-label="Adicionar subtarefa"
              className="rounded-pill bg-destaque shadow-sm hover:bg-destaque-hover active:scale-[0.98] px-3 text-sobre-destaque">
              <Plus size={16} strokeWidth={1.8} aria-hidden />
            </button>
          </form>
          <p className="mt-1 text-xs text-texto-suave">
            Concluir todas as subtarefas não conclui a tarefa.
          </p>
        </section>

        <section aria-label="Revisões" className="rounded-grande bg-superficie-2/70 p-3.5">
          <h3 className={rotulo}>Revisões</h3>
          {(() => {
            const materia = materias.find((m) => m.id === tarefa.materiaId) ?? null;
            const plano = resolverPlanoRevisao(materia, configuracoes);
            return plano ? (
              <p className="text-xs text-texto-suave">
                Plano ativo: revisões em {plano.intervalosDias.join('/')} dias após a
                conclusão real, {plano.duracaoMin} min cada
                {materia?.planoRevisao ? ' (plano da matéria)' : ' (padrão das configurações)'}.
              </p>
            ) : (
              <>
                <p className="text-xs text-texto-suave">
                  Sem plano de revisão: concluir esta tarefa não gera revisões.
                </p>
                {materia && (
                  <button type="button" onClick={() => void acoes.ativarPlanoMateria(tarefa)}
                    className="mt-2 rounded-pill bg-superficie px-3 py-1.5 shadow-sm hover:shadow-md text-xs font-semibold text-destaque">
                    Ativar plano {REVISAO_PADRAO.intervalosDias.join('/')} dias em {materia.nome}
                  </button>
                )}
              </>
            );
          })()}
          {(tarefa.origem === 'revisao' || tarefa.origem === 'reforco') && (
            <button type="button" onClick={() => acoes.reforcar(tarefa)}
              className="mt-2 inline-flex items-center gap-1 rounded-pill bg-aviso-suave px-3 py-1.5 hover:shadow-sm text-xs font-semibold text-aviso">
              <RotateCcw size={13} strokeWidth={1.8} aria-hidden /> Preciso reforçar
            </button>
          )}
        </section>

        <section aria-label="Recorrência" className="rounded-grande bg-superficie-2/70 p-3.5">
          <h3 className={rotulo}>Recorrência</h3>
          {tarefa.origem === 'ocorrencia' ? (
            <>
              <p className="text-xs text-texto-suave">
                Esta é uma ocorrência de uma série. Editar pergunta o alcance
                (só esta ou esta e as futuras); excluir esta ocorrência não
                exclui a série.
              </p>
              <button type="button" onClick={() => acoes.excluirSerie(tarefa)}
                className="mt-2 inline-flex items-center gap-1 rounded-pill bg-perigo-suave px-3 py-1.5 hover:shadow-sm text-xs font-semibold text-perigo">
                <Trash2 size={13} strokeWidth={1.8} aria-hidden /> Excluir série e ocorrências futuras
              </button>
            </>
          ) : (
            <button type="button" onClick={() => acoes.novaSerie(tarefa)}
              className="inline-flex items-center gap-1 rounded-pill bg-superficie px-3 py-1.5 shadow-sm hover:shadow-md text-xs font-semibold text-destaque">
              <Repeat size={13} strokeWidth={1.8} aria-hidden /> Criar recorrência a partir desta tarefa
            </button>
          )}
        </section>

        {acoes.iniciarFoco && tarefa.concluidaEm === null && (
          <button type="button" onClick={() => acoes.iniciarFoco?.(tarefa)}
            className="inline-flex items-center gap-2 rounded-pill bg-destaque shadow-sm hover:bg-destaque-hover active:scale-[0.98] px-3 py-2 text-sm font-medium text-sobre-destaque">
            <Timer size={16} strokeWidth={1.8} aria-hidden /> Iniciar foco
          </button>
        )}

        <button type="button" onClick={() => acoes.excluir(tarefa)}
          className="inline-flex items-center gap-2 rounded-pill bg-perigo-suave px-4 py-2 text-sm font-medium text-perigo hover:shadow-sm active:scale-[0.98]">
          <Trash2 size={16} strokeWidth={1.8} aria-hidden /> Excluir tarefa
        </button>
      </div>
    </aside>
  );
}
