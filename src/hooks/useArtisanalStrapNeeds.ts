import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import {
  buildArtisanalStrapNeeds,
  isArtisanalSourcingEntry,
  isExcludedSaleOrder,
  type StrapNeedDemand,
  type StrapNeedProductStock,
  type StrapNeedSaleOrder,
  type StrapNeedSaleOrderItem,
  type StrapNeedServiceOrder,
  type StrapNeedServiceOrderItem,
  type StrapNeedSheet,
  type StrapNeedType,
} from '@/lib/artisanalStrapNeeds';

interface QueryBuilder {
  select: (columns: string) => QueryBuilder;
  eq: (column: string, value: unknown) => QueryBuilder;
  in: (column: string, values: unknown[]) => QueryBuilder;
  is: (column: string, value: unknown) => QueryBuilder;
  limit: (count: number) => QueryBuilder;
  then: Promise<QueryResult>['then'];
}

interface QueryResult {
  data: unknown;
  error: unknown;
}

const db = supabase as unknown as {
  from: (name: string) => QueryBuilder;
  rpc: (name: string) => PromiseLike<{ data: unknown; error: unknown }>;
};

export interface StrapSetupPendencia {
  kind: string;
  sheet_id: string | null;
  sheet_label: string | null;
  line_label: string | null;
  group_id: string | null;
  message: string | null;
}

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? value as T[] : [];
}

function chunk<T>(items: T[], size = 200): T[][] {
  if (items.length <= size) return items.length ? [items] : [];
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

async function fetchIn<T>(table: string, columns: string, column: string, ids: string[]): Promise<T[]> {
  if (ids.length === 0) return [];
  const rows: T[] = [];
  for (const part of chunk(ids)) {
    const { data, error } = await db.from(table).select(columns).in(column, part);
    if (error) throw error;
    rows.push(...asArray<T>(data));
  }
  return rows;
}

export function useStrapSetupPendencias(enabled = true) {
  return useQuery({
    queryKey: ['strap-setup-pendencias'],
    enabled,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await db.rpc('list_strap_setup_pendencias');
      if (error) throw error;
      return asArray<StrapSetupPendencia>(data);
    },
  });
}

