import {
  mesclarGeradas,
  type Configuracoes,
  type Materia,
  type SerieRecorrente,
  type SessaoEstudo,
  type SessaoFoco,
  type Subtarefa,
  type Tarefa,
} from '@estudos/core';
import {
  aplicarOp,
  compararRelogios,
  ID_CONFIGURACOES,
  MAX_OPS_POR_PUSH,
  operacaoPushSchema,
  validarDadosCompletos,
  type EntidadeSincronizavel,
  type Mudanca,
  type OperacaoPush,
  type RegistroSincronizado,
  type Relogio,
} from '@estudos/protocol';
import {
  validarEstadoPersistido,
  type ArmazenamentoSync,
  type EstadoPersistido,
  type OperacaoRejeitada,
} from './armazenamento';
import {
  ErroTransporte,
  type FonteAvisos,
  type TransporteSync,
} from './transporte';

/** Teto do contador do relógio lógico aceito pelo servidor. */
export const TETO_CONTADOR_RELOGIO = 2 ** 31 - 1;

/** Dados completos de cada entidade sincronizável (tipos do core). */
export interface DadosPorEntidade {
  materia: Materia;
  tarefa: Tarefa;
  subtarefa: Subtarefa;
  serie: SerieRecorrente;
  'sessao-estudo': SessaoEstudo;
  'sessao-foco': SessaoFoco;
  configuracoes: Configuracoes;
}

export type EntidadeComum = Exclude<
  EntidadeSincronizavel,
  'sessao-foco' | 'configuracoes'
>;
export type EntidadeSingleton = Extract<
  EntidadeSincronizavel,
  'sessao-foco' | 'configuracoes'
>;

const ENTIDADES: EntidadeSincronizavel[] = [
  'materia',
  'tarefa',
  'subtarefa',
  'serie',
  'sessao-estudo',
  'sessao-foco',
  'configuracoes',
];

function ehSingleton(entity: EntidadeSincronizavel): entity is EntidadeSingleton {
  return entity === 'sessao-foco' || entity === 'configuracoes';
}

function idDoSingleton(entity: EntidadeSingleton): string {
  return entity === 'sessao-foco' ? 'sessao-foco' : ID_CONFIGURACOES;
}

/** Erro tipado de escrita local recusada; nada é enfileirado quando lança. */
export class ErroSyncLocal extends Error {
  readonly codigo:
    | 'dados-invalidos'
    | 'registro-excluido'
    | 'registro-inexistente'
    | 'conta-divergente'
    | 'relogio-esgotado'
    | 'delete-de-singleton'
    | 'persistencia'
    | 'motor-parado';
  readonly erros: string[];

  constructor(
    codigo: ErroSyncLocal['codigo'],
    mensagem: string,
    erros: string[] = [],
  ) {
    super(mensagem);
    this.name = 'ErroSyncLocal';
    this.codigo = codigo;
    this.erros = erros;
  }
}

export type StatusSync =
  | 'sincronizado'
  | 'pendente'
  | 'offline'
  | 'erro'
  | 'sessao-expirada';

/** Snapshot observável para a UI futura; sem React, só dados. */
export interface SnapshotSync {
  contaId: string;
  deviceId: string;
  /** Registros vivos (sem tombstone) por entidade. */
  registros: { [E in EntidadeSincronizavel]: DadosPorEntidade[E][] };
  /** Quantidade de ops aguardando aceite do servidor. */
  pendentes: number;
  /** Ops recusadas pelo servidor, fora da fila mas visíveis. */
  quarentena: OperacaoRejeitada[];
  status: StatusSync;
  ultimaSincronizacaoEm: string | null;
  cursor: number;
  ultimoErro: string | null;
}

export interface ResultadoSync {
  ok: boolean;
  status: StatusSync;
  tentativas: number;
  erro: string | null;
}

export interface OpcoesMotorSync {
  contaId: string;
  armazenamento: ArmazenamentoSync;
  transporte: TransporteSync;
  /** Gera deviceId (1ª abertura) e opIds; injetável para teste. */
  gerarId?: () => string;
  /** Relógio de parede p/ carimbos; injetável para teste. */
  agora?: () => string;
  /** Espera do backoff; injetável para teste (sem timers reais). */
  sleep?: (ms: number) => Promise<void>;
  /** Fonte do jitter do backoff; injetável para teste. */
  aleatorio?: () => number;
  backoffBaseMs?: number;
  backoffTetoMs?: number;
  /** Tentativas por chamada a `sincronizar()` (inclui a primeira). */
  maxTentativas?: number;
}

