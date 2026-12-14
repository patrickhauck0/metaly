import { useRef, useState, type FormEvent } from 'react';
import type { Materia, Prioridade, SerieRecorrente, Tarefa } from '@estudos/core';
import { campo, Modal, rotuloCampo } from './comum';

export type DadosSerie = Omit<SerieRecorrente, 'id'>;

const DIAS = [
  { valor: 1, rotulo: 'seg' }, { valor: 2, rotulo: 'ter' }, { valor: 3, rotulo: 'qua' },
  { valor: 4, rotulo: 'qui' }, { valor: 5, rotulo: 'sex' }, { valor: 6, rotulo: 'sáb' },
  { valor: 0, rotulo: 'dom' },
];

/**
 * Criar série recorrente (a partir de uma tarefa ou do botão Recorrente).
 * As ocorrências são materializadas pelo App numa janela de 60 dias;
 * cada uma é uma tarefa independente depois disso.
 */
export function ModalNovaSerie({
  tarefaBase, materias, hoje, aoSalvar, aoFechar, quantidadeSubtarefas = 0,
}: {
  tarefaBase: Tarefa | null;
  materias: Materia[];
  hoje: string;
  aoSalvar: (dados: DadosSerie) => Promise<void>;
  aoFechar: () => void;
  /** Subtarefas da tarefa original (excluídas na conversão, com aviso). */
  quantidadeSubtarefas?: number;
}) {
  const [titulo, setTitulo] = useState(tarefaBase?.titulo ?? '');
  const [materiaId, setMateriaId] = useState(tarefaBase?.materiaId ?? '');
  const [frequencia, setFrequencia] = useState<SerieRecorrente['frequencia']>('semanal');
  const [diasSemana, setDiasSemana] = useState<number[]>([1, 3, 5]);
  const [inicio, setInicio] = useState(tarefaBase?.data ?? hoje);
  const [fim, setFim] = useState('');
  const [horario, setHorario] = useState(tarefaBase?.horario ?? '');
  const [duracao, setDuracao] = useState(
    tarefaBase?.duracaoEstimadaMin ? String(tarefaBase.duracaoEstimadaMin) : '',
  );
  const [prioridade, setPrioridade] = useState<Prioridade>(tarefaBase?.prioridade ?? 'normal');
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const salvandoRef = useRef(false);

  async function salvar(evento: FormEvent) {
    evento.preventDefault();
    if (salvandoRef.current) return; // duplo submit não duplica a série
    if (!titulo.trim()) { setErro('Dê um título para a série.'); return; }
    if (!inicio) { setErro('Escolha a data de início.'); return; }
    if (fim && fim < inicio) { setErro('O término não pode ser antes do início.'); return; }
    if (frequencia === 'dias-semana' && diasSemana.length === 0) {
      setErro('Escolha pelo menos um dia da semana.');
      return;
    }
    if (duracao && (!Number.isInteger(Number(duracao))
      || Number(duracao) <= 0 || Number(duracao) > 1440)) {
      setErro('A duração deve ser um número inteiro de minutos (até 1440).');
      return;
    }
    salvandoRef.current = true;
    setSalvando(true);
    try {
      await aoSalvar({
      frequencia,
      diasSemana: frequencia === 'dias-semana' ? [...diasSemana].sort() : [],
      inicio,
      fim: fim || null,
      modelo: {
        titulo: titulo.trim(),
        materiaId: materiaId || null,
        horario: horario || null,
        duracaoEstimadaMin: duracao ? Number(duracao) : null,
        prioridade,
        notas: tarefaBase?.notas ?? '',
        links: tarefaBase ? [...tarefaBase.links] : [],
      },
      });
      aoFechar();
    } catch {
      setErro('Não foi possível criar a recorrência. Tente de novo.');
    } finally {
      salvandoRef.current = false;
      setSalvando(false);
    }
  }

  return (
    <Modal titulo="Nova tarefa recorrente" aoFechar={aoFechar}>
      <form onSubmit={salvar} className="space-y-4">
        <div>
          <label htmlFor="serie-titulo" className={rotuloCampo}>Título</label>
          <input id="serie-titulo" className={campo} value={titulo} autoFocus
            onChange={(e) => setTitulo(e.target.value)} placeholder="Ex.: Revisar vocabulário" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="serie-materia" className={rotuloCampo}>Matéria</label>
            <select id="serie-materia" className={campo} value={materiaId}
              onChange={(e) => setMateriaId(e.target.value)}>
              <option value="">Sem matéria</option>
              {materias.filter((m) => !m.arquivada).map((m) => (
                <option key={m.id} value={m.id}>{m.nome}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="serie-frequencia" className={rotuloCampo}>Repetição</label>
            <select id="serie-frequencia" className={campo} value={frequencia}
              onChange={(e) => setFrequencia(e.target.value as SerieRecorrente['frequencia'])}>
              <option value="diaria">Todos os dias</option>
              <option value="semanal">Semanal (mesmo dia)</option>
              <option value="dias-semana">Dias específicos</option>
            </select>
          </div>
        </div>
        {frequencia === 'dias-semana' && (
          <div>
            <span className={rotuloCampo}>Dias da semana</span>
            <div className="flex gap-1.5" role="group" aria-label="Dias da semana">
              {DIAS.map((dia) => {
                const ativo = diasSemana.includes(dia.valor);
                return (
                  <button key={dia.valor} type="button" aria-pressed={ativo}
                    onClick={() => setDiasSemana((atual) =>
                      ativo ? atual.filter((d) => d !== dia.valor) : [...atual, dia.valor])}
                    className={`h-9 w-9 rounded-full text-sm font-medium ${
                      ativo ? 'bg-destaque text-sobre-destaque shadow-sm' : 'bg-superficie-2 text-texto-suave hover:bg-hover'}`}>
                    {dia.rotulo}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="serie-inicio" className={rotuloCampo}>Início</label>
            <input id="serie-inicio" type="date" className={campo} value={inicio}
              onChange={(e) => setInicio(e.target.value)} />
          </div>
          <div>
            <label htmlFor="serie-fim" className={rotuloCampo}>Término (opcional)</label>
            <input id="serie-fim" type="date" className={campo} value={fim}
              onChange={(e) => setFim(e.target.value)} />
          </div>
          <div>
            <label htmlFor="serie-horario" className={rotuloCampo}>Horário (opcional)</label>
            <input id="serie-horario" type="time" className={campo} value={horario}
              onChange={(e) => setHorario(e.target.value)} />
          </div>
          <div>
            <label htmlFor="serie-duracao" className={rotuloCampo}>Duração (min)</label>
            <input id="serie-duracao" type="number" min={0} className={campo} value={duracao}
              onChange={(e) => setDuracao(e.target.value)} />
          </div>
        </div>
        <div>
          <label htmlFor="serie-prioridade" className={rotuloCampo}>Prioridade</label>
          <select id="serie-prioridade" className={campo} value={prioridade}
            onChange={(e) => setPrioridade(e.target.value as Prioridade)}>
            <option value="baixa">Baixa</option>
            <option value="normal">Normal</option>
            <option value="alta">Alta</option>
          </select>
        </div>
        <p className="text-xs text-texto-suave">
          As ocorrências dos próximos 60 dias são criadas agora; cada uma pode ser
          concluída, movida ou excluída sem afetar as demais.
        </p>
        {tarefaBase && tarefaBase.origem === 'manual' && (
          <p role="alert" className="rounded-medio bg-aviso-suave px-3.5 py-2.5 text-sm text-aviso">
            Atenção: ao criar a recorrência, a tarefa original
            “{tarefaBase.titulo}”
            {quantidadeSubtarefas > 0
              ? ` e suas ${quantidadeSubtarefas} subtarefa(s) serão excluídas`
              : ' será excluída'}
            {' '}para não duplicar com a primeira ocorrência. Isso não tem desfazer.
          </p>
        )}
        {erro && <p role="alert" className="text-sm font-medium text-perigo">{erro}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={aoFechar}
            className="rounded-pill px-4 py-2 text-sm font-medium text-texto-suave hover:bg-hover">
            Cancelar
          </button>
          <button type="submit" disabled={salvando}
            className="rounded-pill bg-destaque shadow-sm hover:bg-destaque-hover active:scale-[0.98] px-4 py-2 text-sm font-medium text-sobre-destaque disabled:opacity-60">
            {salvando ? 'Criando…' : 'Criar recorrência'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
