import { useCallback, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowSquareOut as ExternalLink } from '@phosphor-icons/react';
import { toast } from 'sonner';
import { PageHeaderOrToolbar } from '@/components/layout/PageHeaderOrToolbar';
import { PurchaseItemsView } from '@/components/purchasing/PurchaseItemsView';
import { useBuscaAvancadaOc } from '@/hooks/useBuscaAvancadaOc';
import { useSaleOrderNumbersByIds } from '@/hooks/usePurchaseOrders';
import { usePurchaseItemLinesRaw } from '@/hooks/usePurchaseItemLines';
import { copyBuscaAvancadaParams } from '@/lib/buscaAvancadaOc';
import {
  buildPurchaseItemLines, filterLines, filtersFromParams, paramsFromFilters,
  type GroupBy, type ItemFilters,
} from '@/lib/purchaseItemLines';
import { buildExportModel, exportPurchaseItems, type ExportKind } from '@/lib/purchaseItemLinesExport';

/**
 * Itens de compra — todas as linhas das OCs em aberto, com filtros combináveis
 * (pedido, fornecedor, cor, tipo, status, busca), agrupamento e "Gerar arquivo".
 * Só leitura. Filtros ficam na URL (?pv=PV-00268&cor=OFF WHITE&agrupar=fornecedor),
 * então "OCs por pedido" abre esta tela já filtrada pelo PV tocado.
 */
export interface PurchaseItemsProps {
  /** Dentro de Ordens de compra › Itens (sem cabeçalho próprio). */
  embedded?: boolean;
}

export default function PurchaseItems({ embedded = false }: PurchaseItemsProps = {}) {
  const [params, setParams] = useSearchParams();
  const busca = useBuscaAvancadaOc();
  const incluirCanceladas = busca.filtros.incluirAntigas;
  const { data: raw = [], isLoading } = usePurchaseItemLinesRaw(incluirCanceladas);
  const pvIds = useMemo(() => Array.from(new Set(raw.flatMap((r) => r.purchase_orders?.source_pv_ids ?? []))), [raw]);
  const { data: pvs = [] } = useSaleOrderNumbersByIds(pvIds);
  const lines = useMemo(
    () => buildPurchaseItemLines(raw, pvs, { incluirCanceladas }),
    [raw, pvs, incluirCanceladas],
  );
  const linhasBusca = useMemo(() => {
    if (!busca.recorte) return lines;
    return lines.filter((linha) => busca.passaOc(linha.ocId));
  }, [lines, busca]);
  const [exporting, setExporting] = useState(false);

  const { filters, groupBy } = useMemo(() => filtersFromParams(params), [params]);
  const update = useCallback((f: ItemFilters, g: GroupBy) => {
    // Embutida em Ordens de compra, preserva a aba (?aba=itens) ao trocar filtro.
    setParams((prev) => {
      const next = paramsFromFilters(f, g);
      const aba = prev.get('aba');
      if (aba) next.set('aba', aba);
      copyBuscaAvancadaParams(prev, next);
      return next;
    }, { replace: true });
  }, [setParams]);

  const onExport = useCallback(async (kind: ExportKind) => {
    setExporting(true);
    try {
      const model = buildExportModel(filterLines(linhasBusca, filters), filters, groupBy);
      await exportPurchaseItems(kind, model);
    } catch (e) {
      toast.error(`Não foi possível gerar o arquivo${e instanceof Error ? `: ${e.message}` : '.'}`);
    } finally {
      setExporting(false);
    }
  }, [linhasBusca, filters, groupBy]);

  return (
    <div className={embedded ? 'w-full space-y-4' : 'w-full space-y-4 page-enter editorial-stagger'}>
      <PageHeaderOrToolbar
        embedded={embedded}
        sectionLabel="COMPRAS · ITENS"
        title="Itens de compra"
        description="Tudo que as ordens de compra em aberto pedem: material, cor, quantidade, valor e fornecedor"
        actions={embedded ? undefined : (
          <Link to="/purchase-orders/per-pv" className="flex items-center gap-1 text-sm text-primary hover:underline">
            OCs por pedido <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        )}
      />
      <PurchaseItemsView
        lines={linhasBusca}
        filters={filters}
        onFiltersChange={(f) => update(f, groupBy)}
        groupBy={groupBy}
        onGroupByChange={(g) => update(filters, g)}
        onExport={onExport}
        exporting={exporting}
        isLoading={isLoading || (busca.recorte && !busca.pronta)}
      />
    </div>
  );
}
