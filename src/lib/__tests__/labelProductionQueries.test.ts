import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { saleOrderEligibleForLabels } from '@/lib/labelProductionScope';
import {
  LABEL_FINISHED_SALE_ORDER_STATUSES,
  LABEL_ITEM_SELECT,
  LABEL_ORDER_SELECT,
  LABEL_QUERY_STALE_MS,
  LABEL_SALE_ORDER_SELECT,
  buildStrapLookup,
  labelOrderIncludedInCentral,
  labelOrderVisibleOnScreen,
  mergeById,
  resolveSaleOrderNfe,
  slimStrapColors,
} from '@/lib/labelProductionQueries';

const productionTab = readFileSync(
  resolve(process.cwd(), 'src/components/label-system/LabelProductionTab.tsx'),
  'utf8',
);
const queries = readFileSync(
  resolve(process.cwd(), 'src/lib/labelProductionQueries.ts'),
  'utf8',
);

describe('abertura da Central de Etiquetagem', () => {
  it('não baixa select * nem foto/variante na listagem', () => {
    expect(LABEL_ORDER_SELECT).not.toContain('*');
    expect(LABEL_ORDER_SELECT).not.toContain('image_url');
    expect(LABEL_ORDER_SELECT).not.toContain('reference_color_variants');
    expect(LABEL_SALE_ORDER_SELECT).not.toMatch(/(^|,)\s*\*/);
    expect(LABEL_ITEM_SELECT).toContain('strap_colors');
    expect(productionTab).not.toContain("select('*, technical_sheets(name, code, image_url, reference_color_variants");
    expect(productionTab).not.toContain(".select(`\n          *,");
    expect(queries).toContain("technical_sheets(name, code)");
    expect(queries).toContain('sale_orders!orders_sale_order_id_fkey!inner');
  });

  it('geração continua buscando a foto na hora de imprimir', () => {
    expect(productionTab).toContain("resolveProductImageWithSource({ referenceId, colorName, fallbackUrl: logoUrl })");
    expect(productionTab).toContain(".select('id, image_url, images, code, shoe_category')");
  });

  it('abertura usa staleTime curto e não invalida ao montar', () => {
    expect(LABEL_QUERY_STALE_MS).toBe(30_000);
    expect(productionTab).toContain('staleTime: LABEL_QUERY_STALE_MS');
    expect(productionTab).not.toContain("refetchOnMount: 'always'");
    expect(productionTab).not.toContain('for (const k of labelKeys) queryClient.invalidateQueries');
    expect(productionTab).toContain("channel('labels-tab-realtime')");
    expect(productionTab).toContain("queryKey: ['printed_order_ids']");
  });

  it('RPC do ateliê não espera o SELECT grande dos PVs', () => {
    expect(productionTab).toContain('fetchApprovedSaleOrderIdsForLabels');
    expect(productionTab).toContain("queryKey: ['sale_orders_approved_ids_for_labels']");
    expect(productionTab).toContain('useSaleOrderAtelierProductionHolds(approvedSaleOrderIds)');
  });

  it('histórico e deep-link buscam sob demanda', () => {
    expect(productionTab).toContain("enabled: historyNeeded");
    expect(productionTab).toContain('fetchFinishedLabelSaleOrders');
    expect(productionTab).toContain('fetchLabelSaleOrdersByIds(saleOrderFilters)');
    expect(productionTab).toContain("statusTab === 'finalizados'");
  });

  it('a lista da tela usa o atalho de histórico, não só o portão de chão', () => {
    expect(productionTab).toContain('labelOrderIncludedInCentral');
    expect(productionTab).not.toContain('saleOrderEligibleForLabels({');
  });
});

