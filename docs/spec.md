# Especificação — Metaly, aplicativo de estudos local-first

## Problem Statement

Estudantes que organizam a própria rotina frequentemente dependem de uma combinação de listas de tarefas, calendário, cronômetro e anotações. Quando um compromisso atrasa, reorganizar manualmente os próximos dias é trabalhoso: tarefas vencidas se acumulam, revisões são esquecidas e o tempo realmente estudado fica difícil de acompanhar.

O problema é maior quando o planejamento acontece no computador, mas a execução e os lembretes acontecem no celular. Alterações feitas em um aparelho precisam aparecer rapidamente no outro, e o aplicativo deve continuar útil mesmo sem conexão com a internet.

Também existe uma restrição prática para a primeira versão: ela será usada inicialmente por uma pessoa e, possivelmente, por um grupo pequeno de pessoas próximas. Portanto, a solução precisa operar com custo zero no MVP, sem depender de publicação imediata nas lojas oficiais, mas sem adotar uma arquitetura descartável que impeça crescimento futuro.

## Solution

Criar o Metaly, um aplicativo multiplataforma de agendamento e organização de estudos, em português brasileiro, inspirado na fluidez de aplicativos consolidados de tarefas e calendário.

A versão 1.0 terá uso real inicialmente no Windows e no Android. O iOS será validado apenas em ambiente de teste, sem compromisso de distribuição oficial nessa fase. O Windows será a primeira plataforma a receber um fluxo vertical completo; depois, o mesmo núcleo será usado no Android.

O aplicativo permitirá organizar matérias, tarefas, subtarefas, prioridades, durações estimadas, notas e links. O usuário poderá visualizar o dia atual, a semana, as matérias e as tarefas concluídas, arrastar tarefas entre dias e horários, reagendar atrasos com confirmação e gerar revisões espaçadas opcionais.

O Pomodoro será opcional por tarefa, configurável e sincronizado entre dispositivos. Notificações locais alertarão sobre lembretes, atrasos e término de ciclos de foco.

A arquitetura será local-first: cada aparelho manterá uma cópia local dos dados do usuário, permitirá leitura e edição offline e sincronizará as alterações quando houver conexão. Contas serão individuais e isoladas. O backend usará serviços com planos gratuitos adequados ao MVP, mantendo os dados principais em PostgreSQL para facilitar portabilidade e evolução.

## User Stories

