import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { normalizeDesempenho, normalizeSugestao } from '@/lib/prestadorSugestao';

type Rpc = (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
const rpc = supabase.rpc as unknown as Rpc;

/** E6 · Ranking de prestador para os talões bipados (só sugestão). */
export function usePrestadorSugestao(lotIds: string[], enabled = true) {
  return useQuery({
    queryKey: ['prestador-sugestao', [...lotIds].sort().join(',')],
    enabled: enabled && lotIds.length > 0,
    queryFn: async () => {
      const { data, error } = await rpc('prestador_sugestao', { p_lot_ids: lotIds });
      if (error) throw new Error(error.message);
      return normalizeSugestao(data);
    },
    staleTime: 60_000,
  });
}

/** E6 · Desempenho por prestador (últimos N dias). */
export function usePrestadorDesempenho(days = 90, enabled = true) {
  return useQuery({
    queryKey: ['prestador-desempenho', days],
    enabled,
    queryFn: async () => {
      const { data, error } = await rpc('prestador_desempenho', { p_days: days });
      if (error) throw new Error(error.message);
      return normalizeDesempenho(data);
    },
    staleTime: 60_000,
  });
}
