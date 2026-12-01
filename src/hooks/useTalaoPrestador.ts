import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import {
  normalizePainel, normalizeSugestao, normalizeTalaoCard,
  type TalaoConferenciaResult, type TalaoEnvioResult,
} from '@/lib/talaoPrestador';

type Rpc = (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
const rpc = supabase.rpc as unknown as Rpc;

export const TALAO_PAINEL_KEY = ['talao-prestador-painel'] as const;

/** Digitou só a OP ou o PV: os talões para escolher. */
export async function opcoesTalao(code: string) {
  const { data, error } = await rpc('talao_prestador_opcoes', { p_code: code });
  if (error) throw new Error(error.message);
  const r = (data ?? {}) as { kind?: string; total?: number; taloes?: unknown[] };
  return {
    kind: r.kind === 'pv' ? 'pv' as const : 'op' as const,
    total: Number(r.total) || 0,
    taloes: Array.isArray(r.taloes) ? r.taloes.map(normalizeTalaoCard) : [],
  };
}

export function useSaldoFabrica(enabled = true) {
  return useQuery({
    queryKey: ['talao-saldo-fabrica'],
    enabled,
    queryFn: async () => {
      const { data, error } = await rpc('talao_saldo_fabrica');
      if (error) throw new Error(error.message);
      return Array.isArray(data) ? data.map(normalizeTalaoCard) : [];
    },
    staleTime: 15_000,
    retry: false,
  });
}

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
  for (const key of [TALAO_PAINEL_KEY, ['taloes-os-painel'], ['taloes-painel'], ['os-board'], ['contractor_settlements'], ['contractor_settlement_preview'], ['kit-prestador-saldo'], ['talao-saldo-fabrica']]) {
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
      /** Envio parcial: grade por talão (sem linha = o saldo inteiro). */
      envio?: { lotId: string; grade: Record<string, number> }[] | null;
    }) => {
      const { data, error } = await rpc('enviar_taloes_prestador_com_kit', {
        p_contractor_id: p.contractorId,
        p_lot_ids: p.lotIds,
        p_unit_price: p.unitPrice,
        p_due_back_on: p.dueBackOn,
        p_notes: p.notes ?? null,
        p_client_request_id: p.requestId,
        p_kit: p.kit ?? [],
        ...(p.envio?.length ? { p_envio: p.envio } : {}),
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
      /** Remessa (OS) a conferir quando o talão está em mais de uma. */
      osId?: string | null;
    }) => {
      const { data, error } = await rpc('conferir_talao_prestador', {
        p_lot_id: p.lotId,
        p_good: p.good,
        p_defect: p.defect,
        p_loss: p.loss,
        p_defect_notes: p.notes ?? null,
        p_photo_url: p.photoUrl ?? null,
        p_client_request_id: p.requestId,
        ...(p.osId ? { p_os_id: p.osId } : {}),
      });
      if (error) throw new Error(error.message);
      return data as TalaoConferenciaResult;
    },
    onSuccess: () => invalidateAll(qc),
  });
}