1. Como estudante, quero criar uma conta com e-mail e senha, para sincronizar meus estudos entre computador e celular.
2. Como estudante, quero entrar com minha conta Google, para acessar o aplicativo com praticidade.
3. Como estudante, quero recuperar minha senha por e-mail, para não perder acesso à conta.
4. Como estudante, quero que meus dados fiquem isolados dos dados de outros usuários, para manter minha rotina privada.
5. Como estudante, quero exportar meus dados, para não ficar preso ao aplicativo.
6. Como estudante, quero excluir minha conta e meus dados da nuvem, para encerrar o uso quando desejar.
7. Como estudante, quero configurar rapidamente minha disponibilidade de estudos, para que o reagendamento respeite minha rotina.
8. Como estudante, quero pular a configuração inicial e ajustar tudo depois, para começar a usar o aplicativo sem atrito.
9. Como estudante, quero criar matérias com nomes e cores, para organizar visualmente meus estudos.
10. Como estudante, quero arquivar ou excluir uma matéria, para manter minha lista limpa sem perder o controle do histórico quando isso for importante.
11. Como estudante, quero criar uma tarefa rapidamente, para registrar um estudo antes de esquecê-lo.
12. Como estudante, quero associar uma tarefa a uma matéria ou deixá-la sem matéria, para manter flexibilidade de organização.
13. Como estudante, quero definir data para uma tarefa, para que ela apareça na agenda.
14. Como estudante, quero definir horário opcional para uma tarefa, para diferenciar compromissos fixos de tarefas flexíveis do dia.
15. Como estudante, quero estimar a duração de uma tarefa, para planejar melhor meu dia.
16. Como estudante, quero definir prioridade, para saber o que deve ser feito primeiro.
17. Como estudante, quero adicionar notas e links a uma tarefa, para reunir o material necessário em um só lugar.
18. Como estudante, quero dividir uma tarefa em subtarefas marcáveis, para acompanhar partes menores de um tópico.
19. Como estudante, quero editar qualquer informação de uma tarefa, para corrigir meu planejamento sem recriá-la.
20. Como estudante, quero excluir uma tarefa, para remover compromissos que não fazem mais sentido.
21. Como estudante, quero concluir uma tarefa, para registrar meu progresso.
22. Como estudante, quero reabrir uma tarefa concluída por engano, para corrigir meu histórico.
23. Como estudante, quero ver minhas tarefas de hoje, para saber exatamente o que preciso fazer agora.
24. Como estudante, quero ver minha semana, para equilibrar a carga de estudos entre os dias.
25. Como estudante, quero ver tarefas agrupadas por matéria, para acompanhar cada área de estudo.
26. Como estudante, quero ver tarefas concluídas, para revisar meu progresso.
27. Como estudante, quero buscar tarefas pelo título ou conteúdo, para encontrar rapidamente um tópico.
28. Como estudante, quero arrastar uma tarefa para outro dia, para reorganizar minha agenda de forma fluida.
29. Como estudante, quero arrastar uma tarefa para outro horário, para ajustar meu dia sem abrir vários formulários.
30. Como estudante, quero criar tarefas recorrentes simples, para representar estudos repetidos.
31. Como estudante, quero que cada ocorrência recorrente possa ser concluída independentemente, para um atraso não bloquear as próximas.
32. Como estudante, quero escolher se uma edição recorrente vale só para uma ocorrência ou para as futuras, para controlar minha série de tarefas.
33. Como estudante, quero ser avisado quando houver tarefas atrasadas, para decidir o que fazer com elas.
34. Como estudante, quero mover tarefas atrasadas para hoje com um clique, para retomar o plano rapidamente.
35. Como estudante, quero redistribuir tarefas atrasadas pela semana, para evitar sobrecarga em um único dia.
36. Como estudante, quero ver uma prévia do reagendamento antes de confirmar, para não perder controle da agenda.
37. Como estudante, quero que o reagendamento respeite minha disponibilidade e limite diário, para gerar um plano executável.
38. Como estudante, quero que tarefas com prazo e prioridade maior sejam consideradas primeiro no reagendamento, para proteger o que é mais importante.
39. Como estudante, quero ativar revisões espaçadas por tarefa ou matéria, para lembrar conteúdos estudados.
40. Como estudante, quero configurar os intervalos de revisão, para adaptar o método à minha rotina.
41. Como estudante, quero que revisões apareçam como tarefas na agenda, para tratá-las como compromissos reais.
42. Como estudante, quero marcar que preciso reforçar um conteúdo, para receber uma revisão extra próxima.
43. Como estudante, quero manter o histórico de revisões, para entender minha evolução em cada tópico.
44. Como estudante, quero iniciar um Pomodoro vinculado a uma tarefa, para estudar com foco e registrar o tempo.
45. Como estudante, quero usar uma tarefa sem Pomodoro, para não ser obrigado a seguir esse método.
46. Como estudante, quero configurar durações de foco, pausa curta e pausa longa, para adaptar os ciclos ao meu ritmo.
47. Como estudante, quero pausar, retomar e encerrar uma sessão de foco, para lidar com interrupções reais.
48. Como estudante, quero que apenas uma sessão de Pomodoro fique ativa por conta, para evitar registros duplicados entre aparelhos.
49. Como estudante, quero controlar o Pomodoro em qualquer aparelho sincronizado, para continuar o estudo onde estiver.
50. Como estudante, quero que o término do Pomodoro registre tempo sem concluir a tarefa automaticamente, para decidir conscientemente quando ela terminou.
51. Como estudante, quero corrigir manualmente o tempo estudado, para ajustar esquecimentos e interrupções.
52. Como estudante, quero ver um resumo simples de horas estudadas por dia e matéria, para acompanhar minha consistência.
53. Como estudante, quero receber lembrete antes ou no início de uma tarefa, para não perder o horário planejado.
54. Como estudante, quero receber alerta quando uma tarefa estiver atrasada, para reagir antes que o dia se desorganize.
55. Como estudante, quero receber aviso ao fim do foco e das pausas, para seguir o ciclo sem vigiar o cronômetro.
56. Como estudante, quero usar o aplicativo sem internet, para estudar em locais sem conexão.
57. Como estudante, quero que alterações offline sincronizem automaticamente ao reconectar, para não precisar exportar ou repetir ações.
58. Como estudante, quero arrastar uma tarefa no computador e vê-la atualizada no celular, para confiar que ambos mostram o mesmo plano.
59. Como estudante, quero que alterações simultâneas em campos diferentes sejam preservadas, para não perder trabalho feito em outro aparelho.
60. Como estudante, quero que tarefas excluídas não reapareçam após a sincronização, para confiar na consistência dos dados.
61. Como estudante no Windows, quero minimizar o aplicativo para a bandeja do sistema, para manter Pomodoro e notificações ativos sem ocupar a tela.
62. Como estudante no Windows, quero atalhos de teclado para ações frequentes, para planejar com rapidez.
63. Como estudante, quero tema claro, tema escuro e presets de cores harmônicos, para usar o aplicativo com conforto visual.
64. Como estudante, quero que minhas preferências visuais e de estudo acompanhem minha conta, para ter uma experiência consistente entre aparelhos.

