/**
 * Leituras de referência da tela de capacidade real por setor.
 * Só leitura: apontamentos, minutos padrão, parâmetros, equipe efetiva e fila do motor.
 */
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { fetchAllPages } from '@/lib/supabasePaginate';
import { getCapacityParameters, listSectorTeam } from '@/services/capacityService';
import {
  POINTING_SAMPLE_SINCE,
  summarizePointings,
  type PointingSampleRow,
} from '@/lib/sectorRealCapacity';
import type { CapacityParameters, SectorTeamRow } from '@/types/capacity';

export interface SectorMinutesDefaultRow {
  sector: string;
  shoe_category: string;
  minutes_per_pair: number;
}

export function useCapacityParameters() {
  return useQuery({
    queryKey: ['capacity-parameters'],
    queryFn: getCapacityParameters,
    staleTime: 60_000,
  });
}

export function useSectorMinutesDefault() {
  return useQuery({
    queryKey: ['sector-minutes-default'],
    queryFn: async (): Promise<SectorMinutesDefaultRow[]> => {
      const { data, error } = await supabase
        .from('sector_minutes_default')
        .select('sector, shoe_category, minutes_per_pair');
      if (error) throw error;
      return (data ?? []) as SectorMinutesDefaultRow[];
    },
    staleTime: 5 * 60_000,
  });
}

export function useSectorTeamRows() {
  return useQuery({
    queryKey: ['sector-team'],
    queryFn: listSectorTeam,
    staleTime: 60_000,
  });
}

/** `reverses_batch_id` ainda não está no types.ts gerado; o filtro é o mesmo da leitura de produção. */
const productionPointings = () => (supabase as unknown as {
  from: (table: 'production_pointings') => {
    select: (cols: string) => {
      gte: (col: string, val: string) => {
        is: (col: string, val: null) => {
          gt: (col: string, val: number) => {
            order: (col: string, opts: { ascending: boolean }) => {
              range: (from: number, to: number) => PromiseLike<{
                data: PointingSampleRow[] | null;
                error: { message: string } | null;
              }>;
            };
          };
        };
      };
    };
  };
}).from('production_pointings');

export function useRecentPointingStats() {
  return useQuery({
    queryKey: ['sector-pointing-stats', POINTING_SAMPLE_SINCE],
    queryFn: async () => {
      const rows = await fetchAllPages<PointingSampleRow>((from, to) =>
        productionPointings()
          .select('stage_name, quantity, created_at')
          .gte('created_at', `${POINTING_SAMPLE_SINCE}T00:00:00-03:00`)
          .is('reverses_batch_id', null)
          .gt('quantity', 0)
          .order('created_at', { ascending: true })
          .range(from, to),
      );
      return summarizePointings(rows);
    },
    staleTime: 60_000,
  });
}

export function useMotorQueuePairs() {
  return useQuery({
    queryKey: ['motor', 'queue-pairs'],
    queryFn: async (): Promise<{ items: number; pairs: number }> => {
      const { data, error } = await supabase.rpc('production_motor_order' as never);
      if (error) throw error;
      const rows = (data ?? []) as Array<{ pairs?: number | null }>;
      const pairs = rows.reduce((sum, row) => sum + (Number(row.pairs) || 0), 0);
      return { items: rows.length, pairs };
    },
    staleTime: 60_000,
  });
}

export type { CapacityParameters, SectorTeamRow };
