import {
  avancarFase,
  type SessaoEstudo,
  type SessaoFoco,
} from '@estudos/core';

/**
 * Regras de cliente do Pomodoro sobre o core: reconciliação de fases
 * expiradas (app fechado/bandeja), +5 min e pular pausa. O estado é o
 * singleton `sessao-foco` sincronizado; aqui nada é persistido — quem
 * grava é o App, pelo motor.
 */

export interface ReconciliacaoFoco {
  sessao: SessaoFoco;
  /** Sessões de estudo geradas (id determinístico do core). */
  sessoesEstudo: SessaoEstudo[];
  /** Fases que terminaram nesta reconciliação, em ordem. */
  fasesConcluidas: ('foco' | 'pausa-curta' | 'pausa-longa')[];
}

/**
 * Avança todas as fases já expiradas até um estado estável. Com pausa
 * automática, foco+pausa podem ter expirado com o app fechado: o laço
 * resolve as duas e para em `aguardando` o próximo foco (nunca
 * automático). Sem expiração, devolve a sessão intacta.
 */
export function reconciliarFoco(
  sessao: SessaoFoco,
  agora: string,
): ReconciliacaoFoco {
  let atual = sessao;
  const sessoesEstudo: SessaoEstudo[] = [];
  const fasesConcluidas: ReconciliacaoFoco['fasesConcluidas'] = [];
  // Teto de segurança: cada avanço consome uma fase inteira, então poucas
  // iterações bastam; o teto evita laço infinito com config degenerada.
  for (let i = 0; i < 10; i++) {
    if (
      atual.status !== 'rodando'
      || Date.parse(agora) < Date.parse(atual.fimPrevistoEm)
    ) {
      break;
    }
    fasesConcluidas.push(atual.fase);
    const avanco = avancarFase(atual, agora);
    atual = avanco.sessao;
    if (avanco.sessaoEstudo) sessoesEstudo.push(avanco.sessaoEstudo);
  }
  return { sessao: atual, sessoesEstudo, fasesConcluidas };
}

const CINCO_MIN_MS = 5 * 60_000;

/**
 * +5 minutos na fase atual. A duração da fase na config da sessão cresce
 * junto, para o tempo líquido registrado ao fim do foco incluir os 5 min
 * (o core deriva o líquido de `config.focoMin`).
 */
export function estenderCincoMinutos(sessao: SessaoFoco): SessaoFoco {
  if (sessao.status !== 'rodando' && sessao.status !== 'pausada') return sessao;
  const config = { ...sessao.config };
  if (sessao.fase === 'foco') config.focoMin += 5;
  else if (sessao.fase === 'pausa-curta') config.pausaCurtaMin += 5;
  else config.pausaLongaMin += 5;
  if (sessao.status === 'pausada') {
    return {
      ...sessao,
      config,
      restanteMs: (sessao.restanteMs ?? 0) + CINCO_MIN_MS,
    };
  }
  return {
    ...sessao,
    config,
    fimPrevistoEm: new Date(
      Date.parse(sessao.fimPrevistoEm) + CINCO_MIN_MS,
    ).toISOString(),
  };
}

/**
 * Pular a pausa: vai direto para `aguardando` o próximo foco (que segue
 * exigindo confirmação). Vale rodando, pausada ou aguardando a pausa.
 */
export function pularPausa(sessao: SessaoFoco, agora: string): SessaoFoco {
  if (sessao.fase === 'foco' || sessao.status === 'encerrada') return sessao;
  return {
    ...sessao,
    fase: 'foco',
    status: 'aguardando',
    inicioFaseEm: agora,
    fimPrevistoEm: agora,
    restanteMs: null,
  };
}

/** Duração cheia da fase atual, em ms (para o anel de progresso). */
export function duracaoFaseMs(sessao: SessaoFoco): number {
  const min = sessao.fase === 'foco'
    ? sessao.config.focoMin
    : sessao.fase === 'pausa-curta'
      ? sessao.config.pausaCurtaMin
      : sessao.config.pausaLongaMin;
  return min * 60_000;
}

export function formatarTimer(restanteMs: number): string {
  const totalSeg = Math.max(0, Math.ceil(restanteMs / 1000));
  const min = Math.floor(totalSeg / 60);
  const seg = totalSeg % 60;
  return `${String(min).padStart(2, '0')}:${String(seg).padStart(2, '0')}`;
}

export const ROTULO_FASE: Record<SessaoFoco['fase'], string> = {
  foco: 'Foco',
  'pausa-curta': 'Pausa curta',
  'pausa-longa': 'Pausa longa',
};
