import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const read = (path: string) => readFileSync(resolve(ROOT, path), 'utf8');
const MIG = read('supabase/migrations/20270109220000_unificacao_motor_tiras_calcadista.sql');

describe('Unificação do motor de tiras', () => {
  it('delega metragem e napa para função canônica sem criar overload', () => {
    expect(MIG).toContain('CREATE OR REPLACE FUNCTION public.calculate_strap_line_required_m(');
    expect(MIG).toContain('CREATE OR REPLACE FUNCTION public.calculate_strap_base_napa_m(');
    expect(MIG).toContain('SELECT public.calculate_strap_line_required_m(p_line, p_quantity, p_grade);');
    expect(MIG).toContain('v_required := public.calculate_strap_line_required_m(v_strap, p_order_quantity, p_order_grade);');
    expect(MIG).toContain('calculate_strap_base_napa_m');
    expect(MIG).not.toMatch(/CREATE FUNCTION public\.calculate_strap_line_required_m/);
    expect(MIG).not.toMatch(/CREATE FUNCTION public\.calculate_strap_base_napa_m/);
    expect(MIG).toContain("left(g.key, 1) <> '_'");
    expect(MIG).toContain('round((v_total_cm * (p_order_quantity / v_grade_total)) / 100, 4)');
    expect(MIG).not.toMatch(/CREATE TABLE/i);
  });

  it('list_atelier_strap_shortages usa origem canônica e pedido fechado', () => {
    const fn = MIG.slice(MIG.indexOf('CREATE OR REPLACE FUNCTION public.list_atelier_strap_shortages'));
    expect(fn).toContain('public.canonical_strap_measure_origin');
    expect(fn).toContain('public.is_closed_sale_order_status(so.status)');
    expect(fn).toContain('r.confirmed_yield_m_per_m');
    expect(fn).toContain('public.calculate_strap_base_napa_m');
    expect(fn).not.toContain("ELSE 'fabrica'");
  });

  it('DemandCard e artisanalStrapNeeds não exibem napa da metragem bruta quando a falta é 0', () => {
    const page = read('src/pages/ArtisanalStraps.tsx');
    const needs = read('src/lib/artisanalStrapNeeds.ts');
    const card = page.slice(page.indexOf('function DemandCard'));
    expect(card).toContain('strapNapaFromEngine');
    expect(card).toContain('shortageM: shortage');
    expect(card).not.toContain('shortage > 0 ? shortage : required');
    expect(needs).toContain('strapNapaFromEngine');
    expect(needs).toContain('shortageM <= 0');
    expect(needs).not.toContain('neededStrapM / yieldPerM');
  });

  it('RPCs legadas têm EXECUTE revogado de authenticated e anon', () => {
    expect(MIG).toContain('REVOKE ALL ON FUNCTION public.generate_atelier_strap_service(uuid, uuid, numeric, uuid, uuid, numeric) FROM PUBLIC, anon, authenticated');
    expect(MIG).toContain('REVOKE ALL ON FUNCTION public.generate_atelier_strap_purchase_and_service(uuid, uuid, numeric, uuid, uuid, numeric) FROM PUBLIC, anon, authenticated');
    expect(read('src/hooks/useAtelierStraps.ts')).not.toContain("rpc('generate_atelier_strap_service'");
  });

  it('o texto antigo de que a fábrica não corta tira saiu das telas', () => {
    const files = [
      'src/pages/ArtisanalStraps.tsx',
      'src/lib/materialConsumptionReport.ts',
      'src/lib/strapConsumptionDisplay.ts',
      'src/components/sale-orders/ArtisanalStrapRollCutBlock.tsx',
      'src/components/artisanal-straps/ArtisanalStrapEditor.tsx',
    ];
    for (const file of files) {
      expect(read(file)).not.toContain('a fábrica não corta tira');
    }
    expect(read('src/pages/ArtisanalStraps.tsx')).toContain(
      'Na fábrica é produzida apenas a tira overlock 5 mm; as demais tiras seguem para prestador',
    );
  });

  it('a view operacional expõe os campos do motor e o diálogo morto saiu', () => {
    expect(MIG).toContain('d.gross_required_m,');
    expect(MIG).toContain('d.replenishment_required_m AS shortage_m');
    expect(MIG).toContain('GRANT SELECT ON TABLE public.v_strap_demands_operational TO authenticated');
    expect(MIG).toContain('REVOKE ALL ON TABLE public.v_strap_demands_operational FROM anon');
    expect(existsSync(resolve(ROOT, 'src/components/purchase/GeneratePurchaseOrdersDialog.tsx'))).toBe(false);
  });
});
