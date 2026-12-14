/**
 * Erro de domínio com código tipado. A interface traduz `code` para
 * linguagem simples; `message` é para log/diagnóstico, sem conteúdo do
 * estudante. `fuso-invalido` e `instante-invalido` estendem a lista do
 * brief porque os helpers de data precisam distinguir essas falhas de
 * uma data local malformada.
 */
export type DomainErrorCode =
  | 'titulo-obrigatorio'
  | 'data-invalida'
  | 'horario-invalido'
  | 'duracao-invalida'
  | 'intervalo-invalido'
  | 'tarefa-nao-encontrada'
  | 'materia-nao-encontrada'
  | 'sessao-foco-ativa'
  | 'transicao-invalida'
  | 'fuso-invalido'
  | 'instante-invalido';

export class DomainError extends Error {
  readonly code: DomainErrorCode;

  constructor(code: DomainErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'DomainError';
    this.code = code;
  }
}
