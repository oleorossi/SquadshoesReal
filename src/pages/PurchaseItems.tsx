import { useCallback, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowSquareOut as ExternalLink } from '@phosphor-icons/react';
import { toast } from 'sonner';
import { EditorialPageHeader } from '@/components/layout/EditorialPageHeader';
import { PurchaseItemsView } from '@/components/purchasing/PurchaseItemsView';
import { useSaleOrderNumbersByIds } from '@/hooks/usePurchaseOrders';
import { usePurchaseItemLinesRaw } from '@/hooks/usePurchaseItemLines';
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
export default function PurchaseItems() {
  const [params, setParams] = useSearchParams();
  const { data: raw = [], isLoading } = usePurchaseItemLinesRaw();
  const pvIds = useMemo(() => Array.from(new Set(raw.flatMap((r) => r.purchase_orders?.source_pv_ids ?? []))), [raw]);
  const { data: pvs = [] } = useSaleOrderNumbersByIds(pvIds);
  const lines = useMemo(() => buildPurchaseItemLines(raw, pvs), [raw, pvs]);
  const [exporting, setExporting] = useState(false);

  const { filters, groupBy } = useMemo(() => filtersFromParams(params), [params]);
  const update = useCallback((f: ItemFilters, g: GroupBy) => {
    setParams(paramsFromFilters(f, g), { replace: true });
  }, [setParams]);

  const onExport = useCallback(async (kind: ExportKind) => {
    setExporting(true);
    try {
      const model = buildExportModel(filterLines(lines, filters), filters, groupBy);
      await exportPurchaseItems(kind, model);
    } catch (e) {
      toast.error(`Não foi possível gerar o arquivo${e instanceof Error ? `: ${e.message}` : '.'}`);
    } finally {
      setExporting(false);
    }
  }, [lines, filters, groupBy]);

  return (
    <div className="w-full space-y-4 page-enter editorial-stagger">
      <EditorialPageHeader
        sectionLabel="COMPRAS · ITENS"
        title="Itens de compra"
        description="Tudo que as ordens de compra em aberto pedem: material, cor, quantidade, valor e fornecedor"
        actions={
          <Link to="/purchase-orders/per-pv" className="flex items-center gap-1 text-sm text-primary hover:underline">
            OCs por pedido <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        }
      />
      <PurchaseItemsView
        lines={lines}
        filters={filters}
        onFiltersChange={(f) => update(f, groupBy)}
        groupBy={groupBy}
        onGroupByChange={(g) => update(filters, g)}
        onExport={onExport}
        exporting={exporting}
        isLoading={isLoading}
      />
    </div>
  );
}
