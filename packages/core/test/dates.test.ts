import { describe, expect, it } from 'vitest';
import {
  converterParaInstante,
  diaDaSemana,
  diferencaEmDias,
  DomainError,
  ehDataLocalValida,
  ehHorarioLocalValido,
  hojeLocal,
  somarDias,
} from '../src/index';

describe('validação', () => {
  it('aceita data real e rejeita inexistente ou malformada', () => {
    expect(ehDataLocalValida('2026-12-10')).toBe(true);
    expect(ehDataLocalValida('2024-02-29')).toBe(true);
    expect(ehDataLocalValida('2026-02-30')).toBe(false);
    expect(ehDataLocalValida('2026-02-29')).toBe(false);
    expect(ehDataLocalValida('2026-13-01')).toBe(false);
    expect(ehDataLocalValida('10/12/2026')).toBe(false);
    expect(ehDataLocalValida('2026-12-10T00:00:00Z')).toBe(false);
  });

  it('aceita horário 24h e rejeita fora da faixa', () => {
    expect(ehHorarioLocalValido('00:00')).toBe(true);
    expect(ehHorarioLocalValido('23:59')).toBe(true);
    expect(ehHorarioLocalValido('24:00')).toBe(false);
    expect(ehHorarioLocalValido('19:60')).toBe(false);
    expect(ehHorarioLocalValido('7:30')).toBe(false);
  });
});

describe('aritmética de calendário', () => {
  it('soma dias cruzando mês e ano, nos dois sentidos', () => {
    expect(somarDias('2026-12-10', 1)).toBe('2026-12-11');
    expect(somarDias('2026-12-31', 1)).toBe('2027-01-01');
    expect(somarDias('2026-01-01', -1)).toBe('2025-12-31');
    expect(somarDias('2026-02-28', 1)).toBe('2026-03-01');
    expect(somarDias('2024-02-28', 1)).toBe('2024-02-29');
    expect(somarDias('2026-12-10', 0)).toBe('2026-12-10');
  });

  it('rejeita data inválida e dias não inteiros', () => {
    expect(() => somarDias('2026-02-30', 1)).toThrowError(
      expect.objectContaining({ code: 'data-invalida' }),
    );
    expect(() => somarDias('2026-12-10', 1.5)).toThrowError(DomainError);
  });

  it('dia da semana: 0 domingo … 6 sábado', () => {
    expect(diaDaSemana('2026-12-10')).toBe(4); // quinta
    expect(diaDaSemana('2026-12-13')).toBe(0); // domingo
    expect(diaDaSemana('2026-12-12')).toBe(6); // sábado
  });

  it('diferença em dias com sinal', () => {
    expect(diferencaEmDias('2026-12-10', '2026-12-17')).toBe(7);
    expect(diferencaEmDias('2026-12-17', '2026-12-10')).toBe(-7);
    expect(diferencaEmDias('2026-12-31', '2027-01-01')).toBe(1);
    expect(diferencaEmDias('2026-12-10', '2026-12-10')).toBe(0);
  });
});

describe('fuso horário', () => {
  it('hoje local perto da meia-noite em America/Sao_Paulo (UTC-3)', () => {
    // 02:30 UTC ainda é 23:30 do dia anterior em São Paulo.
    expect(hojeLocal('2026-12-10T02:30:00.000Z', 'America/Sao_Paulo')).toBe('2026-12-09');
    expect(hojeLocal('2026-12-10T03:00:00.000Z', 'America/Sao_Paulo')).toBe('2026-12-10');
  });

  it('hoje local perto da meia-noite em Asia/Tokyo (UTC+9)', () => {
    // 15:30 UTC já é 00:30 do dia seguinte em Tóquio.
    expect(hojeLocal('2026-12-10T15:30:00.000Z', 'Asia/Tokyo')).toBe('2026-12-11');
    expect(hojeLocal('2026-12-10T14:59:00.000Z', 'Asia/Tokyo')).toBe('2026-12-10');
  });

  it('converte data+horário local para instante UTC', () => {
    expect(converterParaInstante('2026-12-10', '19:30', 'America/Sao_Paulo')).toBe(
      '2026-12-10T22:30:00.000Z',
    );
    expect(converterParaInstante('2026-12-10', '09:00', 'Asia/Tokyo')).toBe(
      '2026-12-10T00:00:00.000Z',
    );
    // Madrugada em Tóquio ainda é o dia anterior em UTC.
    expect(converterParaInstante('2026-12-10', '00:30', 'Asia/Tokyo')).toBe(
      '2026-12-09T15:30:00.000Z',
    );
  });

  it('ida e volta preserva o dia local', () => {
    const instante = converterParaInstante('2026-12-10', '23:45', 'America/Sao_Paulo');
    expect(hojeLocal(instante, 'America/Sao_Paulo')).toBe('2026-12-10');
  });

  it('rejeita fuso e instante inválidos com código próprio', () => {
    expect(() => hojeLocal('2026-12-10T00:00:00.000Z', 'Marte/Olimpo')).toThrowError(
      expect.objectContaining({ code: 'fuso-invalido' }),
    );
    expect(() => hojeLocal('não é instante', 'America/Sao_Paulo')).toThrowError(
      expect.objectContaining({ code: 'instante-invalido' }),
    );
    expect(() => converterParaInstante('2026-12-10', '25:00', 'America/Sao_Paulo')).toThrowError(
      expect.objectContaining({ code: 'horario-invalido' }),
    );
  });
});