## Implementation Decisions

### Produto e plataformas

- A v1.0 terá português brasileiro como único idioma de interface.
- O uso real inicial será no Windows e no Android.
- O Windows será construído e validado primeiro com um fluxo vertical completo: autenticação, tarefas, persistência local, sincronização, reagendamento, notificações e Pomodoro.
- O Android virá em seguida, reutilizando o núcleo de domínio e o contrato de sincronização.
- O iOS será apenas ambiente de teste na v1.0, sem promessa de distribuição oficial, push remoto ou publicação em loja.
- A interface web do desktop poderá ser reaproveitada futuramente como PWA, mas o PWA não é uma plataforma oficial da v1.0.
- Contas serão individuais. Não haverá compartilhamento, grupos, ranking, presença social ou colaboração na v1.0.

### Stack

- O projeto será um monorepo TypeScript, com gerenciamento de pacotes e tarefas adequado a múltiplos aplicativos e pacotes compartilhados.
- Um pacote central compartilhado conterá domínio, validações, regras de agendamento, recorrência, revisões, Pomodoro, contratos de sincronização e tokens semânticos de tema.
- O desktop Windows usará Tauri v2 com interface React, Vite e Tailwind CSS.
- O mobile usará Expo/React Native, com componentes pensados para toque e gestos.
- As interfaces de desktop e mobile serão específicas por plataforma; o compartilhamento principal será de regras e contratos, não de telas idênticas.
- O backend será uma API TypeScript executada em Cloudflare Workers, usando Hono para HTTP e Drizzle ORM para acesso ao banco.
- O banco principal será PostgreSQL no Neon.
- A autenticação será Better Auth auto-hospedada na API, com e-mail/senha e Google OAuth.
- Atualizações em tempo real usarão WebSocket por meio de um Cloudflare Durable Object isolado por usuário.
- O provedor de e-mail transacional ficará atrás de uma interface própria. Resend é o candidato inicial para recuperação de senha.
- A biblioteca de estado/sincronização local-first inicialmente considerada é Legend-State v3, mas ela permanecerá atrás de uma abstração própria por ainda estar em beta. Sua adoção definitiva depende de protótipo validando persistência, fila offline, reinício do aplicativo e conflitos.

### Custo zero e limites operacionais

- A arquitetura deve operar dentro dos planos gratuitos durante o MVP de uso pessoal/pequeno grupo.
- O Neon Free é suficiente como ponto de partida, considerando armazenamento, compute mensal e suspensão automática após inatividade.
- Cloudflare Workers e Durable Objects devem ser usados dentro das cotas gratuitas, com WebSockets hibernáveis e sem polling agressivo.
- O cliente deve agrupar alterações de sincronização sempre que possível, evitando uma requisição por tecla digitada ou por movimento intermediário de arrastar e soltar.
- Nenhum recurso da v1.0 dependerá de IA generativa paga, push remoto pago, conta paga de loja ou servidor persistente pago.
- Recuperação de senha para terceiros exige domínio verificado no provedor de e-mail. Sem domínio próprio, esse fluxo fica limitado a testes com o e-mail do proprietário da conta do provedor.
- Limites e preços de fornecedores devem ser revalidados antes de lançamento público, pois planos gratuitos podem mudar.

### Modelo de domínio

