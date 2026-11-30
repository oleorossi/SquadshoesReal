import { describe, expect, it } from 'vitest';
import {
  avisoAtelieFromHold,
  avisoAtelieHref,
  avisoFichaHref,
  avisoFinanceiroHref,
  avisoOcHref,
  avisoPedidoHref,
  avisoTaloesHref,
  currentLocationPath,
  inferAtelierAvisoSolucao,
  labelForReturnPath,
  matchAtelierJobForAviso,
  parseReturnTo,
  stripReturnTo,
  withReturnTo,
  destinationAfterClosingLinkedModal,
} from '@/lib/avisoHref';

describe('parseReturnTo', () => {
  it('aceita caminho interno com query', () => {
    expect(parseReturnTo('/sales?pv=abc')).toBe('/sales?pv=abc');
    expect(parseReturnTo(encodeURIComponent('/producao/taloes?pv=PV-00255'))).toBe('/producao/taloes?pv=PV-00255');
  });

  it('recusa protocolo, protocol-relative e caminho externo', () => {
    expect(parseReturnTo('https://evil.test/x')).toBeNull();
    expect(parseReturnTo('//evil.test')).toBeNull();
    expect(parseReturnTo('sales')).toBeNull();
    expect(parseReturnTo('/\\evil')).toBeNull();
  });
});

describe('withReturnTo', () => {
  it('acrescenta returnTo e não aninha', () => {
    const href = withReturnTo('/terceirizados?tab=receber', '/sales?pv=1&returnTo=/a-fazer');
    expect(href).toContain('tab=receber');
    expect(href).toContain(encodeURIComponent('/sales?pv=1'));
    expect(href).not.toMatch(/returnTo=.*returnTo/);
    expect(withReturnTo(href, '/sales?pv=1')).toBe(href);
  });

  it('ignora origem vazia ou inválida', () => {
    expect(withReturnTo('/estoque', '')).toBe('/estoque');
    expect(withReturnTo('/estoque', 'https://x.test')).toBe('/estoque');
  });
});

describe('stripReturnTo e rótulos', () => {
  it('remove só o parâmetro returnTo', () => {
    expect(stripReturnTo('/sales?pv=1&returnTo=%2Fa-fazer')).toBe('/sales?pv=1');
    expect(currentLocationPath('/sales', '?pv=1')).toBe('/sales?pv=1');
  });

  it('nomeia a tela de origem', () => {
    expect(labelForReturnPath('/sales?pv=1')).toBe('Pedidos');
    expect(labelForReturnPath('/terceirizados?tab=receber')).toBe('Ateliê');
    expect(labelForReturnPath('/algo-novo')).toBe('tela de origem');
  });
});

describe('solução do aviso de cabedal', () => {
  it('abre Receber no aviamento quando ainda não houve recebimento', () => {
    const s = inferAtelierAvisoSolucao('Ateliê — aviamento ainda sem recebimento (0/960)');
    expect(s).toEqual({ tab: 'receber', acao: 'receber', setor: 'aviamento' });
    expect(avisoAtelieFromHold({
      orderNumber: 'PV-00255',
      referenceCode: 'SP143',
      color: 'NATURAL',
      itemId: 'item-nat',
      reason: 'Ateliê — aviamento ainda sem recebimento (0/960)',
    })).toBe(
      '/terceirizados?tab=receber&pedido=PV-00255&ref=SP143&cor=NATURAL&item=item-nat&setor=aviamento&acao=receber',
    );
  });

  it('abre Corte quando o lote ainda não foi enviado', () => {
    const s = inferAtelierAvisoSolucao('Ateliê — costura aguardando corte (status: awaiting_cut)');
    expect(s).toEqual({ tab: 'corte', acao: 'enviar', setor: 'costura_cabedal' });
  });

  it('monta os demais deep links do padrão', () => {
    expect(avisoAtelieHref({ tab: 'receber', pedido: 'PV-00264' })).toBe(
      '/terceirizados?tab=receber&pedido=PV-00264',
    );
    expect(avisoTaloesHref({ pv: 'PV-00255', aba: 'os', acao: 'receber' })).toBe(
      '/producao/taloes?pv=PV-00255&aba=os&acao=receber',
    );
    expect(avisoFichaHref({ sheetId: 'sheet-1', tab: 'media', cor: 'OFF WHITE' })).toBe(
      '/fichas-tecnicas?ref=sheet-1&tab=media&cor=OFF+WHITE',
    );
    expect(avisoOcHref({ orderNumber: 'OC-00010', id: 'po-1' })).toBe(
      '/purchase-orders?q=OC-00010&open=po-1',
    );
    expect(avisoPedidoHref('sale-1')).toBe('/sales?pv=sale-1');
    expect(avisoFinanceiroHref({ tab: 'payable', status: 'overdue' })).toBe(
      '/financeiro?tab=payable&status=overdue',
    );
  });
});

describe('matchAtelierJobForAviso', () => {
  const lots = [
    {
      reference_code: 'SP143',
      color: 'NATURAL',
      jobs: [
        { id: 'j1', sale_order_item_id: 'item-nat', order_number: 'PV-00255', sector: 'aviamento' },
        { id: 'j2', sale_order_item_id: 'item-nat', order_number: 'PV-00255', sector: 'costura_cabedal' },
      ],
    },
    {
      reference_code: 'SP143',
      color: 'OFF WHITE',
      jobs: [
        { id: 'j3', sale_order_item_id: 'item-off', order_number: 'PV-00255', sector: 'aviamento' },
      ],
    },
  ];

  it('prioriza item + setor do aviso', () => {
    const hit = matchAtelierJobForAviso(lots, {
      itemId: 'item-nat',
      ref: 'SP143',
      cor: 'NATURAL',
      pedido: 'PV-00255',
      setor: 'aviamento',
    });
    expect(hit?.job.id).toBe('j1');
  });

  it('casa por referência e cor quando o item não veio', () => {
    const hit = matchAtelierJobForAviso(lots, { ref: 'SP143', cor: 'OFF WHITE' });
    expect(hit?.job.id).toBe('j3');
  });
});


describe('destinationAfterClosingLinkedModal', () => {
  it('volta para A fazer quando a OC foi aberta por um aviso', () => {
    expect(destinationAfterClosingLinkedModal('po-1', '/a-fazer')).toEqual({
      type: 'return',
      href: '/a-fazer',
    });
  });

  it('tira o open da URL quando não há returnTo', () => {
    expect(destinationAfterClosingLinkedModal('po-1', null)).toEqual({ type: 'clear-open' });
  });

  it('só fecha quando o modal não veio do parâmetro open', () => {
    expect(destinationAfterClosingLinkedModal(null, '/a-fazer')).toEqual({ type: 'close' });
  });

  it('recusa returnTo externo', () => {
    expect(destinationAfterClosingLinkedModal('po-1', 'https://evil.test')).toEqual({ type: 'clear-open' });
  });
});
