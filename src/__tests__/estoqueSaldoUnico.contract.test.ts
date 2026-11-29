import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const sql = readFileSync(
  join(__dirname, '../../supabase/migrations/20270101070400_estoque_saldo_unico.sql'),
  'utf8',
);

describe('estoque · saldo único (current_stock espelha quantity)', () => {
  it('gatilho BEFORE copia quantity para current_stock em insert e update', () => {
    expect(sql).toMatch(/NEW\.current_stock := NEW\.quantity/);
    expect(sql).toMatch(/BEFORE INSERT OR UPDATE OF quantity, current_stock ON public\.products/);
  });

  it('alinhamento só escreve current_stock — não mexe em quantity (sem OC automática nem movimento)', () => {
    expect(sql).toMatch(/SET current_stock = quantity/);
    expect(sql).not.toMatch(/SET\s+quantity\s*=/i);
    expect(sql).not.toMatch(/INSERT INTO public\.stock_movements/i);
    expect(sql).not.toMatch(/purchase_orders/i);
  });
});