const sleepPadrao = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

function clonar<T>(valor: T): T {
  return structuredClone(valor);
}

function iguais(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function chave(entity: EntidadeSincronizavel, id: string): string {
  return `${entity}:${id}`;
}

/**
 * Motor de sync do cliente, local-first:
 *
 * - Escrita local primeiro: valida os dados completos, aplica no registro
 *   local via `aplicarOp` do protocolo, enfileira a op e persiste tudo
 *   antes de qualquer rede. Create sempre completo numa única op (o
 *   servidor recusa criação fragmentada); edição vira patch só dos campos
 *   alterados, cada um com relógio novo.
 * - Relógio lógico `[contador, deviceId]` persistido; avança ao receber
 *   relógios remotos e nunca reutiliza contador após reinício.
 * - Toda mutação é transacional: o estado em memória só confirma depois
 *   de persistir; se salvar falhar, memória volta ao estado anterior e o
 *   erro propaga tipado (`persistencia`), então repetir a escrita grava
 *   de verdade em vez de virar no-op de sucesso.
 * - `sincronizar()`: push em lotes de até 100 (só sai da fila o que o
 *   servidor aceitou), depois pull paginado aplicando cada página e só
 *   então avançando o cursor. Erro de rede/HTTP mantém a fila intacta e
 *   repete com backoff; 401 vira `sessao-expirada`; op recusada (400/409)
 *   vai para a quarentena visível em vez de travar a fila — sem `opId` na
 *   resposta, o lote é bisseccionado até isolar a op ofensora (nunca
 *   descarte silencioso). Resposta sem progresso (aceitas fora do lote,
 *   `temMais` com cursor parado) é erro repetível com backoff, nunca loop.
 * - `parar()` encerra a instância: cancela avisos/backoff, impede sync e
 *   mutações novas, espera o que já está executando e invalida o motor;
 *   depois dele nenhuma persistência acontece. `apagarLojaLocal()` para o
 *   motor antes de apagar, dentro da mesma serialização.
 * - Merge remoto: campo a campo por relógio nas entidades comuns,
 *   entidade inteira por `version` nos singletons, tombstone sempre vence
 *   (local ou remoto) e nunca ressuscita. Exceção: tombstone remoto de
 *   singleton é ignorado — singleton não tem delete no protocolo, e
 *   aceitá-lo bricaria `gravar` para sempre (`registro-excluido`).
 *
 * Não conhece Tauri nem React: armazenamento e transporte são interfaces.
 */
export class MotorSync {
  private readonly opcoes: Required<
    Pick<OpcoesMotorSync, 'gerarId' | 'agora' | 'sleep' | 'aleatorio'>
  > &
    OpcoesMotorSync;
  private estado: EstadoPersistido;
  private readonly registrosPorChave = new Map<string, RegistroSincronizado>();
  private status: StatusSync;
  private ultimoErro: string | null = null;
  private readonly ouvintes = new Set<(snapshot: SnapshotSync) => void>();
  /** Serializa mutações do estado (FIFO); rede roda fora desta fila. */
  private filaMutacoes: Promise<unknown> = Promise.resolve();
  private sincronizando: Promise<ResultadoSync> | null = null;
  private parado = false;
  private pararPromise: Promise<void> | null = null;
  private apagarPromise: Promise<void> | null = null;
  private readonly desligarAvisos = new Set<() => void>();
  private resolverSinalParar: () => void = () => undefined;
  private readonly sinalParar = new Promise<void>((resolve) => {
    this.resolverSinalParar = resolve;
  });

  private constructor(opcoes: OpcoesMotorSync, estado: EstadoPersistido) {
    this.opcoes = {
      gerarId: () => crypto.randomUUID(),
      agora: () => new Date().toISOString(),
      sleep: sleepPadrao,
      aleatorio: Math.random,
      ...opcoes,
    };
    this.estado = estado;
    for (const registro of estado.registros) {
      this.registrosPorChave.set(chave(registro.entity, registro.id), registro);
    }
    this.status =
      estado.fila.length > 0
        ? 'pendente'
        : estado.quarentena.length > 0
          ? 'erro'
          : 'sincronizado';
    if (estado.quarentena.length > 0) {
      this.ultimoErro = 'há operações em quarentena';
    }
  }

  /**
   * Abre a loja da conta: restaura o estado gravado ou cria um novo com
   * `deviceId` gerado uma única vez. Loja de outra conta é recusada — a
   * casca abre um arquivo por conta e nunca mistura estados.
   */
  static async criar(opcoes: OpcoesMotorSync): Promise<MotorSync> {
    const bruto = await opcoes.armazenamento.carregar();
    if (bruto !== null) {
      // Estado corrompido lança ErroEstadoPersistido (recuperável: apagar
      // e recriar a loja) em vez de brickar com NaN/registro fragmentado.
      const gravado = validarEstadoPersistido(bruto);
      if (gravado.contaId !== opcoes.contaId) {
        throw new ErroSyncLocal(
          'conta-divergente',
          'loja local pertence a outra conta',
        );
      }
      // Loja envenenada por relógio remoto acima do teto: clamp para a
      // escrita local continuar possível em vez de nascer esgotada.
      if (gravado.contador > TETO_CONTADOR_RELOGIO) {
        gravado.contador = TETO_CONTADOR_RELOGIO - 1;
      }
      return new MotorSync(opcoes, gravado);
    }
    const gerarId = opcoes.gerarId ?? (() => crypto.randomUUID());
    const estado: EstadoPersistido = {
      versao: 1,
      contaId: opcoes.contaId,
      deviceId: gerarId(),
      contador: 0,
      cursor: 0,
      registros: [],
      fila: [],
      quarentena: [],
      ultimaSincronizacaoEm: null,
    };
    await opcoes.armazenamento.salvar(clonar(estado));
    return new MotorSync(opcoes, estado);
  }

  // ---------------------------------------------------------------- estado

  snapshot(): SnapshotSync {
    const registros = Object.fromEntries(
      ENTIDADES.map((entity) => [entity, [] as unknown[]]),
    ) as SnapshotSync['registros'];
    for (const registro of this.registrosPorChave.values()) {
      if (!registro.deleted && registro.data !== null) {
        (registros[registro.entity] as unknown[]).push(clonar(registro.data));
      }
    }
    return {
      contaId: this.estado.contaId,
      deviceId: this.estado.deviceId,
      registros,
      pendentes: this.estado.fila.length,
      quarentena: clonar(this.estado.quarentena),
      status: this.status,
      ultimaSincronizacaoEm: this.estado.ultimaSincronizacaoEm,
      cursor: this.estado.cursor,
      ultimoErro: this.ultimoErro,
    };
  }

  /** Assina mudanças do snapshot; devolve a função de cancelar. */
  subscribe(ouvinte: (snapshot: SnapshotSync) => void): () => void {
    this.ouvintes.add(ouvinte);
    return () => {
      this.ouvintes.delete(ouvinte);
    };
  }

  private notificar(): void {
    if (this.ouvintes.size === 0) return;
    const snapshot = this.snapshot();
    for (const ouvinte of this.ouvintes) ouvinte(snapshot);
  }

  private serializar<T>(mutacao: () => Promise<T>): Promise<T> {
    const executar = async (): Promise<T> => {
      if (this.parado) {
        throw new ErroSyncLocal('motor-parado', 'motor de sync encerrado');
      }
      return mutacao();
    };
    const resultado = this.filaMutacoes.then(executar, executar);
    this.filaMutacoes = resultado.catch(() => undefined);
    return resultado;
  }

  /**
   * Transação em memória: roda a mutação sobre o estado, persiste e só
   * então confirma (notifica). Qualquer falha — validação ou persistência
   * — restaura estado/registros/status anteriores e propaga o erro;
   * falha ao salvar vira `ErroSyncLocal` código `persistencia`.
   */
  private transacao<T>(mutacao: () => T): Promise<T> {
    return this.serializar(async () => {
      const backupEstado = clonar(this.estado);
      const backupRegistros = new Map(
        backupEstado.registros.map((registro) => [
          chave(registro.entity, registro.id),
          registro,
        ]),
      );
      const backupStatus = this.status;
      const backupUltimoErro = this.ultimoErro;
      try {
        const valor = mutacao();
        await this.persistir();
        this.notificar();
        return valor;
      } catch (erro) {
        this.estado = backupEstado;
        this.registrosPorChave.clear();
        for (const [chaveRegistro, registro] of backupRegistros) {
          this.registrosPorChave.set(chaveRegistro, registro);
        }
        this.status = backupStatus;
        this.ultimoErro = backupUltimoErro;
        throw erro;
      }
    });
  }

  private async persistir(): Promise<void> {
    this.estado.registros = [...this.registrosPorChave.values()];
    try {
      await this.opcoes.armazenamento.salvar(clonar(this.estado));
    } catch (erro) {
      throw new ErroSyncLocal(
        'persistencia',
        'falha ao persistir a loja local',
        [erro instanceof Error ? erro.message : String(erro)],
      );
    }
  }

  private proximoRelogio(): Relogio {
    if (this.estado.contador >= TETO_CONTADOR_RELOGIO) {
      throw new ErroSyncLocal(
        'relogio-esgotado',
        'contador do relógio lógico atingiu o teto do protocolo',
      );
    }
    this.estado.contador += 1;
    return [this.estado.contador, this.estado.deviceId];
  }

  private avancarRelogioCom(relogio: Relogio | null | undefined): void {
    if (!relogio) return;
    // Clamp: relógio remoto envenenado acima do teto do servidor não pode
    // brickar a escrita local. O contador sobe no máximo até teto-1, então
    // a próxima escrita local ainda usa um contador aceito pelo servidor
    // (perde o merge contra o campo envenenado, mas não trava o app).
    const alvo = Math.min(relogio[0], TETO_CONTADOR_RELOGIO - 1);
    if (alvo > this.estado.contador) {
      this.estado.contador = alvo;
    }
  }

  // ------------------------------------------------------- escrita local

  /**
   * Grava os dados completos de uma entidade: create completo se ainda não
   * existe, patch só dos campos alterados se já existe, substituição
   * inteira versionada se é singleton. Sem mudança, não gera op.
   * Recusa com `ErroSyncLocal` (sem enfileirar) se os dados completos são
   * inválidos ou se o registro está excluído (tombstone não ressuscita).
   */
  async gravar<E extends EntidadeSincronizavel>(
    entity: E,
    dados: DadosPorEntidade[E],
  ): Promise<void> {
    await this.transacao(() => {
      this.validarCompletos(entity, dados);
      const id = ehSingleton(entity)
        ? idDoSingleton(entity)
        : (dados as { id: string }).id;
      let atual = this.registrosPorChave.get(chave(entity, id)) ?? null;
      if (atual?.deleted && ehSingleton(entity)) {
        // Tombstone de singleton só existe em loja envenenada anterior à
        // correção do merge remoto: descarta para `gravar` não brickar.
        this.registrosPorChave.delete(chave(entity, id));
        atual = null;
      } else if (atual?.deleted) {
        throw new ErroSyncLocal(
          'registro-excluido',
          `${entity} ${id} está excluído e não ressuscita`,
        );
      }
      if (ehSingleton(entity)) {
        if (atual !== null && iguais(atual.data, dados)) return;
        const op = this.montarOp({
          opId: this.opcoes.gerarId(),
          entity,
          entityId: id,
          type: 'upsert',
          fields: clonar(dados),
          clock: this.proximoRelogio(),
        });
        this.aplicarLocal(op);
        return;
      }
      const dadosRegistro = dados as unknown as Record<string, unknown>;
      if (atual === null) {
        const relogio = this.proximoRelogio();
        const fieldClocks = Object.fromEntries(
          Object.keys(dadosRegistro).map((campo) => [campo, relogio]),
        );
        const op = this.montarOp({
          opId: this.opcoes.gerarId(),
          entity,
          entityId: id,
          type: 'upsert',
          fields: clonar(dadosRegistro),
          fieldClocks,
        });
        this.aplicarLocal(op);
        return;
      }
      this.patchInterno(entity, id, atual, dadosRegistro);
    });
  }

  /**
   * Patch parcial de entidade comum existente: só os campos que mudam de
   * valor entram na op, cada um com relógio novo. O resultado mesclado
   * completo é validado antes de aceitar.
   */
  async atualizar<E extends EntidadeComum>(
    entity: E,
    id: string,
    patch: Partial<DadosPorEntidade[E]>,
  ): Promise<void> {
    await this.transacao(() => {
      const atual = this.registrosPorChave.get(chave(entity, id)) ?? null;
      if (atual === null) {
        throw new ErroSyncLocal(
          'registro-inexistente',
          `${entity} ${id} não existe localmente`,
        );
      }
      if (atual.deleted) {
        throw new ErroSyncLocal(
          'registro-excluido',
          `${entity} ${id} está excluído e não ressuscita`,
        );
      }
      const mesclado = {
        ...(atual.data as Record<string, unknown>),
        ...(patch as Record<string, unknown>),
        id,
      };
      this.validarCompletos(entity, mesclado);
      this.patchInterno(entity, id, atual, mesclado);
    });
  }

  /**
   * Exclui entidade comum: tombstone local imediato + op de delete na fila.
   * Excluir de novo é no-op; excluir id desconhecido ainda cria o tombstone
   * (impede ressurreição quando a criação chegar depois pelo pull).
   * Singleton não tem delete no protocolo.
   */
  async excluir(entity: EntidadeSincronizavel, id: string): Promise<void> {
    if (ehSingleton(entity)) {
      throw new ErroSyncLocal(
        'delete-de-singleton',
        `singleton ${entity} não pode ser excluído`,
      );
    }
    await this.transacao(() => {
      const atual = this.registrosPorChave.get(chave(entity, id)) ?? null;
      if (atual?.deleted) return;
      const op = this.montarOp({
        opId: this.opcoes.gerarId(),
        entity,
        entityId: id,
        type: 'delete',
        clock: this.proximoRelogio(),
      });
      this.aplicarLocal(op);
    });
  }

  /**
   * Materializa tarefas geradas pelo core (ocorrências/revisões): existentes
   * vencem, tombstonados locais ficam fora da lista de existentes e entram
   * como ids excluídos do `mesclarGeradas` (ressalva do gate da Fase 1) e
   * só as novas são enfileiradas, como create completo. Devolve as novas.
   */
  async materializarGeradas(geradas: readonly Tarefa[]): Promise<Tarefa[]> {
    return this.transacao(() => {
      const existentes: Tarefa[] = [];
      const idsExcluidos: string[] = [];
      for (const registro of this.registrosPorChave.values()) {
        if (registro.entity !== 'tarefa') continue;
        if (registro.deleted) idsExcluidos.push(registro.id);
        else if (registro.data !== null)
          existentes.push(registro.data as unknown as Tarefa);
      }
      const { novas } = mesclarGeradas(existentes, geradas, idsExcluidos);
      // Valida tudo antes de enfileirar qualquer uma: sem lote pela metade.
      for (const nova of novas) this.validarCompletos('tarefa', nova);
      for (const nova of novas) {
        const relogio = this.proximoRelogio();
        const fields = clonar(nova) as unknown as Record<string, unknown>;
        const op = this.montarOp({
          opId: this.opcoes.gerarId(),
          entity: 'tarefa',
          entityId: nova.id,
          type: 'upsert',
          fields,
          fieldClocks: Object.fromEntries(
            Object.keys(fields).map((campo) => [campo, relogio]),
          ),
        });
        const atual =
          this.registrosPorChave.get(chave('tarefa', nova.id)) ?? null;
        const { registro } = aplicarOp(atual, op);
        this.registrosPorChave.set(chave('tarefa', nova.id), registro);
        this.estado.fila.push(op);
      }
      if (novas.length > 0) this.marcarPendente();
      return clonar(novas);
    });
  }

  private validarCompletos(entity: EntidadeSincronizavel, dados: unknown): void {
    const resultado = validarDadosCompletos(entity, dados);
    if (!resultado.ok) {
      throw new ErroSyncLocal(
        'dados-invalidos',
        `dados completos inválidos para ${entity}`,
        resultado.erros,
      );
    }
  }

  private montarOp(bruta: unknown): OperacaoPush {
    const resultado = operacaoPushSchema.safeParse(bruta);
    if (!resultado.success) {
      throw new ErroSyncLocal(
        'dados-invalidos',
        'operação local inválida para o protocolo',
        resultado.error.issues.map((issue) => issue.message),
      );
    }
    return resultado.data;
  }

  private patchInterno(
    entity: EntidadeComum,
    id: string,
    atual: RegistroSincronizado,
    mesclado: Record<string, unknown>,
  ): void {
    const anteriores = atual.data as Record<string, unknown>;
    const alterados = Object.keys(mesclado).filter(
      (campo) => !iguais(anteriores[campo], mesclado[campo]),
    );
    if (alterados.length === 0) return;
    const relogio = this.proximoRelogio();
    const op = this.montarOp({
      opId: this.opcoes.gerarId(),
      entity,
      entityId: id,
      type: 'upsert',
      fields: Object.fromEntries(
        alterados.map((campo) => [campo, clonar(mesclado[campo])]),
      ),
      fieldClocks: Object.fromEntries(
        alterados.map((campo) => [campo, relogio]),
      ),
    });
    this.aplicarLocal(op);
  }

  /**
   * Aplica a op no registro local e enfileira. Quem persiste/notifica é a
   * transação que envolve a mutação — se salvar falhar, tudo volta atrás.
   */
  private aplicarLocal(op: OperacaoPush): void {
    const atual =
      this.registrosPorChave.get(chave(op.entity, op.entityId)) ?? null;
    const { registro } = aplicarOp(atual, op);
    this.registrosPorChave.set(chave(op.entity, op.entityId), registro);
    this.estado.fila.push(op);
    this.marcarPendente();
  }

  private marcarPendente(): void {
    if (this.status !== 'sessao-expirada') this.status = 'pendente';
  }

  // ------------------------------------------------------------ sincronizar

  /**
   * Push (lotes de até 100) seguido de pull paginado, com retry de backoff
   * exponencial com teto e jitter para erro repetível. Chamadas
   * concorrentes compartilham a mesma execução. Nunca lança por rede/HTTP:
   * o desfecho vem em `ResultadoSync` e no snapshot; a fila só perde op
   * aceita pelo servidor ou movida para a quarentena.
   */
  sincronizar(): Promise<ResultadoSync> {
    if (this.parado) {
      return Promise.resolve({
        ok: false,
        status: this.status,
        tentativas: 0,
        erro: 'motor parado',
      });
    }
    if (this.sincronizando !== null) return this.sincronizando;
    this.sincronizando = this.executarSync().finally(() => {
      this.sincronizando = null;
    });
    return this.sincronizando;
  }

  /**
   * Encerra esta instância: cancela fontes de avisos e o backoff, impede
   * sync/mutações novas, espera o sync e a mutação já em execução e
   * invalida o motor. Depois que `parar()` resolve, nenhuma persistência
   * acontece por esta instância. Idempotente.
   */
  parar(): Promise<void> {
    if (this.pararPromise !== null) return this.pararPromise;
    this.parado = true;
    this.resolverSinalParar();
    for (const desligar of [...this.desligarAvisos]) desligar();
    this.desligarAvisos.clear();
    this.pararPromise = (async () => {
      await this.sincronizando?.catch(() => undefined);
      await this.filaMutacoes.catch(() => undefined);
    })();
    return this.pararPromise;
  }

  /**
   * Apaga a loja local da conta (após excluir a conta no servidor). Para
   * o motor antes e apaga dentro da serialização de mutações, então um
   * sync/mutação antigo nunca recria a loja depois do apagar.
   */
  apagarLojaLocal(): Promise<void> {
    if (this.apagarPromise !== null) return this.apagarPromise;
    this.apagarPromise = (async () => {
      await this.parar();
      const apagar = this.filaMutacoes.then(async () => {
        await this.opcoes.armazenamento.apagar?.();
      });
      this.filaMutacoes = apagar.catch(() => undefined);
      await apagar;
    })();
    return this.apagarPromise;
  }

  /**
   * Liga uma fonte de avisos (WebSocket): cada aviso dispara `sincronizar()`
   * — o aviso em si nunca aplica dados. Devolve a função de desligar.
   * Motor parado não inicia a fonte.
   */
  conectarAvisos(fonte: FonteAvisos): () => void {
    if (this.parado) return () => undefined;
    fonte.iniciar(() => {
      void this.sincronizar();
    });
    let desligado = false;
    const desligar = (): void => {
      if (desligado) return;
      desligado = true;
      this.desligarAvisos.delete(desligar);
      fonte.parar();
    };
    this.desligarAvisos.add(desligar);
    return desligar;
  }

  private garantirAtivo(): void {
    if (this.parado) {
      throw new ErroSyncLocal('motor-parado', 'motor de sync encerrado');
    }
  }

  private async executarSync(): Promise<ResultadoSync> {
    const maxTentativas = this.opcoes.maxTentativas ?? 5;
    const baseMs = this.opcoes.backoffBaseMs ?? 1_000;
    const tetoMs = this.opcoes.backoffTetoMs ?? 30_000;
    let tentativas = 0;

    for (;;) {
      if (this.parado) {
        return {
          ok: false,
          status: this.status,
          tentativas,
          erro: 'motor parado',
        };
      }
      tentativas += 1;
      try {
        await this.empurrar();
        await this.puxar();
        await this.transacao(() => {
          this.estado.ultimaSincronizacaoEm = this.opcoes.agora();
          // Quarentena pendente mantém status divergente visível: sync
          // concluído com op recusada nunca volta a 'sincronizado'.
          if (this.estado.fila.length > 0) {
            this.status = 'pendente';
            this.ultimoErro = null;
          } else if (this.estado.quarentena.length > 0) {
            this.status = 'erro';
            this.ultimoErro = 'há operações em quarentena';
          } else {
            this.status = 'sincronizado';
            this.ultimoErro = null;
          }
        });
        return { ok: true, status: this.status, tentativas, erro: null };
      } catch (erro) {
        if (erro instanceof ErroSyncLocal && erro.codigo === 'motor-parado') {
          return {
            ok: false,
            status: this.status,
            tentativas,
            erro: 'motor parado',
          };
        }
        const transporte =
          erro instanceof ErroTransporte
            ? erro
            : erro instanceof ErroSyncLocal && erro.codigo === 'persistencia'
              ? // Falha local ao persistir pode ser transitória; retry com
                // backoff é seguro (push idempotente, pull reaplicável).
                new ErroTransporte(erro.message, {
                  status: 500,
                  repetivel: true,
                })
              : new ErroTransporte('erro inesperado de sincronização', {
                  repetivel: false,
                });
        if (transporte.status === 401) {
          await this.registrarFalha('sessao-expirada', transporte.message);
          return {
            ok: false,
            status: this.status,
            tentativas,
            erro: transporte.message,
          };
        }
        if (!transporte.repetivel || tentativas >= maxTentativas) {
          await this.registrarFalha(
            transporte.status === null ? 'offline' : 'erro',
            transporte.message,
          );
          return {
            ok: false,
            status: this.status,
            tentativas,
            erro: transporte.message,
          };
        }
        const espera =
          Math.min(tetoMs, baseMs * 2 ** (tentativas - 1)) *
          (0.5 + this.opcoes.aleatorio() * 0.5);
        // Backoff cancelável pelo parar(): não segura o encerramento.
        await Promise.race([this.opcoes.sleep(espera), this.sinalParar]);
      }
    }
  }

  private async registrarFalha(
    status: StatusSync,
    mensagem: string,
  ): Promise<void> {
    // Só status em memória (sem persistir): se o motor parou no meio, a
    // serialização recusa e a falha original continua sendo o desfecho.
    await this.serializar(async () => {
      this.status = status;
      this.ultimoErro = mensagem;
      this.notificar();
    }).catch(() => undefined);
  }

  /** Push em lotes; rede fora da fila de mutações, remoção dentro dela. */
  private async empurrar(): Promise<void> {
    for (;;) {
      this.garantirAtivo();
      const lote = this.estado.fila.slice(0, MAX_OPS_POR_PUSH);
      if (lote.length === 0) return;
      await this.empurrarLote(lote);
    }
  }

  /**
   * Empurra um lote com guardas de progresso:
   * - só contam aceitas que estavam no lote; resposta sem nenhuma op do
   *   lote aceita é erro repetível (backoff), nunca loop imediato;
   * - 400/409 com opId do lote: quarentena daquela op e segue o resto;
   * - 400/409 sem opId utilizável: bissecção do lote até isolar a op
   *   ofensora, que vai para a quarentena visível — o restante continua
   *   e o pull não fica travado. Nada é descartado em silêncio.
   */
  private async empurrarLote(loteInicial: OperacaoPush[]): Promise<void> {
    let lote = loteInicial;
    while (lote.length > 0) {
      this.garantirAtivo();
      let aceitas: string[];
      try {
        const resposta = await this.opcoes.transporte.push(
          this.estado.deviceId,
          clonar(lote),
        );
        aceitas = resposta.aceitas;
      } catch (erro) {
        if (
          erro instanceof ErroTransporte &&
          (erro.status === 400 || erro.status === 409)
        ) {
          const opId = erro.opId;
          if (opId !== null && lote.some((op) => op.opId === opId)) {
            await this.quarentenar(opId, erro.status, erro.message);
            lote = lote.filter((op) => op.opId !== opId);
            continue;
          }
          if (lote.length > 1) {
            const meio = Math.ceil(lote.length / 2);
            await this.empurrarLote(lote.slice(0, meio));
            await this.empurrarLote(lote.slice(meio));
            return;
          }
          const unica = lote[0] as OperacaoPush;
          await this.quarentenar(unica.opId, erro.status, erro.message);
          return;
        }
        throw erro;
      }
      const idsDoLote = new Set(lote.map((op) => op.opId));
      const aceitasDoLote = new Set(
        aceitas.filter((opId) => idsDoLote.has(opId)),
      );
      if (aceitasDoLote.size === 0) {
        throw new ErroTransporte(
          'push sem progresso: nenhuma op do lote foi aceita',
          { status: 502, repetivel: true },
        );
      }
      await this.transacao(() => {
        this.estado.fila = this.estado.fila.filter(
          (op) => !aceitasDoLote.has(op.opId),
        );
      });
      lote = lote.filter((op) => !aceitasDoLote.has(op.opId));
    }
  }

  /** Move uma op da fila para a quarentena visível, transacionalmente. */
  private async quarentenar(
    opId: string,
    status: number,
    mensagem: string,
  ): Promise<void> {
    await this.transacao(() => {
      const indice = this.estado.fila.findIndex((op) => op.opId === opId);
      if (indice < 0) return;
      const [op] = this.estado.fila.splice(indice, 1);
      this.estado.quarentena.push({
        op: op as OperacaoPush,
        status,
        mensagem,
        rejeitadaEm: this.opcoes.agora(),
      });
    });
  }

  /** Pull paginado: aplica a página, persiste, só então avança o cursor. */
  private async puxar(): Promise<void> {
    for (;;) {
      this.garantirAtivo();
      const cursorAntes = this.estado.cursor;
      const resposta = await this.opcoes.transporte.pull(cursorAntes);
      if (
        resposta.cursor < cursorAntes ||
        (resposta.temMais && resposta.cursor <= cursorAntes)
      ) {
        // Sem progresso não há loop: erro repetível com backoff e o
        // cursor local fica onde estava (página não é aplicada).
        throw new ErroTransporte(
          'pull sem progresso: cursor não avançou com temMais',
          { status: 502, repetivel: true },
        );
      }
      await this.transacao(() => {
        for (const mudanca of resposta.mudancas) {
          this.aplicarRemota(mudanca);
        }
        if (resposta.cursor > this.estado.cursor) {
          this.estado.cursor = resposta.cursor;
        }
      });
      if (!resposta.temMais) return;
    }
  }

  /**
   * Merge de uma mudança remota (registro completo) sobre o local:
   * tombstone de qualquer lado vence; singleton por `version`; entidade
   * comum campo a campo por relógio. Avança o contador local com todos os
   * relógios recebidos. Tombstone remoto de singleton é ignorado (não há
   * delete de singleton no protocolo; aceitá-lo bricaria `gravar`).
   */
  private aplicarRemota(mudanca: Mudanca): void {
    for (const relogio of Object.values(mudanca.fieldClocks)) {
      this.avancarRelogioCom(relogio);
    }
    this.avancarRelogioCom(mudanca.version);
    if (mudanca.deleted && ehSingleton(mudanca.entity)) return;

    const chaveRegistro = chave(mudanca.entity, mudanca.id);
    const atual = this.registrosPorChave.get(chaveRegistro) ?? null;
    const { seq: _seq, ...remoto } = mudanca;
    void _seq;

    if (atual === null) {
      this.registrosPorChave.set(chaveRegistro, clonar(remoto));
      return;
    }
    // Tombstone local nunca ressuscita, nem com mudança remota viva —
    // exceto singleton envenenado, que a mudança viva substitui abaixo.
    if (atual.deleted && !ehSingleton(mudanca.entity)) return;
    if (remoto.deleted) {
      this.registrosPorChave.set(chaveRegistro, {
        ...atual,
        data: null,
        deleted: true,
        version: null,
        fieldClocks: mesclarRelogios(atual.fieldClocks, remoto.fieldClocks),
      } as RegistroSincronizado);
      return;
    }
    if (ehSingleton(mudanca.entity)) {
      if (
        atual.version === null ||
        (remoto.version !== null &&
          compararRelogios(remoto.version, atual.version) > 0)
      ) {
        this.registrosPorChave.set(chaveRegistro, clonar(remoto));
      }
      return;
    }
    const data = { ...(atual.data as Record<string, unknown>) };
    const fieldClocks = { ...atual.fieldClocks };
    const dadosRemotos = remoto.data as Record<string, unknown>;
    for (const [campo, valor] of Object.entries(dadosRemotos)) {
      const relogioRemoto = remoto.fieldClocks[campo];
      const relogioLocal = fieldClocks[campo];
      if (
        relogioRemoto !== undefined &&
        (relogioLocal === undefined ||
          compararRelogios(relogioRemoto, relogioLocal) > 0)
      ) {
        data[campo] = clonar(valor);
        fieldClocks[campo] = relogioRemoto;
      }
    }
    this.registrosPorChave.set(chaveRegistro, {
      ...atual,
      data,
      fieldClocks,
    } as RegistroSincronizado);
  }
}

function mesclarRelogios(
  a: Record<string, Relogio>,
  b: Record<string, Relogio>,
): Record<string, Relogio> {
  const resultado = { ...a };
  for (const [campo, relogio] of Object.entries(b)) {
    const atual = resultado[campo];
    if (atual === undefined || compararRelogios(relogio, atual) > 0) {
      resultado[campo] = relogio;
    }
  }
  return resultado;
}
