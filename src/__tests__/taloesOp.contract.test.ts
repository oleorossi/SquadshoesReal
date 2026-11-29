import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { opsPrevia } from '@/lib/taloesPrevia';
import { fotosFaltando, rotuloOpPvPedido } from '@/lib/taloes';

const SQL = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20270101070500_taloes_op.sql'),
  'utf8',
);

describe('talões — contrato da migration e da prévia', () => {
  it('cria settings, grade do talão e cutover só para OPs novas', () => {
    expect(SQL).toContain('CREATE TABLE IF NOT EXISTS public.production_lot_settings');
    expect(SQL).toContain('cutover_at timestamptz NOT NULL DEFAULT now()');
    expect(SQL).toContain('ADD COLUMN IF NOT EXISTS talao_size integer');
    expect(SQL).toContain('ADD COLUMN IF NOT EXISTS grade jsonb');
    expect(SQL).toContain('order_lot_id');
    expect(SQL).toContain('OR NEW.created_at < v_set.cutover_at');
  });

  it('reescreve split_order_into_lots e expõe apontar_talao / get_taloes_painel', () => {
    expect(SQL).toContain('CREATE OR REPLACE FUNCTION public.split_order_into_lots(p_order_id uuid)');
    expect(SQL).toContain('GRANT EXECUTE ON FUNCTION public.split_order_into_lots(uuid) TO service_role');
    expect(SQL).toContain('CREATE OR REPLACE FUNCTION public.apontar_talao(');
    expect(SQL).toContain('CREATE OR REPLACE FUNCTION public.get_taloes_painel()');
    expect(SQL).toContain("current_setting('app.pointing_lot'");
  });

  it('o painel devolve o nº de pedido/OC do cliente cadastrado no PV', () => {
    expect(SQL).toContain('so.client_order_number');
    expect(SQL).toContain("'pedido_cliente', ops.pedido_cliente");
  });

  it('prévia das 7 OPs abertas traz a OC do cliente e fecha 5.028 pares', () => {
    const ops = opsPrevia();
    expect(ops).toHaveLength(7);
    expect(ops.reduce((s, o) => s + o.quantity, 0)).toBe(5028);
    expect(ops.reduce((s, o) => s + o.lots.reduce((a, l) => a + l.quantity, 0), 0)).toBe(5028);
    const byPv: Record<string, string> = {
      'PV-00250': '36053722',
      'PV-00252': '306866',
      'PV-00255': '306187',
    };
    for (const o of ops) {
      expect(o.pedido_cliente).toBe(byPv[o.pv]);
      expect(rotuloOpPvPedido(o)).toContain(`Ped. cliente ${o.pedido_cliente}`);
    }
    const t06203 = ops.find((o) => o.op === 'OP-2026-06203')!;
    expect(t06203.lots).toHaveLength(10);
    expect(t06203.lots.every((l) => l.quantity === 120)).toBe(true);
  });
});


const SQL_OS = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20270101070600_taloes_os_atelier.sql'),
  'utf8',
);

describe('talões — OS de remessa ao prestador', () => {
  it('não altera atelier_lots nem service_orders existentes', () => {
    expect(SQL_OS).not.toMatch(/UPDATE\s+public\.atelier_lots/i);
    expect(SQL_OS).not.toMatch(/DELETE\s+FROM\s+public\.atelier_lots/i);
    expect(SQL_OS).not.toMatch(/UPDATE\s+public\.service_orders/i);
    expect(SQL_OS).not.toMatch(/INSERT\s+INTO\s+public\.service_orders/i);
  });
  it('cria uma OS oficial (so_number_seq) com vários talões e conferência de volta', () => {
    expect(SQL_OS).toContain('CREATE TABLE IF NOT EXISTS public.atelier_talao_os');
    expect(SQL_OS).toContain("nextval('public.so_number_seq')");
    expect(SQL_OS).toContain('CREATE OR REPLACE FUNCTION public.enviar_os_taloes(');
    expect(SQL_OS).toContain('CREATE OR REPLACE FUNCTION public.receber_talao_os(');
    expect(SQL_OS).toContain('so.client_order_number');
    expect(SQL_OS).toContain('só talões de OPs novas');
  });
});

const FOTO_SQL = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20270101070700_taloes_ficha_foto.sql'),
  'utf8',
);

describe('ficha do talão com foto da sandália', () => {
  it('o painel passa a devolver a foto da cor ou da ref', () => {
    expect(FOTO_SQL).toContain('CREATE OR REPLACE FUNCTION public.get_taloes_painel()');
    expect(FOTO_SQL).toContain('reference_color_variants');
    expect(FOTO_SQL).toContain('ts.images');
    expect(FOTO_SQL).toContain("'photo'");
    expect(FOTO_SQL).toContain("'exact'");
    expect(FOTO_SQL).toContain("'fallback'");
    expect(FOTO_SQL).toContain("'missing'");
  });
  it('a prévia das OPs abertas usa a foto da ref e aponta a cor sem foto específica', () => {
    const ops = opsPrevia();
    const sp143 = ops.find((o) => o.op === 'OP-2026-06203')!;
    expect(sp143.photo?.match).toBe('fallback');
    expect(sp143.photo?.url).toContain('1791732464731-rm6lh2n0pvn.png');
    expect(fotosFaltando(ops).every((f) => f.motivo === 'sem_foto_da_cor')).toBe(true);
    expect(fotosFaltando(ops).map((f) => `${f.ref} ${f.color}`).sort()).toEqual([
      'I701 CHAMPAGNE', 'I90 OFF WHITE', 'I90 ROSADO',
      'INL01 OFF WHITE', 'INL01 ROSADO',
      'SP143 NATURAL', 'SP143 OFF WHITE',
    ]);
  });
});

const BACKFILL_SQL = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20270101070800_backfill_taloes_ops_existentes.sql'),
  'utf8',
);

describe('backfill de talões nas OPs já existentes', () => {
  it('é idempotente, exclui PV-00249/251 e não mexe no Ateliê nem em apontamento', () => {
    expect(BACKFILL_SQL).toContain('CREATE OR REPLACE FUNCTION public.backfill_taloes_ops_existentes()');
    expect(BACKFILL_SQL).toContain("PV-00249");
    expect(BACKFILL_SQL).toContain("PV-00251");
    expect(BACKFILL_SQL).toContain('ja_tem_taloes');
    expect(BACKFILL_SQL).toContain('tem_apontamento');
    expect(BACKFILL_SQL).toContain('atelier_lots');
    expect(BACKFILL_SQL).not.toMatch(/INSERT INTO public\.(atelier_lots|service_orders|material_reservations|accounts_payable)/);
    expect(BACKFILL_SQL).not.toMatch(/UPDATE public\.(orders|atelier_settings|sale_orders)\b/);
    expect(BACKFILL_SQL).toContain('GRANT EXECUTE ON FUNCTION public.backfill_taloes_ops_existentes() TO service_role');
    expect(BACKFILL_SQL).toContain('SELECT public.backfill_taloes_ops_existentes()');
  });
});
