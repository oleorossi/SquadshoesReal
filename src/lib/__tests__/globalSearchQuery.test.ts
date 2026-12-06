import { describe, expect, it } from 'vitest';
import {
  commandItemValue,
  documentQueryParts,
  hrefForBusca,
  isMissingRpc,
  rankDocumentNumber,
  sortBuscaRows,
} from '@/lib/globalSearchQuery';

describe('documentQueryParts', () => {
  it('transforma 255 na forma PV-00255', () => {
    expect(documentQueryParts('255')).toEqual({
      raw: '255',
      digits: '255',
      compact: '255',
      padded: '00255',
    });
  });

  it('aceita PV-00255, pv 255 e 00255', () => {
    expect(documentQueryParts('PV-00255')?.padded).toBe('00255');
    expect(documentQueryParts('pv 255')?.compact).toBe('255');
    expect(documentQueryParts('00255')?.compact).toBe('255');
  });

  it('ignora termo curto ou sem dígitos', () => {
    expect(documentQueryParts('2')).toBeNull();
    expect(documentQueryParts('atalie')).toBeNull();
    expect(documentQueryParts('')).toBeNull();
  });
});

describe('rankDocumentNumber', () => {
  it('coloca PV-00255 na frente quando a busca é 255', () => {
    expect(rankDocumentNumber('255', 'PV-00255')).toBeGreaterThan(rankDocumentNumber('255', 'PV-01255'));
    expect(rankDocumentNumber('255', 'PV-00255')).toBeGreaterThan(rankDocumentNumber('255', 'Cliente 255 Calçados'));
    expect(rankDocumentNumber('255', 'PV-00255')).toBeGreaterThan(80);
  });

  it('casa OC e OP pelo número compacto', () => {
    expect(rankDocumentNumber('1249', 'OC-01249')).toBeGreaterThan(80);
    expect(rankDocumentNumber('01249', 'OC-01249')).toBeGreaterThan(80);
    expect(rankDocumentNumber('6227', 'OP-2026-06227')).toBeGreaterThan(70);
  });
});

describe('sortBuscaRows / href / cmdk value', () => {
  it('ordena o PV certo primeiro e aponta pro editor do pedido', () => {
    const sorted = sortBuscaRows('255', [
      { tipo: 'pv', id: 'b', titulo: 'PV-01255', subtitulo: 'Outro' },
      { tipo: 'pv', id: 'a', titulo: 'PV-00255', subtitulo: 'LNG' },
      { tipo: 'cliente', id: 'c', titulo: 'Loja 255' },
    ]);
    expect(sorted[0].titulo).toBe('PV-00255');
    expect(hrefForBusca('pv', 'a', 'PV-00255')).toBe('/sales/edit/a');
    expect(hrefForBusca('op', 'o1', 'OP-2026-06227')).toBe('/orders/o1/edit');
    expect(hrefForBusca('oc', 'c1', 'OC-01249')).toBe('/purchase-orders?q=OC-01249');
  });

  it('gera valores únicos pro cmdk mesmo com o mesmo rótulo', () => {
    expect(commandItemValue('tela', '/producao/kanban')).not.toBe(
      commandItemValue('tela', '/producao/kanban?x=1'),
    );
  });

  it('reconhece RPC ainda não aplicada', () => {
    expect(isMissingRpc({ code: 'PGRST202', message: 'Could not find the function' })).toBe(true);
    expect(isMissingRpc({ code: '42883', message: 'function public.busca_rapida(text,integer) does not exist' })).toBe(true);
    expect(isMissingRpc({ code: '42501', message: 'permission denied' })).toBe(false);
  });
});
