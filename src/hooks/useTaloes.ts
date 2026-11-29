import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import type { Grade, TalaoOp } from '@/lib/taloes';

export const TALOES_QUERY_KEY = ['taloes-painel'] as const;

type Rpc = (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
const rpc = supabase.rpc as unknown as Rpc;

/** Painel único (todos os setores): OPs com talões, na ordem da fila do motor. */
export function useTaloesPainel(enabled = true) {
  return useQuery({
    queryKey: TALOES_QUERY_KEY,
    enabled,
    queryFn: async () => {
      const { data, error } = await rpc('get_taloes_painel');
      if (error) throw new Error(error.message);
      return (data ?? []) as TalaoOp[];
    },
    staleTime: 15_000,
    refetchOnWindowFocus: true,
  });
}

export interface ApontarTalaoInput {
  lotId: string;
  stageName: string;
  sizes: Grade;
  clientRequestId?: string;
  confirmedWarnings?: string[] | null;
}

export interface ApontarTalaoResult {
  success?: boolean;
  needs_confirmation?: boolean;
  warnings?: { code: string; message: string }[];
  lot_done?: Grade;
  quantity_processed?: number;
  quantity_total?: number;
}

/** Lançamento por talão. Mesmo fluxo em celular, iPad e computador. */
export function useApontarTalao() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: ApontarTalaoInput) => {
      // Mesmo id em retry: o banco devolve o recibo sem somar de novo.
      p.clientRequestId ??= crypto.randomUUID();
      const { data, error } = await rpc('apontar_talao', {
        p_lot_id: p.lotId,
        p_stage_name: p.stageName,
        p_sizes: p.sizes,
        p_client_request_id: p.clientRequestId,
        p_confirmed_warnings: p.confirmedWarnings ?? null,
      });
      if (error) throw new Error(error.message);
      return data as ApontarTalaoResult;
    },
    onSuccess: (data) => {
      if (data?.needs_confirmation) return;
      qc.invalidateQueries({ queryKey: TALOES_QUERY_KEY });
      qc.invalidateQueries({ queryKey: ['order_stages'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });
}