- Usuário: identidade da conta, nome, e-mail, métodos de autenticação vinculados e preferências.
- Configurações do usuário: disponibilidade semanal, limite diário de estudo, tema, preset de cor, padrões de Pomodoro, padrões de revisão e preferências de notificação.
- Matéria: nome, cor, ordem, estado ativo/arquivado e configuração opcional de revisões.
- Tarefa: título, matéria opcional, data, horário opcional, duração estimada, prioridade, notas, links, estado de conclusão, origem, recorrência associada quando aplicável e metadados de sincronização.
- Subtarefa: título, ordem e estado de conclusão, pertencente a uma tarefa e sem agendamento próprio na v1.0.
- Regra de recorrência: frequência simples, dias aplicáveis, início, término opcional e modelo da ocorrência.
- Ocorrência recorrente: instância independente gerada a partir da regra, capaz de ser concluída, atrasada, editada ou excluída sem bloquear as demais.
- Plano de revisão: intervalos configuráveis, duração padrão e vínculo com tarefa ou matéria.
- Revisão: tarefa de agenda derivada de um tópico concluído, com histórico de conclusão e reforço.
- Sessão de estudo: vínculo opcional com tarefa, início, pausas, retomadas, término, duração líquida e origem do registro.
- Sessão de Pomodoro: estado atual do ciclo, fase de foco/pausa, instantes absolutos de início e término previsto, tarefa vinculada opcional e contador de ciclos.
- Dispositivo: identificador local, plataforma, última sincronização e informações mínimas para diagnóstico.
- Registro de alteração: operação sincronizável, entidade afetada, campos alterados, relógio lógico, dispositivo de origem, chave de idempotência e estado de envio.
- Exclusão sincronizável: marcador de exclusão retido por período suficiente para impedir ressurreição de dados em aparelhos que ficaram offline.

### Regras de tarefas e agenda

- Toda tarefa visível na agenda possui data; horário é opcional.
- Matéria é opcional.
- Prioridade e duração estimada são opcionais na criação rápida, mas podem ser definidas posteriormente.
- Notas e links serão texto; anexos não fazem parte da v1.0.
- Busca simples deve encontrar tarefas por título e notas.
- As visões principais serão Hoje, Semana, Matérias e Concluídas.
- Arrastar e soltar deve atualizar data e, quando aplicável, horário somente ao concluir o gesto.
- Tarefas sem horário aparecem como itens flexíveis do dia.
- Tarefas com horário aparecem em linha do tempo ou grade semanal, conforme a plataforma.
- O fuso horário do usuário deve ser considerado ao interpretar datas, horários, atrasos e virada do dia.
- Uma tarefa que atravessa a meia-noite deve manter duração e instante de término consistentes, sem duplicação visual indevida.

### Recorrência

- A v1.0 suportará recorrência diária, semanal e em dias específicos da semana.
- Recorrências complexas, como regras mensais avançadas, ficam fora da v1.0.
- Cada ocorrência é independente para conclusão, atraso e reagendamento.
- Ao editar uma ocorrência, o usuário poderá aplicar a alteração somente a ela ou também às ocorrências futuras.
- Excluir uma ocorrência não exclui automaticamente a série inteira; a interface deve deixar o alcance da exclusão claro.

### Disponibilidade e reagendamento

- O usuário poderá configurar janelas de disponibilidade por dia da semana e limite máximo de horas de estudo por dia.
- O onboarding de disponibilidade será rápido e opcional; se ignorado, o aplicativo usará uma disponibilidade ampla padrão editável depois.
- Tarefas atrasadas serão destacadas, mas não movidas silenciosamente.
- O usuário poderá escolher mover atrasadas para hoje ou redistribuí-las pela semana.
- Antes de aplicar redistribuição, o aplicativo mostrará uma prévia do resultado.
- O algoritmo de redistribuição considerará disponibilidade, limite diário, duração estimada, prioridade, data original e prazo quando existir.
- O algoritmo não deve criar sobrecarga acima do limite diário sem aviso explícito.
- Se não houver espaço suficiente, o aplicativo informará quais tarefas não couberam e permitirá ajuste manual.
- O reagendamento funcionará offline, usando os dados locais e as regras compartilhadas do núcleo.

### Revisões espaçadas

