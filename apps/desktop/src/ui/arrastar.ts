import { useEffect, type RefObject } from 'react';
import {
  draggable, dropTargetForElements, monitorForElements,
} from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { attachClosestEdge } from '@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge/attach-closest-edge';
import { extractClosestEdge } from '@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge/extract-closest-edge';

/**
 * Wrapper próprio sobre o pragmatic-drag-and-drop: o resto da UI só
 * conhece tarefa/dia/horário, nunca a biblioteca. Arrastar não grava
 * nada — só o soltar (monitor no App) chama a ação de mover.
 */

export interface DadosAlvoSoltar {
  /** Data planejada de destino. */
  data: string;
  /**
   * Horário de destino: string define, `null` limpa (faixa sem horário),
   * `undefined` preserva o horário atual da tarefa.
   */
  horario?: string | null;
  rotulo: string;
}

const CHAVE_TAREFA = 'metaly-tarefa-id';
const CHAVE_ALVO = 'metaly-alvo';

function tarefaIdDe(dados: Record<string, unknown>): string | null {
  const valor = dados[CHAVE_TAREFA];
  return typeof valor === 'string' ? valor : null;
}

/** Torna o elemento arrastável carregando o id da tarefa. */
export function useArrastavel(
  ref: RefObject<HTMLElement | null>,
  tarefaId: string,
  ativo: boolean,
): void {
  useEffect(() => {
    const elemento = ref.current;
    if (!elemento || !ativo) return;
    return draggable({
      element: elemento,
      getInitialData: () => ({ [CHAVE_TAREFA]: tarefaId }),
      onDragStart: () => elemento.classList.add('opacity-40'),
      onDrop: () => elemento.classList.remove('opacity-40'),
    });
  }, [ref, tarefaId, ativo]);
}

/**
 * Registra o elemento como alvo de soltar. `aoMudarSobre` recebe a borda
 * mais próxima ('top' | 'bottom' | null) para a linha de inserção.
 */
export function useAlvoSoltar(
  ref: RefObject<HTMLElement | null>,
  alvo: DadosAlvoSoltar,
  aoMudarSobre: (borda: 'top' | 'bottom' | null) => void,
): void {
  const { data, horario, rotulo } = alvo;
  useEffect(() => {
    const elemento = ref.current;
    if (!elemento) return;
    return dropTargetForElements({
      element: elemento,
      canDrop: ({ source }) => tarefaIdDe(source.data) !== null,
      getData: ({ input, element }) =>
        attachClosestEdge(
          { [CHAVE_ALVO]: { data, horario, rotulo } satisfies DadosAlvoSoltar },
          { element, input, allowedEdges: ['top', 'bottom'] },
        ),
      onDragEnter: ({ self }) => aoMudarSobre(extractClosestEdge(self.data) as 'top' | 'bottom' | null),
      onDrag: ({ self }) => aoMudarSobre(extractClosestEdge(self.data) as 'top' | 'bottom' | null),
      onDragLeave: () => aoMudarSobre(null),
      onDrop: () => aoMudarSobre(null),
    });
    // aoMudarSobre é setState estável nos chamadores.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, data, horario, rotulo]);
}

/**
 * Monitor global do soltar: entrega (tarefaId, alvo mais interno) uma
 * única vez por arrasto. É aqui — e só aqui — que a UI grava o mover.
 */
export function monitorarSoltar(
  aoSoltar: (tarefaId: string, alvo: DadosAlvoSoltar) => void,
): () => void {
  return monitorForElements({
    canMonitor: ({ source }) => tarefaIdDe(source.data) !== null,
    onDrop: ({ source, location }) => {
      const tarefaId = tarefaIdDe(source.data);
      const destino = location.current.dropTargets[0];
      if (!tarefaId || !destino) return;
      const alvo = destino.data[CHAVE_ALVO] as DadosAlvoSoltar | undefined;
      if (alvo) aoSoltar(tarefaId, alvo);
    },
  });
}
