import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

describe('avisos clicáveis (contrato)', () => {
  it('o painel de cabedal usa o deep link de recebimento do Ateliê', () => {
    const panel = read('src/components/sale-orders/SaleOrderCabedalHoldPanel.tsx');
    expect(panel).toContain('avisoAtelieFromHold');
    expect(panel).toContain('AvisoLink');
  });

  it('a aba Receber honra pedido, ref, cor, item e abre o formulário', () => {
    const receber = read('src/components/atelier/AtelierReceberPanel.tsx');
    expect(receber).toContain("params.get('pedido')");
    expect(receber).toContain("params.get('ref')");
    expect(receber).toContain("params.get('cor')");
    expect(receber).toContain("params.get('item')");
    expect(receber).toContain("params.get('acao')");
    expect(receber).toContain('AtelierReceiptDialog');
    expect(receber).toContain('matchAtelierJobForAviso');
  });

  it('o layout mostra Voltar para a tela de origem', () => {
    expect(read('src/components/layout/AppLayout.tsx')).toContain('<AvisoVoltar');
  });
});