- Revisões serão opcionais por tarefa ou matéria.
- Intervalos padrão iniciais poderão seguir uma sequência clássica configurável, como 1, 7, 15 e 30 dias.
- A duração padrão inicial de uma revisão será configurável, começando em 15 minutos.
- Revisões geradas aparecerão como tarefas de agenda vinculadas ao tópico de origem.
- Concluir uma revisão preservará seu histórico.
- A ação “Preciso reforçar” criará uma revisão extra próxima e manterá o restante da sequência, salvo ajuste manual do usuário.
- O modelo de dados deve permitir evolução futura para algoritmo adaptativo mais avançado, sem exigir FSRS completo na v1.0.

### Pomodoro e tempo estudado

- Pomodoro é opcional e nunca obrigatório para concluir uma tarefa.
- Padrões iniciais: 25 minutos de foco, 5 minutos de pausa curta e 15 minutos de pausa longa após quatro ciclos, todos configuráveis.
- A pausa poderá começar automaticamente se o usuário habilitar essa preferência.
- O próximo bloco de foco exigirá confirmação do usuário.
- Apenas uma sessão ativa de Pomodoro existirá por usuário.
- O estado da sessão será baseado em instantes absolutos, não em contagem dependente de o aplicativo permanecer aberto.
- Pausar, retomar, encerrar ou trocar de fase em um aparelho atualizará os demais após a sincronização.
- Terminar um ciclo registrará tempo estudado, mas não concluirá a tarefa automaticamente.
- O usuário poderá corrigir manualmente o tempo líquido registrado.
- O resumo de horas mostrará totais simples por dia e por matéria.

### Autenticação, conta e privacidade

- Métodos de entrada: e-mail/senha e Google OAuth.
- Recuperação de senha será feita por fluxo seguro de e-mail.
- Sessões devem ser armazenadas usando mecanismos seguros de cada plataforma.
- No mobile, o fluxo social usará navegador do sistema e retorno por deep link.
- No desktop, o fluxo social usará navegador do sistema e retorno local seguro apropriado para aplicativo instalado.
- O servidor nunca confiará em identificador de usuário enviado livremente pelo cliente; toda operação será autorizada a partir da sessão.
- Todas as consultas e alterações serão filtradas pelo usuário autenticado.
- Exportação gerará arquivo legível e portátil com matérias, tarefas, subtarefas, revisões, sessões e configurações.
- Exclusão de conta removerá dados pessoais e de estudo da nuvem, encerrará sessões e impedirá sincronização posterior daquela conta.
- Dados locais devem ser apagados ou isolados ao sair da conta, para outro usuário no mesmo aparelho não enxergar informações anteriores.
- Logs operacionais não devem conter conteúdo de notas, títulos de tarefas ou segredos de autenticação.

### Sincronização local-first

- Cada aparelho manterá cópia local persistente dos dados necessários para uso completo offline.
- Leitura e escrita da interface acontecerão primeiro localmente, sem esperar rede.
- Alterações locais entrarão em fila persistente de sincronização.
- A fila sobreviverá ao fechamento e reinício do aplicativo.
- O envio será idempotente: repetir uma operação após falha de rede não duplicará tarefas, revisões ou sessões.
- O cliente buscará alterações remotas a partir de um cursor de sincronização.
- O servidor manterá registro ordenado de alterações por usuário para permitir recuperação incremental.
- WebSocket servirá para avisar aparelhos online de que há alterações novas; ele não substituirá a busca incremental confiável após reconexão.
- Conflitos serão resolvidos automaticamente por campo, preservando alterações simultâneas em campos diferentes.
- Quando o mesmo campo for alterado em dois aparelhos, prevalecerá a alteração com relógio lógico mais recente, usando identificador do dispositivo como desempate determinístico.
- Exclusões usarão marcadores sincronizáveis para não ressuscitar entidades.
- Alterações de Pomodoro devem preservar a regra de uma única sessão ativa, mesmo após períodos offline.
- O estado de sincronização deve ser visível de forma discreta: sincronizado, pendente, offline ou erro recuperável.
- Erros temporários de rede terão nova tentativa com espera progressiva, sem bloquear o uso local.
- A abstração de sincronização deve permitir substituir a biblioteca local-first sem alterar regras de domínio nem telas principais.

### API e contratos

