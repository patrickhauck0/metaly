import { useMemo, useRef, useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import {
  capacidadeDoDiaMin, cargaDoDiaMin, duracaoConsideradaMin, previaRedistribuicao,
  type Alocacao, type Disponibilidade, type Tarefa,
} from '@estudos/core';
import { formatarData, formatarDuracao, Modal } from './comum';

/**
 * Redistribuição semi-automática (ADR 0003): a prévia é só cálculo do
 * core — nada é movido sem o estudante ver, desmarcar o que quiser e
 * aplicar. Desfazer = gravar as datas anteriores de novo, como novas
 * operações de sync (o histórico de ops não é apagado nem reescrito).
 */

export function montarPrevia(
  atrasadas: readonly Tarefa[],
  hoje: string,
  disponibilidade: Disponibilidade,
  tarefasExistentes: readonly Tarefa[],
  desmarcadas: ReadonlySet<string>,
) {
  return previaRedistribuicao({
    atrasadas: atrasadas.filter((t) => !desmarcadas.has(t.id)),
    hoje,
    disponibilidade,
    tarefasExistentes,
  });
}

/** Alocações inversas para o desfazer (restaurar a data anterior). */
export function alocacoesDeDesfazer(alocacoes: readonly Alocacao[]): Alocacao[] {
  return alocacoes.map((a) => ({ tarefaId: a.tarefaId, de: a.para, para: a.de }));
}

export function ModalRedistribuir({
  atrasadas, tarefas, hoje, disponibilidade, aoAplicar, aoFechar,
}: {
  atrasadas: Tarefa[];
  tarefas: Tarefa[];
  hoje: string;
  disponibilidade: Disponibilidade;
  aoAplicar: (alocacoes: Alocacao[]) => Promise<void>;
  aoFechar: () => void;
}) {
  const [desmarcadas, setDesmarcadas] = useState<ReadonlySet<string>>(new Set());
  const [aplicando, setAplicando] = useState(false);
  const aplicandoRef = useRef(false);
  const porId = useMemo(() => new Map(tarefas.map((t) => [t.id, t])), [tarefas]);
  const previa = useMemo(
    () => montarPrevia(atrasadas, hoje, disponibilidade, tarefas, desmarcadas),
    [atrasadas, hoje, disponibilidade, tarefas, desmarcadas],
  );

  const diasDestino = useMemo(() => {
    const mapa = new Map<string, Alocacao[]>();
    for (const a of previa.alocacoes) mapa.set(a.para, [...(mapa.get(a.para) ?? []), a]);
    return [...mapa.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [previa]);

  function alternar(id: string) {
    setDesmarcadas((atual) => {
      const novo = new Set(atual);
      if (novo.has(id)) novo.delete(id); else novo.add(id);
      return novo;
    });
  }

  async function aplicar() {
    if (aplicandoRef.current) return;
    aplicandoRef.current = true;
    setAplicando(true);
    try {
      await aoAplicar(previa.alocacoes);
      aoFechar();
    } finally {
      aplicandoRef.current = false;
      setAplicando(false);
    }
  }

  const linhaTarefa = (t: Tarefa, extra: React.ReactNode) => (
    <li key={t.id} className="flex items-center gap-2.5 rounded-medio bg-superficie-2/70 px-3.5 py-2.5 hover:bg-superficie-2">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{t.titulo}</span>
        <span className="text-xs text-texto-suave">
          {formatarDuracao(duracaoConsideradaMin(t))}
          {t.duracaoEstimadaMin === null ? ' (sem estimativa, padrão de 30 min)' : ''}
          {t.prioridade === 'alta' ? ' · prioridade alta' : ''}
          {t.prazo ? ` · prazo ${formatarData(t.prazo)}` : ''}
        </span>
      </span>
      {extra}
    </li>
  );

  return (
    <Modal titulo="Redistribuir tarefas atrasadas" aoFechar={aoFechar} largura={720}>
      <p className="text-sm text-texto-suave">
        Prévia calculada pela sua disponibilidade e limite diário, respeitando
        prazo e prioridade. <strong>Nada é movido agora</strong> — confira,
        desmarque o que não quiser mover e só então aplique.
      </p>

      {previa.alocacoes.length === 0 && previa.naoCouberam.length === 0 && (
        <p className="mt-4 text-sm text-texto-suave">
          Nenhuma tarefa selecionada para redistribuir.
        </p>
      )}

      {diasDestino.map(([dia, alocacoes]) => {
        const antes = cargaDoDiaMin(
          tarefas.filter((t) => !atrasadas.some((a) => a.id === t.id)), dia,
        );
        const depois = antes + alocacoes.reduce(
          (soma, a) => soma + duracaoConsideradaMin(porId.get(a.tarefaId) as Tarefa), 0,
        );
        const capacidade = capacidadeDoDiaMin(dia, disponibilidade);
        return (
          <section key={dia} className="mt-5" aria-label={`Destino ${formatarData(dia)}`}>
            <h3 className="text-sm font-semibold">
              {dia === hoje ? 'Hoje' : formatarData(dia)}{' '}
              <span className="font-normal text-texto-suave">
                · carga {formatarDuracao(antes)} → {formatarDuracao(depois)} de {formatarDuracao(capacidade)}
              </span>
            </h3>
            <ul className="mt-2 space-y-1.5">
              {alocacoes.map((a) => {
                const t = porId.get(a.tarefaId) as Tarefa;
                return linhaTarefa(t, (
                  <label className="flex shrink-0 items-center gap-1.5 text-xs font-medium">
                    <input type="checkbox" checked={!desmarcadas.has(t.id)}
                      aria-label={`Mover ${t.titulo} para ${formatarData(a.para)}`}
                      onChange={() => alternar(t.id)} />
                    {formatarData(a.de)} → {formatarData(a.para)}
                  </label>
                ));
              })}
            </ul>
          </section>
        );
      })}

      {desmarcadas.size > 0 && (
        <section className="mt-5" aria-label="Desmarcadas">
          <h3 className="text-sm font-semibold text-texto-suave">
            Desmarcadas — continuam atrasadas ({desmarcadas.size})
          </h3>
          <ul className="mt-2 space-y-1.5">
            {atrasadas.filter((t) => desmarcadas.has(t.id)).map((t) =>
              linhaTarefa(t, (
                <label className="flex shrink-0 items-center gap-1.5 text-xs font-medium">
                  <input type="checkbox" checked={false}
                    aria-label={`Voltar a mover ${t.titulo}`}
                    onChange={() => alternar(t.id)} />
                  mover
                </label>
              )))}
          </ul>
        </section>
      )}

      {previa.naoCouberam.length > 0 && (
        <section className="mt-5" aria-label="Não couberam">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-aviso">
            <TriangleAlert size={15} strokeWidth={1.8} aria-hidden />
            Não couberam nos próximos 7 dias ({previa.naoCouberam.length})
          </h3>
          <p className="mt-1 text-xs text-texto-suave">
            Elas continuam atrasadas, sem forçar acima da sua capacidade.
          </p>
          <ul className="mt-2 space-y-1.5">
            {previa.naoCouberam.map((id) => {
              const t = porId.get(id) as Tarefa;
              return linhaTarefa(t, (
                <span className="shrink-0 text-xs text-texto-suave">
                  desde {formatarData(t.data)}
                </span>
              ));
            })}
          </ul>
        </section>
      )}

      <div className="mt-6 flex justify-end gap-2">
        <button type="button" onClick={aoFechar}
          className="rounded-pill px-4 py-2 text-sm font-medium text-texto-suave hover:bg-hover">
          Cancelar
        </button>
        <button type="button" disabled={previa.alocacoes.length === 0 || aplicando}
          onClick={() => void aplicar()}
          className="rounded-pill bg-destaque shadow-sm hover:bg-destaque-hover active:scale-[0.98] px-4 py-2 text-sm font-medium text-sobre-destaque disabled:opacity-50">
          Aplicar redistribuição ({previa.alocacoes.length})
        </button>
      </div>
    </Modal>
  );
}
