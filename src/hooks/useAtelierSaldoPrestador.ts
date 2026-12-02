/**
 * Ateliê · Com prestadores: leitura do saldo por envio e o ajuste com motivo.
 * list_atelier_saldo_prestador e atelier_ajustar_parte vêm da migration
 * 20270101074800 (rascunho: só funciona depois de aplicada).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { atelierKeys } from '@/hooks/useAtelier';
import { parsePrevia, parseSaldoPartes, type AjusteRpcArgs, type PreviaAjuste, type SaldoParte } from '@/lib/atelierSaldoPrestador';

export const saldoPrestadorKey = ['atelier-saldo-prestador'] as const;

export function useAtelierSaldoPrestador() {
  return useQuery({
    queryKey: saldoPrestadorKey,
    staleTime: 15_000,
    queryFn: async (): Promise<SaldoParte[]> => {
      const { data, error } = await supabase.rpc(
        'list_atelier_saldo_prestador' as never,
        { p_include_closed: false } as never,
      );
      if (error) throw error;
      return parseSaldoPartes(data);
    },
  });
}

/** "O que vai mudar": cálculo só de leitura, igual ao que a confirmação grava. */
export function useAjustePrevia(args: Omit<AjusteRpcArgs, 'p_reason'> | null) {
  return useQuery({
    queryKey: [...saldoPrestadorKey, 'previa', args],
    enabled: !!args,
    staleTime: 0,
    gcTime: 30_000,
    placeholderData: (prev) => prev,
    queryFn: async (): Promise<PreviaAjuste | null> => {
      const { data, error } = await supabase.rpc(
        'atelier_ajuste_previa' as never,
        {
          p_part_id: args!.p_part_id,
          p_action: args!.p_action,
          p_grade: args!.p_grade,
          p_target_contractor: args!.p_target_contractor,
          p_defect: args!.p_defect,
          p_receipt_id: args!.p_receipt_id,
          p_target_price: args!.p_target_price,
          p_debit_per_pair: args!.p_debit_per_pair,
        } as never,
      );
      if (error) throw error;
      return parsePrevia(data);
    },
  });
}

export function useAjustarSaldoPrestador() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: AjusteRpcArgs) => {
      const { data, error } = await supabase.rpc('atelier_ajustar_parte' as never, args as never);
      if (error) throw error;
      return data as { ok?: boolean; adjustment_id?: string; os_revision?: number; credit_next_closing?: number } | null;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: saldoPrestadorKey });
      void qc.invalidateQueries({ queryKey: atelierKeys.all });
      void qc.invalidateQueries({ queryKey: ['atelier-order-launch'] });
      void qc.invalidateQueries({ queryKey: ['service_orders'] });
    },
  });
}