- A API exporá autenticação, envio de alterações, busca incremental de alterações, exportação e exclusão de conta.
- Contratos de entrada e saída serão validados em tempo de execução e compartilhados entre cliente e servidor sempre que possível.
- Operações de sincronização carregarão chave de idempotência, identificador do dispositivo, entidade, operação, campos alterados e metadados de relógio.
- Respostas de sincronização informarão alterações aceitas, conflitos resolvidos, novo cursor e alterações remotas pendentes quando aplicável.
- A API aplicará limites de tamanho, frequência e validação para proteger planos gratuitos e evitar abuso.
- Versões incompatíveis do cliente devem receber erro claro de atualização necessária, sem corromper dados locais.

### Notificações

- A v1.0 usará notificações locais agendadas em cada aparelho.
- Cada aparelho reconciliará seus alertas após criar, editar, excluir, concluir ou sincronizar tarefas e sessões.
- Alertas previstos: lembrete configurável, atraso após 15 minutos sem início/conclusão conforme regra da tarefa e término de foco/pausa.
- Notificações devem funcionar offline depois de agendadas localmente.
- Push remoto fica fora da v1.0.
- No Windows, notificações serão nativas e o aplicativo poderá permanecer na bandeja do sistema.
- No Android, permissões de notificação serão solicitadas de forma contextual e a recusa não impedirá o uso do aplicativo.

### Interface e experiência

- Tema claro, tema escuro e presets de cores harmônicos serão incluídos; editor de temas personalizados fica fora da v1.0.
- Tokens semânticos de cor serão compartilhados conceitualmente entre desktop e mobile.
- A experiência deve priorizar criação rápida, arrastar e soltar fluido, leitura clara do dia e poucos passos para reagendar.
- No Windows, haverá atalhos de teclado para criar tarefa, buscar, alternar visões e controlar Pomodoro.
- Estados vazios devem orientar o próximo passo sem excesso de texto.
- Erros de sincronização e autenticação devem ser explicados em linguagem simples, com ação de recuperação quando existir.
- A interface deve respeitar escala de fonte e preferências básicas de acessibilidade da plataforma.

### Distribuição inicial

- Windows será distribuído inicialmente como instalador direto.
- Android será distribuído inicialmente como pacote instalável direto.
- Não haverá dependência de Google Play ou App Store na v1.0.
- Assinatura de código, avisos de sistema operacional e processo de atualização devem ser tratados antes de distribuir para outras pessoas.
- Atualizações não devem apagar banco local, fila de sincronização ou sessão sem necessidade.

## Testing Decisions

### Princípios

- Testes devem validar comportamento externo observável, não detalhes internos de implementação.
- A maior parte da cobertura ficará nas seams de domínio e sincronização, que concentram as regras mais arriscadas.
- Testes de interface serão poucos e focados em fluxos críticos, evitando fragilidade por detalhes visuais.
- Relógio, rede, servidor e notificações devem ser controláveis nos testes automatizados.
- Nenhuma funcionalidade central dependerá apenas de teste manual.

### Seam 1 — Núcleo do domínio

- Testar criação e edição de tarefas, matérias e subtarefas pelas regras públicas do núcleo.
- Testar recorrência diária, semanal e em dias específicos.
- Testar independência de ocorrências recorrentes.
- Testar detecção de atrasos em diferentes fusos horários e viradas de dia.
- Testar reagendamento para hoje e redistribuição semanal com disponibilidade, limite diário, prioridades e durações.
- Testar casos sem espaço suficiente para todas as tarefas atrasadas.
- Testar geração de revisões, conclusão e ação de reforço.
- Testar máquina de estados do Pomodoro: iniciar, pausar, retomar, encerrar, trocar de fase e concluir ciclos.
- Testar cálculo de tempo líquido e correção manual.
- Usar relógio falso para tornar todos os cenários temporais determinísticos.

### Seam 2 — Contrato de sincronização

- Testar escrita local seguida de sincronização bem-sucedida.
- Testar uso offline prolongado e envio posterior da fila.
- Testar reinício do cliente com alterações pendentes.
- Testar repetição de operação sem duplicação.
- Testar busca incremental a partir de cursor antigo.
- Testar alterações simultâneas em campos diferentes.
- Testar conflito no mesmo campo com desempate determinístico.
- Testar exclusão offline e prevenção de ressurreição.
- Testar isolamento absoluto entre contas.
- Testar sessão expirada, erro temporário de rede e recuperação.
- Testar aviso em tempo real seguido de busca incremental confiável.
- Testar regra de uma única sessão ativa de Pomodoro entre aparelhos.
- Testar exportação e exclusão de conta no nível do contrato.

