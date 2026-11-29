import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import type { OsTaloes } from '@/lib/taloesOs';

export const OS_TALOES_QUERY_KEY = ['taloes-os-painel'] as const;

type Rpc = (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
const rpc = supabase.rpc as unknown as Rpc;

export function useOsTaloesPainel(enabled = true) {
  return useQuery({
    queryKey: OS_TALOES_QUERY_KEY,
    enabled,
    queryFn: async () => {
      const { data, error } = await rpc('get_os_taloes_painel');
      if (error) throw new Error(error.message);
      return (data ?? []) as OsTaloes[];
    },
    staleTime: 15_000,
    refetchOnWindowFocus: true,
  });
}

export function useEnviarOsTaloes() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: { contractorId: string; lotIds: string[]; dueBackOn?: string | null; notes?: string | null }) => {
      const { data, error } = await rpc('enviar_os_taloes', {
        p_contractor_id: p.contractorId,
        p_lot_ids: p.lotIds,
        p_due_back_on: p.dueBackOn ?? null,
        p_notes: p.notes ?? null,
        p_client_request_id: crypto.randomUUID(),
      });
      if (error) throw new Error(error.message);
      return data as { success: boolean; os: string; taloes: number };
    },
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: OS_TALOES_QUERY_KEY });
      qc.invalidateQueries({ queryKey: ['taloes-painel'] });
      toast.success(`OS ${data?.os ?? ''} criada com ${data?.taloes ?? 0} talões`);
    },
    onError: (err: Error) => toast.error(err.message),
  });
}

export function useReceberTalaoOs() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (lotId: string) => {
      const { data, error } = await rpc('receber_talao_os', {
        p_lot_id: lotId,
        p_client_request_id: crypto.randomUUID(),
      });
      if (error) throw new Error(error.message);
      return data as { success: boolean; os: string; falta: number };
    },
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: OS_TALOES_QUERY_KEY });
      qc.invalidateQueries({ queryKey: ['taloes-painel'] });
      toast.success(data?.falta ? `Conferido · falta ${data.falta} na ${data.os}` : `Conferido · ${data?.os ?? 'OS'} completa`);
    },
    onError: (err: Error) => toast.error(err.message),
  });
}
