import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fichaGradeBlockMessage } from '@/components/production/worksheet/fichaSize';

const SQL = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20270101071000_taloes_split_grade_recompute.sql'),
  'utf8',
);

describe('71000 — split, grade e recompute de rascunho', () => {
  it('aceita 1 talão, escala curva-base e não estoura 22023 no split', () => {
    expect(SQL).toContain('CREATE OR REPLACE FUNCTION public.talao_lots_for_grade(');
    expect(SQL).toContain('CREATE OR REPLACE FUNCTION public.talao_split_grade_fill(');
    expect(SQL).toContain('CREATE OR REPLACE FUNCTION public.split_order_into_lots(p_order_id uuid)');
    expect(SQL).toContain('p_quantity % v_sum = 0 AND p_quantity <> v_sum');
    expect(SQL).not.toMatch(/cabe em 1 talão/);
    expect(SQL).not.toMatch(/ERRCODE = '22023'/);
    expect(SQL).toContain("USING ERRCODE = 'P0001'");
  });

  it('o trigger de auto-talões avisa em vez de engolir o erro em silêncio', () => {
    expect(SQL).toContain('CREATE OR REPLACE FUNCTION public.tg_orders_auto_taloes()');
    expect(SQL).toContain('Auto-talões da OP % falhou e a OP ficou sem talão');
    expect(SQL).toContain('RAISE WARNING');
    expect(SQL).not.toMatch(/EXCEPTION WHEN SQLSTATE '22023' THEN\s+NULL/);
  });

  it('etapas de PV que não está Aprovado/Em Produção não disparam o recompute', () => {
    expect(SQL).toContain('CREATE OR REPLACE FUNCTION public.tg_recompute_production_schedule()');
    expect(SQL).toContain("TG_ARGV[0] = 'stages_change'");
    expect(SQL).toContain("'Aprovado', 'Em Produção'");
    expect(SQL).toContain('recompute_production_schedule(%) não aborta o lançamento');
  });

  it('a regra de grade aceita total múltiplo mesmo com numeração irregular', () => {
    expect(SQL).toContain('CREATE OR REPLACE FUNCTION public.grade_ficha_violation_message(');
    expect(SQL).toContain('grade total cujo total fecha em 12, 15 ou 18');
    expect(SQL).not.toContain('não fecha ficha inteira');
    expect(SQL).not.toContain("order_number = 'PV-00249'");
    expect(SQL).not.toContain('UPDATE public.sale_orders');
    expect(SQL).not.toContain('atelier_settings');
  });
});

describe('grade na tela — mesma regra da migration 71000', () => {
  it('libera 240 com numerações múltiplas de 12 e 120 irregular; recusa 13', () => {
    expect(fichaGradeBlockMessage({
      totalPairs: 240,
      grade: { '34': 24, '35': 24, '36': 48, '37': 48, '38': 36, '39': 36, '40': 24 },
    })).toBeNull();
    expect(fichaGradeBlockMessage({
      totalPairs: 228,
      grade: { '34': 20, '35': 20, '36': 40, '37': 48, '38': 40, '39': 40, '40': 20 },
    })).toBeNull();
    expect(fichaGradeBlockMessage({
      totalPairs: 288,
      grade: { '34': 1, '35': 2, '36': 2, '37': 3, '38': 2, '39': 1, '40': 1 },
    })).toBeNull();
    expect(fichaGradeBlockMessage({
      totalPairs: 13,
      grade: { '34': 2, '35': 3, '36': 4, '37': 4 },
    })).toMatch(/Faltam 2 pares para fechar em 15/);
  });
});
