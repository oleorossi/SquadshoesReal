import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { TALOES_QUERY_KEY } from '@/hooks/useTaloes';
import type { RascunhoCorte } from '@/lib/modoOperador';

type Rpc = (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>;
const rpc = supabase.rpc as unknown as Rpc;

export const CORTE_OPERADOR_QUERY_KEY = 'corte-operador';

export function rpcCorteAusente(msg: string): boolean {
  return /listar_corte_numero_operador|registrar_corte_numero_operador|fechar_fichas_corte_operador|lancar_fichas_operador|PGRST202|Could not find the function|schema cache/i.test(msg);
}

export interface CorteRascunhoLeitura {
  rascunho: RascunhoCorte;
  /** A migration ainda não está no banco: a tela mostra a grade, e gravar explica o motivo. */
  ausente: boolean;
}

function lerRascunho(data: unknown): RascunhoCorte {
  const linhas = Array.isArray(data) ? data : [];
  const out: RascunhoCorte = {};
  for (const linha of linhas as { lot_id?: string; size?: string; pairs?: number }[]) {
    const lot = linha.lot_id ?? '';
    const size = linha.size ?? '';
    const pairs = Math.max(0, Math.trunc(Number(linha.pairs) || 0));
    if (!lot || !size || pairs <= 0) continue;
    out[lot] = { ...(out[lot] ?? {}), [size]: pairs };
  }
  return out;
}

/** Rascunho do setor. Se a função ainda não existe, devolve vazio em vez de quebrar a lista. */
export function useCorteRascunho(setor: string | null, enabled: boolean) {
  return useQuery({
    queryKey: [CORTE_OPERADOR_QUERY_KEY, setor],
    enabled: enabled && !!setor,
    staleTime: 10_000,
    queryFn: async (): Promise<CorteRascunhoLeitura> => {
      const { data, error } = await rpc('listar_corte_numero_operador', { p_sector: setor });
      if (error) {
        if (rpcCorteAusente(error.message)) return { rascunho: {}, ausente: true };
        throw new Error(error.message);
      }
      return { rascunho: lerRascunho(data), ausente: false };
    },
  });
}

function invalidar(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: TALOES_QUERY_KEY });
  qc.invalidateQueries({ queryKey: [CORTE_OPERADOR_QUERY_KEY] });
}

export interface GuardarCorteInput {
  lotId: string;
  setor: string;
  numeros: { numero: string; pares: number }[];
}

/** Grava o que foi digitado e, se fechou ficha inteira, lança no setor uma vez. */
export function useGuardarCorte() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: GuardarCorteInput) => {
      for (const n of input.numeros) {
        const r = await rpc('registrar_corte_numero_operador', {
          p_lot_id: input.lotId,
          p_sector: input.setor,
          p_size: n.numero,
          p_pairs: n.pares,
        });
        if (r.error) throw new Error(r.error.message);
      }
      const fechou = await rpc('fechar_fichas_corte_operador', {
        p_lot_id: input.lotId,
        p_sector: input.setor,
      });
      if (fechou.error) throw new Error(fechou.error.message);
      const body = (fechou.data ?? {}) as { fichas?: number };
      return { fichas: Math.max(0, Math.trunc(Number(body.fichas) || 0)) };
    },
    onSuccess: () => invalidar(qc),
  });
}

export function useLancarFichasOperador() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { orderId: string; setor: string; fichas: number }) => {
      const r = await rpc('lancar_fichas_operador', {
        p_order_id: input.orderId,
        p_sector: input.setor,
        p_fichas: input.fichas,
      });
      if (r.error) throw new Error(r.error.message);
      const body = (r.data ?? {}) as { fichas?: number; pares_rascunho_consumidos?: number };
      return {
        fichas: Math.max(0, Math.trunc(Number(body.fichas) || 0)),
        paresRascunhoConsumidos: Math.max(0, Math.trunc(Number(body.pares_rascunho_consumidos) || 0)),
      };
    },
    onSuccess: () => invalidar(qc),
  });
}
