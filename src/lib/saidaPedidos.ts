/**
 * Pedidos prontos para a tela de Saída (destino Cliente).
 * O embed sale_orders → orders usa o hint !orders_sale_order_id_fkey,
 * porque existem duas FKs (sale_order_id e cross_dock_sale_order_id).
 */
import { supabase } from '@/integrations/supabase/client';
import { faixaConferencia, partitionConferencia, type ConferenciaPedidoRef } from '@/lib/conferenciaSaida';
import { matchesOrderSearch } from '@/lib/orderCodeSearch';
import { matchesPvNumber } from '@/lib/saidaLookup';

export interface SaidaOrderItem {
  id: string;
  reference_name: string | null;
  color: string | null;
  quantity: number;
  grade: Record<string, number> | null;
}

export interface SaidaPedido extends ConferenciaPedidoRef {
  id: string;
  order_version: number;
  order_number: string | null;
  client_name: string | null;
  client_cnpj: string | null;
  status: string;
  packaging_mode: string | null;
  items: SaidaOrderItem[];
  total_pairs: number;
}

interface ReadySaleOrderRow {
  id: string;
  order_version: number;
  order_number: string | null;
  client_name: string | null;
  client_cnpj: string | null;
  delivery_deadline: string | null;
  packaging_mode: string | null;
  status: string;
  nfe_required: boolean | null;
  nfe_external: boolean | null;
  orders: Array<{ id: string; status: string }> | null;
  sale_order_items: Array<{
    id: string;
    color: string | null;
    quantity: number | null;
    grade: Record<string, number> | null;
    technical_sheets: { name: string | null } | null;
  }>;
}

/** Select com o hint da FK — a tela quebra sem isso. */
export const SAIDA_PEDIDOS_SELECT = `
          id, order_version, order_number, client_name, client_cnpj, delivery_deadline,
          packaging_mode, status, nfe_required, nfe_external,
          orders!orders_sale_order_id_fkey(id, status),
          sale_order_items(id, reference_id, color, quantity, grade,
            technical_sheets:reference_id(name))
        `;

export function todayIsoLocal(d = new Date()): string {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  const y = x.getFullYear();
  const m = String(x.getMonth() + 1).padStart(2, '0');
  const day = String(x.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function isPedidoPronto(so: {
  status: string;
  nfe_required: boolean | null;
  nfe_external: boolean | null;
  orders: Array<{ status: string }> | null;
}): boolean {
  if (so.status === 'Faturado') return true;
  if (so.status !== 'Em Produção') return false;
  if (so.nfe_required && !so.nfe_external) return false;
  const productionOrders = Array.isArray(so.orders) ? so.orders : [];
  return productionOrders.some((op) => !['Cancelado', 'Cancelada'].includes(op.status));
}

export function mapReadyOrder(so: ReadySaleOrderRow): SaidaPedido {
  const items: SaidaOrderItem[] = (so.sale_order_items ?? []).map((i) => ({
    id: i.id,
    reference_name: i.technical_sheets?.name ?? null,
    color: i.color ?? null,
    quantity: i.quantity ?? 0,
    grade: i.grade ?? null,
  }));
  return {
    id: so.id,
    order_version: Number(so.order_version),
    order_number: so.order_number,
    client_name: so.client_name,
    client_cnpj: so.client_cnpj,
    status: so.status,
    delivery_deadline: so.delivery_deadline,
    packaging_mode: so.packaging_mode,
    items,
    total_pairs: items.reduce((s, i) => s + i.quantity, 0),
    production_orders: Array.isArray(so.orders) ? so.orders : [],
  };
}

export async function fetchPedidosProntosSaida(): Promise<SaidaPedido[]> {
  const { data, error } = await supabase
    .from('sale_orders')
    .select(SAIDA_PEDIDOS_SELECT as never)
    .in('status', ['Faturado', 'Em Produção'])
    .is('shipped_at' as never, null)
    .order('delivery_deadline', { ascending: true, nullsFirst: false });
  if (error) throw error;
  const rows = (data ?? []) as unknown as ReadySaleOrderRow[];
  return rows.filter(isPedidoPronto).map(mapReadyOrder);
}

/** Lista "hoje no chão": só a faixa atual. PVs antigos não entram; acham-se pela busca. */
export function pedidosHojeNoChao(orders: SaidaPedido[], today: string): SaidaPedido[] {
  return partitionConferencia(orders, today).atuais;
}

export function findPedidosByQuery(orders: SaidaPedido[], raw: string): SaidaPedido[] {
  const q = raw.trim();
  if (!q) return [];
  const exact = orders.filter((o) => matchesPvNumber(o.order_number, q));
  if (exact.length) return exact;
  return orders.filter((o) => matchesOrderSearch(q, {
    saleOrderNumber: o.order_number,
    clientName: o.client_name,
    referenceName: o.items.map((i) => i.reference_name).join(' '),
    color: o.items.map((i) => i.color).join(' '),
  }));
}

export function gradeLabel(grade: Record<string, number> | null, quantity: number): string {
  if (!grade || Object.keys(grade).length === 0) return `${quantity} par${quantity === 1 ? '' : 'es'}`;
  return Object.entries(grade)
    .filter(([, qty]) => (Number(qty) || 0) > 0)
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([sz, qty]) => `${sz}:${qty}`)
    .join(' · ');
}

export { faixaConferencia };