describe('elegibilidade e reimpressão da Central', () => {
  it('mantém a regra: Aprovado programado entra, Em Produção entra, Aguardando Cabedal entra', () => {
    expect(saleOrderEligibleForLabels({
      saleOrderId: 'pv-prod', scheduled: false, saleOrderStatus: 'Em Produção',
    })).toBe(true);
    expect(saleOrderEligibleForLabels({
      saleOrderId: 'pv-272', scheduled: true, saleOrderStatus: 'Aprovado', awaitingCabedal: false,
    })).toBe(true);
    expect(saleOrderEligibleForLabels({
      saleOrderId: 'pv-250', scheduled: false, saleOrderStatus: 'Aprovado', awaitingCabedal: true,
    })).toBe(true);
    expect(saleOrderEligibleForLabels({
      saleOrderId: 'pv-aprovado', scheduled: false, saleOrderStatus: 'Aprovado', awaitingCabedal: false,
    })).toBe(false);
    expect(saleOrderEligibleForLabels({
      saleOrderId: 'pv-rascunho', scheduled: true, saleOrderStatus: 'Rascunho',
    })).toBe(false);
  });

  it('lista padrão esconde PV faturado; Finalizados e deep-link reabrem para reimpressão', () => {
    const finished = {
      orderStatus: 'Finalizado',
      saleOrderStatus: 'Faturado',
    };
    expect(labelOrderVisibleOnScreen(finished)).toBe(false);
    expect(labelOrderVisibleOnScreen({ ...finished, allowFinishedHistory: true })).toBe(true);
    expect(labelOrderVisibleOnScreen({
      orderStatus: 'Cancelada',
      saleOrderStatus: 'Faturado',
      allowFinishedHistory: true,
    })).toBe(false);
    expect(labelOrderVisibleOnScreen({
      orderStatus: 'Em Produção',
      saleOrderStatus: 'Cancelado',
      allowFinishedHistory: true,
    })).toBe(false);
    expect(LABEL_FINISHED_SALE_ORDER_STATUSES).toEqual([
      'Faturado', 'Finalizado s/ NF', 'Expedido', 'Concluído',
    ]);
  });

  it('aba Finalizados não deixa o portão de chão esvaziar o histórico faturado', () => {
    const billed = {
      saleOrderId: 'pv-faturado',
      scheduled: false,
      saleOrderStatus: 'Faturado',
      orderStatus: 'Finalizado',
    };
    expect(saleOrderEligibleForLabels(billed)).toBe(false);
    expect(labelOrderIncludedInCentral(billed)).toBe(false);
    expect(labelOrderIncludedInCentral({ ...billed, allowFinishedHistory: true })).toBe(true);
    expect(labelOrderIncludedInCentral({
      ...billed,
      saleOrderStatus: 'Expedido',
      allowFinishedHistory: true,
    })).toBe(true);
    expect(labelOrderIncludedInCentral({
      ...billed,
      saleOrderStatus: 'Cancelado',
      allowFinishedHistory: true,
    })).toBe(false);
    expect(labelOrderIncludedInCentral({
      ...billed,
      orderStatus: 'Cancelada',
      allowFinishedHistory: true,
    })).toBe(false);
  });

  it('deep-link reabre PV faturado mesmo sem aba Finalizados', () => {
    expect(labelOrderIncludedInCentral({
      saleOrderId: 'pv-faturado',
      scheduled: false,
      saleOrderStatus: 'Faturado',
      orderStatus: 'Finalizado',
      deepLinked: true,
      allowFinishedHistory: true,
    })).toBe(true);
  });

  it('lista padrão continua recusando Aprovado sem programação', () => {
    expect(labelOrderIncludedInCentral({
      saleOrderId: 'pv-aprovado',
      scheduled: false,
      saleOrderStatus: 'Aprovado',
      orderStatus: 'Reservado',
      awaitingCabedal: false,
    })).toBe(false);
    expect(labelOrderIncludedInCentral({
      saleOrderId: 'pv-aprovado',
      scheduled: true,
      saleOrderStatus: 'Aprovado',
      orderStatus: 'Reservado',
      awaitingCabedal: false,
    })).toBe(true);
  });
});

describe('recorte de tiras e NF da etiqueta', () => {
  it('tira só os campos que a sequência da etiqueta lê, preservando identidade', () => {
    const slim = slimStrapColors([{
      id: '1',
      technical_strap_line_id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      label: 'TIRA 1',
      color: 'PRETO',
      color_mode: 'follow_main',
      identity_basis: 'finished_product_group',
      consumption: 1.2,
      group_name: 'TIRA STRASS 6MM',
    }]);
    expect(slim).toEqual([{
      id: '1',
      technical_strap_line_id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      label: 'TIRA 1',
      color: 'PRETO',
      color_mode: 'follow_main',
      identity_basis: 'finished_product_group',
    }]);
    const lookup = buildStrapLookup([{
      id: 'item-1',
      sale_order_id: 'pv-1',
      reference_id: 'ref-1',
      color: 'OFF WHITE',
      quantity: 12,
      grade: { 34: 2 },
      strap_colors: slim,
    }]);
    expect(lookup.get('item-1')).toContain('TIRA 1');
  });

  it('NF da etiqueta prefere a autorizada mais recente', () => {
    expect(resolveSaleOrderNfe({
      nfe: 'manual',
      external_nfe_number: 'ext',
      nfe_emitidas: [
        { numero: '10', status: 'autorizada', created_at: '2026-01-01' },
        { numero: '20', status: 'autorizada', created_at: '2026-02-01' },
        { numero: '30', status: 'cancelada', created_at: '2026-03-01' },
      ],
    })).toBe('20');
  });

  it('merge por id deixa o histórico sobrescrever a linha aberta se as duas vierem', () => {
    expect(mergeById(
      [{ id: 'a', status: 'Em Produção' }],
      [{ id: 'a', status: 'Faturado' }, { id: 'b', status: 'Faturado' }],
    )).toEqual([
      { id: 'a', status: 'Faturado' },
      { id: 'b', status: 'Faturado' },
    ]);
  });
});
