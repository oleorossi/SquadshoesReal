// Gestão · Setores — último movimento real por OP + lead time (DES-29).
// Uma ida leve (get_sector_flow_stats). Falha ou RPC ausente → null: a tela
// só não mostra "parada"/lead time; nada vira zero falso.
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { SectorFlowStats } from '@/lib/sectorFlow';

export const SECTOR_FLOW_STATS_KEY = 'sector_flow_stats';

export function useSectorFlowStats(orderIds: string[]) {
  const key = useMemo(() => [...new Set(orderIds.filter(Boolean))].sort().join(','), [orderIds]);
  return useQuery({
    queryKey: [SECTOR_FLOW_STATS_KEY, key],
    enabled: key.length > 0,
    staleTime: 2 * 60_000,
    retry: false,
    placeholderData: prev => prev,
    meta: { silentError: true },
    queryFn: async (): Promise<SectorFlowStats | null> => {
      const { data, error } = await supabase.rpc(
        'get_sector_flow_stats' as never,
        { p_order_ids: key.split(',') } as never,
      );
      if (error) return null;
      const raw = (data ?? null) as Partial<SectorFlowStats> | null;
      if (!raw) return null;
      return {
        generated_at: raw.generated_at ?? new Date().toISOString(),
        ops: raw.ops ?? [],
        lead_time: raw.lead_time ?? null,
      };
    },
  });
}
