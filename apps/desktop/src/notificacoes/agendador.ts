import type { SessaoFoco, Tarefa } from '@estudos/core';

/**
 * Agendador de notificações locais no app. O plugin de notificação não
 * agenda futuro de forma portável em todas as plataformas, então quem
 * agenda é este módulo: timers até o instante + reconciliação a cada
 * mudança (criar/editar/excluir/concluir/sincronizar) e ao abrir/retomar.
 * Limite conhecido: com o app fechado (fora da bandeja) nada dispara;
 * ao reabrir, itens vencidos há até 30 min disparam uma vez.
 */

/** Antecedência padrão do lembrete (sem campo nas configurações sincronizadas). */
export const ANTECEDENCIA_LEMBRETE_MIN = 15;
/** Aviso de atraso: 15 min após o horário, se não concluída. */
export const ATRASO_AVISO_MIN = 15;
/** Janela para disparar item vencido ao reconciliar (app reaberto). */
const JANELA_VENCIDO_MS = 30 * 60_000;
/** Teto do setTimeout (2^31-1 ms); itens mais longe são rearmados. */
const TETO_TIMER_MS = 2 ** 31 - 1;

export interface NotificacaoLocal {
  /** Id estável por tarefa/fase: reconciliar não duplica. */
  id: string;
  titulo: string;
  corpo: string;
}

export interface AdaptadorNotificacao {
  permissaoConcedida(): Promise<boolean>;
  /** Pede permissão; recusa devolve false e nunca bloqueia o app. */
  pedirPermissao(): Promise<boolean>;
  notificar(notificacao: NotificacaoLocal): Promise<void>;
}

export interface ItemAgendado extends NotificacaoLocal {
  instanteMs: number;
}

export interface OpcoesAgendador {
  adaptador: AdaptadorNotificacao;
  agora?: () => number;
  setTimeoutFn?: (fn: () => void, ms: number) => unknown;
  clearTimeoutFn?: (handle: unknown) => void;
}

export class AgendadorNotificacoes {
  private readonly adaptador: AdaptadorNotificacao;
  private readonly agora: () => number;
  private readonly setTimeoutFn: (fn: () => void, ms: number) => unknown;
  private readonly clearTimeoutFn: (handle: unknown) => void;
  private timers = new Map<string, { handle: unknown; instanteMs: number }>();
  /** Ids já disparados nesta execução: reconciliar não repete. */
  private disparados = new Set<string>();

  constructor(opcoes: OpcoesAgendador) {
    this.adaptador = opcoes.adaptador;
    this.agora = opcoes.agora ?? (() => Date.now());
    this.setTimeoutFn = opcoes.setTimeoutFn
      ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimeoutFn = opcoes.clearTimeoutFn
      ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  }

  /**
   * Reconcilia o conjunto desejado com os timers vivos: agenda novos,
   * cancela obsoletos, rearma os que mudaram de instante e dispara já
   * os vencidos dentro da janela (uma vez por id).
   */
  reconciliar(itens: readonly ItemAgendado[]): void {
    const desejados = new Map(itens.map((item) => [item.id, item]));
    for (const [id, timer] of this.timers) {
      const desejado = desejados.get(id);
      if (!desejado || desejado.instanteMs !== timer.instanteMs) {
        this.clearTimeoutFn(timer.handle);
        this.timers.delete(id);
      }
    }
    const agoraMs = this.agora();
    for (const item of desejados.values()) {
      if (this.disparados.has(item.id) || this.timers.has(item.id)) continue;
      const espera = item.instanteMs - agoraMs;
      if (espera <= 0) {
        if (-espera <= JANELA_VENCIDO_MS) this.disparar(item);
        else this.disparados.add(item.id); // vencido demais: não avisa tarde
        continue;
      }
      const handle = this.setTimeoutFn(
        () => {
          this.timers.delete(item.id);
          // Timer no teto: rearma se ainda falta tempo de verdade.
          if (item.instanteMs - this.agora() > 1_000) {
            this.reconciliar([item]);
            return;
          }
          this.disparar(item);
        },
        Math.min(espera, TETO_TIMER_MS),
      );
      this.timers.set(item.id, { handle, instanteMs: item.instanteMs });
    }
  }