export function useArtisanalStrapNeeds(enabled = true) {
  return useQuery({
    queryKey: ['artisanal-strap-needs'],
    enabled,
    staleTime: 30 * 1000,
    queryFn: async () => {
      const { data: orderRows, error: orderError } = await db
        .from('sale_orders')
        .select('id, order_number, client_name, delivery_deadline, billing_week, status, deleted_at')
        .is('deleted_at', null)
        .limit(2000);
      if (orderError) throw orderError;
      const allOrders = asArray<StrapNeedSaleOrder>(orderRows);
      const orders = allOrders.filter((order) => !isExcludedSaleOrder(order));
      const orderIds = orders.map((order) => order.id);

      const items = await fetchIn<StrapNeedSaleOrderItem>(
        'sale_order_items',
        'id, sale_order_id, reference_id, color, quantity, fichas, strap_sourcing, production_excluded_at',
        'sale_order_id',
        orderIds,
      );

      const referenceIds = [...new Set(items.map((item) => item.reference_id).filter((id): id is string => Boolean(id)))];
      const sheets = await fetchIn<StrapNeedSheet>('technical_sheets', 'id, name, code', 'id', referenceIds);

      const demands = await fetchIn<StrapNeedDemand>(
        'sale_order_strap_demands',
        'id, sale_order_id, sale_order_item_id, technical_strap_line_id, strap_variant_id, finished_product_id, source_mode, status, gross_required_m, fulfilled_m, finished_stock_reserved_m, committed_finished_inbound_m, identity_snapshot, is_current, base_required_m, confirmed_yield_snapshot, base_product_id, recipe_id',
        'sale_order_id',
        orderIds,
      ).then((rows) => rows.filter((row) => (row as StrapNeedDemand & { is_current?: boolean }).is_current !== false));

      const [{ data: osBySale, error: osSaleError }, { data: osBySource, error: osSourceError }] = await Promise.all([
        orderIds.length
          ? db.from('service_orders')
            .select('id, order_number, status, service_order_domain, canonical_strap_recipe_id, material_name, artisanal_output_name, description, notes, sector, target_sector, quantity, material_meters, artisanal_output_meters, delivered_at, archived_at, sale_order_id, source_sale_order_id, contractor_id')
            .is('archived_at', null)
            .in('sale_order_id', orderIds)
            .limit(500)
          : Promise.resolve({ data: [], error: null }),
        orderIds.length
          ? db.from('service_orders')
            .select('id, order_number, status, service_order_domain, canonical_strap_recipe_id, material_name, artisanal_output_name, description, notes, sector, target_sector, quantity, material_meters, artisanal_output_meters, delivered_at, archived_at, sale_order_id, source_sale_order_id, contractor_id')
            .is('archived_at', null)
            .in('source_sale_order_id', orderIds)
            .limit(500)
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (osSaleError) throw osSaleError;
      if (osSourceError) throw osSourceError;

      const osById = new Map<string, StrapNeedServiceOrder>();
      for (const row of [...asArray<StrapNeedServiceOrder>(osBySale), ...asArray<StrapNeedServiceOrder>(osBySource)]) {
        osById.set(row.id, row);
      }
      const serviceOrders = [...osById.values()];
      const osIds = serviceOrders.map((os) => os.id);
      const osItems = await fetchIn<StrapNeedServiceOrderItem>(
        'service_order_items',
        'id, service_order_id, sale_order_id, sale_order_strap_demand_id, strap_variant_id, finished_product_id, material_name, description, color, quantity, unit, meters, delivered_qty, line_status, delivered_at',
        'service_order_id',
        osIds,
      );
      const itemsByOs = new Map<string, StrapNeedServiceOrderItem[]>();
      for (const item of osItems) {
        const key = item.service_order_id;
        if (!key) continue;
        const list = itemsByOs.get(key) ?? [];
        list.push(item);
        itemsByOs.set(key, list);
      }

      const contractorIds = [...new Set(serviceOrders.map((os) => os.contractor_id).filter((id): id is string => Boolean(id)))];
      const contractors = await fetchIn<{ id: string; name: string | null }>('contractors', 'id, name', 'id', contractorIds);
      const contractorName = new Map(contractors.map((row) => [row.id, row.name]));

      const hydratedOrders: StrapNeedServiceOrder[] = serviceOrders.map((os) => ({
        ...os,
        contractor_name: os.contractor_id ? contractorName.get(os.contractor_id) ?? null : null,
        items: itemsByOs.get(os.id) ?? [],
      }));

      const finishedIds = new Set<string>();
      for (const demand of demands) {
        if (demand.finished_product_id) finishedIds.add(demand.finished_product_id);
      }
      for (const item of items) {
        const sourcing = item.strap_sourcing && typeof item.strap_sourcing === 'object'
          ? item.strap_sourcing as Record<string, Record<string, unknown>>
          : {};
        for (const entry of Object.values(sourcing)) {
          if (!isArtisanalSourcingEntry(entry)) continue;
          const id = typeof entry.finished_product_id === 'string' ? entry.finished_product_id : null;
          if (id) finishedIds.add(id);
        }
      }
      const stocks = await fetchIn<StrapNeedProductStock>(
        'products',
        'id, name, sku, current_stock, color, unit',
        'id',
        [...finishedIds],
      );

      const { data: typeRows, error: typeError } = await db
        .from('artisanal_strap_types')
        .select('id, name, name_norm, active')
        .limit(200);
      if (typeError) throw typeError;

      return buildArtisanalStrapNeeds({
        orders,
        items,
        sheets,
        demands,
        serviceOrders: hydratedOrders,
        stocks,
        strapTypes: asArray<StrapNeedType>(typeRows),
      });
    },
  });
}
