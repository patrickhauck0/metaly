# Metaly — aplicativo de estudos

Contexto de planejamento e execução de estudos de um único estudante por conta, com agenda flexível, revisões espaçadas e registro de tempo estudado.

## Language

### Organização

**Estudante**:
Pessoa que planeja e executa os próprios estudos no aplicativo.
_Avoid_: Cliente, aluno, conta

**Matéria**:
Área de estudo usada para agrupar tarefas e revisões, como Matemática ou Direito Constitucional.
_Avoid_: Disciplina, lista, categoria, pasta

**Tarefa**:
Unidade de estudo planejada para uma data, com horário opcional e conclusão própria.
_Avoid_: Bloco, compromisso, evento, tópico

**Subtarefa**:
Parte marcável de uma tarefa, sem data ou conclusão independente na agenda.
_Avoid_: Etapa agendada, tarefa filha

**Série recorrente**:
Conjunto de ocorrências geradas a partir de uma mesma regra de repetição.
_Avoid_: Tarefa recorrente, repetição

**Ocorrência**:
Instância datada de uma série recorrente, com conclusão e reagendamento independentes das demais.
_Avoid_: Cópia, instância da tarefa

### Agenda

**Disponibilidade**:
Janelas de tempo em que o estudante aceita receber estudos planejados.
_Avoid_: Horário livre, grade, expediente

**Limite diário**:
Quantidade máxima de estudo planejado que o estudante aceita em um dia.
_Avoid_: Meta diária, carga máxima

**Tarefa atrasada**:
Tarefa não concluída cuja data ou horário planejado já passou.
_Avoid_: Tarefa vencida, pendência antiga

**Reagendamento**:
Mudança deliberada da data ou do horário planejado de uma tarefa.
_Avoid_: Remanejamento automático, adiamento silencioso

**Redistribuição**:
Reagendamento em conjunto de tarefas atrasadas para espaços disponíveis, confirmado pelo estudante após prévia.
_Avoid_: Replanejamento automático

### Revisões

**Plano de revisão**:
Regra opcional que define intervalos e duração padrão das revisões geradas a partir de um estudo concluído.
_Avoid_: Cronograma de revisão, algoritmo de revisão

**Revisão**:
Tarefa de estudo gerada para retomar um conteúdo já estudado, vinculada à tarefa de origem.
_Avoid_: Repetição, tarefa de reforço

**Reforço**:
Revisão extra criada porque o estudante avaliou que ainda não domina o conteúdo.
_Avoid_: Nova sequência, revisão urgente

### Tempo de estudo

**Sessão de estudo**:
Registro de um período de estudo realizado, vinculado opcionalmente a uma tarefa.
_Avoid_: Pomodoro, bloco concluído

**Sessão de foco**:
Ciclo temporizado de foco e pausas, opcionalmente vinculado a uma tarefa.
_Avoid_: Sessão de estudo, cronômetro da tarefa

**Tempo líquido**:
Tempo efetivamente estudado, excluindo pausas.
_Avoid_: Tempo bruto, duração estimada

**Conclusão**:
Decisão explícita do estudante de que uma tarefa ou revisão foi finalizada.
_Avoid_: Término do Pomodoro, expiração do horário
