import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { isMissingRpc } from '@/lib/soleBalanceApi';
import {
  mapIssue,
  mapLine,
  type IntegrityIssue,
  type SolePackagingLine,
} from '@/lib/solesPackagingByOrder';

/** Resultado vazio + aviso quando a migration 20270104050000 ainda não existe. */
export interface Missing<T> { rows: T; missing: boolean }

export const solesPackagingLinesKey = ['soles-packaging-lines'] as const;
export const solesPackagingIssuesKey = ['soles-packaging-issues'] as const;

export function useSolesPackagingLines() {
  return useQuery({
    queryKey: solesPackagingLinesKey,
    queryFn: async (): Promise<Missing<SolePackagingLine[]>> => {
      const { data, error } = await supabase.rpc(
        'pv_sole_packaging_lines' as never,
        { p_sale_order_ids: null } as never,
      );
      if (error) {
        if (isMissingRpc(error)) return { rows: [], missing: true };
        throw error;
      }
      return { rows: ((data ?? []) as Record<string, unknown>[]).map(mapLine), missing: false };
    },
    staleTime: 30_000,
  });
}

export function useSolesPackagingIssues(enabled = true) {
  return useQuery({
    queryKey: solesPackagingIssuesKey,
    enabled,
    queryFn: async (): Promise<Missing<IntegrityIssue[]>> => {
      const { data, error } = await supabase.rpc('sole_packaging_integrity_report' as never);
      if (error) {
        if (isMissingRpc(error)) return { rows: [], missing: true };
        throw error;
      }
      return { rows: ((data ?? []) as Record<string, unknown>[]).map(mapIssue), missing: false };
    },
    staleTime: 60_000,
  });
}
