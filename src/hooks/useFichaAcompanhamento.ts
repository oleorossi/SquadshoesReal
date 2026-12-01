import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { TalaoOp } from '@/lib/taloes';
import type { JobAtelierFicha, KitPendenteFicha, PedidoCabecalho } from '@/lib/fichaAcompanhamento';
import type { AtelierLotRow } from '@/hooks/useAtelier';

/**
 * Dados da Ficha de acompanhamento do pedido. SÓ LEITURA: cabeçalho do PV,
 * talões (get_taloes_painel), jobs do Ateliê com prestador/OS e o kit
 * pendente dos lotes do Ateliê (list_atelier_lots, que só lê).
 */

type Rpc = (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
const rpc = supabase.rpc as unknown as Rpc;
type From = (t: string) => {
  select: (cols: string) => {
    eq: (c: string, v: string) => { limit: (n: number) => PromiseLike<{ data: unknown; error: { message: string } | null }> };
    in: (c: string, v: string[]) => PromiseLike<{ data: unknown; error: { message: string } | null }> & {
      neq: (c: string, v: string) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
    };
  };
};
const from = ((t: string) => supabase.from(t as never)) as unknown as From;

export interface DadosFichaAcompanhamento {
  pedido: PedidoCabecalho | null;
  ops: TalaoOp[];
  jobs: JobAtelierFicha[];
  kitPendente: KitPendenteFicha[];
}

interface JobRow {
  sector: string;
  pipeline_status: string;
  pairs: number | null;
  received_pairs: number | null;
  color: string | null;
  reference_code: string | null;
  execution_mode: string | null;
  contractor_id: string | null;
  service_order_id: string | null;
  atelier_service_number: string | null;
  target_end: string | null;
}

export async function carregarFichaAcompanhamento(pv: string): Promise<DadosFichaAcompanhamento> {
  const numero = pv.trim();
  const { data: soRows, error: soErr } = await from('sale_orders')
    .select('id, order_number, status, client_name, client_order_number, delivery_deadline, billing_week, notes')
    .eq('order_number', numero)
    .limit(1);
  if (soErr) throw new Error(soErr.message);
  const so = ((soRows ?? []) as Array<Omit<PedidoCabecalho, 'min_billing_date'>>)[0];
  if (!so) return { pedido: null, ops: [], jobs: [], kitPendente: [] };

  const [painel, minB, jobsRes, lotsRes] = await Promise.all([
    rpc('get_taloes_painel'),
    from('sale_order_min_billing').select('sale_order_id, min_billing_date').in('sale_order_id', [so.id]),
    from('cabedal_prep_jobs')
      .select('sector, pipeline_status, pairs, received_pairs, color, reference_code, execution_mode, contractor_id, service_order_id, atelier_service_number, target_end')
      .in('sale_order_id', [so.id])
      .neq('pipeline_status', 'cancelled'),
    rpc('list_atelier_lots'),
  ]);
  if (painel.error) throw new Error(painel.error.message);
  const ops = ((painel.data ?? []) as TalaoOp[]).filter((o) => o.pv === so.order_number);
  const min = ((minB.data ?? []) as Array<{ min_billing_date: string | null }>)[0]?.min_billing_date ?? null;

  const jobRows = (jobsRes.error ? [] : (jobsRes.data ?? [])) as JobRow[];
  const contractorIds = [...new Set(jobRows.map((j) => j.contractor_id).filter(Boolean) as string[])];
  const osIds = [...new Set(jobRows.map((j) => j.service_order_id).filter(Boolean) as string[])];
  const [cRes, osRes] = await Promise.all([
    contractorIds.length ? from('contractors').select('id, name, trade_name').in('id', contractorIds) : Promise.resolve({ data: [], error: null }),
    osIds.length ? from('service_orders').select('id, order_number').in('id', osIds) : Promise.resolve({ data: [], error: null }),
  ]);
  const nomes = new Map(((cRes.data ?? []) as Array<{ id: string; name: string | null; trade_name: string | null }>).map((c) => [c.id, (c.trade_name || c.name || '').trim() || null]));
  const osNum = new Map(((osRes.data ?? []) as Array<{ id: string; order_number: string | null }>).map((o) => [o.id, o.order_number]));
  const jobs: JobAtelierFicha[] = jobRows.map((j) => ({
    sector: j.sector,
    pipeline_status: j.pipeline_status,
    pairs: Number(j.pairs) || 0,
    received_pairs: j.received_pairs == null ? null : Number(j.received_pairs),
    color: j.color,
    reference_code: j.reference_code,
    execution_mode: j.execution_mode,
    prestador: j.contractor_id ? nomes.get(j.contractor_id) ?? null : null,
    os: (j.service_order_id ? osNum.get(j.service_order_id) : null) ?? j.atelier_service_number ?? null,
    target_end: j.target_end,
  }));

  const kitPendente: KitPendenteFicha[] = [];
  if (!lotsRes.error) {
    for (const lot of (lotsRes.data ?? []) as AtelierLotRow[]) {
      if (lot.status === 'cancelled' || lot.kit_closed || lot.open_kit_send_at) continue;
      if (!(lot.orders ?? []).some((o) => o.sale_order_id === so.id)) continue;
      for (const d of lot.debits ?? []) {
        if (!(Number(d.pending_qty) > 0)) continue;
        kitPendente.push({ lote: lot.lot_number, color: lot.color, produto: d.product_name, unidade: d.unit, falta: Number(d.pending_qty) });
      }
    }
  }

  return { pedido: { ...so, min_billing_date: min }, ops, jobs, kitPendente };
}

export function useFichaAcompanhamento(pv: string, enabled = true) {
  return useQuery({
    queryKey: ['ficha-acompanhamento', pv],
    enabled: enabled && pv.trim().length > 0,
    queryFn: () => carregarFichaAcompanhamento(pv),
    staleTime: 15_000,
  });
}
