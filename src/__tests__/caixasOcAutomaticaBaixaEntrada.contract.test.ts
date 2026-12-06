import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const MIGRATION = resolve(
  __dirname,
  '../../supabase/migrations/20270104060000_caixas_oc_automatica_e_baixa_na_entrada.sql',
);
const sql = readFileSync(MIGRATION, 'utf8');
const code = sql.replace(/--[^\n]*/g, '');

describe('migration 20270104060000 — caixas na OC automática e baixa na entrada', () => {
  it('não cria tabela nem mexe em sequência ou flags do motor', () => {
    expect(code).not.toMatch(/\bCREATE\s+TABLE\b/i);
    expect(code).not.toMatch(/\bsetval\b/i);
    expect(code).not.toMatch(/auto_motor_enabled|urgent_release_without_material/);
    expect(code).not.toMatch(/LOTE-00004/);
  });

  it('flag de caixas nasce desligada e não sobrescreve valor existente', () => {
    expect(code).toMatch(/'auto_purchase_boxes_enabled', 'false'::jsonb/);
    expect(code).toMatch(/ON CONFLICT \(key\) DO NOTHING/);
    expect(code).toMatch(/public\.auto_purchase_boxes_is_enabled\(\) THEN/);
  });

  it('caixas só entram no escopo da OC própria do PV e sem derrubar os materiais', () => {
    expect(code).toMatch(/AND v_auto\s+AND public\.auto_purchase_boxes_is_enabled\(\)/);
    expect(code).toMatch(/RAISE WARNING 'caixas na OC automática falharam/);
    expect(code).toMatch(/'preco_de_compra_ausente'/);
  });

  it('itens de OC respeitam o XOR produto/caixa e o digest antigo não muda', () => {
    expect(code).toMatch(/\(items\.product_id IS NULL\) <> \(items\.box_type_id IS NULL\)/);
    expect(code).toMatch(
      /CASE WHEN poi\.box_type_id IS NOT NULL\s+THEN jsonb_build_object\('box_type_id', poi\.box_type_id\)\s+ELSE '\{\}'::jsonb END/,
    );
  });

  it('complemento da baixa nunca deixa saldo negativo nem derruba a entrada', () => {
    expect(code).toMatch(/v_change := LEAST\(v_pending, v_stock\)/);
    expect(code).toMatch(/GREATEST\(0, quantity - v_change\)/);
    expect(code).toMatch(/RAISE WARNING 'complemento da baixa de embalagem falhou/);
    expect(code).toMatch(/AFTER UPDATE OF quantity ON public\.box_types/);
    expect(code).toMatch(/WHEN \(NEW\.quantity > OLD\.quantity\)/);
    expect(code).toMatch(/app\.packaging_completing/);
    expect(code).toMatch(/ARRAY\['PV-00249', 'PV-00251'\]/);
  });
});
