import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { normalizeKitSaldo, normalizeKitSugestao } from '@/lib/talaoKit';
import { useEnvioParcial } from '@/hooks/useEnvioParcial';

type Rpc = (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
const rpc = supabase.rpc as unknown as Rpc;

export const KIT_SALDO_KEY = ['kit-prestador-saldo'] as const;

/**
 * Lista de separação da ficha para os talões bipados. Com envio parcial, o
 * kit é da grade que vai agora (a escolha do Enviar, useEnvioParcial).
 */
export function useKitSugestao(lotIds: string[], enabled = true) {
  const grades = useEnvioParcial();
  const envio = lotIds
    .filter((id) => grades[id])
    .map((id) => ({ lotId: id, grade: grades[id] }));
  return useQuery({
    queryKey: ['talao-kit-sugestao', [...lotIds].sort().join(','), JSON.stringify(envio)],
    enabled: enabled && lotIds.length > 0,
    queryFn: async () => {
      const { data, error } = await rpc('talao_kit_sugestao', envio.length
        ? { p_lot_ids: lotIds, p_envio: envio }
        : { p_lot_ids: lotIds });
      if (error) throw new Error(error.message);
      return normalizeKitSugestao(data);
    },
    staleTime: 60_000,
  });
}

/** Kit registrado numa OS (romaneio). */
export async function buscarKitDaOs(talaoOsId: string) {
  const { data, error } = await rpc('talao_kit_da_os', { p_talao_os_id: talaoOsId });
  if (error) throw new Error(error.message);
  return (Array.isArray(data) ? data : []) as { productId: string; name: string; unit: string | null; quantity: number }[];
}

export function useKitSaldo(enabled = true) {
  return useQuery({
    queryKey: KIT_SALDO_KEY,
    enabled,
    queryFn: async () => {
      const { data, error } = await rpc('kit_prestador_saldo');
      if (error) throw new Error(error.message);
      return normalizeKitSaldo(data);
    },
    staleTime: 15_000,
    refetchOnWindowFocus: true,
  });
}

export function useDevolverKit() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: { contractorId: string; items: { productId: string; quantity: number }[]; notes?: string | null; requestId: string }) => {
      const { data, error } = await rpc('registrar_kit_devolucao', {
        p_contractor_id: p.contractorId,
        p_items: p.items,
        p_notes: p.notes ?? null,
        p_client_request_id: p.requestId,
      });
      if (error) throw new Error(error.message);
      return data as { success: boolean; itens?: number; replay?: boolean };
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: KIT_SALDO_KEY }); },
  });
}

export function useAjustarKit() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: { contractorId: string; productId: string; quantity: number; reason: string; requestId: string }) => {
      const { data, error } = await rpc('ajustar_kit_prestador', {
        p_contractor_id: p.contractorId,
        p_product_id: p.productId,
        p_quantity: p.quantity,
        p_reason: p.reason,
        p_client_request_id: p.requestId,
      });
      if (error) throw new Error(error.message);
      return data as { success: boolean };
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: KIT_SALDO_KEY }); },
  });
}
