import { diaDaSemana, somarDias, type DataLocal, type Prioridade } from '@estudos/core';

/**
 * Parser puro da criação rápida (pt-BR). Sem React, sem rede: recebe o
 * texto, o dia de hoje e as matérias conhecidas, e devolve o título
 * limpo + os campos reconhecidos + os tokens (para os chips editáveis).
 *
 * Reconhece: hoje / amanhã / depois de amanhã, dias da semana (próxima
 * ocorrência estritamente futura), horário `14h`/`14h30`/`14:30`,
 * duração `45min`/`1h30`/`2h`, `#matéria` (prefixo sem acento) e
 * `!alta`/`!baixa`/`!normal`. `1h30` é duração (não 01:30) e `2h` idem;
 * horário com `h` exige hora >= 5 (`14h`), senão é duração. Duração tem
 * teto são (12h): `99h` fica no título. Uso ordinal/verbal não é data:
 * "ter que" e "segunda revisão" ficam no título. Prefixo `#` ambíguo
 * (casa com mais de uma matéria) não casa.
 * Token removido pelo usuário entra em `ignorar` (chave `tipo:trecho`)
 * e volta a fazer parte do título.
 */

export type TipoToken = 'data' | 'horario' | 'duracao' | 'materia' | 'prioridade';

export interface TokenReconhecido {
  tipo: TipoToken;
  /** Trecho original como digitado (para remover do título/chip). */
  trecho: string;
  /** Rótulo do chip, já formatado em pt-BR. */
  rotulo: string;
}

export interface ResultadoParser {
  titulo: string;
  data: DataLocal | null;
  horario: string | null;
  duracaoMin: number | null;
  materiaId: string | null;
  prioridade: Prioridade | null;
  tokens: TokenReconhecido[];
}

export interface OpcoesParser {
  hoje: DataLocal;
  materias: readonly { id: string; nome: string }[];
  /** Chaves `tipo:trecho-normalizado` que o usuário removeu dos chips. */
  ignorar?: ReadonlySet<string>;
}

