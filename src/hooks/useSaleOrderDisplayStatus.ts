import { useCallback, useMemo } from 'react';
import { saleOrderDisplayStatus } from '@/lib/saleOrderCabedalHold';
import {
  EMPTY_ATELIER_PRODUCTION_HOLDS,
  useSaleOrderAtelierProductionHolds,
} from '@/hooks/useSaleOrderAtelierProductionHolds';

/**
 * Status do PV como a tela de pedidos mostra: `Aprovado` com cabedal complexo
 * ainda no Ateliê vira "Aguardando Cabedal" (fase derivada, mig 67200).
 * Busca os bloqueios só dos PVs `Aprovado` — os demais saem como estão.
 */
export function useSaleOrderDisplayStatus(
  rows: readonly { id: string | null | undefined; status: string | null | undefined }[],
): (id: string | null | undefined, status: string | null | undefined) => string {
  const ids = useMemo(
    () => [...new Set(rows
      .filter(r => r.id && String(r.status ?? '').trim() === 'Aprovado')
      .map(r => r.id as string))],
    [rows],
  );
  const { data: holds = EMPTY_ATELIER_PRODUCTION_HOLDS } = useSaleOrderAtelierProductionHolds(ids);
  return useCallback(
    (id, status) => saleOrderDisplayStatus(status, id ? holds.get(id) : undefined),
    [holds],
  );
}
