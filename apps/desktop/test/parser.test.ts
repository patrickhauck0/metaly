import { describe, expect, it } from 'vitest';
import { chaveToken, parsearCriacaoRapida } from '../src/ui/parser';

// 2026-12-10 é quinta-feira.
const hoje = '2026-12-10';
const materias = [
  { id: 'm1', nome: 'Matemática' },
  { id: 'm2', nome: 'Biologia' },
];

describe('parser de criação rápida pt-BR', () => {
  it('reconhece data, horário, duração, matéria e prioridade', () => {
    const r = parsearCriacaoRapida(
      'Revisar cálculo amanhã 14h 45min #matematica !alta',
      { hoje, materias },
    );
    expect(r.titulo).toBe('Revisar cálculo');
    expect(r.data).toBe('2026-12-11');
    expect(r.horario).toBe('14:00');
    expect(r.duracaoMin).toBe(45);
    expect(r.materiaId).toBe('m1');
    expect(r.prioridade).toBe('alta');
    expect(r.tokens).toHaveLength(5);
  });

  it('dia da semana é a próxima ocorrência futura; hoje/amanhã/depois', () => {
    expect(parsearCriacaoRapida('Estudar sexta', { hoje, materias }).data).toBe('2026-12-11');
    expect(parsearCriacaoRapida('Estudar quinta', { hoje, materias }).data).toBe('2026-12-17');
    expect(parsearCriacaoRapida('Estudar segunda-feira', { hoje, materias }).data).toBe('2026-12-14');
    expect(parsearCriacaoRapida('Estudar depois de amanhã', { hoje, materias }).data).toBe('2026-12-12');
    expect(parsearCriacaoRapida('Estudar hoje', { hoje, materias }).data).toBe(hoje);
  });

  it('1h30 e 2h são duração; 14h30 e 14:30 são horário', () => {
    const dur = parsearCriacaoRapida('Ler capítulo 1h30', { hoje, materias });
    expect(dur.duracaoMin).toBe(90);
    expect(dur.horario).toBeNull();
    expect(parsearCriacaoRapida('Ler 2h', { hoje, materias }).duracaoMin).toBe(120);
    expect(parsearCriacaoRapida('Aula 14h30', { hoje, materias }).horario).toBe('14:30');
    expect(parsearCriacaoRapida('Aula 14:30', { hoje, materias }).horario).toBe('14:30');
  });

  it('#matéria casa por prefixo sem acento; desconhecida fica no título', () => {
    expect(parsearCriacaoRapida('Revisar #bio', { hoje, materias }).materiaId).toBe('m2');
    const r = parsearCriacaoRapida('Revisar #historia', { hoje, materias });
    expect(r.materiaId).toBeNull();
    expect(r.titulo).toBe('Revisar #historia');
  });

  it('token removido do chip volta para o título', () => {
    const ignorar = new Set([chaveToken('data', 'amanhã')]);
    const r = parsearCriacaoRapida('Estudar amanhã 14h', { hoje, materias, ignorar });
    expect(r.data).toBeNull();
    expect(r.horario).toBe('14:00');
    expect(r.titulo).toBe('Estudar amanhã');
  });

  it('texto sem tokens mantém o título intacto', () => {
    const r = parsearCriacaoRapida('  Organizar   caderno  ', { hoje, materias });
    expect(r.titulo).toBe('Organizar caderno');
    expect(r.tokens).toHaveLength(0);
  });
});