  cancelarTudo(): void {
    for (const timer of this.timers.values()) {
      this.clearTimeoutFn(timer.handle);
    }
    this.timers.clear();
  }

  /**
   * Troca de conta: cancela timers e esquece os já disparados, para
   * nada da conta anterior vazar (nem suprimir aviso igual da próxima).
   */
  limpar(): void {
    this.cancelarTudo();
    this.disparados.clear();
  }

  private disparar(item: ItemAgendado): void {
    this.disparados.add(item.id);
    void this.adaptador.notificar({
      id: item.id,
      titulo: item.titulo,
      corpo: item.corpo,
    }).catch(() => undefined);
  }
}

/**
 * Instante UTC de uma data+horário locais num fuso IANA, sem biblioteca:
 * estima o deslocamento do fuso via Intl e corrige uma vez.
 */
export function instanteLocalMs(
  data: string,
  horario: string,
  fusoHorario: string,
): number {
  const [ano, mes, dia] = data.split('-').map(Number);
  const [hora, minuto] = horario.split(':').map(Number);
  const chuteUtc = Date.UTC(ano, mes - 1, dia, hora, minuto);
  const deslocamento = (instanteMs: number): number => {
    const partes = new Intl.DateTimeFormat('en-US', {
      timeZone: fusoHorario,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(instanteMs));
    const mapa = Object.fromEntries(partes.map((p) => [p.type, Number(p.value)]));
    const comoUtc = Date.UTC(
      mapa.year, mapa.month - 1, mapa.day, mapa.hour, mapa.minute, mapa.second,
    );
    return comoUtc - instanteMs;
  };
  let instante = chuteUtc - deslocamento(chuteUtc);
  instante = chuteUtc - deslocamento(instante);
  return instante;
}

/**
 * Monta os itens desejados a partir do estado atual: lembrete e atraso
 * de tarefas com horário não concluídas + fim da fase de foco/pausa
 * rodando. Ids estáveis incorporam data/horário/início da fase, então
 * editar o horário troca o item (o obsoleto é cancelado).
 */
export function montarItensNotificacao(params: {
  tarefas: readonly Tarefa[];
  sessaoFoco: SessaoFoco | null;
  fusoHorario: string;
  antecedenciaMin?: number;
}): ItemAgendado[] {
  const antecedencia = params.antecedenciaMin ?? ANTECEDENCIA_LEMBRETE_MIN;
  const itens: ItemAgendado[] = [];
  for (const tarefa of params.tarefas) {
    if (tarefa.concluidaEm !== null || tarefa.horario === null) continue;
    const instante = instanteLocalMs(tarefa.data, tarefa.horario, params.fusoHorario);
    const chave = `${tarefa.id}:${tarefa.data}T${tarefa.horario}`;
    itens.push({
      id: `lembrete:${chave}`,
      instanteMs: instante - antecedencia * 60_000,
      titulo: 'Tarefa em breve',
      corpo: `“${tarefa.titulo}” às ${tarefa.horario}.`,
    });
    itens.push({
      id: `atraso:${chave}`,
      instanteMs: instante + ATRASO_AVISO_MIN * 60_000,
      titulo: 'Tarefa atrasada',
      corpo: `“${tarefa.titulo}” era às ${tarefa.horario} e ainda não foi concluída.`,
    });
  }
  const sessao = params.sessaoFoco;
  if (sessao && sessao.status === 'rodando') {
    itens.push({
      id: `foco:${sessao.inicioFaseEm}:${sessao.fase}`,
      instanteMs: Date.parse(sessao.fimPrevistoEm),
      titulo: sessao.fase === 'foco' ? 'Foco concluído' : 'Pausa concluída',
      corpo: sessao.fase === 'foco'
        ? 'Hora da pausa. O tempo foi registrado.'
        : 'Pausa terminada. Confirme o próximo foco quando estiver pronto.',
    });
  }
  return itens;
}