### Seam 3 — Plataformas

- No Windows, testar manualmente ou com automação leve: instalação, login, criação de tarefa, arrastar e soltar, bandeja do sistema, notificação nativa, atalhos e Pomodoro minimizado.
- No Android, testar instalação, login, permissões, notificações locais, uso offline, retorno de conexão e sincronização com o Windows.
- No iOS em ambiente de teste, validar apenas abertura, login, tarefas básicas, notificações locais e sincronização exploratória.
- Testar atualização do aplicativo preservando dados locais e fila pendente.
- Testar tema claro, tema escuro e presets principais em telas críticas.

### Critérios de aceite do núcleo

- Uma tarefa criada offline no Windows aparece no Android após ambos reconectarem, sem duplicação.
- Uma tarefa arrastada no Windows atualiza no Android quando ambos estão online.
- Alterações simultâneas em campos diferentes são preservadas.
- Uma tarefa excluída offline não reaparece após sincronização.
- Tarefas atrasadas podem ser redistribuídas com prévia, respeitando disponibilidade e limite diário.
- Revisões opcionais são geradas e podem ser reforçadas sem perder histórico.
- Pomodoro pode ser controlado em aparelhos diferentes sem criar duas sessões ativas.
- O aplicativo continua utilizável sem internet e informa discretamente o estado de sincronização.
- Exportação e exclusão de conta funcionam sem expor dados de outro usuário.

### Protótipos de validação antes da construção completa

- Protótipo de sincronização local-first com a biblioteca candidata, cobrindo persistência, reinício, fila offline e conflito.
- Protótipo de autenticação Google e e-mail/senha no Windows e Android.
- Protótipo de WebSocket por usuário com reconexão e busca incremental.
- Protótipo de notificações locais e bandeja do sistema no Windows.
- Se qualquer protótipo falhar, a implementação correspondente deve ser substituída atrás da abstração prevista, sem mudar o comportamento de produto especificado.

## Out of Scope

- Publicação oficial na App Store ou Google Play na v1.0.
- Distribuição iOS para usuários finais na v1.0.
- Push remoto por FCM, APNs ou Web Push.
- IA generativa para criar cronogramas, interpretar editais ou conversar com o usuário.
- Ciclo de estudos circular por horas líquidas.
- Módulo de hábitos.
- Integração com Google Calendar, Apple Calendar, Notion ou outras ferramentas externas.
- Sincronização bidirecional com calendários externos.
- Recursos sociais, grupos de estudo, ranking, presença ao vivo ou compartilhamento de cronogramas.
- Anexos de arquivos.
- Tags.
- Editor completo de temas personalizados.
- Calendário mensal completo como visão principal.
- Estatísticas avançadas, gráficos complexos ou relatórios detalhados.
- Algoritmo FSRS completo.
- Recorrências mensais ou regras complexas de repetição.
- Colaboração em tempo real entre usuários diferentes.
- Monetização, planos pagos ou cobrança dentro do aplicativo.
- Suporte oficial a macOS e Linux na v1.0.
- PWA como plataforma oficial da v1.0.

## Further Notes

- O maior risco técnico é a sincronização local-first, não a interface. Por isso, ela deve ser validada antes da construção ampla das telas.
- O segundo maior risco é a autenticação consistente entre desktop instalado, Android e ambiente de teste iOS.
- A escolha de PostgreSQL mantém uma rota de saída mais simples caso os limites gratuitos ou fornecedores mudem.
- A abstração de sincronização é uma decisão deliberada para evitar aprisionamento em uma biblioteca ainda em beta.
- O nome comercial, identidade visual definitiva e domínio do produto ainda não foram definidos.
- Um domínio próprio será necessário para recuperação de senha confiável para outros usuários e ajudará em uma eventual distribuição pública.
- Antes de convidar outras pessoas, devem ser revisados assinatura do instalador Windows, processo de atualização Android, política de privacidade, termos de uso e rotina de backup/exportação administrativa.
- A v1.1 poderá avaliar ciclo de estudos, hábitos, push remoto, PWA oficial, integração de calendário e assistência por IA, desde que o núcleo de agenda e sincronização esteja estável.
- Esta especificação não autoriza, por si só, o início da implementação. A próxima etapa deve ser escolhida explicitamente: planejamento em fases, documentação de decisões ou implementação direta começando pelos protótipos de validação.
