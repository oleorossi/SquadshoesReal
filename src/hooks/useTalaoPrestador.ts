import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import {
  normalizePainel, normalizeSugestao, normalizeTalaoCard,
  type TalaoConferenciaResult, type TalaoEnvioResult,
} from '@/lib/talaoPrestador';

type Rpc = (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
const rpc = supabase.rpc as unknown as Rpc;

export const TALAO_PAINEL_KEY = ['talao-prestador-painel'] as const;

/** Bipar: QR ou código digitado → cartão do talão. */
export async function buscarTalao(code: string) {
  const { data, error } = await rpc('talao_prestador_buscar', { p_code: code });
  if (error) throw new Error(error.message);
  return normalizeTalaoCard(data);
}

export function useTalaoSugestao(contractorId: string | null, lotIds: string[], enabled = true) {
  return useQuery({
    queryKey: ['talao-prestador-sugestao', contractorId, [...lotIds].sort().join(',')],
    enabled: enabled && !!contractorId,
    queryFn: async () => {
      const { data, error } = await rpc('talao_prestador_sugestao', { p_contractor_id: contractorId, p_lot_ids: lotIds });
      if (error) throw new Error(error.message);
      return normalizeSugestao(data);
    },
    staleTime: 30_000,
  });
}

export function useTalaoPainel(enabled = true) {
  return useQuery({
    queryKey: TALAO_PAINEL_KEY,
    enabled,
    queryFn: async () => {
      const { data, error } = await rpc('talao_prestador_painel');
      if (error) throw new Error(error.message);
      return normalizePainel(data);
    },
    staleTime: 15_000,
    refetchOnWindowFocus: true,
  });
}

function invalidateAll(qc: ReturnType<typeof useQueryClient>) {
  for (const key of [TALAO_PAINEL_KEY, ['taloes-os-painel'], ['taloes-painel'], ['os-board'], ['contractor_settlements'], ['contractor_settlement_preview'], ['kit-prestador-saldo']]) {
    void qc.invalidateQueries({ queryKey: key as readonly unknown[] });
  }
}

export function useEnviarTaloes() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: {
      contractorId: string; lotIds: string[]; unitPrice: number | null; dueBackOn: string | null;
      notes?: string | null; requestId: string;
      /** E5: kit separado (vai na mesma transação do envio). */
      kit?: { productId: string; quantity: number }[];
    }) => {
      const { data, error } = await rpc('enviar_taloes_prestador_com_kit', {
        p_contractor_id: p.contractorId,
        p_lot_ids: p.lotIds,
        p_unit_price: p.unitPrice,
        p_due_back_on: p.dueBackOn,
        p_notes: p.notes ?? null,
        p_client_request_id: p.requestId,
        p_kit: p.kit ?? [],
      });
      if (error) throw new Error(error.message);
      return data as TalaoEnvioResult;
    },
    onSuccess: () => invalidateAll(qc),
  });
}

export function useConferirTalao() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: {
      lotId: string; good: number; defect: number; loss: number;
      notes?: string | null; photoUrl?: string | null; requestId: string;
    }) => {
      const { data, error } = await rpc('conferir_talao_prestador', {
        p_lot_id: p.lotId,
        p_good: p.good,
        p_defect: p.defect,
        p_loss: p.loss,
        p_defect_notes: p.notes ?? null,
        p_photo_url: p.photoUrl ?? null,
        p_client_request_id: p.requestId,
      });
      if (error) throw new Error(error.message);
      return data as TalaoConferenciaResult;
    },
    onSuccess: () => invalidateAll(qc),
  });
}
