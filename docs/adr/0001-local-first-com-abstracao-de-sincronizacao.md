# Local-first com abstração de sincronização

O aplicativo será local-first desde a v1.0, com leitura e escrita locais, fila offline persistente e resolução automática de conflitos por campo. A biblioteca de sincronização ficará atrás de uma abstração própria porque a candidata inicial ainda está em beta e trocar essa peça depois não deve exigir reescrever domínio ou telas.

## Consequences

Exclusões precisam de marcadores sincronizáveis, operações precisam ser idempotentes e o estado de sincronização faz parte da experiência do usuário. Em troca, o aplicativo continua utilizável sem internet e evita uma reescrita posterior da camada de dados.
