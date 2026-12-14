import { DomainError } from './errors';
import type { DataLocal, HorarioLocal, InstanteISO } from './types';

/**
 * Helpers puros de data/hora local e fuso, sem biblioteca externa.
 * Datas locais são manipuladas como calendário (UTC interno só como
 * aritmética), nunca como instante: somar dias não sofre com fuso nem
 * horário de verão. Fuso só entra ao interpretar "hoje" e ao converter
 * data+horário local para instante UTC.
 */

const RE_DATA = /^(\d{4})-(\d{2})-(\d{2})$/;
const RE_HORARIO = /^(\d{2}):(\d{2})$/;
const MS_DIA = 86_400_000;

interface PartesData {
  ano: number;
  mes: number;
  dia: number;
}

function partesData(data: DataLocal): PartesData | null {
  const m = RE_DATA.exec(data);
  if (!m) return null;
  const ano = Number(m[1]);
  const mes = Number(m[2]);
  const dia = Number(m[3]);
  // Rejeita datas inexistentes (ex.: 2026-02-30) por ida e volta em UTC.
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  if (d.getUTCFullYear() !== ano || d.getUTCMonth() !== mes - 1 || d.getUTCDate() !== dia) {
    return null;
  }
  return { ano, mes, dia };
}

function exigirData(data: DataLocal): PartesData {
  const p = partesData(data);
  if (!p) throw new DomainError('data-invalida', `Data local inválida: ${data}`);
  return p;
}

function formatarData(ano: number, mes: number, dia: number): DataLocal {
  const mm = String(mes).padStart(2, '0');
  const dd = String(dia).padStart(2, '0');
  return `${ano}-${mm}-${dd}`;
}

/** `true` se o valor é uma DataLocal real no formato `YYYY-MM-DD`. */
export function ehDataLocalValida(data: string): data is DataLocal {
  return partesData(data) !== null;
}

/** `true` se o valor é um HorarioLocal real no formato `HH:mm` (00:00–23:59). */
export function ehHorarioLocalValido(horario: string): horario is HorarioLocal {
  const m = RE_HORARIO.exec(horario);
  if (!m) return false;
  return Number(m[1]) <= 23 && Number(m[2]) <= 59;
}

function exigirHorario(horario: HorarioLocal): { hora: number; minuto: number } {
  const m = RE_HORARIO.exec(horario);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) {
    throw new DomainError('horario-invalido', `Horário local inválido: ${horario}`);
  }
  return { hora: Number(m[1]), minuto: Number(m[2]) };
}

/** Soma `dias` (pode ser negativo) a uma DataLocal, cruzando mês/ano. */
export function somarDias(data: DataLocal, dias: number): DataLocal {
  const p = exigirData(data);
  if (!Number.isInteger(dias)) {
    throw new DomainError('intervalo-invalido', `Dias deve ser inteiro: ${dias}`);
  }
  const d = new Date(Date.UTC(p.ano, p.mes - 1, p.dia) + dias * MS_DIA);
  return formatarData(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

/** Dia da semana de uma DataLocal: 0 = domingo … 6 = sábado. */
export function diaDaSemana(data: DataLocal): number {
  const p = exigirData(data);
  return new Date(Date.UTC(p.ano, p.mes - 1, p.dia)).getUTCDay();
}

/** Diferença em dias de `de` até `ate` (positiva se `ate` é depois). */
export function diferencaEmDias(de: DataLocal, ate: DataLocal): number {
  const a = exigirData(de);
  const b = exigirData(ate);
  const msA = Date.UTC(a.ano, a.mes - 1, a.dia);
  const msB = Date.UTC(b.ano, b.mes - 1, b.dia);
  return Math.round((msB - msA) / MS_DIA);
}

interface PartesInstante extends PartesData {
  hora: number;
  minuto: number;
  segundo: number;
}

function partesNoFuso(instante: Date, fusoHorario: string): PartesInstante {
  let partes: Intl.DateTimeFormatPart[];
  try {
    partes = new Intl.DateTimeFormat('en-US', {
      timeZone: fusoHorario,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(instante);
  } catch {
    throw new DomainError('fuso-invalido', `Fuso horário inválido: ${fusoHorario}`);
  }
  const valor = (tipo: string) => Number(partes.find((p) => p.type === tipo)?.value);
  return {
    ano: valor('year'),
    mes: valor('month'),
    dia: valor('day'),
    hora: valor('hour') % 24,
    minuto: valor('minute'),
    segundo: valor('second'),
  };
}

function exigirInstante(instante: InstanteISO): Date {
  const d = new Date(instante);
  if (Number.isNaN(d.getTime())) {
    throw new DomainError('instante-invalido', `Instante inválido: ${instante}`);
  }
  return d;
}

/** Data local de "hoje" para um instante, no fuso do estudante. */
export function hojeLocal(instante: InstanteISO, fusoHorario: string): DataLocal {
  const p = partesNoFuso(exigirInstante(instante), fusoHorario);
  return formatarData(p.ano, p.mes, p.dia);
}

/**
 * Converte DataLocal + HorarioLocal no fuso do estudante para o instante
 * UTC correspondente. Horário inexistente num salto de horário de verão
 * resolve para o instante mais próximo que o algoritmo encontra; o
 * núcleo não trata esse caso como erro.
 */
export function converterParaInstante(
  data: DataLocal,
  horario: HorarioLocal,
  fusoHorario: string,
): InstanteISO {
  const p = exigirData(data);
  const h = exigirHorario(horario);
  const alvo = Date.UTC(p.ano, p.mes - 1, p.dia, h.hora, h.minuto);
  let palpite = alvo;
  for (let i = 0; i < 3; i++) {
    const noFuso = partesNoFuso(new Date(palpite), fusoHorario);
    const parede = Date.UTC(
      noFuso.ano,
      noFuso.mes - 1,
      noFuso.dia,
      noFuso.hora,
      noFuso.minuto,
      noFuso.segundo,
    );
    const diff = alvo - parede;
    if (diff === 0) break;
    palpite += diff;
  }
  return new Date(palpite).toISOString();
}
