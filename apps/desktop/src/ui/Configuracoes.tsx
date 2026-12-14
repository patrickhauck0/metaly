import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  DISPONIBILIDADE_PADRAO, POMODORO_PADRAO, REVISAO_PADRAO,
  type Configuracoes as ConfiguracoesTipo,
} from '@estudos/core';
import { campo, Modal, rotuloCampo } from './comum';
import {
  normalizarHex, registrarCorRecente,
  type PreferenciasUi, type PreferenciaTema,
} from './tema';

/** Configurações padrão do core para conta nova / onboarding pulado. */
export function configuracoesPadrao(fusoHorario: string): ConfiguracoesTipo {
  return {
    fusoHorario,
    disponibilidade: {
      janelas: DISPONIBILIDADE_PADRAO.janelas.map((j) => ({ ...j })),
      limiteDiarioMin: DISPONIBILIDADE_PADRAO.limiteDiarioMin,
    },
    pomodoro: { ...POMODORO_PADRAO },
    revisaoPadrao: null,
    tema: 'claro',
    presetCor: 'musgo',
  };
}

const DIAS = [
  { valor: 1, rotulo: 'Segunda' }, { valor: 2, rotulo: 'Terça' },
  { valor: 3, rotulo: 'Quarta' }, { valor: 4, rotulo: 'Quinta' },
  { valor: 5, rotulo: 'Sexta' }, { valor: 6, rotulo: 'Sábado' },
  { valor: 0, rotulo: 'Domingo' },
];

interface JanelaDia { ativa: boolean; inicio: string; fim: string }

function janelasPorDia(config: ConfiguracoesTipo): Record<number, JanelaDia> {
  const mapa: Record<number, JanelaDia> = {};
  for (const dia of DIAS) {
    const janela = config.disponibilidade.janelas.find((j) => j.diaSemana === dia.valor);
    mapa[dia.valor] = janela
      ? { ativa: true, inicio: janela.inicio, fim: janela.fim }
      : { ativa: false, inicio: '08:00', fim: '22:00' };
  }
  return mapa;
}

function EditorDisponibilidade({
  janelas, aoMudar,
}: {
  janelas: Record<number, JanelaDia>;
  aoMudar: (janelas: Record<number, JanelaDia>) => void;
}) {
  return (
    <div className="space-y-1.5">
      {DIAS.map((dia) => {
        const janela = janelas[dia.valor];
        const atualizar = (patch: Partial<JanelaDia>) =>
          aoMudar({ ...janelas, [dia.valor]: { ...janela, ...patch } });
        return (
          <div key={dia.valor} className="flex items-center gap-2">
            <label className="flex w-28 items-center gap-2 text-sm">
              <input type="checkbox" checked={janela.ativa}
                aria-label={`Estudar na ${dia.rotulo}`}
                onChange={(e) => atualizar({ ativa: e.target.checked })} />
              {dia.rotulo}
            </label>
            <input type="time" value={janela.inicio} disabled={!janela.ativa}
              aria-label={`Início na ${dia.rotulo}`}
              onChange={(e) => atualizar({ inicio: e.target.value })}
              className="rounded-nav border border-transparent bg-superficie-2 px-2.5 py-1.5 text-sm focus:border-destaque focus:bg-superficie focus:outline-none disabled:opacity-40" />
            <span className="text-xs text-texto-suave">até</span>
            <input type="time" value={janela.fim} disabled={!janela.ativa}
              aria-label={`Fim na ${dia.rotulo}`}
              onChange={(e) => atualizar({ fim: e.target.value })}
              className="rounded-nav border border-transparent bg-superficie-2 px-2.5 py-1.5 text-sm focus:border-destaque focus:bg-superficie focus:outline-none disabled:opacity-40" />
          </div>
        );
      })}
    </div>
  );
}

function montarDisponibilidade(
  janelas: Record<number, JanelaDia>,
  limiteDiarioMin: number,
  original: ConfiguracoesTipo,
): ConfiguracoesTipo['disponibilidade'] {
  // Janelas extras além da primeira de cada dia (vindas de outro
  // aparelho) são preservadas; a UI edita a primeira de cada dia.
  const vistas = new Set<number>();
  const extras = original.disponibilidade.janelas.filter((j) => {
    if (vistas.has(j.diaSemana)) return true;
    vistas.add(j.diaSemana);
    return false;
  });
  return {
    janelas: [
      ...DIAS.filter((d) => janelas[d.valor].ativa).map((d) => ({
        diaSemana: d.valor,
        inicio: janelas[d.valor].inicio,
        fim: janelas[d.valor].fim,
      })),
      ...extras.filter((j) => janelas[j.diaSemana]?.ativa),
    ],
    limiteDiarioMin,
  };
}

