import { diaDaSemana, somarDias, type Tarefa } from '@estudos/core';

/**
 * Lógica pura da grade do Calendário (sem React/DOM): posicionamento,
 * sobreposição em colunas, snap de 15min, minutos<->pixel e grade do mês.
 * Separada da UI para ser testável e reaproveitável.
 */

export const MINUTOS_DIA = 24 * 60;
export const SNAP_MIN = 15;
export const DURACAO_VISUAL_PADRAO_MIN = 30;
/** Altura de uma hora na grade (48px => dia inteiro = 1152px). */
export const PX_POR_HORA = 48;
export const PX_POR_MINUTO = PX_POR_HORA / 60;
export const ALTURA_GRADE_PX = MINUTOS_DIA * PX_POR_MINUTO;

export function minutosDeHorario(horario: string): number {
  const [h, m] = horario.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function horarioDeMinutos(minutos: number): string {
  const limitado = Math.max(0, Math.min(MINUTOS_DIA - SNAP_MIN, Math.round(minutos)));
  const h = Math.floor(limitado / 60);
  const m = limitado % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Arredonda para o múltiplo de 15min mais próximo, dentro do dia. */
export function snapMinutos(minutos: number): number {
  const snap = Math.round(minutos / SNAP_MIN) * SNAP_MIN;
  return Math.max(0, Math.min(MINUTOS_DIA - SNAP_MIN, snap));
}

export function minutosParaPx(minutos: number): number {
  return minutos * PX_POR_MINUTO;
}

export function pxParaMinutos(px: number): number {
  return px / PX_POR_MINUTO;
}

/** Duração visual do bloco: estimativa ou 30min; nunca passa da meia-noite. */
export function duracaoVisualMin(tarefa: Pick<Tarefa, 'horario' | 'duracaoEstimadaMin'>): number {
  const inicio = tarefa.horario ? minutosDeHorario(tarefa.horario) : 0;
  const duracao = tarefa.duracaoEstimadaMin ?? DURACAO_VISUAL_PADRAO_MIN;
  return Math.max(SNAP_MIN, Math.min(duracao, MINUTOS_DIA - inicio));
}

export interface BlocoPosicionado {
  tarefa: Tarefa;
  inicioMin: number;
  fimMin: number;
  /** Coluna dentro do grupo de sobrepostos (0-based) e total de colunas. */
  coluna: number;
  colunas: number;
}

/**
 * Posiciona tarefas com horário de um dia dividindo a largura entre as
 * que se sobrepõem no tempo (algoritmo clássico de colunas de calendário:
 * agrupa por transitividade de sobreposição e atribui a primeira coluna
 * livre dentro do grupo).
 */
export function posicionarBlocos(tarefas: Tarefa[]): BlocoPosicionado[] {
  const comHorario = tarefas
    .filter((t) => t.horario !== null)
    .map((t) => {
      const inicioMin = minutosDeHorario(t.horario as string);
      return { tarefa: t, inicioMin, fimMin: inicioMin + duracaoVisualMin(t) };
    })
    .sort((a, b) => a.inicioMin - b.inicioMin || b.fimMin - a.fimMin
      || a.tarefa.titulo.localeCompare(b.tarefa.titulo, 'pt-BR'));

  const resultado: BlocoPosicionado[] = [];
  let grupo: typeof comHorario = [];
  let fimGrupo = -1;

  const fecharGrupo = () => {
    if (grupo.length === 0) return;
    const fimPorColuna: number[] = [];
    const atribuidos = grupo.map((bloco) => {
      let coluna = fimPorColuna.findIndex((fim) => fim <= bloco.inicioMin);
      if (coluna === -1) {
        coluna = fimPorColuna.length;
        fimPorColuna.push(bloco.fimMin);
      } else {
        fimPorColuna[coluna] = bloco.fimMin;
      }
      return { ...bloco, coluna };
    });
    const colunas = fimPorColuna.length;
    for (const b of atribuidos) resultado.push({ ...b, colunas });
    grupo = [];
    fimGrupo = -1;
  };

  for (const bloco of comHorario) {
    if (grupo.length > 0 && bloco.inicioMin >= fimGrupo) fecharGrupo();
    grupo.push(bloco);
    fimGrupo = Math.max(fimGrupo, bloco.fimMin);
  }
  fecharGrupo();
  return resultado;
}

/** Segunda-feira da semana que contém a data. */
export function segundaDaSemana(data: string): string {
  return somarDias(data, -((diaDaSemana(data) + 6) % 7));
}

export function diasDaSemana(data: string): string[] {
  const segunda = segundaDaSemana(data);
  return Array.from({ length: 7 }, (_, i) => somarDias(segunda, i));
}

export interface CelulaMes {
  data: string;
  /** Dia do mês exibido (false = vizinho do mês anterior/seguinte). */
  doMes: boolean;
}

/** Grade do mês: 6 semanas seg–dom cobrindo o mês da data de referência. */
export function gradeDoMes(referencia: string): CelulaMes[] {
  const [ano, mes] = referencia.split('-').map(Number);
  const primeiro = `${ano}-${String(mes).padStart(2, '0')}-01`;
  const inicio = segundaDaSemana(primeiro);
  return Array.from({ length: 42 }, (_, i) => {
    const data = somarDias(inicio, i);
    return { data, doMes: Number(data.split('-')[1]) === mes };
  });
}

/** Soma meses a uma data (dia limitado ao último dia do mês destino). */
export function somarMeses(data: string, meses: number): string {
  const [ano, mes, dia] = data.split('-').map(Number);
  const total = (ano * 12 + (mes - 1)) + meses;
  const novoAno = Math.floor(total / 12);
  const novoMes = (total % 12) + 1;
  const ultimoDia = new Date(Date.UTC(novoAno, novoMes, 0)).getUTCDate();
  const novoDia = Math.min(dia, ultimoDia);
  return `${novoAno}-${String(novoMes).padStart(2, '0')}-${String(novoDia).padStart(2, '0')}`;
}

export type VistaCalendario = 'dia' | 'semana' | 'mes' | 'agenda';

/** Data de referência ao navegar anterior/próximo conforme a vista. */
export function navegarCalendario(
  vista: VistaCalendario, referencia: string, direcao: 1 | -1,
): string {
  switch (vista) {
    case 'dia': return somarDias(referencia, direcao);
    case 'semana': return somarDias(referencia, direcao * 7);
    case 'mes': return somarMeses(referencia, direcao);
    case 'agenda': return somarDias(referencia, direcao * 7);
  }
}

const MESES = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
];
export const NOMES_DIA_CURTO = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
export const NOMES_DIA = [
  'domingo', 'segunda-feira', 'terça-feira', 'quarta-feira',
  'quinta-feira', 'sexta-feira', 'sábado',
];

export function tituloPeriodo(vista: VistaCalendario, referencia: string): string {
  const [ano, mes, dia] = referencia.split('-').map(Number);
  if (vista === 'mes') return `${MESES[mes - 1]} de ${ano}`;
  if (vista === 'dia') {
    return `${NOMES_DIA[diaDaSemana(referencia)]}, ${dia} de ${MESES[mes - 1]} de ${ano}`;
  }
  const dias = diasDaSemana(referencia);
  const [anoIni, mesIni, diaIni] = dias[0].split('-').map(Number);
  const [anoFim, mesFim, diaFim] = dias[6].split('-').map(Number);
  if (mesIni === mesFim) return `${diaIni} a ${diaFim} de ${MESES[mesIni - 1]} de ${anoIni}`;
  return `${diaIni} de ${MESES[mesIni - 1]} a ${diaFim} de ${MESES[mesFim - 1]} de ${anoFim}`;
}
