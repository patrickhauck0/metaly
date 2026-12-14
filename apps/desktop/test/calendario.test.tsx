// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  criarMateria, criarTarefa, DISPONIBILIDADE_PADRAO, hojeLocal, somarDias,
  type Tarefa,
} from '@estudos/core';
import { Calendario } from '../src/ui/Calendario';
import {
  gradeDoMes, horarioDeMinutos, minutosDeHorario, minutosParaPx,
  navegarCalendario, posicionarBlocos, pxParaMinutos, snapMinutos,
  somarMeses, tituloPeriodo,
} from '../src/ui/calendario-logica';
import { ModalConfiguracoes, configuracoesPadrao } from '../src/ui/Configuracoes';
import { PREFERENCIAS_PADRAO } from '../src/ui/tema';

const fuso = 'America/Sao_Paulo';
const hoje = hojeLocal(new Date().toISOString(), fuso);
const agora = new Date().toISOString();

function tarefa(id: string, titulo: string, data: string, extra: Partial<Tarefa> = {}): Tarefa {
  return { ...criarTarefa({ titulo, data }, { id, agora }), ...extra };
}

afterEach(() => cleanup());

describe('lógica pura do calendário', () => {
  it('snap de 15min e conversão minutos<->pixel/horário', () => {
    expect(snapMinutos(7)).toBe(0);
    expect(snapMinutos(8)).toBe(15);
    expect(snapMinutos(14 * 60 + 53)).toBe(15 * 60);
    expect(snapMinutos(-30)).toBe(0);
    expect(snapMinutos(24 * 60)).toBe(24 * 60 - 15);
    expect(horarioDeMinutos(9 * 60 + 30)).toBe('09:30');
    expect(minutosDeHorario('23:45')).toBe(23 * 60 + 45);
    expect(pxParaMinutos(minutosParaPx(90))).toBeCloseTo(90);
  });

  it('sobreposições dividem largura em colunas; sequenciais reutilizam', () => {
    const blocos = posicionarBlocos([
      tarefa('a', 'A', hoje, { horario: '09:00', duracaoEstimadaMin: 60 }),
      tarefa('b', 'B', hoje, { horario: '09:30', duracaoEstimadaMin: 60 }),
      tarefa('c', 'C', hoje, { horario: '09:45', duracaoEstimadaMin: 15 }),
      tarefa('d', 'D', hoje, { horario: '11:00' }),
      tarefa('e', 'E', hoje),
    ]);
    const porId = new Map(blocos.map((b) => [b.tarefa.id, b]));
    expect(blocos).toHaveLength(4); // sem horário fica fora da grade
    expect(porId.get('a')).toMatchObject({ coluna: 0, colunas: 3 });
    expect(porId.get('b')).toMatchObject({ coluna: 1, colunas: 3 });
    expect(porId.get('c')).toMatchObject({ coluna: 2, colunas: 3 });
    expect(porId.get('d')).toMatchObject({ coluna: 0, colunas: 1, fimMin: 11 * 60 + 30 });
  });

  it('grade do mês cobre 6 semanas seg–dom com vizinhos apagados', () => {
    const celulas = gradeDoMes('2026-12-11');
    expect(celulas).toHaveLength(42);
    expect(celulas[0].data).toBe('2026-11-30'); // segunda
    expect(celulas[0].doMes).toBe(false);
    expect(celulas.filter((c) => c.doMes)).toHaveLength(31);
    expect(celulas.find((c) => c.data === '2026-12-11')?.doMes).toBe(true);
  });

  it('navegação por vista e título do período em pt-BR', () => {
    expect(navegarCalendario('dia', '2026-12-11', 1)).toBe('2026-12-12');
    expect(navegarCalendario('semana', '2026-12-11', -1)).toBe('2026-12-04');
    expect(navegarCalendario('mes', '2026-01-31', 1)).toBe('2026-02-28');
    expect(somarMeses('2026-12-15', 1)).toBe('2027-01-15');
    expect(tituloPeriodo('mes', '2026-12-11')).toBe('dezembro de 2026');
    expect(tituloPeriodo('semana', '2026-12-11')).toContain('dezembro');
  });
});