function validarJanelas(janelas: Record<number, JanelaDia>): string | null {
  for (const dia of DIAS) {
    const janela = janelas[dia.valor];
    if (janela.ativa && janela.fim <= janela.inicio) {
      return `Na ${dia.rotulo}, o fim precisa ser depois do início.`;
    }
  }
  return null;
}

/** Painel de configurações sincronizadas (singleton `configuracoes`). */
export interface OpcoesAparelho {
  fecharParaBandeja: boolean;
  notificacoes: boolean;
  atalhoGlobal: string;
  autostart: boolean;
  aoMudarFecharParaBandeja: (ligado: boolean) => void;
  aoMudarNotificacoes: (ligado: boolean) => void;
  aoMudarAtalhoGlobal: (atalho: string) => void;
  aoMudarAutostart: (ligado: boolean) => Promise<void>;
}

export interface OpcoesConta {
  email: string;
  aoExportar: () => Promise<void>;
  aoExcluir: (senhaAtual?: string) => Promise<void>;
  /** Sair da conta (fica só aqui, fora da sidebar). */
  aoSair?: () => Promise<void>;
}

const TEMAS: { valor: PreferenciaTema; rotulo: string; descricao: string }[] = [
  { valor: 'sistema', rotulo: 'Sistema', descricao: 'Segue o Windows' },
  { valor: 'claro', rotulo: 'Claro', descricao: 'Papel quente' },
  { valor: 'escuro', rotulo: 'Escuro', descricao: 'Tinta escura' },
];

