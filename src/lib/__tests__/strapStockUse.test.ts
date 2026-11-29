import { describe, expect, it } from 'vitest';
import { formatStrapStockUse } from '@/lib/strapStockUse';

describe('formatStrapStockUse', () => {
  it('mostra uso e falta no formato combinado', () => {
    expect(formatStrapStockUse(50, 336.4)).toBe('usa 50 m do estoque, falta 336,4 m');
  });

  it('trata valores vazios como zero', () => {
    expect(formatStrapStockUse(null, undefined)).toBe('usa 0 m do estoque, falta 0 m');
  });
});
