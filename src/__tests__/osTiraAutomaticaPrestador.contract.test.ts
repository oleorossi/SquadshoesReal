/**
 * OS automática de tira de prestador (dono, 07/12/2026).
 * Overlock 5 mm continua interna. Meia cana: 52 m/m.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(path, 'utf8');
const MIG = 'supabase/migrations/20270109030000_os_tira_automatica_prestador.sql';

describe('OS automática de prestador', () => {
  const sql = read(MIG);
  const view = read('src/components/atelier/AtelierStrapsView.tsx');
  const board = read('src/components/artisanal-straps/ArtisanalStrapNeedsBoard.tsx');
  const batch = read('src/pages/ArtisanalStraps.tsx');

  it('desconta OS do motor não cancelada e recusa gerar outra', () => {
    expect(sql).toContain('os_tira_automatica_prestador_20270109030000');
    expect(sql).toContain("so_os.service_order_domain = 'strap'");
    expect(sql).toContain("NOT IN ('cancelado', 'cancelada', 'cancelled')");
    expect(sql).toContain('sum(d.replenishment_required_m) - sum(d.motor_open_m)');
    expect(sql).toContain('Já existe OS do motor para esta demanda');
    expect(sql).toContain('somente_reserva_estoque');
  });

  it('unifica a meia cana em 52 no Ateliê e no motor, sem mexer em receita', () => {
    expect(sql).toContain('yield_m_per_m = 52');
    expect(sql).toContain('strap_group_is_meia_cana');
    expect(sql).toContain('strap_measure_is_meia_cana');
    expect(sql).toContain('v_yield := 52');
    expect(sql).not.toMatch(/UPDATE\s+public\.artisanal_strap_recipes/i);
    expect(sql).not.toMatch(/UPDATE\s+public\.contractors/i);
    expect(sql).not.toMatch(/CREATE TABLE/i);
    expect(sql).not.toContain('aplicar_bloqueio_operador_corte');
  });

  it('a trava de receita vale só no INSERT da versão nova', () => {
    const guard = sql.slice(sql.indexOf('FUNCTION public.tg_validate_artisanal_strap_recipe'));
    expect(guard).toContain("IF TG_OP = 'INSERT' THEN");
    expect(guard).toContain("NEW.executor_type = 'factory'");
    expect(guard).toContain("sempre_fabrica");
    expect(guard).toContain('coalesce(NEW.transformation_cost_per_m, 0) <= 0');
    expect(guard).toContain("v_contractor_norm = 'fabrica'");
    expect(guard).toContain("v_type_norm = 'tira overlock' AND v_width = 5");
    expect(guard).toContain('Só INSERT de versão nova');
  });

  it('o card de prestador abre a OS automática e a overlock segue Produzido', () => {
    expect(view).toContain('OS automática:');
    expect(view).toContain('Produzido');
    expect(view).toContain('Reservar estoque');
    expect(view).not.toContain('Gerar OS');
    expect(board).toContain('Abrir OS');
    expect(board).toContain('Falta prestador padrão');
    expect(board).toContain('lineLacksDefaultContractor');
    expect(board).not.toContain('Gerar OS');
  });

  it('pedido, cliente e semana de faturamento filtram as três telas e ficam na URL', () => {
    const filters = read('src/components/artisanal-straps/StrapContextFilters.tsx');
    const atelier = read('src/components/atelier/AtelierStrapsView.tsx');
    const params = read('src/lib/strapContextFilter.ts');
    expect(filters).toContain('Filtros');
    expect(filters).toContain('Semana de faturamento');
    expect(filters).toContain('md:hidden');
    expect(filters).toContain('md:contents');
    expect(board).toContain('StrapContextFilters');
    expect(batch).toContain('StrapContextFilters');
    expect(atelier).toContain('StrapContextFilters');
    expect(params).toContain("order: 'pv'");
    expect(params).toContain("client: 'cliente'");
    expect(params).toContain("billingWeek: 'semana'");
    expect(params).toContain('isClosedSaleOrder');
  });

  it('o total quebra por filtro inteiro e o chip que não cabe vai para a linha de baixo', () => {
    const chrome = read('src/components/artisanal-straps/StrapOperateChrome.tsx');
    expect(chrome).toContain('whitespace-nowrap">Tira necessária');
    expect(chrome).toContain('max-w-full min-w-0 truncate whitespace-nowrap');
    expect(chrome).toContain('flex min-w-0 flex-1 flex-wrap gap-1');
    expect(chrome).toContain('overflow-x-auto overscroll-x-contain');
    expect(chrome).toContain('from-background to-transparent');
    expect(board).toContain('scopeParts={strapScopeParts');
    expect(batch).toContain('scopeParts={strapScopeParts');
    expect(view).toContain('scopeParts={strapScopeParts');
  });

  it('o lote no celular cabe numa linha e deixa os botões embaixo', () => {
    const card = batch.slice(batch.indexOf('function ProductionBatchCard'));
    expect(card).not.toContain('LOTE · SEMANA');
    expect(card).toContain('semana ${weekLabel}');
    expect(card).toContain('hidden gap-2 sm:inline-flex');
    expect(card).toContain('Iniciar');
    expect(card).toContain('Pausar');
    const titleAt = card.indexOf('semana ${weekLabel}');
    const buttonsAt = card.indexOf('mb-3 flex flex-wrap');
    expect(titleAt).toBeGreaterThan(0);
    expect(buttonsAt).toBeGreaterThan(titleAt);
  });
});