export function ModalConfiguracoes({
  configuracoes, aoSalvar, aoFechar, aparelho, conta, resumoHoras,
  preferencias, aoMudarPreferencias,
}: {
  configuracoes: ConfiguracoesTipo;
  /** Aparência local (tema/cor): aplica na hora, fora do sync. */
  preferencias?: PreferenciasUi;
  aoMudarPreferencias?: (p: PreferenciasUi) => void;
  aoSalvar: (config: ConfiguracoesTipo) => Promise<void>;
  aoFechar: () => void;
  /** Preferências só deste aparelho (fora do sync). */
  aparelho?: OpcoesAparelho;
  conta?: OpcoesConta;
  /** Resumo simples de horas estudadas (texto já formatado). */
  resumoHoras?: { hoje: string; semana: string; porMateria: string[] };
}) {
  const [janelas, setJanelas] = useState(() => janelasPorDia(configuracoes));
  const [limite, setLimite] = useState(String(configuracoes.disponibilidade.limiteDiarioMin));
  const [fuso, setFuso] = useState(configuracoes.fusoHorario);
  const [pomodoro, setPomodoro] = useState({ ...configuracoes.pomodoro });
  const [comRevisao, setComRevisao] = useState(configuracoes.revisaoPadrao != null);
  const [intervalos, setIntervalos] = useState(
    (configuracoes.revisaoPadrao?.intervalosDias ?? REVISAO_PADRAO.intervalosDias).join(', '),
  );
  const [duracaoRevisao, setDuracaoRevisao] = useState(
    String(configuracoes.revisaoPadrao?.duracaoMin ?? REVISAO_PADRAO.duracaoMin),
  );
  const [erro, setErro] = useState('');
  const [hexDigitado, setHexDigitado] = useState(preferencias?.corPersonalizada ?? '');
  const [erroHex, setErroHex] = useState('');
  useEffect(() => {
    if (preferencias) setHexDigitado(preferencias.corPersonalizada);
  }, [preferencias?.corPersonalizada]);
  const [atalho, setAtalho] = useState(aparelho?.atalhoGlobal ?? '');
  const [confirmacaoExclusao, setConfirmacaoExclusao] = useState('');
  const [senhaExclusao, setSenhaExclusao] = useState('');
  const [erroConta, setErroConta] = useState('');
  const [contaOcupada, setContaOcupada] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const salvandoRef = useRef(false);
  const contaRef = useRef(false);
  // Base de quando o modal abriu: salvar mescla só as seções alteradas
  // sobre a configuração MAIS RECENTE (prop), sem reverter edição remota
  // feita com o modal aberto.
  const baseRef = useRef(configuracoes);

  async function salvar(evento: FormEvent) {
    evento.preventDefault();
    if (salvandoRef.current) return;
    setErro('');
    const erroJanela = validarJanelas(janelas);
    if (erroJanela) { setErro(erroJanela); return; }
    const limiteMin = Number(limite);
    if (!Number.isInteger(limiteMin) || limiteMin <= 0 || limiteMin > 1440) {
      setErro('O limite diário deve ser um número inteiro de minutos (até 1440).');
      return;
    }
    const fusoLimpo = fuso.trim();
    try {
      new Intl.DateTimeFormat('pt-BR', { timeZone: fusoLimpo });
    } catch {
      setErro('Fuso horário inválido. Use um nome como America/Sao_Paulo.');
      return;
    }
    const faixas: [string, number, number][] = [
      ['foco', pomodoro.focoMin, 240],
      ['pausa curta', pomodoro.pausaCurtaMin, 120],
      ['pausa longa', pomodoro.pausaLongaMin, 120],
      ['ciclos até a pausa longa', pomodoro.ciclosAtePausaLonga, 12],
    ];
    for (const [rotulo, valor, maximo] of faixas) {
      if (!Number.isInteger(valor) || valor <= 0 || valor > maximo) {
        setErro(`Pomodoro inválido: ${rotulo} deve ser um número inteiro entre 1 e ${maximo}.`);
        return;
      }
    }
    let revisaoPadrao: ConfiguracoesTipo['revisaoPadrao'] = null;
    if (comRevisao) {
      const lista = intervalos.split(/[,\s]+/).filter(Boolean).map(Number);
      const dur = Number(duracaoRevisao);
      if (lista.length === 0 || lista.some((n) => !Number.isInteger(n) || n <= 0 || n > 365)
        || new Set(lista).size !== lista.length
        || !Number.isInteger(dur) || dur <= 0 || dur > 480) {
        setErro('Plano de revisão inválido: intervalos em dias inteiros (até 365) sem repetir e duração em minutos (até 480).');
        return;
      }
      revisaoPadrao = { intervalosDias: lista, duracaoMin: dur };
    }
    // Mescla por seção sobre a prop mais recente: seção não tocada
    // preserva o valor remoto atual, não o da abertura do modal.
    const base = baseRef.current;
    const atual = configuracoes;
    const disponibilidadeForm = montarDisponibilidade(janelas, limiteMin, base);
    const mudouDisponibilidade =
      JSON.stringify(disponibilidadeForm)
      !== JSON.stringify(montarDisponibilidade(
        janelasPorDia(base), base.disponibilidade.limiteDiarioMin, base,
      ));
    const mudouPomodoro = JSON.stringify(pomodoro) !== JSON.stringify(base.pomodoro);
    const mudouRevisao = JSON.stringify(revisaoPadrao) !== JSON.stringify(base.revisaoPadrao);
    salvandoRef.current = true;
    setSalvando(true);
    try {
      await aoSalvar({
        ...atual,
        fusoHorario: fusoLimpo !== base.fusoHorario ? fusoLimpo : atual.fusoHorario,
        disponibilidade: mudouDisponibilidade
          ? montarDisponibilidade(janelas, limiteMin, atual)
          : atual.disponibilidade,
        pomodoro: mudouPomodoro ? pomodoro : atual.pomodoro,
        revisaoPadrao: mudouRevisao ? revisaoPadrao : atual.revisaoPadrao,
      });
      aoFechar();
    } catch {
      setErro('Não foi possível salvar as configurações. Tente de novo.');
    } finally {
      salvandoRef.current = false;
      setSalvando(false);
    }
  }

  const numeroPomodoro = (
    rotulo: string, chave: 'focoMin' | 'pausaCurtaMin' | 'pausaLongaMin' | 'ciclosAtePausaLonga',
  ) => (
    <div>
      <label htmlFor={`cfg-${chave}`} className={rotuloCampo}>{rotulo}</label>
      <input id={`cfg-${chave}`} type="number" min={0} className={campo}
        value={pomodoro[chave]}
        onChange={(e) => setPomodoro({ ...pomodoro, [chave]: Number(e.target.value) })} />
    </div>
  );

  return (
    <Modal titulo="Configurações" aoFechar={aoFechar} largura={720}>
      <form onSubmit={salvar} className="space-y-6">
        {preferencias && aoMudarPreferencias && (
          <section aria-label="Aparência">
            <h3 className="mb-1 text-sm font-semibold">Aparência</h3>
            <p className="mb-3 text-sm text-texto-suave">
              Tema e cor de destaque deste aparelho. Aplica na hora.
            </p>
            <span className="mb-1.5 block text-xs font-semibold text-texto-suave">Tema</span>
            <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Tema">
              {TEMAS.map((tema) => (
                <button key={tema.valor} type="button" role="radio"
                  aria-checked={preferencias.tema === tema.valor}
                  onClick={() => aoMudarPreferencias({ ...preferencias, tema: tema.valor })}
                  className={`rounded-grande border px-3.5 py-3 text-left shadow-sm hover:shadow-md ${
                    preferencias.tema === tema.valor
                      ? 'border-destaque bg-destaque-suave ring-1 ring-destaque'
                      : 'border-transparent bg-superficie-2/60 hover:bg-hover'}`}>
                  <span className="block text-sm font-semibold">{tema.rotulo}</span>
                  <span className="block text-xs text-texto-suave">{tema.descricao}</span>
                </button>
              ))}
            </div>
            <span className="mb-1.5 mt-4 block text-xs font-semibold text-texto-suave">
              Cor de destaque
            </span>
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-sm">
                <input type="color" aria-label="Escolher cor de destaque"
                  value={preferencias.corPersonalizada}
                  onChange={(e) => {
                    setErroHex('');
                    aoMudarPreferencias(
                      { ...preferencias, corPersonalizada: e.target.value },
                    );
                  }}
                  onBlur={(e) => aoMudarPreferencias(
                    registrarCorRecente(preferencias, e.target.value),
                  )}
                  className="h-10 w-14 cursor-pointer rounded-grande border border-borda bg-superficie-2/60 p-1" />
                Escolher cor
              </label>
              <div>
                <label htmlFor="cfg-cor-hex" className="sr-only">
                  Cor de destaque em hexadecimal
                </label>
                <input id="cfg-cor-hex" value={hexDigitado}
                  aria-invalid={erroHex !== ''}
                  aria-describedby={erroHex ? 'cfg-cor-hex-erro' : undefined}
                  placeholder="#3f6b4f" spellCheck={false}
                  onChange={(e) => {
                    setHexDigitado(e.target.value);
                    const cor = normalizarHex(e.target.value);
                    if (cor) {
                      setErroHex('');
                      aoMudarPreferencias({ ...preferencias, corPersonalizada: cor });
                    }
                  }}
                  onBlur={() => {
                    const cor = normalizarHex(hexDigitado);
                    if (cor) {
                      setErroHex('');
                      aoMudarPreferencias(registrarCorRecente(preferencias, cor));
                    } else {
                      setErroHex('Use um hexadecimal como #7c3aed.');
                      setHexDigitado(preferencias.corPersonalizada);
                    }
                  }}
                  className="w-28 rounded-grande border border-transparent bg-superficie-2/60 px-3 py-2 font-mono text-sm shadow-sm focus:bg-superficie" />
              </div>
              {preferencias.coresRecentes.length > 0 && (
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-texto-suave">Recentes</span>
                  {preferencias.coresRecentes.map((cor) => (
                    <button key={cor} type="button"
                      aria-label={`Usar cor recente ${cor}`}
                      aria-pressed={preferencias.corPersonalizada === cor}
                      title={cor}
                      onClick={() => aoMudarPreferencias(
                        registrarCorRecente(preferencias, cor),
                      )}
                      style={{ backgroundColor: cor }}
                      className={`h-8 w-8 rounded-full border shadow-sm hover:shadow-md ${
                        preferencias.corPersonalizada === cor
                          ? 'border-destaque ring-2 ring-destaque'
                          : 'border-borda'}`} />
                  ))}
                </div>
              )}
            </div>
            {erroHex && (
              <p id="cfg-cor-hex-erro" role="alert" className="mt-1.5 text-xs text-perigo">
                {erroHex}
              </p>
            )}
            <div aria-hidden className="mt-3 flex items-center gap-2 rounded-grande bg-destaque-suave px-3.5 py-2.5 shadow-sm">
              <span className="h-2.5 w-2.5 rounded-full bg-destaque" />
              <span className="text-sm">Prévia: tarefa de exemplo</span>
              <span className="ml-auto rounded-pill bg-destaque px-2.5 py-1 text-xs font-semibold text-sobre-destaque">hoje</span>
            </div>
            <span className="mb-1.5 mt-5 block text-xs font-semibold text-texto-suave">
              Interface
            </span>
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={preferencias.dicasAtalhos}
                  onChange={(e) => aoMudarPreferencias(
                    { ...preferencias, dicasAtalhos: e.target.checked },
                  )} />
                Mostrar dicas de atalhos de teclado
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={preferencias.sidebarRecolhida}
                  onChange={(e) => aoMudarPreferencias(
                    { ...preferencias, sidebarRecolhida: e.target.checked },
                  )} />
                Sidebar minimalista (só ícones)
              </label>
            </div>
          </section>
        )}

        <section aria-label="Disponibilidade">
          <h3 className="mb-2 text-sm font-semibold">Disponibilidade semanal</h3>
          <EditorDisponibilidade janelas={janelas} aoMudar={setJanelas} />
          <div className="mt-3 grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="cfg-limite" className={rotuloCampo}>Limite diário (min)</label>
              <input id="cfg-limite" type="number" min={0} className={campo} value={limite}
                onChange={(e) => setLimite(e.target.value)} />
            </div>
            <div>
              <label htmlFor="cfg-fuso" className={rotuloCampo}>Fuso horário</label>
              <input id="cfg-fuso" className={campo} value={fuso}
                onChange={(e) => setFuso(e.target.value)} />
            </div>
          </div>
        </section>

        <section aria-label="Pomodoro">
          <h3 className="mb-2 text-sm font-semibold">Pomodoro (padrões)</h3>
          <div className="grid grid-cols-4 gap-3">
            {numeroPomodoro('Foco (min)', 'focoMin')}
            {numeroPomodoro('Pausa curta', 'pausaCurtaMin')}
            {numeroPomodoro('Pausa longa', 'pausaLongaMin')}
            {numeroPomodoro('Ciclos até pausa longa', 'ciclosAtePausaLonga')}
          </div>
          <label className="mt-3 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={pomodoro.pausaAutomatica}
              onChange={(e) => setPomodoro({ ...pomodoro, pausaAutomatica: e.target.checked })} />
            Começar a pausa automaticamente ao fim do foco
          </label>
        </section>

        <section aria-label="Revisão padrão">
          <h3 className="mb-2 text-sm font-semibold">Revisões</h3>
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={comRevisao}
              onChange={(e) => setComRevisao(e.target.checked)} />
            Gerar revisões por padrão ao concluir tarefas (sem plano da matéria)
          </label>
          {comRevisao && (
            <div className="mt-3 grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="cfg-intervalos" className={rotuloCampo}>Intervalos (dias)</label>
                <input id="cfg-intervalos" className={campo} value={intervalos}
                  onChange={(e) => setIntervalos(e.target.value)} />
              </div>
              <div>
                <label htmlFor="cfg-duracao-revisao" className={rotuloCampo}>Duração (min)</label>
                <input id="cfg-duracao-revisao" type="number" min={0} className={campo}
                  value={duracaoRevisao} onChange={(e) => setDuracaoRevisao(e.target.value)} />
              </div>
            </div>
          )}
        </section>

        {resumoHoras && (
          <section aria-label="Horas estudadas">
            <h3 className="mb-2 text-sm font-semibold">Horas estudadas</h3>
            <p className="text-sm text-texto-suave">
              Hoje: {resumoHoras.hoje} · Últimos 7 dias: {resumoHoras.semana}
            </p>
            {resumoHoras.porMateria.length > 0 && (
              <ul className="mt-1 text-sm text-texto-suave">
                {resumoHoras.porMateria.map((linha) => (
                  <li key={linha}>{linha}</li>
                ))}
              </ul>
            )}
          </section>
        )}

        {aparelho && (
          <section aria-label="Neste aparelho">
            <h3 className="mb-2 text-sm font-semibold">Neste aparelho</h3>
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={aparelho.notificacoes}
                  onChange={(e) => aparelho.aoMudarNotificacoes(e.target.checked)} />
                Notificações locais (lembrete 15 min antes, atraso e fim de foco)
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={aparelho.fecharParaBandeja}
                  onChange={(e) => aparelho.aoMudarFecharParaBandeja(e.target.checked)} />
                Fechar a janela minimiza para a bandeja
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={aparelho.autostart}
                  onChange={(e) => { void aparelho.aoMudarAutostart(e.target.checked); }} />
                Iniciar com o Windows
              </label>
              <div>
                <label htmlFor="cfg-atalho-global" className={rotuloCampo}>
                  Atalho global de nova tarefa rápida
                </label>
                <div className="flex gap-2">
                  <input id="cfg-atalho-global" className={campo} value={atalho}
                    onChange={(e) => setAtalho(e.target.value)} />
                  <button type="button"
                    className="shrink-0 rounded-pill bg-superficie-2 px-4 py-2 text-sm font-medium hover:bg-hover active:scale-[0.98]"
                    onClick={() => aparelho.aoMudarAtalhoGlobal(atalho.trim())}>
                    Aplicar atalho
                  </button>
                </div>
                <p className="mt-1 text-xs text-texto-suave">
                  Formato: CommandOrControl+Shift+N. Se estiver em uso por
                  outro programa, o app avisa e mantém o anterior.
                </p>
              </div>
            </div>
          </section>
        )}

        {conta && (
          <section aria-label="Conta" className="rounded-grande bg-superficie-2/50 p-4">
            <h3 className="mb-1 text-sm font-semibold">Conta</h3>
            <p className="mb-3 text-sm text-texto-suave">{conta.email}</p>
            <button type="button" disabled={contaOcupada}
              className="rounded-pill bg-superficie-2 px-4 py-2 text-sm font-medium hover:bg-hover active:scale-[0.98] disabled:opacity-60"
              onClick={() => {
                if (contaRef.current) return;
                contaRef.current = true;
                setContaOcupada(true);
                setErroConta('');
                conta.aoExportar()
                  .catch((e: unknown) => setErroConta(
                    e instanceof Error ? e.message : 'Não foi possível exportar.',
                  ))
                  .finally(() => { contaRef.current = false; setContaOcupada(false); });
              }}>
              Exportar meus dados (JSON)
            </button>
            {conta.aoSair && (
              <button type="button" disabled={contaOcupada}
                className="ml-2 rounded-pill bg-superficie-2 px-4 py-2 text-sm font-medium hover:bg-hover active:scale-[0.98] disabled:opacity-60"
                onClick={() => { void conta.aoSair?.(); }}>
                Sair da conta
              </button>
            )}
            <div className="mt-5 border-t border-borda/70 pt-4">
              <h4 className="text-sm font-semibold text-perigo">Excluir conta</h4>
              <p className="mt-1 text-sm text-texto-suave">
                Apaga a conta e todos os dados no servidor, sem volta.
                Digite EXCLUIR para confirmar.
              </p>
              <div className="mt-3 grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="cfg-excluir-confirmacao" className={rotuloCampo}>
                    Confirmação
                  </label>
                  <input id="cfg-excluir-confirmacao" className={campo}
                    value={confirmacaoExclusao} autoComplete="off"
                    onChange={(e) => setConfirmacaoExclusao(e.target.value)} />
                </div>
                <div>
                  <label htmlFor="cfg-excluir-senha" className={rotuloCampo}>
                    Senha atual (se tiver senha)
                  </label>
                  <input id="cfg-excluir-senha" type="password" className={campo}
                    value={senhaExclusao} autoComplete="current-password"
                    onChange={(e) => setSenhaExclusao(e.target.value)} />
                </div>
              </div>
              <button type="button"
                disabled={contaOcupada || confirmacaoExclusao !== 'EXCLUIR'}
                className="mt-3 rounded-pill bg-perigo px-4 py-2 text-sm font-medium text-sobre-perigo disabled:opacity-50"
                onClick={() => {
                  if (contaRef.current) return;
                  contaRef.current = true;
                  setContaOcupada(true);
                  setErroConta('');
                  conta.aoExcluir(senhaExclusao || undefined)
                    .catch((e: unknown) => {
                      setErroConta(
                        e instanceof Error ? e.message : 'Não foi possível excluir.',
                      );
                      contaRef.current = false;
                      setContaOcupada(false);
                    });
                }}>
                Excluir minha conta
              </button>
            </div>
            {erroConta && (
              <p role="alert" className="mt-3 text-sm font-medium text-perigo">
                {erroConta}
              </p>
            )}
          </section>
        )}

        <p className="text-xs text-texto-suave">
          Aparência e as opções deste aparelho ficam só aqui; o restante sincroniza com sua conta.
        </p>
        {erro && <p role="alert" className="text-sm font-medium text-perigo">{erro}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={aoFechar}
            className="rounded-pill px-4 py-2 text-sm font-medium text-texto-suave hover:bg-hover">
            Cancelar
          </button>
          <button type="submit" disabled={salvando}
            className="rounded-pill bg-destaque shadow-sm hover:bg-destaque-hover active:scale-[0.98] px-4 py-2 text-sm font-medium text-sobre-destaque disabled:opacity-60">
            {salvando ? 'Salvando…' : 'Salvar configurações'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Onboarding opcional de disponibilidade no primeiro login sem configurações. */
export function ModalOnboarding({
  fusoHorario, aoConcluir, aoPular,
}: {
  fusoHorario: string;
  aoConcluir: (config: ConfiguracoesTipo) => Promise<void>;
  aoPular: () => Promise<void>;
}) {
  const padrao = configuracoesPadrao(fusoHorario);
  const [janelas, setJanelas] = useState(() => janelasPorDia(padrao));
  const [limite, setLimite] = useState(String(padrao.disponibilidade.limiteDiarioMin));
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const salvandoRef = useRef(false);

  async function salvar(evento: FormEvent) {
    evento.preventDefault();
    if (salvandoRef.current) return;
    const erroJanela = validarJanelas(janelas);
    if (erroJanela) { setErro(erroJanela); return; }
    const limiteMin = Number(limite);
    if (!Number.isInteger(limiteMin) || limiteMin <= 0 || limiteMin > 1440) {
      setErro('O limite diário deve ser um número inteiro de minutos (até 1440).');
      return;
    }
    salvandoRef.current = true;
    setSalvando(true);
    try {
      await aoConcluir({
        ...padrao,
        disponibilidade: montarDisponibilidade(janelas, limiteMin, padrao),
      });
    } catch {
      setErro('Não foi possível salvar. Tente de novo.');
    } finally {
      salvandoRef.current = false;
      setSalvando(false);
    }
  }

  return (
    <Modal titulo="Quando você costuma estudar?" aoFechar={() => void aoPular()}>
      <form onSubmit={salvar} className="space-y-4">
        <p className="text-sm text-texto-suave">
          Isso define a capacidade de cada dia e a redistribuição de atrasadas.
          Você pode ajustar depois nas configurações — ou pular e usar o padrão
          (todos os dias, 06:00–23:00, limite de 8h).
        </p>
        <EditorDisponibilidade janelas={janelas} aoMudar={setJanelas} />
        <div>
          <label htmlFor="onb-limite" className={rotuloCampo}>Limite diário (min)</label>
          <input id="onb-limite" type="number" min={0} className={campo} value={limite}
            onChange={(e) => setLimite(e.target.value)} />
        </div>
        {erro && <p role="alert" className="text-sm font-medium text-perigo">{erro}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" disabled={salvando}
            onClick={() => {
              if (salvandoRef.current) return;
              salvandoRef.current = true;
              void aoPular().catch(() => {
                salvandoRef.current = false;
                setErro('Não foi possível salvar. Tente de novo.');
              });
            }}
            className="rounded-pill px-4 py-2 text-sm font-medium text-texto-suave hover:bg-hover disabled:opacity-60">
            Pular por enquanto
          </button>
          <button type="submit" disabled={salvando}
            className="rounded-pill bg-destaque shadow-sm hover:bg-destaque-hover active:scale-[0.98] px-4 py-2 text-sm font-medium text-sobre-destaque disabled:opacity-60">
            Salvar disponibilidade
          </button>
        </div>
      </form>
    </Modal>
  );
}
