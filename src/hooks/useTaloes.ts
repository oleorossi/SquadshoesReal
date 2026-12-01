import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import type { Grade, TalaoOp } from '@/lib/taloes';
import type { OrigemLancamento } from '@/lib/lancamentosHistorico';

export const TALOES_QUERY_KEY = ['taloes-painel'] as const;
export const MEU_ULTIMO_QUERY_KEY = ['meu-ultimo-lancamento'] as const;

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
  /** Lote do lançamento (um "Confirmar e lançar"): agrupa os talões no histórico. */
  batchId?: string;
  /** Como foi lançado (fichas, numero, navalha, setor, desfazer). */
  origem?: OrigemLancamento;
  /** No Desfazer: o lote que está sendo desfeito. */
  reversesBatchId?: string | null;
}

/** RPC nova ainda não aplicada no banco (deploy do front antes da migration). */
function rpcAusente(msg: string): boolean {
  return /apontar_talao_registrado|PGRST202|Could not find the function|schema cache/i.test(msg);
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
      if (p.batchId && p.origem) {
        const r = await rpc('apontar_talao_registrado', {
          p_lot_id: p.lotId,
          p_stage_name: p.stageName,
          p_sizes: p.sizes,
          p_client_request_id: p.clientRequestId,
          p_batch_id: p.batchId,
          p_origin: p.origem,
          p_reverses_batch_id: p.reversesBatchId ?? null,
          p_confirmed_warnings: p.confirmedWarnings ?? null,
        });
        if (!r.error) return r.data as ApontarTalaoResult;
        if (!rpcAusente(r.error.message)) throw new Error(r.error.message);
        // Banco ainda sem o histórico: lança do jeito antigo (sem lote).
      }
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
      qc.invalidateQueries({ queryKey: MEU_ULTIMO_QUERY_KEY });
      qc.invalidateQueries({ queryKey: ['historico-lancamentos'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });
}

/** Último lançamento do próprio usuário no banco (Desfazer sobrevive a recarregar a tela). */
export interface MeuUltimoLancamento {
  batch_id: string;
  created_at: string;
  origin: OrigemLancamento | null;
  itens: { lot_id: string; setor: string; sizes: Grade; op: string; n: number; ref: string | null; color: string | null }[];
}

export function useMeuUltimoLancamento(enabled = true) {
  return useQuery({
    queryKey: MEU_ULTIMO_QUERY_KEY,
    enabled,
    staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await rpc('meu_ultimo_lancamento');
      if (error) {
        if (/meu_ultimo_lancamento|PGRST202|Could not find the function|schema cache/i.test(error.message)) return null;
        throw new Error(error.message);
      }
      return (data ?? null) as MeuUltimoLancamento | null;
    },
  });
}
