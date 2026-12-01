import { describe, expect, it } from 'vitest';
import { classifySaidaQuery, matchesPvNumber, normalizePvNumber, suggestedDestino } from '@/lib/saidaLookup';
import { EXPEDIR_CONFIRM_WORD, expedirBlockedReason, isExpedirConfirmWord } from '@/lib/saidaExpedir';
import { findPedidosByQuery, isPedidoPronto, pedidosHojeNoChao, type SaidaPedido } from '@/lib/saidaPedidos';

const pv = (over: Partial<SaidaPedido> = {}): SaidaPedido => ({
  id: over.id ?? 'id-1',
  order_version: 1,
  order_number: over.order_number ?? 'PV-00257',
  client_name: over.client_name ?? 'LNG CALCADOS',
  client_cnpj: null,
  status: over.status ?? 'Faturado',
  delivery_deadline: over.delivery_deadline ?? '2026-10-01',
  packaging_mode: 'Padrão',
  items: over.items ?? [],
  total_pairs: over.total_pairs ?? 120,
  production_orders: over.production_orders ?? [],
});

describe('busca da Saída', () => {
  it('reconhece talão, PV e texto livre', () => {
    expect(classifySaidaQuery('06277-T01')).toBe('talao');
    expect(classifySaidaQuery('SQ:TALAO:OP-2026-0412:T02')).toBe('talao');
    expect(classifySaidaQuery('PV-00257')).toBe('pv');
    expect(classifySaidaQuery('257')).toBe('pv');
    expect(classifySaidaQuery('LNG')).toBe('texto');
  });

  it('normaliza o número do PV', () => {
    expect(normalizePvNumber('257')).toBe('PV-00257');
    expect(normalizePvNumber('pv 257')).toBe('PV-00257');
    expect(normalizePvNumber('PV-00257')).toBe('PV-00257');
    expect(matchesPvNumber('PV-00257', '257')).toBe(true);
  });

  it('sugere prestador para talão e cliente para PV', () => {
    expect(suggestedDestino('talao')).toBe('prestador');
    expect(suggestedDestino('pv')).toBe('cliente');
  });

  it('acha PV antigo só pela busca, não na lista de hoje', () => {
    const antigo = pv({ delivery_deadline: '2026-10-01', production_orders: [] });
    const atual = pv({
      id: 'id-2',
      order_number: 'PV-00999',
      delivery_deadline: '2026-12-10',
      production_orders: [{ status: 'Em Produção' }],
    });
    const today = '2026-12-01';
    expect(pedidosHojeNoChao([antigo, atual], today).map((o) => o.order_number)).toEqual(['PV-00999']);
    expect(findPedidosByQuery([antigo, atual], 'PV-00257').map((o) => o.order_number)).toEqual(['PV-00257']);
    expect(findPedidosByQuery([antigo, atual], '257').map((o) => o.order_number)).toEqual(['PV-00257']);
  });

  it('pedido faturado está pronto; em produção com NF obrigatória, não', () => {
    expect(isPedidoPronto({ status: 'Faturado', nfe_required: true, nfe_external: false, orders: [] })).toBe(true);
    expect(isPedidoPronto({
      status: 'Em Produção', nfe_required: true, nfe_external: false,
      orders: [{ status: 'Em Produção' }],
    })).toBe(false);
  });
});

describe('confirmação do Expedir', () => {
  it('a palavra EXPEDIR libera; o checklist não entra na trava', () => {
    expect(isExpedirConfirmWord('expedir')).toBe(true);
    expect(isExpedirConfirmWord('EXPEDIR')).toBe(true);
    expect(isExpedirConfirmWord('expede')).toBe(false);
    expect(expedirBlockedReason({ previa: false, confirmWord: 'EXPEDIR', orderCount: 1 })).toBeNull();
    expect(expedirBlockedReason({ previa: false, confirmWord: '', orderCount: 1 })).toBe(
      `Digite ${EXPEDIR_CONFIRM_WORD} para confirmar.`,
    );
    expect(expedirBlockedReason({ previa: true, confirmWord: 'EXPEDIR', orderCount: 1 })).toBe(
      'Prévia: a expedição não é disparada.',
    );
  });
});
