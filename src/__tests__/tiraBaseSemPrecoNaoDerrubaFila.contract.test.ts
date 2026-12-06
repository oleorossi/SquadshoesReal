import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const MIG = resolve(
  __dirname,
  '../../supabase/migrations/20270107010000_tira_base_sem_preco_nao_derruba_fila.sql',
);
const MARKER = 'tira_base_preco_unit_price_20270107010000';

describe('Tira artesanal (Meia Cana): base sem purchase_price não derruba a fila do PV', () => {
  const sql = readFileSync(MIG, 'utf8');

  it('preço da contribuição: purchase_price, senão unit_price (PV-00268 NL03: GLOW METALIC Champagne)', () => {
    expect(sql).toContain(
      'v_price := coalesce(nullif(v_product.purchase_price, 0), nullif(v_product.unit_price, 0), 0);',
    );
  });

  it('sem preço algum a contribuição vira provisória (OC draft) em vez de linha aprovada com preço 0', () => {
    expect(sql).toContain('v_provisional := v_supplier.id IS NULL OR v_price <= 0;');
  });

  it('procura o trecho exato do corpo vivo, falha alto se divergiu e é idempotente pelo marcador', () => {
    expect(sql).toContain("v_old_price text := 'v_price := coalesce(v_product.purchase_price, 0);';");
    expect(sql).toContain("v_old_prov text := 'v_provisional := v_supplier.id IS NULL;';");
    expect(sql).toMatch(/IF v_hits IS DISTINCT FROM 1 THEN\s+RAISE EXCEPTION/);
    expect(sql).toContain(`position('${MARKER}' IN v_def) > 0`);
    expect(sql).toContain('pg_get_functiondef(v_fn)');
    expect(sql).toContain('upsert_strap_purchase_contribution(uuid,uuid,uuid,numeric,date,date,integer,integer,smallint,uuid)');
  });

  it('o trecho antigo existe na definição original do motor (corpo vivo só divergiu por patches posteriores)', () => {
    const engine = readFileSync(
      resolve(__dirname, '../../supabase/migrations/20270101003200_artisanal_straps_operational_engine.sql'),
      'utf8',
    );
    expect(engine).toContain('v_price := coalesce(v_product.purchase_price, 0);');
    expect(engine).toContain('v_provisional := v_supplier.id IS NULL;');
  });

  it('não aplica dado nem liga flags: sem INSERT/UPDATE/DELETE e sem auto_motor_enabled', () => {
    const code = sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
    expect(code).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/i);
    expect(code).not.toMatch(/auto_motor_enabled|urgent_release_without_material|setval/i);
  });
});
