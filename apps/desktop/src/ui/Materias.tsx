import { useRef, useState, type FormEvent } from 'react';
import { Archive, ArchiveRestore, FolderOpen, Pencil, Plus, Trash2 } from 'lucide-react';
import { REVISAO_PADRAO, type Materia, type PlanoRevisao, type Tarefa } from '@estudos/core';
import { campo, CORES_MATERIA, EstadoVazio, Modal, rotuloCampo } from './comum';

export interface DadosMateria {
  nome: string;
  cor: string;
  planoRevisao: PlanoRevisao | null;
}

export interface AcoesMaterias {
  criar: (dados: DadosMateria) => Promise<void>;
  editar: (materia: Materia, dados: DadosMateria) => Promise<void>;
  arquivar: (materia: Materia) => Promise<void>;
  desarquivar: (materia: Materia) => Promise<void>;
  excluir: (materia: Materia) => Promise<void>;
  abrir: (materia: Materia) => void;
}

function FormularioMateria({
  inicial, aoSalvar, aoFechar,
}: {
  inicial: Materia | null;
  aoSalvar: (dados: DadosMateria) => Promise<void>;
  aoFechar: () => void;
}) {
  const [nome, setNome] = useState(inicial?.nome ?? '');
  const [cor, setCor] = useState(inicial?.cor || CORES_MATERIA[0].valor);
  const [comPlano, setComPlano] = useState(inicial?.planoRevisao != null);
  const [intervalos, setIntervalos] = useState(
    (inicial?.planoRevisao?.intervalosDias ?? REVISAO_PADRAO.intervalosDias).join(', '),
  );
  const [duracao, setDuracao] = useState(
    String(inicial?.planoRevisao?.duracaoMin ?? REVISAO_PADRAO.duracaoMin),
  );
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const salvandoRef = useRef(false);

  async function salvar(evento: FormEvent) {
    evento.preventDefault();
    if (salvandoRef.current) return;
    if (!nome.trim()) { setErro('Dê um nome para a matéria.'); return; }
    let planoRevisao: PlanoRevisao | null = null;
    if (comPlano) {
      const lista = intervalos.split(/[,\s]+/).filter(Boolean).map(Number);
      const dur = Number(duracao);
      if (lista.length === 0 || lista.some((n) => !Number.isInteger(n) || n <= 0)
        || new Set(lista).size !== lista.length) {
        setErro('Intervalos devem ser dias inteiros positivos, sem repetir. Ex.: 1, 7, 15, 30.');
        return;
      }
      if (!Number.isInteger(dur) || dur <= 0) {
        setErro('A duração da revisão deve ser um número inteiro de minutos.');
        return;
      }
      planoRevisao = { intervalosDias: lista, duracaoMin: dur };
    }
    salvandoRef.current = true;
    setSalvando(true);
    try {
      await aoSalvar({ nome: nome.trim(), cor, planoRevisao });
      aoFechar();
    } catch {
      setErro('Não foi possível salvar a matéria. Tente de novo.');
    } finally {
      salvandoRef.current = false;
      setSalvando(false);
    }
  }

  return (
    <form onSubmit={salvar} className="space-y-4">
      <div>
        <label htmlFor="mat-nome" className={rotuloCampo}>Nome</label>
        <input id="mat-nome" className={campo} value={nome} autoFocus
          onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Matemática" />
      </div>
      <div>
        <span className={rotuloCampo}>Cor</span>
        <div className="flex gap-2" role="radiogroup" aria-label="Cor da matéria">
          {CORES_MATERIA.map((c) => (
            <button key={c.valor} type="button" role="radio" aria-checked={cor === c.valor}
              aria-label={c.nome} title={c.nome} onClick={() => setCor(c.valor)}
              className={`h-8 w-8 rounded-full border-2 ${cor === c.valor ? 'border-texto' : 'border-transparent'}`}
              style={{ background: c.valor }} />
          ))}
        </div>
      </div>
      <div className="rounded-grande bg-superficie-2/70 p-3.5">
        <label className="flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={comPlano}
            onChange={(e) => setComPlano(e.target.checked)} />
          Gerar revisões ao concluir tarefas desta matéria
        </label>
        {comPlano && (
          <div className="mt-3 grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="mat-intervalos" className={rotuloCampo}>Intervalos (dias)</label>
              <input id="mat-intervalos" className={campo} value={intervalos}
                onChange={(e) => setIntervalos(e.target.value)} />
            </div>
            <div>
              <label htmlFor="mat-duracao-revisao" className={rotuloCampo}>Duração (min)</label>
              <input id="mat-duracao-revisao" type="number" min={0} className={campo}
                value={duracao} onChange={(e) => setDuracao(e.target.value)} />
            </div>
            <p className="col-span-2 text-xs text-texto-suave">
              Os intervalos contam da conclusão real de cada tarefa.
            </p>
          </div>
        )}
      </div>
      {erro && <p role="alert" className="text-sm font-medium text-perigo">{erro}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={aoFechar}
          className="rounded-pill px-4 py-2 text-sm font-medium text-texto-suave hover:bg-hover">
          Cancelar
        </button>
        <button type="submit" disabled={salvando}
          className="rounded-pill bg-destaque shadow-sm hover:bg-destaque-hover active:scale-[0.98] px-4 py-2 text-sm font-medium text-sobre-destaque disabled:opacity-60">
          {salvando ? 'Salvando…' : inicial ? 'Salvar matéria' : 'Criar matéria'}
        </button>
      </div>
    </form>
  );
}

export function Materias({
  materias, tarefas, acoes, criarAberto, aoFecharCriar,
}: {
  materias: Materia[];
  tarefas: Tarefa[];
  acoes: AcoesMaterias;
  criarAberto: boolean;
  aoFecharCriar: () => void;
}) {
  const [editando, setEditando] = useState<Materia | null>(null);
  const [excluindo, setExcluindo] = useState<Materia | null>(null);
  const [criandoLocal, setCriandoLocal] = useState(false);
  const excluindoRef = useRef(false);
  const criando = criarAberto || criandoLocal;
  const fecharCriar = () => { setCriandoLocal(false); aoFecharCriar(); };

  const pendentes = (id: string) =>
    tarefas.filter((t) => t.materiaId === id && t.concluidaEm === null);

  const cartao = (m: Materia) => (
    <li key={m.id}
      className={`group rounded-grande bg-superficie p-4 shadow-sm hover:-translate-y-0.5 hover:shadow-md focus-within:shadow-md ${m.arquivada ? 'opacity-70' : ''}`}>
      <div className="flex items-center gap-2.5">
        <span aria-hidden className="h-3.5 w-3.5 shrink-0 rounded-full"
          style={{ background: m.cor || 'var(--accent)' }} />
        <button type="button" onClick={() => acoes.abrir(m)}
          className="min-w-0 flex-1 truncate text-left text-sm font-semibold hover:underline">
          {m.nome}
        </button>
        {m.arquivada && (
          <span className="rounded-pill bg-superficie-2 px-2 py-0.5 text-[11px] font-medium text-texto-suave">
            Arquivada
          </span>
        )}
      </div>
      <p className="mt-2 text-xs text-texto-suave">
        {pendentes(m.id).length} tarefa(s) pendente(s)
        {m.planoRevisao
          ? ` · revisões em ${m.planoRevisao.intervalosDias.join('/')} dias (${m.planoRevisao.duracaoMin} min)`
          : ' · sem plano de revisão'}
      </p>
      {pendentes(m.id).length > 0 && (
        <ul className="mt-2 space-y-1">
          {pendentes(m.id).slice(0, 3).map((t) => (
            <li key={t.id} className="truncate text-xs text-texto-suave">• {t.titulo}</li>
          ))}
          {pendentes(m.id).length > 3 && (
            <li className="text-xs text-texto-suave">e mais {pendentes(m.id).length - 3}…</li>
          )}
        </ul>
      )}
      <div className="mt-3 flex flex-wrap gap-1 opacity-0 focus-within:opacity-100 group-hover:opacity-100">
        <button type="button" onClick={() => setEditando(m)}
          className="inline-flex items-center gap-1 rounded-pill px-2.5 py-1 text-sm text-texto-suave hover:bg-hover">
          <Pencil size={14} strokeWidth={1.8} aria-hidden /> Editar
        </button>
        <button type="button"
          onClick={() => void (m.arquivada ? acoes.desarquivar(m) : acoes.arquivar(m))}
          className="inline-flex items-center gap-1 rounded-pill px-2.5 py-1 text-sm text-texto-suave hover:bg-hover">
          {m.arquivada
            ? <><ArchiveRestore size={14} strokeWidth={1.8} aria-hidden /> Desarquivar</>
            : <><Archive size={14} strokeWidth={1.8} aria-hidden /> Arquivar</>}
        </button>
        <button type="button" onClick={() => setExcluindo(m)}
          className="inline-flex items-center gap-1 rounded-pill px-2.5 py-1 text-sm text-perigo hover:bg-perigo-suave">
          <Trash2 size={14} strokeWidth={1.8} aria-hidden /> Excluir
        </button>
      </div>
    </li>
  );

  const ativas = materias.filter((m) => !m.arquivada);
  const arquivadas = materias.filter((m) => m.arquivada);

  return (
    <div className="anim-surgir mx-auto w-full max-w-4xl px-6 py-6">
      <div className="mb-4 flex items-center justify-between">
        <p className="text-sm text-texto-suave">{ativas.length} matéria(s) ativa(s)</p>
        <button type="button" onClick={() => setCriandoLocal(true)}
          className="inline-flex items-center gap-1 rounded-pill bg-destaque shadow-sm hover:bg-destaque-hover active:scale-[0.98] px-3 py-2 text-sm font-medium text-sobre-destaque">
          <Plus size={15} strokeWidth={1.8} aria-hidden /> Nova matéria
        </button>
      </div>

      {materias.length === 0 ? (
        <EstadoVazio icone={<FolderOpen size={40} strokeWidth={1.8} aria-hidden />}
          titulo="Nenhuma matéria ainda"
          texto="Crie a primeira para organizar seus estudos por cor e plano de revisão."
          acao={(
            <button type="button" onClick={() => setCriandoLocal(true)}
              className="inline-flex items-center gap-1.5 rounded-pill bg-destaque px-5 py-2.5 text-sm font-semibold text-sobre-destaque shadow-sm hover:bg-destaque-hover hover:shadow-md active:scale-[0.98]">
              <Plus size={16} strokeWidth={1.8} aria-hidden /> Nova matéria
            </button>
          )} />
      ) : (
        <>
          <ul className="grid gap-3 sm:grid-cols-2">{ativas.map(cartao)}</ul>
          {arquivadas.length > 0 && (
            <>
              <h2 className="mb-2 mt-8 text-[13px] font-semibold uppercase tracking-[0.06em] text-texto-suave">
                Arquivadas ({arquivadas.length})
              </h2>
              <ul className="grid gap-3 sm:grid-cols-2">{arquivadas.map(cartao)}</ul>
            </>
          )}
        </>
      )}

      {criando && (
        <Modal titulo="Nova matéria" aoFechar={fecharCriar}>
          <FormularioMateria inicial={null} aoSalvar={acoes.criar} aoFechar={fecharCriar} />
        </Modal>
      )}
      {editando && (
        <Modal titulo={`Editar ${editando.nome}`} aoFechar={() => setEditando(null)}>
          <FormularioMateria inicial={editando}
            aoSalvar={(dados) => acoes.editar(editando, dados)}
            aoFechar={() => setEditando(null)} />
        </Modal>
      )}
      {excluindo && (
        <Modal titulo={`Excluir ${excluindo.nome}?`} aoFechar={() => setExcluindo(null)}>
          <p className="text-sm text-texto-suave">
            As tarefas desta matéria <strong>não são apagadas</strong>: elas ficam
            sem matéria. Esta ação não tem desfazer.
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" onClick={() => setExcluindo(null)}
              className="rounded-pill px-4 py-2 text-sm font-medium text-texto-suave hover:bg-hover">
              Cancelar
            </button>
            <button type="button"
              onClick={() => {
                if (excluindoRef.current) return;
                excluindoRef.current = true;
                const m = excluindo;
                setExcluindo(null);
                void acoes.excluir(m).finally(() => { excluindoRef.current = false; });
              }}
              className="rounded-pill bg-perigo px-4 py-2 text-sm font-medium text-sobre-perigo">
              Excluir matéria
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
