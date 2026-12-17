import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { FILTROS_VAZIOS } from '@/lib/buscaAvancadaOc';
import { buildCompraPorTipo, type CompraGrupo, type CompraPorTipoRow } from '@/lib/compraPorTipo';
import { figurasCompraGrupo } from '@/lib/compraPorTipoLeitura';
import { formatShortageQuantity } from '@/hooks/useSaleOrderMaterialShortages';
import CompraPorTipoPanel from '@/components/purchasing/CompraPorTipoPanel';

/**
 * O card da lista e o resumo do detalhe têm de mostrar o mesmo número.
 * O dono lia o "a comprar" grande da lista como se fosse a metragem
 * necessária. A lista agora lidera com a necessidade, e Em OC / a comprar /
 * estoque saem da mesma leitura do detalhe — sem recalcular.
 */

const rows = vi.hoisted(() => {
  function need(partial: Partial<CompraPorTipoRow> & Pick<CompraPorTipoRow, 'group_key' | 'product_id' | 'sale_order_id'>): CompraPorTipoRow {
    return {
      linha: 'necessidade',
      origem: 'material',
      group_name: 'TIRA STRASS 6MM',
      product_name: 'Tira Strass 6mm',
      color: 'CRISTAL',
      unit: 'm',
      stock_qty: 0,
      pv_number: 'PV-00001',
      client_name: 'Loja',
      pv_status: 'Aprovado',
      delivery_date: '2026-12-20',
      billing_week: null,
      needed_at: '2026-12-11',
      needed_qty: 10,
      shortage_qty: 10,
      base_product_id: null,
      base_product_name: null,
      base_group_name: null,
      base_unit: null,
      base_shortage_qty: 0,
      purchase_order_id: null,
      po_number: null,
      po_status: null,
      po_open_qty: null,
      po_need_date: null,
      po_counts_as_cover: false,
      po_pv_ids: null,
      supplier_name: null,
      po_source_type: null,
      ...partial,
    };
  }

  function oc(partial: Partial<CompraPorTipoRow> & Pick<CompraPorTipoRow, 'product_id' | 'purchase_order_id'>): CompraPorTipoRow {
    return {
      linha: 'oc',
      origem: 'oc',
      group_key: 'g-strass',
      group_name: 'TIRA STRASS 6MM',
      product_name: 'Tira Strass 6mm',
      color: 'CRISTAL',
      unit: 'm',
      stock_qty: 0,
      sale_order_id: null,
      pv_number: null,
      client_name: null,
      pv_status: null,
      delivery_date: null,
      billing_week: null,
      needed_at: null,
      needed_qty: 0,
      shortage_qty: 0,
      base_product_id: null,
      base_product_name: null,
      base_group_name: null,
      base_unit: null,
      base_shortage_qty: 0,
      po_number: 'OC-00001',
      po_status: 'approved',
      po_open_qty: 4,
      po_need_date: '2026-12-18',
      po_counts_as_cover: true,
      po_pv_ids: null,
      supplier_name: 'Fornecedor',
      po_source_type: null,
      ...partial,
    };
  }

  return [
    need({
      group_key: 'napa', group_name: 'NAPA SOFT', product_id: 'soft', product_name: 'Napa Soft',
      sale_order_id: 'pv-napa', color: 'OFF WHITE', needed_qty: 290.092, shortage_qty: 276.11, stock_qty: 40,
    }),
    oc({
      group_key: 'napa', group_name: 'NAPA SOFT', product_id: 'soft', product_name: 'Napa Soft',
      purchase_order_id: 'oc-napa', po_open_qty: 262.128, po_source_type: 'per_pv', po_pv_ids: ['pv-napa'],
    }),
    need({
      group_key: 'solado', group_name: 'SOLADO 01', product_id: 'sol', product_name: 'Solado 01',
      sale_order_id: 'pv-sol', color: 'CARAMELO', unit: 'par', needed_qty: 7080, shortage_qty: 7080,
      stock_qty: 0, needed_at: '2026-12-20',
    }),
    oc({
      group_key: 'solado', group_name: 'SOLADO 01', product_id: 'sol', product_name: 'Solado 01',
      purchase_order_id: 'oc-sol', po_open_qty: 9240, unit: 'par', po_source_type: 'per_pv', po_pv_ids: ['pv-sol'],
    }),
    need({
      origem: 'tira_interna', group_key: 'meia', group_name: 'MEIA CANA 10MM', product_id: 'meia',
      product_name: 'Meia cana 10mm', sale_order_id: 'pv-tira', unit: 'un', color: null,
      needed_qty: 1789, shortage_qty: 1789, stock_qty: 0,
      base_product_id: 'glow', base_product_name: 'Napa Glow', base_group_name: 'NAPA GLOW',
      base_unit: 'm', base_shortage_qty: 29.555,
    }),
    oc({
      group_key: 'glow', group_name: 'NAPA GLOW', product_id: 'glow', product_name: 'Napa Glow',
      purchase_order_id: 'oc-glow', po_open_qty: 10, unit: 'm', po_source_type: 'strap_demand',
    }),
  ];
});

