import {
  buscarTarefas, hojeLocal, tarefasConcluidas, type Materia, type Tarefa,
} from '@estudos/core';
import { CheckCircle2, SearchX } from 'lucide-react';
import { EstadoVazio, formatarData, LinhaTarefa, type AcoesLinha } from './comum';

export function Concluidas({
  tarefas, materias, busca, filtroMateriaId, selecionadaId, acoes,
}: {
  tarefas: Tarefa[];
  materias: Materia[];
  busca: string;
  filtroMateriaId: string | null;
  selecionadaId: string | null;
  acoes: AcoesLinha;
}) {
  const agora = new Date().toISOString();
  const fuso = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo';
  const hoje = hojeLocal(agora, fuso);
  const mapaMaterias = new Map(materias.map((m) => [m.id, m]));

  let visiveis = buscarTarefas(tarefas, busca);
  if (filtroMateriaId) visiveis = visiveis.filter((t) => t.materiaId === filtroMateriaId);
  const concluidas = tarefasConcluidas(visiveis);

  const grupos = new Map<string, Tarefa[]>();
  for (const t of concluidas) {
    const dia = hojeLocal(t.concluidaEm as string, fuso);
    grupos.set(dia, [...(grupos.get(dia) ?? []), t]);
  }

  if (concluidas.length === 0) {
    return (
      <div className="mx-auto w-full max-w-[760px] px-6 py-6">
        {busca ? (
          <EstadoVazio icone={<SearchX size={40} strokeWidth={1.8} aria-hidden />}
            titulo="Nada encontrado"
            texto="Nenhuma tarefa concluída encontrada para esta busca." />
        ) : (
          <EstadoVazio icone={<CheckCircle2 size={40} strokeWidth={1.8} aria-hidden />}
            titulo="Nada concluído ainda"
            texto="Quando você concluir tarefas, elas aparecem aqui, agrupadas por dia." />
        )}
      </div>
    );
  }

  return (
    <div className="anim-surgir mx-auto w-full max-w-[760px] px-6 py-6">
      <p className="text-sm text-texto-suave">{concluidas.length} tarefa(s) concluída(s)</p>
      {[...grupos.entries()].map(([dia, lista]) => (
        <section key={dia} className="mt-6" aria-label={`Concluídas em ${formatarData(dia)}`}>
          <h2 className="sticky top-0 z-10 mb-2 flex items-center gap-2 bg-fundo/90 py-1.5 text-[13px] font-semibold uppercase tracking-[0.06em] text-texto-suave backdrop-blur-[2px]">
            {dia === hoje ? 'Hoje' : formatarData(dia)}
            <span className="rounded-pill bg-superficie-2 px-1.5 py-px text-[11px] font-medium tabular-nums">{lista.length}</span>
          </h2>
          <ul className="space-y-0.5">
            {lista.map((t) => (
              <LinhaTarefa key={t.id} tarefa={t}
                materia={t.materiaId ? mapaMaterias.get(t.materiaId) : undefined}
                atrasada={false} selecionada={t.id === selecionadaId}
                hoje={hoje} acoes={acoes} mostrarData />
            ))}
          </ul>
        </section>
      ))}
      <p className="mt-6 text-xs text-texto-suave">
        Para reabrir uma tarefa, toque no círculo marcado dela.
      </p>
    </div>
  );
}
