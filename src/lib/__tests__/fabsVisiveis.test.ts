import { describe, expect, it } from 'vitest';
import { fabsVisiveis, rotaSemFab, tituloLongoNoCelular } from '../fabsVisiveis';
import { getDashboardPeriodRange } from '../dashboardPeriod';

describe('fabsVisiveis', () => {
  it('esconde na tela de Lançar (Gestão) e nas subrotas', () => {
    expect(rotaSemFab('/producao/gestao')).toBe(true);
    expect(rotaSemFab('/producao/gestao/historico')).toBe(true);
    expect(rotaSemFab('/producao/gestao-x')).toBe(false);
    expect(fabsVisiveis('/producao/gestao', false)).toBe(false);
  });
  it('esconde com modal, folha ou teclado aberto', () => {
    expect(fabsVisiveis('/dashboard', true)).toBe(false);
    expect(fabsVisiveis('/sales', true)).toBe(false);
  });
  it('mostra nas demais telas sem overlay', () => {
    expect(fabsVisiveis('/dashboard', false)).toBe(true);
    expect(fabsVisiveis('/producao/taloes', false)).toBe(true);
  });
  it('título longo some com o logo no celular', () => {
    expect(tituloLongoNoCelular('Pedidos de compra')).toBe(true);
    expect(tituloLongoNoCelular('Estoque')).toBe(false);
    expect(tituloLongoNoCelular(undefined)).toBe(false);
  });
});

describe('dashboardPeriod — mês em português', () => {
  it('rotula o mês atual em pt-BR', () => {
    const meses = ['janeiro','fevereiro','março','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'];
    const label = getDashboardPeriodRange('current_month').label;
    const [mes, ano] = label.split('/');
    expect(meses).toContain(mes);
    expect(ano).toBe(String(new Date().getFullYear()));
  });
});
