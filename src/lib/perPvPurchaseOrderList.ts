/**
 * Recorte e ordem da tela dedicada "OCs por pedido".
 *
 * Só leitura: não cria, não cancela e não altera OC nem PV. Grupos com todas
 * as OCs canceladas, ou cujo PV não existe mais / foi excluído / está
 * cancelado, ficam atrás do toggle "mostrar canceladas/antigas".
 */

export const CANCELLED_OC_STATUSES = new Set(['cancelled', 'canceled']);

export type PerPvListOrder = {
  id: string;
  status: string;
  total_value?: number | string | null;
  created_at: string;
  source_pv_ids?: string[] | null;
};

export type SaleOrderListMeta = {
  id: string;
  order_number?: string | null;
  status?: string | null;
  deleted_at?: string | null;
};

export type PerPvListGroup<T extends PerPvListOrder = PerPvListOrder> = {
  pvId: string;
  pvNumber: string;
  pvStatus: string | null;
  missing: boolean;
  deleted: boolean;
  cancelledPv: boolean;
  inactivePv: boolean;
  allCancelled: boolean;
  hiddenByDefault: boolean;
  orders: T[];
  lastOpenAt: number;
  lastAnyAt: number;
  openCount: number;
  openTotal: number;
};

export function isCancelledOcStatus(status: string | null | undefined): boolean {
  return CANCELLED_OC_STATUSES.has((status || '').toLowerCase());
}

export function isCancelledSaleOrderStatus(status: string | null | undefined): boolean {
  return (status || '').toLowerCase().includes('cancel');
}

export function isInactiveSaleOrder(pv: SaleOrderListMeta | null | undefined): boolean {
  if (!pv) return true;
  if (pv.deleted_at) return true;
  return isCancelledSaleOrderStatus(pv.status);
}

function recencyMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? t : 0;
}

export function buildPerPvGroups<T extends PerPvListOrder>(
  orders: T[],
  pvs: SaleOrderListMeta[],
): {
  groups: PerPvListGroup<T>[];
  activeOcCount: number;
  activeOcTotal: number;
  hiddenGroupCount: number;
  hiddenOcCount: number;
  activeOrdersOnInactivePvs: T[];
} {
  const pvById = new Map(pvs.map((p) => [p.id, p]));
  const bucket = new Map<string, T[]>();
  for (const o of orders) {
    const ids = o.source_pv_ids && o.source_pv_ids.length > 0 ? o.source_pv_ids : ['—'];
    for (const pvId of ids) {
      if (!bucket.has(pvId)) bucket.set(pvId, []);
      bucket.get(pvId)!.push(o);
    }
  }

  const groups: PerPvListGroup<T>[] = [];
  const activeOnInactive: T[] = [];
  const seenActiveOnInactive = new Set<string>();

  for (const [pvId, list] of bucket) {
    const meta = pvId === '—' ? undefined : pvById.get(pvId);
    const missing = pvId !== '—' && !meta;
    const deleted = !!meta?.deleted_at;
    const cancelledPv = isCancelledSaleOrderStatus(meta?.status);
    const inactivePv = missing || pvId === '—' || isInactiveSaleOrder(meta ?? null);
    const open = list.filter((o) => !isCancelledOcStatus(o.status));
    const allCancelled = open.length === 0;
    const hiddenByDefault = allCancelled || inactivePv;
    const lastOpenAt = open.reduce((m, o) => Math.max(m, recencyMs(o.created_at)), 0);
    const lastAnyAt = list.reduce((m, o) => Math.max(m, recencyMs(o.created_at)), 0);
    const openTotal = open.reduce((s, o) => s + Number(o.total_value || 0), 0);

    if (inactivePv) {
      for (const o of open) {
        if (!seenActiveOnInactive.has(o.id)) {
          seenActiveOnInactive.add(o.id);
          activeOnInactive.push(o);
        }
      }
    }

    groups.push({
      pvId,
      pvNumber: meta?.order_number || (pvId === '—' ? 'Sem pedido' : pvId),
      pvStatus: missing ? null : (meta?.status ?? null),
      missing,
      deleted,
      cancelledPv,
      inactivePv,
      allCancelled,
      hiddenByDefault,
      orders: list.slice().sort((a, b) => recencyMs(b.created_at) - recencyMs(a.created_at)),
      lastOpenAt,
      lastAnyAt,
      openCount: open.length,
      openTotal,
    });
  }

  groups.sort((a, b) => {
    const aHidden = a.hiddenByDefault ? 1 : 0;
    const bHidden = b.hiddenByDefault ? 1 : 0;
    if (aHidden !== bHidden) return aHidden - bHidden;
    const da = a.hiddenByDefault ? a.lastAnyAt : a.lastOpenAt;
    const db = b.hiddenByDefault ? b.lastAnyAt : b.lastOpenAt;
    if (db !== da) return db - da;
    return (b.pvNumber || b.pvId).localeCompare(a.pvNumber || a.pvId, 'pt-BR');
  });

  const activeIds = new Set<string>();
  let activeOcTotal = 0;
  for (const g of groups) {
    if (g.hiddenByDefault) continue;
    for (const o of g.orders) {
      if (isCancelledOcStatus(o.status) || activeIds.has(o.id)) continue;
      activeIds.add(o.id);
      activeOcTotal += Number(o.total_value || 0);
    }
  }

  const hiddenOcIds = new Set<string>();
  for (const g of groups) {
    for (const o of g.orders) {
      if (g.hiddenByDefault || isCancelledOcStatus(o.status)) hiddenOcIds.add(o.id);
    }
  }
  for (const id of activeIds) hiddenOcIds.delete(id);

  return {
    groups,
    activeOcCount: activeIds.size,
    activeOcTotal,
    hiddenGroupCount: groups.filter((g) => g.hiddenByDefault).length,
    hiddenOcCount: hiddenOcIds.size,
    activeOrdersOnInactivePvs: activeOnInactive,
  };
}

export function ordersShownInGroup<T extends PerPvListOrder>(
  group: PerPvListGroup<T>,
  showCancelled: boolean,
): T[] {
  if (showCancelled) return group.orders;
  return group.orders.filter((o) => !isCancelledOcStatus(o.status));
}

export function pvStatusLabel(group: PerPvListGroup): string {
  if (group.missing) return 'Não encontrado';
  if (group.deleted) return group.pvStatus ? `${group.pvStatus} · excluído` : 'Excluído';
  return group.pvStatus || '—';
}
