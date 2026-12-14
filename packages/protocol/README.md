# @estudos/protocol

Contrato de sincronização local-first: schemas Zod de borda e merge puro.
Sem rede e sem banco — quem transporta (HTTP/WebSocket) e quem persiste
(servidor e cliente) usam este pacote para falar a mesma língua.

## Entidades e singletons

Entidades sincronizáveis: `materia`, `tarefa`, `subtarefa`, `serie`,
`sessao-estudo`, `sessao-foco` e `configuracoes`. As duas últimas são
singletons por conta, com id fixo (`sessao-foco` e `configuracoes`):
dois aparelhos offline escrevem na mesma entidade, nunca em duas.

## Relógios e merge

Cada campo de entidade comum carrega um relógio lógico
`[contador, deviceId]`. No merge (`aplicarOp`), um campo só aplica se o
relógio dele for maior que o atual daquele campo — contador maior vence,
empate resolve pelo `deviceId` lexicograficamente maior. Upsert parcial
não apaga campos ausentes.

Singleton não faz merge por campo: o upsert carrega a entidade inteira e
um `clock`, e só aplica se ele for maior que a `version` atual. Misturar
fase/status/instantes da sessão de foco entre aparelhos produziria um
estado Frankenstein.

**Objetos aninhados são campo único last-write-wins** — decisão fechada:
`modelo` (série), `planoRevisao` (matéria), `config` (sessão de foco),
`disponibilidade` e demais campos-objeto das configurações, e `links`.
Editar o título do modelo num aparelho e o horário no outro faz o objeto
inteiro do relógio maior vencer; não há merge dentro do objeto.

## Delete sempre vence

Delete cria tombstone mesmo sem registro prévio, upsert sobre tombstone é
ignorado qualquer que seja o relógio, e delete repetido não muda nada.
Quem materializa listas locais precisa remover os tombstonados antes de
mesclar geradas — o tombstone impede a ressurreição, não purga sozinho.

**Singleton não tem delete.** Tombstone de `sessao-foco` ou
`configuracoes` seria irreversível e mataria a conta: o schema de
operação recusa, o registro de singleton não aceita `deleted: true` e
`aplicarOp` lança `TypeError` se receber um delete de singleton.
Encerrar o foco é upsert com status `encerrada`.

## Validação de borda

Payload inválido é recusado pelo schema e nunca entra no merge: campos
conhecidos apenas (`strict`), limites de tamanho em strings/arrays,
relógios bem formados, ids fixos de singleton conferidos e no máximo
100 operações por push. Os schemas espelham os tipos de `@estudos/core`,
com compatibilidade conferida em compile-time.

Invariantes cruzadas vivem nos schemas completos de entidade: tarefa
origem×vínculos, intervalos únicos no plano de revisão, série com
`fim >= inicio` e `dias-semana` exigindo dias, sessão de estudo com
`fimEm >= inicioEm`. Como upsert de entidade comum é parcial, quem
garante a invariante no resultado é `validarDadosCompletos(entity, data)`,
chamada pelo serviço de sync sobre o registro mesclado antes de
persistir — parcial sobre existente íntegro passa, criação fragmentada
é recusada com a lista de erros.
