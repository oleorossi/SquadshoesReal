import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const SQL = readFileSync(
  resolve(ROOT, 'supabase/migrations/20270109190000_fase1_auditoria_producao.sql'),
  'utf8',
);

describe('Fase 1 — auditoria de produção 23/12/2026', () => {
  it('deixa uma única assinatura canônica de sale_order_item_strap_needs', () => {
    expect(SQL).toContain('DROP FUNCTION IF EXISTS public.sale_order_item_strap_needs(uuid, jsonb, numeric)');
    expect(SQL).toContain('CREATE OR REPLACE FUNCTION public.sale_order_item_strap_needs_scoped');
    expect(SQL).toContain('sale_order_item_strap_needs_scoped(p_item_id, p_grade, p_quantity)');
    expect(SQL).toContain('FROM public.sale_order_item_strap_needs(p_item_id) sn');
    expect(SQL).not.toMatch(/CREATE OR REPLACE FUNCTION public\.sale_order_item_strap_needs\(/);
  });

  it('não trata OC vencida como chegada hoje e segura a Solagem sem data confirmada', () => {
    expect(SQL).toContain('po.promised_date >= public.br_today()');
    expect(SQL).not.toContain('GREATEST(public.br_today(), COALESCE(');
    expect(SQL).toContain("THEN 'aguardando_solado'");
    expect(SQL).toContain('sole_arrival_confirmed');
    expect(SQL).toContain("b.sector = 'Solagem' AND gt.sole_short AND NOT gt.sole_confirmed");
    expect(SQL).toContain('po_1.promised_date >= CURRENT_DATE');
  });

  it('a âncora insert sole começa no WHEN, porque o CASE já abriu no wait_reason', () => {
    const oldAnchor = SQL.match(/v_old := \$old\$           WHEN g\.sole_short[\s\S]*?\$old\$;/)?.[0] ?? '';
    const newAnchor = SQL.match(/v_new := \$new\$           WHEN g\.sole_short[\s\S]*?\$new\$;/)?.[0] ?? '';
    expect(oldAnchor.startsWith('v_old := $old$           WHEN g.sole_short AND (NOT g.sole_confirmed OR g.sole_eta > v_today)')).toBe(true);
    expect(newAnchor.startsWith('v_new := $new$           WHEN g.sole_short AND (NOT g.sole_confirmed OR g.sole_eta > v_today)')).toBe(true);
    expect(SQL).not.toMatch(/\$old\$         CASE\n           WHEN g\.sole_short/);
    expect(SQL).not.toMatch(/\$new\$         CASE\n           WHEN g\.sole_short/);
    expect(oldAnchor).toContain("\n             THEN 'aguardando_solado'\n         END,");
    expect(newAnchor).toContain("\n             THEN 'aguardando_solado'\n         END,");

    // Simula os replace() do bloco $patch_gate$ na ordem em que a migration os aplica.
    const gate = SQL.slice(SQL.indexOf('DO $patch_gate$'), SQL.indexOf('$patch_gate$;'));
    const blocks = [...gate.matchAll(/v_(?:old|new) := \$(?:old|new)\$([\s\S]*?)\$(?:old|new)\$;/g)].map((m) => m[1]);
    expect(blocks).toHaveLength(8);
    const tail = '\n         (SELECT MAX(a.date) FROM _rq_out a WHERE a.order_id = q.order_id),\n         v_run, now()';
    let def = `${blocks[0]}\n${blocks[2]}\n${blocks[4]}${tail}`;
    for (const [from, to] of [[0, 1], [2, 3], [4, 5]] as const) {
      expect(def.includes(blocks[from])).toBe(true);
      def = def.replace(blocks[from], blocks[to]);
    }
    const insertOld = blocks[6];
    const insertNew = blocks[7];
    expect(insertOld.startsWith('           WHEN g.sole_short')).toBe(true);
    expect(def.includes(insertOld)).toBe(true);
    expect(def.includes(`         CASE\n${insertOld}`)).toBe(false);
    def = def.replace(insertOld, insertNew);
    expect(def).toContain('COALESCE(g.sole_confirmed, false)');
  });

  it('grava recibo, data e quantidade no recebimento parcial e total', () => {
    expect(SQL).toContain('record_generic_purchase_receipt');
    expect(SQL).toContain('INSERT INTO public.purchase_receipts');
    expect(SQL).toContain('INSERT INTO public.purchase_receipt_items');
    expect(SQL).toContain('received_date = COALESCE(');
    expect(SQL).toContain("ELSE 'parcial' END");
  });

  it('registra alerta crítico quando o consumo da finalização falha', () => {
    expect(SQL).toContain('consumo_finalizacao_falhou');
    expect(SQL).toContain('record_op_reserve_failure_alert');
    expect(SQL).toContain('RAISE WARNING');
  });

  it('não mexe em flags, sequência, nem nos documentos protegidos', () => {
    expect(SQL).not.toMatch(/\bsetval\b/);
    expect(SQL).not.toMatch(/setval\s*\(/);
    expect(SQL).not.toMatch(/UPDATE\s+.*auto_motor_enabled/i);
    expect(SQL).not.toMatch(/UPDATE\s+.*urgent_release_without_material/i);
    expect(SQL).not.toMatch(/(UPDATE|DELETE|INSERT)[\s\S]{0,80}(PV-00249|PV-00251|LOTE-00004|OC-01396)/);
    expect(SQL).not.toMatch(/CREATE TABLE/i);
  });

  it('a migration da Fase 1 continua depois do ponto n=2', () => {
    const files = readdirSync(resolve(ROOT, 'supabase/migrations'))
      .filter((f) => f.endsWith('.sql'))
      .sort();
    expect(files).toContain('20270109190000_fase1_auditoria_producao.sql');
    expect(files.indexOf('20270109200000_fases2_3_auditoria_producao.sql')).toBeGreaterThan(
      files.indexOf('20270109190000_fase1_auditoria_producao.sql'),
    );
  });
});
