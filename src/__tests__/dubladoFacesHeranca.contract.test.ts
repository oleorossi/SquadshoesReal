import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Dublado por faces + herança de família (migration 20270101069900).
 *
 * Trava o que garante que o PR fica INERTE até ser ligado: flag desligada por
 * padrão, wrapper que devolve a prévia base intacta, chave de idempotência
 * própria das faces e herança só com inherit_specs.
 */
const sql = readFileSync('supabase/migrations/20270101069900_dublado_faces_heranca_familia.sql', 'utf8');
const dialog = readFileSync('src/components/groups/QuickColorVariantDialog.tsx', 'utf8');
const groupEdit = readFileSync('src/components/groups/GroupEditDialog.tsx', 'utf8');

describe('dublado por faces — inerte até ligar', () => {
  it('flag nasce desligada', () => {
    expect(sql).toMatch(/'dublado_faces_enabled'[\s\S]{0,200}false/u);
    expect(sql).toContain('FUNCTION public.dublado_faces_is_enabled()');
  });

  it('prévia de OC vira wrapper sobre a base renomeada', () => {
    expect(sql).toContain('RENAME TO preview_auto_purchase_orders_base');
    expect(sql).toMatch(/NOT public\.dublado_faces_is_enabled\(\)[\s\S]{0,300}preview_auto_purchase_orders_base/u);
  });

  it('OC de faces tem chave de idempotência própria', () => {
    expect(sql).toContain("auto_pv:dublado:supplier:%s:%s");
  });

  it('herança só age com inherit_specs e respeita personalização', () => {
    expect(sql).toMatch(/inherit_specs boolean NOT NULL DEFAULT false/iu);
    expect(sql).toContain('spec_overrides');
    expect(sql).toContain("IF NOT coalesce(g.inherit_specs, false) THEN");
  });

  it('nova cor valida SKU único e grava código do fornecedor', () => {
    expect(sql).toContain('SKU_ALREADY_EXISTS');
    expect(sql).toContain('FUNCTION public.sku_is_available');
    expect(sql).toContain("app.product_supplier_color_code_explicit_id");
  });
});

describe('telas', () => {
  it('nova cor: SKU sugerido, editável, com aviso de duplicado e código do fornecedor', () => {
    expect(dialog).toContain('Código SKU');
    expect(dialog).toContain('Este SKU já existe');
    expect(dialog).toContain('Código do fornecedor');
    expect(dialog).toContain('Personalizar');
  });

  it('grupo tem aba Família e painel de faces na composição', () => {
    expect(groupEdit).toMatch(/TabsTrigger value="family"/u);
    expect(groupEdit).toContain('<FamilyTechnicalTab');
    expect(groupEdit).toContain('<DubladoFacesPanel');
  });
});
