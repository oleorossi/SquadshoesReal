import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SQL = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20270101073600_fardos_filhos_do_talao.sql'),
  'utf8',
);

describe('73600 — fardos filhos do talão (etapa 1, só banco)', () => {
  it('liga ficha_cartoes ao talão com setor talao e número do fardo', () => {
    expect(SQL).toContain('ADD COLUMN IF NOT EXISTS order_lot_id uuid REFERENCES public.order_lots(id) ON DELETE CASCADE');
    expect(SQL).toContain('ADD COLUMN IF NOT EXISTS fardo_n integer');
    expect(SQL).toContain("(setor = 'talao' AND order_lot_id IS NOT NULL AND fardo_n >= 1)");
    expect(SQL).toContain("(setor <> 'talao' AND order_lot_id IS NULL AND fardo_n IS NULL)");
    expect(SQL).toContain('ON public.ficha_cartoes (order_lot_id, fardo_n)');
  });

  it('código do fardo é <talão>-Fnn, igual ao prefixo do talão na tela', () => {
    expect(SQL).toContain("regexp_replace(COALESCE(v_order.order_number, ''), '^OP-[0-9]{4}-', '')");
    expect(SQL).toContain("v_prefix || '-T' || lpad(v_lot.lot_number::text, 2, '0')");
    expect(SQL).toContain("|| '-F' || lpad(v_plan.fardo_n::text, 2, '0')");
  });

  it('grade musical fatia igual; irregular enche por numeração e termina na sobra', () => {
    expect(SQL).toContain('CREATE OR REPLACE FUNCTION public.talao_fardos_plan(p_grade jsonb, p_corrugado integer)');
    expect(SQL).toContain('% v_full = 0');
    expect(SQL).toContain('is_sobra := v_sum < v_c;');
    expect(SQL).toContain('public.resolve_ficha(COALESCE(v_order.quantity, 0)::integer, v_order.grade)');
  });

  it('refazer preserva montador e baixa; fardo nunca bloqueia talão', () => {
    expect(SQL).toContain("(v_keep -> v_code ->> 'montador_id')::uuid");
    expect(SQL).toContain("(v_keep -> v_code ->> 'baixado_em')::timestamptz");
    expect(SQL).toContain('AFTER INSERT OR DELETE OR UPDATE OF grade, quantity, lot_number ON public.order_lots');
    expect(SQL).toContain("RAISE WARNING 'Fardos dos talões da OP % não foram gerados");
    expect(SQL).toContain('BEFORE DELETE ON public.orders');
  });

  it('funções fechadas para anon e o sync só via service_role', () => {
    expect(SQL).toContain('REVOKE ALL ON FUNCTION public.sync_fardos_talao(uuid) FROM PUBLIC, anon, authenticated;');
    expect(SQL).toContain('GRANT EXECUTE ON FUNCTION public.sync_fardos_talao(uuid) TO service_role;');
    expect(SQL).toContain('REVOKE ALL ON FUNCTION public.tg_order_lots_sync_fardos() FROM PUBLIC, anon, authenticated;');
    expect(SQL).toContain('SELECT public.aplicar_bloqueio_operador_corte();');
    expect(SQL).not.toMatch(/CREATE TABLE/i);
  });

  it('backfill só de OPs em produção com talão, sem os PVs protegidos', () => {
    expect(SQL).toContain("o.status = 'Em Produção'");
    expect(SQL).toContain("NOT IN ('PV-00249', 'PV-00251')");
    expect(SQL).not.toContain('LOTE-00004');
  });

  it('cancela só os PM nunca usados do PV-00252', () => {
    expect(SQL).toMatch(/UPDATE public\.ficha_cartoes\s+SET status = 'cancelado'/);
    expect(SQL).toContain("sales_order_number = 'PV-00252'");
    expect(SQL).toContain("AND status = 'emitido'");
    expect(SQL).toContain('AND montador_id IS NULL');
  });

  it('não mexe em pedido, estoque, financeiro nem fechamento', () => {
    for (const t of ['sale_orders SET', 'stock_', 'financial_', 'payable', 'fechamento', 'production_pointings']) {
      expect(SQL).not.toContain(`UPDATE public.${t}`);
    }
    expect(SQL).not.toMatch(/INSERT INTO public\.(production_pointings|stock_movements|financial_entries)/);
  });
});