function renderCalendario(tarefas: Tarefa[], acoes = {
  selecionar: vi.fn(), criarEm: vi.fn(), mover: vi.fn(),
}) {
  const materia = criarMateria(
    { nome: 'Redes', cor: '#25636B', ordem: 0 }, { id: 'm1' },
  );
  render(
    <Calendario tarefas={tarefas} materias={[materia]} busca=""
      filtroMateriaId={null} selecionadaId={null}
      disponibilidade={DISPONIBILIDADE_PADRAO} fuso={fuso} acoes={acoes} />,
  );
  return acoes;
}

describe('vista Calendário', () => {
  it('semana mostra bloco com horário, faixa sem horário e agulha do agora', () => {
    renderCalendario([
      tarefa('t1', 'Estudar redes', hoje, {
        horario: '14:00', duracaoEstimadaMin: 60, materiaId: 'm1',
      }),
      tarefa('t2', 'Ler capítulo', hoje),
    ]);
    expect(screen.getByRole('button', { name: /Estudar redes.*14:00/ }))
      .toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Ler capítulo.*sem horário/ }))
      .toBeInTheDocument();
    expect(screen.getByLabelText('Tarefas sem horário')).toBeInTheDocument();
    // Agulha: rótulo com o horário atual na coluna de hoje.
    const rotuloAgora = new Date().toLocaleTimeString('pt-BR', {
      hour: '2-digit', minute: '2-digit',
    });
    // Via testid: ao meio-dia (ou em hora cheia) o mesmo texto também
    // aparece no eixo de horários e getByText fica ambíguo.
    expect(screen.getByTestId('agulha-agora')).toHaveTextContent(rotuloAgora);
  });

  it('clicar em slot vazio da grade cria no dia/horário com snap', () => {
    const acoes = renderCalendario([]);
    const coluna = document.querySelector(`[data-coluna-data="${hoje}"]`);
    expect(coluna).not.toBeNull();
    // jsdom: rect zerado; clientY=100px => 125min => snap 120 => 02:00.
    fireEvent.click(coluna as HTMLElement, { clientY: 100 });
    expect(acoes.criarEm).toHaveBeenCalledWith(hoje, '02:00');
  });

  it('mês mostra chips, +N mais e navega para o dia', async () => {
    const tarefas = Array.from({ length: 6 }, (_, i) => tarefa(
      `t${i}`, `Tarefa ${i}`, hoje, { horario: `0${i}:00` },
    ));
    renderCalendario(tarefas);
    await userEvent.click(screen.getByRole('button', { name: 'Mês' }));
    expect(screen.getByRole('button', { name: /Tarefa 0/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '+2 mais' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '+2 mais' }));
    // Vista Dia: seletor marca Dia e o título é o dia de hoje.
    expect(screen.getByRole('button', { name: 'Dia' }))
      .toHaveAttribute('aria-pressed', 'true');
  });

  it('agenda agrupa por dia com hoje destacado', async () => {
    renderCalendario([
      tarefa('t1', 'Hoje cedo', hoje, { horario: '08:00' }),
      tarefa('t2', 'Amanhã', somarDias(hoje, 1), { horario: '09:00' }),
    ]);
    await userEvent.click(screen.getByRole('button', { name: 'Agenda' }));
    expect(screen.getByRole('button', { name: /Hoje cedo/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Amanhã/ })).toBeInTheDocument();
    expect(screen.getByText(/· hoje/)).toBeInTheDocument();
  });
});

describe('aparência encontrável nas configurações', () => {
  it('seção Aparência no topo com tema segmentado e presets nomeados', async () => {
    const aoMudar = vi.fn();
    render(
      <ModalConfiguracoes configuracoes={configuracoesPadrao(fuso)}
        preferencias={PREFERENCIAS_PADRAO} aoMudarPreferencias={aoMudar}
        aoSalvar={vi.fn(async () => undefined)} aoFechar={vi.fn()} />,
    );
    expect(screen.getByRole('heading', { name: 'Aparência' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: /Escuro/ }));
    expect(aoMudar).toHaveBeenCalledWith(
      expect.objectContaining({ tema: 'escuro' }),
    );
    await userEvent.click(screen.getByRole('radio', { name: 'Preset Terracota' }));
    expect(aoMudar).toHaveBeenCalledWith(
      expect.objectContaining({ preset: 'terracota' }),
    );
    for (const nome of ['Musgo', 'Petróleo', 'Ocre', 'Violeta', 'Rosa', 'Azul', 'Grafite']) {
      expect(screen.getByRole('radio', { name: `Preset ${nome}` }))
        .toBeInTheDocument();
    }
  });
});