function normalizar(texto: string): string {
  return texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export function chaveToken(tipo: TipoToken, trecho: string): string {
  return `${tipo}:${normalizar(trecho)}`;
}

const DIAS_SEMANA: Record<string, number> = {
  domingo: 0, dom: 0,
  segunda: 1, 'segunda-feira': 1, seg: 1,
  terca: 2, 'terca-feira': 2, ter: 2,
  quarta: 3, 'quarta-feira': 3, qua: 3,
  quinta: 4, 'quinta-feira': 4, qui: 4,
  sexta: 5, 'sexta-feira': 5, sex: 5,
  sabado: 6, sab: 6,
};

function formatarData(data: DataLocal): string {
  const [, mes, dia] = data.split('-');
  return `${dia}/${mes}`;
}

interface Achado {
  inicio: number;
  fim: number;
  token: TokenReconhecido;
  aplicar: (r: ResultadoParser) => void;
}

export function parsearCriacaoRapida(texto: string, opcoes: OpcoesParser): ResultadoParser {
  const resultado: ResultadoParser = {
    titulo: '', data: null, horario: null, duracaoMin: null,
    materiaId: null, prioridade: null, tokens: [],
  };
  const ignorar = opcoes.ignorar ?? new Set<string>();
  const achados: Achado[] = [];
  const ocupado = (inicio: number, fim: number) =>
    achados.some((a) => inicio < a.fim && fim > a.inicio);
  const registrar = (achado: Achado) => {
    if (ocupado(achado.inicio, achado.fim)) return;
    if (ignorar.has(chaveToken(achado.token.tipo, achado.token.trecho))) return;
    // Primeiro token de cada tipo vence; repetidos ficam no título.
    if (achados.some((a) => a.token.tipo === achado.token.tipo)) return;
    achados.push(achado);
  };

  const varrer = (
    regex: RegExp,
    tratar: (m: RegExpExecArray) => Omit<Achado, 'inicio' | 'fim'> | null,
  ) => {
    regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(texto)) !== null) {
      const parcial = tratar(m);
      if (parcial) registrar({ inicio: m.index, fim: m.index + m[0].length, ...parcial });
      if (m[0].length === 0) regex.lastIndex += 1;
    }
  };

  // Matéria: #nome (prefixo da matéria, sem acento/caixa).
  varrer(/#([\p{L}\p{N}_-]+)/gu, (m) => {
    const busca = normalizar(m[1]);
    if (busca.length < 2) return null;
    const exata = opcoes.materias.find((mat) => normalizar(mat.nome) === busca);
    const candidatas = opcoes.materias.filter(
      (mat) => normalizar(mat.nome).startsWith(busca),
    );
    // Prefixo ambíguo não casa: só nome exato ou prefixo único.
    const materia = exata ?? (candidatas.length === 1 ? candidatas[0] : undefined);
    if (!materia) return null;
    return {
      token: { tipo: 'materia', trecho: m[0], rotulo: materia.nome },
      aplicar: (r) => { r.materiaId = materia.id; },
    };
  });

  // Prioridade: !alta / !baixa / !normal.
  varrer(/!(alta|baixa|normal)\b/gi, (m) => {
    const prioridade = normalizar(m[1]) as Prioridade;
    return {
      token: { tipo: 'prioridade', trecho: m[0], rotulo: `Prioridade ${prioridade}` },
      aplicar: (r) => { r.prioridade = prioridade; },
    };
  });

  // Datas relativas e dias da semana.
  varrer(/\b(depois de amanh[ãa]|amanh[ãa]|hoje)(?![\p{L}])/giu, (m) => {
    const palavra = normalizar(m[1]);
    const dias = palavra === 'hoje' ? 0 : palavra === 'amanha' ? 1 : 2;
    const data = somarDias(opcoes.hoje, dias);
    const rotulo = dias === 0 ? 'Hoje' : dias === 1 ? 'Amanhã' : 'Depois de amanhã';
    return {
      token: { tipo: 'data', trecho: m[0], rotulo: `${rotulo} · ${formatarData(data)}` },
      aplicar: (r) => { r.data = data; },
    };
  });
  varrer(
    /\b(segunda-feira|ter[çc]a-feira|quarta-feira|quinta-feira|sexta-feira|domingo|segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|dom|seg|ter|qua|qui|sex|s[áa]b)(?![\p{L}])/giu,
    (m) => {
      const alvo = DIAS_SEMANA[normalizar(m[1])];
      if (alvo === undefined) return null;
      const depois = normalizar(texto.slice(m.index + m[0].length));
      // "ter que/aula/prova..." é verbo, não terça: a abreviação só é
      // data no fim do texto ou antes de um horário.
      if (normalizar(m[1]) === 'ter'
        && !/^\s*$/.test(depois)
        && !/^\s+(\d{1,2}h|\d{1,2}:\d{2})\b/.test(depois)) return null;
      // "segunda revisão/vez/parte..." é ordinal, não dia da semana.
      if (/^\s+(revisao|vez|parte|etapa|chance|tentativa|opcao|fase|rodada|aula|prova|questao|pagina|versao)\b/.test(depois)) {
        return null;
      }
      const atual = diaDaSemana(opcoes.hoje);
      const delta = ((alvo - atual + 7) % 7) || 7; // próxima ocorrência futura
      const data = somarDias(opcoes.hoje, delta);
      const nome = m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase();
      return {
        token: { tipo: 'data', trecho: m[0], rotulo: `${nome} · ${formatarData(data)}` },
        aplicar: (r) => { r.data = data; },
      };
    },
  );

  // Duração explícita em minutos: 45min / 45 min.
  varrer(/\b(\d{1,3})\s?min\b/gi, (m) => {
    const minutos = Number(m[1]);
    if (minutos <= 0 || minutos > 720) return null;
    return {
      token: { tipo: 'duracao', trecho: m[0], rotulo: `${minutos} min` },
      aplicar: (r) => { r.duracaoMin = minutos; },
    };
  });

  // NhMM / Nh: hora >= 5 é horário (14h, 14h30); menor é duração (1h30, 2h).
  varrer(/\b(\d{1,2})h([0-5]\d)?\b/gi, (m) => {
    const hora = Number(m[1]);
    const minuto = m[2] ? Number(m[2]) : 0;
    if (hora >= 5 && hora <= 23) {
      const horario = `${String(hora).padStart(2, '0')}:${String(minuto).padStart(2, '0')}`;
      return {
        token: { tipo: 'horario', trecho: m[0], rotulo: horario },
        aplicar: (r) => { r.horario = horario; },
      };
    }
    const minutos = hora * 60 + minuto;
    // Teto são de duração (12h): 99h/24h não viram duração absurda.
    if (minutos <= 0 || minutos > 720) return null;
    return {
      token: { tipo: 'duracao', trecho: m[0], rotulo: m[2] ? `${hora}h${m[2]}` : `${hora}h` },
      aplicar: (r) => { r.duracaoMin = minutos; },
    };
  });

  // Horário com dois-pontos: 14:30.
  varrer(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g, (m) => {
    const horario = `${m[1].padStart(2, '0')}:${m[2]}`;
    return {
      token: { tipo: 'horario', trecho: m[0], rotulo: horario },
      aplicar: (r) => { r.horario = horario; },
    };
  });

  achados.sort((a, b) => a.inicio - b.inicio);
  let titulo = '';
  let cursor = 0;
  for (const achado of achados) {
    titulo += texto.slice(cursor, achado.inicio);
    cursor = achado.fim;
    achado.aplicar(resultado);
    resultado.tokens.push(achado.token);
  }
  titulo += texto.slice(cursor);
  resultado.titulo = titulo.replace(/\s+/g, ' ').trim();
  return resultado;
}
