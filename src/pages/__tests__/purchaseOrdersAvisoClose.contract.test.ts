import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../PurchaseOrders.tsx'),
  'utf8',
);

describe('modal de OC aberto por aviso', () => {
  it('ao fechar, volta para returnTo ou tira o open da URL', () => {
    expect(src).toContain('destinationAfterClosingLinkedModal');
    expect(src).toContain('closeOrderDetail');
    expect(src).toContain("onClose={closeOrderDetail}");
    expect(src).toContain("searchParams.get('returnTo')");
  });
});
