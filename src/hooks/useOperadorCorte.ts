import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { OperadorCorteScope } from '@/lib/lancamentosHistorico';

export const OPERADOR_CORTE_QUERY_KEY = 'operador_corte_scope';

type Q = {
  from: (t: string) => {
    select: (c: string) => {
      eq: (c: string, v: string) => {
        maybeSingle: () => PromiseLike<{ data: Record<string, unknown> | null; error: { message: string; code?: string } | null }>;
      };
    };
  };
};

/** Tabela ainda não existe (migration não aplicada): ninguém é operador. */
function tabelaAusente(err: { message: string; code?: string }): boolean {
  return err.code === '42P01' || err.code === 'PGRST205' || /production_operator_scopes|schema cache|does not exist/i.test(err.message);
}

/**
 * Perfil Operador de corte do usuário logado (null = não é operador).
 * Admin nunca é tratado como operador (o banco também ignora).
 */
export function useOperadorCorteScope(userId?: string | null) {
  return useQuery({
    queryKey: [OPERADOR_CORTE_QUERY_KEY, userId],
    enabled: !!userId,
    staleTime: 5 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    queryFn: async (): Promise<OperadorCorteScope | null> => {
      const { data, error } = await (supabase as unknown as Q)
        .from('production_operator_scopes')
        .select('sectors, active')
        .eq('user_id', userId!)
        .maybeSingle();
      if (error) {
        if (tabelaAusente(error)) return null;
        throw new Error(error.message);
      }
      if (!data || !data.active) return null;
      const sectors = Array.isArray(data.sectors) ? (data.sectors as string[]) : [];
      return sectors.length ? { sectors, active: true } : null;
    },
  });
}