vi.mock('@/hooks/useCompraPorTipo', () => ({
  useCompraPorTipo: () => ({
    data: rows,
    pesos: [],
    isLoading: false,
    isError: false,
    isFetching: false,
    refetch: vi.fn(),
    refetchPesos: vi.fn(),
  }),
  gruposCompraPorTipo: (data: CompraPorTipoRow[] | undefined, query?: string) =>
    buildCompraPorTipo(data ?? [], query ?? '', []),
}));

vi.mock('@/hooks/useBuscaAvancadaOc', () => ({
  useBuscaAvancadaOc: () => ({
    filtros: FILTROS_VAZIOS,
    recorte: false,
    pronta: true,
    resumo: null,
    fornecedores: [],
    alvoPorId: new Map(),
    passaOc: () => true,
    passaAlvo: () => true,
    definir: () => {},
    limpar: () => {},
  }),
}));

function leituraAntiga(group: Pick<CompraGrupo, 'modo' | 'unit' | 'buyUnit' | 'neededQty' | 'emOcQty' | 'aComprarQty' | 'stockOnHand'>) {
  const interna = group.modo === 'tira_interna';
  return {
    necessaria: formatShortageQuantity(group.neededQty, group.unit),
    estoque: formatShortageQuantity(group.stockOnHand, group.unit),
    emOc: formatShortageQuantity(group.emOcQty, interna ? group.buyUnit : group.unit),
    aComprar: formatShortageQuantity(group.aComprarQty, group.buyUnit || group.unit),
  };
}

function campo(root: ParentNode, field: string): string | null {
  return root.querySelector(`[data-field="${field}"]`)?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
}

function renderPainel(path = '/purchase-orders/per-pv?aba=por-tipo') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <CompraPorTipoPanel />
    </MemoryRouter>,
  );
}

function abrir(nome: string) {
  const lista = screen.getByRole('list', { name: 'Tipos de item' });
  const botao = within(lista).getByRole('button', { name: new RegExp(nome) });
  fireEvent.click(botao);
  const resumos = screen.getAllByRole('group', { name: 'Resumo do tipo' });
  expect(resumos.length).toBeGreaterThan(0);
  return { botao, resumos };
}

describe('figuras do tipo — a mesma conta do detalhe', () => {
  it('formata necessidade, estoque, em OC e a comprar como o resumo já fazia', () => {
    const grupos = buildCompraPorTipo(rows, '', []);
    for (const grupo of grupos) {
      expect(figurasCompraGrupo(grupo)).toMatchObject(leituraAntiga(grupo));
    }
  });

  it('tira interna: necessária na unidade da tira, em OC e a comprar na unidade da napa', () => {
    const leitura = figurasCompraGrupo({
      modo: 'tira_interna',
      unit: 'un',
      buyUnit: 'm',
      neededQty: 1789,
      emOcQty: 10,
      aComprarQty: 19.555,
      stockOnHand: 0,
    });
    expect(leitura).toMatchObject({
      necessaria: '1.789 un',
      emOc: '10 m',
      aComprar: '19,555 m',
      estoque: '0 un',
      coberto: false,
      temEstoque: false,
    });
    expect(leitura.necessaria).not.toBe(leitura.aComprar);
  });

  it('trata saldo residual como coberto e estoque zerado como ausente na lista', () => {
    const noLimite = figurasCompraGrupo({
      modo: 'compra', unit: 'm', buyUnit: 'm',
      neededQty: 1, emOcQty: 1, aComprarQty: 0.0001, stockOnHand: 0.0001,
    });
    expect(noLimite.coberto).toBe(true);
    expect(noLimite.temEstoque).toBe(false);
    const acima = figurasCompraGrupo({
      modo: 'compra', unit: 'm', buyUnit: 'm',
      neededQty: 1, emOcQty: 0, aComprarQty: 0.0002, stockOnHand: 0.0002,
    });
    expect(acima.coberto).toBe(false);
    expect(acima.temEstoque).toBe(true);
  });
});

