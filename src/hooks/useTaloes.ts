import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import type { Grade, TalaoOp } from '@/lib/taloes';
import type { OrigemLancamento } from '@/lib/lancamentosHistorico';
import type { StatusItemLote } from '@/lib/lancamentoAvisos';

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

export interface LoteItem { lotId: string; stageName: string; sizes: Grade }
export interface LoteResult {
  success?: boolean;
  needs_confirmation?: boolean;
  warnings?: { code: string; message: string }[];
  batch_id?: string;
  itens?: number;
  /** Só com limitarAoSaldo: pares pedidos × pares que entraram, e o que entrou em cada item (mesma ordem do pedido). */
  limitado?: boolean;
  pares_pedidos?: number;
  pares_lancados?: number;
  /** Só com fecharJaLancado: pares fechados como "já lançados antes dos talões" (quantity 0, não somam no setor). */
  pares_fechados?: number;
  /** Itens pulados ou sem saldo (com limitarAoSaldo o lote não cai por causa deles). */
  pulados?: number;
  avisos?: { status: StatusItemLote; rotulo: string; mensagem: string }[];
  results?: {
    lot_id: string; stage_name: string; sizes?: Grade; pedido?: number; lancado?: number; fechado?: number; sizes_fechado?: Grade;
    /** lancado | limitado | fechado | sem_saldo | pulado (+ motivo em linguagem do banco). */
    status?: StatusItemLote | null;
    motivo?: string | null;
  }[];
}

/** Sem resposta do servidor em tanto tempo: pára de esperar (o lote é idempotente, repetir com o mesmo batchId é seguro). */
export const LOTE_TIMEOUT_MS = 90_000;

function lotePromise(args: Record<string, unknown>, timeoutMs: number): Promise<{ data: unknown; error: { message: string } | null }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limite = new Promise<never>((_, rej) => {
    timer = setTimeout(() => rej(new Error('O servidor não respondeu a tempo. Não lance de novo ainda: recarregue a tela e confira o saldo (se repetir, o mesmo lote não duplica).')), timeoutMs);
  });
  return Promise.race([Promise.resolve(rpc('apontar_talao_lote', args)), limite]).finally(() => clearTimeout(timer));
}

/**
 * Lança vários talões × setores numa transação só (RPC apontar_talao_lote): atômico e idempotente por batchId.
 * Devolve null se a RPC ainda não existe no banco (o chamador cai no lançamento um a um).
 */
export async function apontarTalaoLote(
  p: { batchId: string; origem: OrigemLancamento; itens: LoteItem[]; confirmedWarnings?: string[] | null; timeoutMs?: number; limitarAoSaldo?: boolean; fecharJaLancado?: boolean },
): Promise<LoteResult | null> {
  const { data, error } = await lotePromise({
    p_batch_id: p.batchId,
    p_origin: p.origem,
    p_items: p.itens.map((i) => ({ lot_id: i.lotId, stage_name: i.stageName, sizes: i.sizes })),
    p_confirmed_warnings: p.confirmedWarnings ?? null,
    // Só manda quando precisa: sem a flag o banco antigo continua servindo.
    ...(p.limitarAoSaldo || p.fecharJaLancado ? { p_limitar_ao_saldo: true } : {}),
    ...(p.fecharJaLancado ? { p_fechar_ja_lancado: true } : {}),
  }, p.timeoutMs ?? LOTE_TIMEOUT_MS);
  if (error) {
    if ((p.limitarAoSaldo || p.fecharJaLancado) && /apontar_talao_lote|PGRST202|Could not find the function|schema cache/i.test(error.message)) {
      // Nunca cair no modo um a um aqui: ele não limita ao saldo nem fecha talões e gravaria pela metade.
      throw new Error(p.fecharJaLancado
        ? 'O banco ainda não foi atualizado para fechar talões já lançados. Nada foi gravado; avise o suporte.'
        : 'O banco ainda não foi atualizado para lançar só o saldo restante. Tire o setor que passa do saldo ou avise o suporte.');
    }
    if (/apontar_talao_lote|PGRST202|Could not find the function|schema cache/i.test(error.message)) return null;
    throw new Error(error.message);
  }
  return data as LoteResult;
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

export const LANCAMENTOS_OP_QUERY_KEY = ['lancamentos-da-op'] as const;

/** Uma linha de get_lancamentos_da_op: um setor de um lançamento. */
export interface LancamentoDaOp {
  id: string;
  batch_key: string;
  stage: string;
  created_at: string;
  user_id: string | null;
  user_name: string | null;
  origin: string | null;
  quantity: number;
  note: string | null;
  taloes: { lot_id: string | null; n: number | null; pares: number }[];
  reversed: boolean;
  reversed_at: string | null;
  reversed_by_name: string | null;
  solado_pendente?: number;
}

export interface LancamentosDaOpResposta {
  order_id: string;
  bloqueio: string | null;
  rows: LancamentoDaOp[];
}

export function useLancamentosDaOp(orderId: string | null, enabled = true) {
  return useQuery({
    queryKey: [...LANCAMENTOS_OP_QUERY_KEY, orderId],
    enabled: enabled && !!orderId,
    staleTime: 10_000,
    queryFn: async () => {
      const { data, error } = await rpc('get_lancamentos_da_op', { p_order_id: orderId });
      if (error) throw new Error(error.message);
      const body = (data ?? { order_id: orderId, bloqueio: null, rows: [] }) as LancamentosDaOpResposta;
      return { ...body, rows: body.rows ?? [] };
    },
  });
}

export interface EstornoSetoresInput {
  batchKey: string;
  setores: string[];
  motivo: string;
  cascata?: boolean;
  requestId: string;
}

export function useEstornarLancamentoSetores() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: EstornoSetoresInput) => {
      const { data, error } = await rpc('estornar_lancamento_setores', {
        p_batch_key: p.batchKey,
        p_setores: p.setores,
        p_client_request_id: p.requestId,
        p_motivo: p.motivo,
        p_confirmar_cascata: !!p.cascata,
      });
      if (error) throw new Error(error.message);
      return data as { success?: boolean; pares?: number; solado?: unknown };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: LANCAMENTOS_OP_QUERY_KEY });
      qc.invalidateQueries({ queryKey: ['historico-lancamentos'] });
      qc.invalidateQueries({ queryKey: TALOES_QUERY_KEY });
    },
  });
}

export interface CorrigirFichasInput {
  orderId: string;
  setor: string;
  fichas: number;
  motivo: string;
  cascata?: boolean;
  requestId: string;
}

export function useCorrigirFichasSetor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: CorrigirFichasInput) => {
      const { data, error } = await rpc('corrigir_fichas_setor', {
        p_order_id: p.orderId,
        p_setor: p.setor,
        p_fichas: p.fichas,
        p_client_request_id: p.requestId,
        p_motivo: p.motivo,
        p_confirmar_cascata: !!p.cascata,
      });
      if (error) throw new Error(error.message);
      return data as { success?: boolean; antes?: number; depois?: number; fichas?: number; pares?: number };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: LANCAMENTOS_OP_QUERY_KEY });
      qc.invalidateQueries({ queryKey: ['historico-lancamentos'] });
      qc.invalidateQueries({ queryKey: TALOES_QUERY_KEY });
    },
  });
}
