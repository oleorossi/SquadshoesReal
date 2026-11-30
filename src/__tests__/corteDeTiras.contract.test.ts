import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(__dirname, '../..');
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8');
const migs = readdirSync(resolve(ROOT, 'supabase/migrations')).filter((n) => n.endsWith('.sql')).sort();

describe('setor Corte de Tiras', () => {
  const enumMig = migs.find((n) => n.includes('corte_tiras_enum'));
  const setorMig = migs.find((n) => n.includes('corte_de_tiras') && !n.includes('enum'));

  it('adiciona o enum numa migration e usa o valor só na seguinte', () => {
    expect(enumMig).toBe('20270101071100_corte_tiras_enum.sql');
    expect(setorMig).toBe('20270101071200_corte_de_tiras.sql');
    expect(read(`supabase/migrations/${enumMig}`)).toContain("ADD VALUE IF NOT EXISTS 'corte_tiras'");
    expect(read(`supabase/migrations/${setorMig}`)).not.toContain('ADD VALUE');
  });

  it('cadastra o setor, a flag começa desligada e a rota da ficha ganha o nome', () => {
    const sql = read(`supabase/migrations/${setorMig}`);
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS requires_corte_tiras boolean NOT NULL DEFAULT false");
    expect(sql).toContain("'Corte de Tiras'");
    expect(sql).toContain("WHEN 'corte de tiras' THEN 'Corte de Tiras'");
    expect(sql).toContain("WHEN 'Corte de Tiras' THEN 2");
    expect(sql).toContain("'corte_tiras'::public.production_stage_enum");
    expect(sql).toContain("'Corte de Tiras', 16, true, 'corte'");
    expect(sql).toContain("WHEN 'Corte de Tiras' THEN 'tiras'");
    expect(sql).toContain("v_canonical text[] := ARRAY[");
    expect(sql).toContain("'Corte Cabedal', 'Corte de Tiras'");
    expect(sql).toContain('set_corte_tiras_config');
    expect(sql).toContain('add_corte_tiras_stage_to_open_ops');
    expect(sql).toContain('SECURITY INVOKER');
    expect(sql).toContain("so.order_number IS DISTINCT FROM 'PV-00264'");
    expect(sql).not.toContain('PV-00249');
    expect(sql).not.toContain('PV-00251');
    expect(sql).not.toContain('LOTE-00004');
    expect(sql).toContain('INSERT INTO public.order_stages');
    expect(sql.toLowerCase()).not.toContain('update public.order_stages');
    expect(sql.toLowerCase()).not.toContain('set requires_corte_tiras = true');
  });

  it('aparece no fluxo, na ficha, no menu e no talão', () => {
    expect(read('src/lib/sectors.ts')).toContain("corte_tiras:      'Corte de Tiras'");
    expect(read('src/lib/taloes.ts')).toContain("'Corte de Tiras'");
    expect(read('src/lib/sectors.ts')).toContain("corte_tiras: 'preparacao'");
    expect(read('src/components/orders/OrdersKanbanBoard.tsx')).toContain("'Corte de Tiras'");
    expect(read('src/lib/taloesComponentes.ts')).toMatch(/'Corte Cabedal',[\s\n]+'Corte de Tiras'/);
    expect(read('src/lib/consumptionSector.ts')).toContain("'Corte de Tiras'");
    expect(read('src/components/production/worksheet/stageOrder.ts')).toContain("'Corte de Tiras': 2");
    expect(read('src/components/technical-sheets/ProductionSectorsTab.tsx')).toContain("{ name: 'Corte de Tiras',   order: 2 }");
    expect(read('src/data/navigation.ts')).toContain("'/engenharia/corte-de-tiras'");
    expect(read('src/App.tsx')).toContain('engenharia/corte-de-tiras');
    expect(read('src/pages/CorteDeTirasConfig.tsx')).toContain('Nenhuma foi marcada automaticamente');
    expect(read('src/components/taloes/FichasTalaoPrintWork.tsx')).toContain('isCorteDeTiras');
    expect(read('src/lib/taloesPrevia.ts')).toContain('TIRAS_SP143');
  });
});

describe('Corte de Tiras — rota da OP (71400)', () => {
  const rotaMig = migs.find((n) => n.includes('corte_tiras_rota_na_op'));

  it('persiste o setor na rota da ficha quando a flag liga, inclusive rota vazia', () => {
    expect(rotaMig).toBe('20270101071400_corte_tiras_rota_na_op.sql');
    const sql = read(`supabase/migrations/${rotaMig}`);
    expect(sql).toContain('with_corte_tiras_if_required');
    expect(sql).toContain('default_route_with_corte_tiras');
    expect(sql).toContain('UPDATE OF production_sectors, requires_corte_tiras');
    expect(sql).toContain('v_sectors := public.with_corte_tiras_if_required(v_sectors, v_item.reference_id)');
    expect(sql).toContain('v_item.reference_id');
    expect(sql).toContain('v_op.reference_id');
    expect(sql).toContain('v_order.reference_id');
    expect(sql).toContain("SET requires_corte_tiras = requires_corte_tiras");
    expect(sql).not.toContain('PV-00249');
    expect(sql).not.toContain('PV-00251');
    expect(sql).not.toContain('LOTE-00004');
    expect(sql.toLowerCase()).not.toContain('update public.order_stages');
  });
});