describe('card da lista e detalhe — os mesmos números', () => {
  it('mantém a ordem do agrupamento e o filtro de busca', () => {
    const grupos = buildCompraPorTipo(rows, '', []);
    renderPainel();
    const botoes = within(screen.getByRole('list', { name: 'Tipos de item' })).getAllByRole('button');
    expect(botoes.map((botao) => grupos.find((grupo) => botao.textContent?.includes(grupo.groupName))?.groupName))
      .toEqual(grupos.map((grupo) => grupo.groupName));

    renderPainel('/purchase-orders/per-pv?aba=por-tipo&q=solado');
    const filtrados = within(screen.getAllByRole('list', { name: 'Tipos de item' })[1]).getAllByRole('button');
    expect(filtrados).toHaveLength(1);
    expect(filtrados[0]).toHaveTextContent('SOLADO 01');
    expect(filtrados[0]).not.toHaveTextContent('NAPA SOFT');
  });

  it('o número principal da lista é a necessidade, igual à do detalhe', () => {
    const napa = buildCompraPorTipo(rows, '', []).find((grupo) => grupo.groupName === 'NAPA SOFT');
    expect(napa).toBeDefined();
    expect(napa!.neededQty).toBeCloseTo(290.092);
    expect(napa!.emOcQty).toBeCloseTo(262.128);
    expect(napa!.aComprarQty).toBeCloseTo(13.982);
    expect(napa!.stockOnHand).toBeCloseTo(40);
    expect(napa!.aComprarQty).toBeLessThan(napa!.neededQty);

    const leitura = figurasCompraGrupo(napa!);
    renderPainel();
    const { botao, resumos } = abrir('NAPA SOFT');

    expect(campo(botao, 'necessaria')).toBe(leitura.necessaria);
    expect(campo(botao, 'necessaria')).not.toBe(leitura.aComprar);
    expect(botao).toHaveTextContent('Necessária');
    expect(botao).toHaveTextContent(`Em OC ${leitura.emOc}`);
    expect(botao).toHaveTextContent(`A comprar ${leitura.aComprar}`);
    expect(campo(botao, 'em-oc')).toBe(leitura.emOc);
    expect(campo(botao, 'a-comprar')).toBe(leitura.aComprar);
    expect(campo(botao, 'estoque')).toBe(leitura.estoque);
    expect(botao).toHaveTextContent(`Estoque ${leitura.estoque}`);

    for (const resumo of resumos) {
      expect(campo(resumo, 'necessaria')).toBe(campo(botao, 'necessaria'));
      expect(campo(resumo, 'em-oc')).toBe(campo(botao, 'em-oc'));
      expect(campo(resumo, 'a-comprar')).toBe(campo(botao, 'a-comprar'));
      expect(campo(resumo, 'estoque')).toBe(campo(botao, 'estoque'));
    }
  });

  it('com saldo a comprar zerado a lista diz coberto e omite estoque zero', () => {
    const solado = buildCompraPorTipo(rows, '', []).find((grupo) => grupo.groupName === 'SOLADO 01');
    expect(solado).toBeDefined();
    const leitura = figurasCompraGrupo(solado!);
    expect(leitura.coberto).toBe(true);
    expect(leitura.temEstoque).toBe(false);

    renderPainel();
    const { botao, resumos } = abrir('SOLADO 01');

    expect(campo(botao, 'necessaria')).toBe(leitura.necessaria);
    expect(campo(botao, 'em-oc')).toBe(leitura.emOc);
    expect(campo(botao, 'a-comprar')).toBe('coberto');
    expect(campo(botao, 'estoque')).toBeNull();
    expect(botao).not.toHaveTextContent('A comprar');
    expect(botao).not.toHaveTextContent('Estoque');

    for (const resumo of resumos) {
      expect(campo(resumo, 'necessaria')).toBe(leitura.necessaria);
      expect(campo(resumo, 'em-oc')).toBe(leitura.emOc);
      expect(campo(resumo, 'a-comprar')).toBe(leitura.aComprar);
      expect(campo(resumo, 'estoque')).toBe(leitura.estoque);
    }
  });

  it('tira interna mostra as mesmas unidades no card e no detalhe', () => {
    const meia = buildCompraPorTipo(rows, '', []).find((grupo) => grupo.groupName === 'MEIA CANA 10MM');
    expect(meia).toBeDefined();
    expect(meia!.modo).toBe('tira_interna');
    const leitura = figurasCompraGrupo(meia!);
    expect(leitura.necessaria.endsWith(' un')).toBe(true);
    expect(leitura.emOc.endsWith(' m')).toBe(true);
    expect(leitura.aComprar.endsWith(' m')).toBe(true);
    expect(leitura.necessaria).not.toBe(leitura.aComprar);

    renderPainel();
    const { botao, resumos } = abrir('MEIA CANA');

    expect(campo(botao, 'necessaria')).toBe(leitura.necessaria);
    expect(campo(botao, 'em-oc')).toBe(leitura.emOc);
    expect(campo(botao, 'a-comprar')).toBe(leitura.aComprar);
    for (const resumo of resumos) {
      expect(campo(resumo, 'necessaria')).toBe(leitura.necessaria);
      expect(campo(resumo, 'em-oc')).toBe(leitura.emOc);
      expect(campo(resumo, 'a-comprar')).toBe(leitura.aComprar);
      expect(campo(resumo, 'estoque')).toBe(leitura.estoque);
    }
  });
});
