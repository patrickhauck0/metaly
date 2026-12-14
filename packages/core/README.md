# @estudos/core

Núcleo do domínio do aplicativo de estudos: TypeScript puro, sem UI, sem
rede e sem dependência de runtime. Relógio e gerador de id são injetados
nas funções que precisarem; nada aqui conhece sincronização, banco ou
plataforma. Termos seguem o glossário do domínio (Matéria, Tarefa,
Subtarefa, Série recorrente, Ocorrência, Disponibilidade, Limite diário,
Tarefa atrasada, Reagendamento, Redistribuição, Plano de revisão, Revisão,
Reforço, Sessão de estudo, Sessão de foco, Tempo líquido, Conclusão).

## Entidade sincronizável vs campo

Entidades futuras de sincronização: Matéria, Tarefa (Ocorrência e Revisão
são Tarefas com `origem`, ligadas por `serieId`/`origemTarefaId`),
Subtarefa como entidade própria com `tarefaId` (não array dentro da
tarefa), Série recorrente, Sessão de estudo, Sessão de foco (única por
usuário) e Configurações como singleton. Disponibilidade e os padrões
(Pomodoro, revisão) são campos-objeto das Configurações, com
last-write-wins do objeto inteiro aceito. `links` é campo-lista da Tarefa
e do modelo da série.

## Datas, horários e fuso

- Data planejada e prazo: data local `YYYY-MM-DD`, sem fuso embutido.
  Prazo é opcional e separado da data planejada.
- Horário: opcional, local, `HH:mm` 24h. Tarefa sem horário só fica
  atrasada no dia seguinte.
- Instantes (criação, conclusão, sessões): ISO 8601 UTC.
- Fuso IANA fica nas Configurações e só interpreta "hoje", a virada do
  dia e a conversão data+horário local → instante (`src/dates.ts`, via
  `Intl`, sem biblioteca externa).
- Dia da semana: 0 = domingo … 6 = sábado em todo o núcleo.

## Módulos

- `src/types.ts` — contratos e constantes padrão (disponibilidade ampla,
  Pomodoro 25/5/15, revisões 1/7/15/30 dias, 30 min na redistribuição
  sem estimativa).
- `src/errors.ts` — `DomainError` com código tipado; estendido com
  `fuso-invalido` e `instante-invalido` para os helpers de data.
- `src/dates.ts` — validação e aritmética de datas locais e fuso.
- `src/tarefas.ts` — matérias, tarefas, subtarefas, busca e visões Hoje/Semana/Matérias/Concluídas.
- `src/recorrencia.ts` — séries recorrentes e ocorrências independentes, com edição/exclusão de uma ocorrência ou das futuras.
- `src/agenda.ts` — detecção de atraso, carga do dia e capacidade conforme disponibilidade e limite diário.
- `src/redistribuicao.ts` — prévias de mover atrasadas para hoje ou redistribuir pela semana, aplicadas só após confirmação.
- `src/revisoes.ts` — plano de revisão, geração de revisões, reforço e cancelamento das futuras.
- `src/pomodoro.ts` — sessão de foco e fases, tempo líquido, correção manual e resumo de horas.

## Materialização de geradas

Ocorrências e Revisões têm id determinístico (`serieId:data`,
`origemId:revisao:intervalo`). Gerar é consulta pura:
`gerarOcorrencias`/`gerarRevisoes` só calculam a lista, sem persistir
nada. Materializar é `mesclarGeradas(existentes, geradas, idsExcluidos)`
(`src/materializacao.ts`), o contrato único de merge para todas as
plataformas:

- Existente com o mesmo id sempre vence: Ocorrência/Revisão editada ou
  concluída nunca é sobrescrita pela regeneração.
- Id em `idsExcluidos` (tombstones da camada de sincronização) nunca
  ressuscita.
- Só entram geradas com id novo, devolvidas também em `novas` para o
  chamador persistir/sincronizar só o delta. Ordem estável: existentes
  na ordem recebida, novas ao final na ordem gerada.

Consequências: reabrir e reconcluir a tarefa de origem gera os mesmos
ids de revisão com datas novas, e o merge preserva as revisões já
materializadas — o histórico não é reescrito, e datas novas só valem
para intervalos ainda não materializados. Trocar os intervalos do plano
de revisão não apaga revisões já materializadas; o que fazer com as
órfãs é decisão da UI/sincronização, não do núcleo.

## Tooling

`moduleResolution: "bundler"` no `tsconfig.base.json`: o pacote é
consumido internamente via workspace (`exports` aponta para
`src/index.ts`) por Vitest e pelos bundlers das plataformas; build de
publicação é fase posterior. Na raiz do projeto:

```sh
npm test
npm run typecheck
```
