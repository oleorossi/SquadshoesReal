import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const SQL = readFileSync(
  resolve(ROOT, 'supabase/migrations/20270109200000_fases2_3_auditoria_producao.sql'),
  'utf8',
);

describe('Fases 2 e 3 — auditoria de produção 23/12/2026', () => {
  it('documenta a regra SQL de fechamento da cor e não usa prioridade de cliente', () => {
    expect(SQL).toContain('color_close_deadline');
    expect(SQL).toContain('MIN(COALESCE(p.delivery_deadline, p.billing_anchor))');
    expect(SQL).toContain('Prioridade de cliente NÃO entra');
    expect(SQL).not.toMatch(/client.*priorit|prioridade_cliente|clients\.priority/i);
  });

  it('pin trava só a OP escolhida e o congelamento normaliza posições', () => {
    expect(SQL).toContain('Não pina nenhuma outra OP');
    expect(SQL).toContain('normalize_frozen_sequence_positions');
    expect(SQL).toContain('production_motor_live_blocked');
    expect(SQL).toContain('position_reason');
  });

  it('reserva de material e solado seguem a ordem do motor', () => {
    expect(SQL).toContain('production_motor_order() mo WHERE mo.order_id = mr.order_id');
  });

  it('consulta reversa lê todos os pontos da ficha', () => {
    for (const source of [
      'sheet_materials', 'cabedal', 'forro', 'palmilha', 'solado',
      'solado_cor', 'tira_base', 'componente_direto', 'variante',
      'item_padrao_solado', 'tira_acabada',
    ]) {
      expect(SQL).toContain(`'${source}'`);
    }
  });

  it('custódia grava envio, retorno e ajuste, e o limite da ressalva fica configurável', () => {
    expect(SQL).toContain('contractor_material_custody_movements');
    expect(SQL).toContain('list_contractor_custody_balances');
    expect(SQL).toContain('ressalva_auto_adjust_limit numeric');
    expect(SQL).toContain('trg_custody_from_atelier_kit_movement');
  });

  it('projeção futura usa dia útil, múltiplo, mínimo e caixa', () => {
    expect(SQL).toContain('list_future_stock_projection');
    expect(SQL).toContain('is_business_day');
    expect(SQL).toContain('purchase_multiple');
    expect(SQL).toContain('min_order_quantity');
    expect(SQL).toContain('pairs_per_box_colmeia');
    expect(SQL).toContain('sector_settings');
  });

  it('empenho vivo é reserved/partially_consumed e a OC entra pelo saldo em aberto', () => {
    expect(SQL).toContain("mr.status IN ('reserved', 'partially_consumed')");
    expect(SQL).toContain("COALESCE(mr.metadata ->> 'kind', '') = 'sole_grade'");
    expect(SQL).toContain('quantity_reserved, 0) - COALESCE(mr.quantity_consumed, 0)');
    expect(SQL).toContain('poi.quantity, 0) - COALESCE(poi.received_quantity, 0)');
    expect(SQL).not.toContain("'pending', 'partial', 'shortage'");
  });

  it('não mexe em flags, sequência, nem nos documentos protegidos', () => {
    expect(SQL).not.toMatch(/\bsetval\s*\(/);
    expect(SQL).not.toMatch(/UPDATE\s+.*auto_motor_enabled/i);
    expect(SQL).not.toMatch(/UPDATE\s+.*urgent_release_without_material/i);
    expect(SQL).not.toMatch(/(UPDATE|DELETE|INSERT)[\s\S]{0,120}(PV-00249|PV-00251|LOTE-00004|OC-01396)/);
    expect(SQL).not.toMatch(/CREATE TABLE/i);
  });

  it('permanece depois da Fase 1 e a Fase 1 continua alinhada', () => {
    const files = readdirSync(resolve(ROOT, 'supabase/migrations'))
      .filter((f) => f.endsWith('.sql'))
      .sort();
    expect(files).toContain('20270109200000_fases2_3_auditoria_producao.sql');
    expect(files.indexOf('20270109200000_fases2_3_auditoria_producao.sql')).toBeGreaterThan(
      files.indexOf('20270109190000_fase1_auditoria_producao.sql'),
    );
    const fase1 = readFileSync(
      resolve(ROOT, 'supabase/migrations/20270109190000_fase1_auditoria_producao.sql'),
      'utf8',
    );
    expect(fase1).toContain('v_old := $old$           WHEN g.sole_short AND (NOT g.sole_confirmed OR g.sole_eta > v_today)');
    expect(fase1).not.toMatch(/\$old\$ {9}CASE\n {11}WHEN g\.sole_short/);
  });

  it('telas oferecem ordem de produção e motivo da posição', () => {
    expect(readFileSync(resolve(ROOT, 'src/pages/Orders.tsx'), 'utf8')).toContain('Ordem de produção');
    expect(readFileSync(resolve(ROOT, 'src/pages/SaleOrders.tsx'), 'utf8')).toContain('Ordem de produção');
    expect(readFileSync(resolve(ROOT, 'src/components/label-system/LabelProductionTab.tsx'), 'utf8')).toContain('Ordem de produção');
    expect(readFileSync(resolve(ROOT, 'src/pages/ProducaoSequencia.tsx'), 'utf8')).toContain('positionReason');
    expect(readFileSync(resolve(ROOT, 'src/pages/OndeEUsado.tsx'), 'utf8')).toContain('Onde é usado');
  });
});
