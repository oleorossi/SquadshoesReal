import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { TalaoOp } from '@/lib/taloes';
import type { ItemGradePedido, JobAtelierFicha, KitPendenteFicha, PedidoCabecalho, VinculoOp } from '@/lib/fichaAcompanhamento';
import type { AtelierLotRow } from '@/hooks/useAtelier';
import { parseBoundaries } from '@/hooks/useKnifeFacasDefault';
import { facasDoSetor } from '@/lib/modoCorte';
import type { KnifeBucket } from '@/lib/knifeFacas';
import { sortSizes } from '@/lib/taloes';

/**
 * Dados da Ficha de acompanhamento do pedido. SÓ LEITURA: cabeçalho do PV,
 * talões (get_taloes_painel), jobs do Ateliê com prestador/OS e o kit
 * pendente dos lotes do Ateliê (list_atelier_lots, que só lê). As faixas P/M/G do
 * Cabedal vêm da ficha técnica (knife_size_ranges / corte_tiras_knife_ranges) ou do
 * padrão global knife_facas_default — a mesma regra do lançamento por faixa.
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
  /** Itens do PV com a grade individual (uma ficha) e as OPs ligadas a eles. */
  itens?: ItemGradePedido[];
  vinculos?: VinculoOp[];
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

/** Seleção do relatório: PVs digitados/marcados, ou todos os pedidos com talões em produção. */
export type SelecaoFichas = { pvs: string[] } | { todos: true };

/**
 * Carrega as fichas de vários PVs de uma vez (o painel de talões, os lotes do
 * Ateliê e as faixas são lidos uma vez só). Só leitura. Ordem: a pedida; em
 * "todos", pelo nº do PV.
 */
export async function carregarFichasAcompanhamento(sel: SelecaoFichas): Promise<DadosFichaAcompanhamento[]> {
  // PVs digitados/marcados: o cabeçalho do pedido já pode ser lido junto com o
  // painel e os lotes (antes era em cascata). Em "todos", os PVs vêm do painel.
  const pvsPedidos = 'todos' in sel ? null : [...new Set(sel.pvs.map((p) => p.trim().toUpperCase()).filter(Boolean))];
  const lerPedidos = (numeros: string[]) => from('sale_orders')
    .select('id, order_number, status, client_name, client_order_number, delivery_deadline, billing_week, notes')
    .in('order_number', numeros);
  const [painel, lotsRes, soAntecipado] = await Promise.all([
    rpc('get_taloes_painel'),
    rpc('list_atelier_lots'),
    pvsPedidos?.length ? lerPedidos(pvsPedidos) : Promise.resolve(null),
  ]);
  if (painel.error) throw new Error(painel.error.message);
  const todasOps = (painel.data ?? []) as TalaoOp[];
  const numeros = pvsPedidos ?? [...new Set(todasOps.map((o) => o.pv))].sort();
  if (!numeros.length) return [];

  const { data: soRows, error: soErr } = soAntecipado ?? await lerPedidos(numeros);
  if (soErr) throw new Error(soErr.message);
  const pedidos = (soRows ?? []) as Array<Omit<PedidoCabecalho, 'min_billing_date'>>;
  const ids = pedidos.map((p) => p.id);
  if (!ids.length) return numeros.map(() => ({ pedido: null, ops: [], jobs: [], kitPendente: [] }));

  const [minB, jobsRes, ops, itensRes, opsRes] = await Promise.all([
    // Data mínima SÓ destes PVs. A view sale_order_min_billing calcula todos os
    // pedidos ativos antes de filtrar (~8 s até para 1 PV) e travava a ficha.
    rpc('compute_min_billing_dates', { p_sale_order_ids: ids }),
    from('cabedal_prep_jobs')
      .select('sale_order_id, sector, pipeline_status, pairs, received_pairs, color, reference_code, execution_mode, contractor_id, service_order_id, atelier_service_number, target_end')
      .in('sale_order_id', ids)
      .neq('pipeline_status', 'cancelled'),
    anexarFacas(todasOps.filter((o) => numeros.includes(o.pv))),
    // Grade individual do pedido (sale_order_items.grade = 1 ficha) e a OP de cada item.
    from('sale_order_items')
      .select('id, sale_order_id, reference_id, color, grade, quantity, fichas, created_at, production_excluded_at')
      .in('sale_order_id', ids),
    from('orders')
      .select('id, order_number, sale_order_id, sale_order_item_id, reference_id, status, deleted_at')
      .in('sale_order_id', ids),
  ]);
  // Falha nessas leituras = ficha sem as linhas de grade do item (cai na grade da própria OP).
  const itemRows = (itensRes.error ? [] : (itensRes.data ?? [])) as Array<{
    id: string; sale_order_id: string; reference_id: string | null; color: string | null; grade: Record<string, number> | null;
    quantity: number | null; fichas: number | null; created_at: string | null; production_excluded_at: string | null;
  }>;
  const opRows = (opsRes.error ? [] : (opsRes.data ?? [])) as Array<{
    id: string; order_number: string; sale_order_id: string; sale_order_item_id: string | null; reference_id: string | null;
    status: string | null; deleted_at: string | null;
  }>;
  const minPorId = new Map(((minB.error ? [] : (minB.data ?? [])) as Array<{ sale_order_id: string; min_billing_date: string | null }>).map((m) => [m.sale_order_id, m.min_billing_date]));

  const jobRows = (jobsRes.error ? [] : (jobsRes.data ?? [])) as Array<JobRow & { sale_order_id: string }>;
  const contractorIds = [...new Set(jobRows.map((j) => j.contractor_id).filter(Boolean) as string[])];
  const osIds = [...new Set(jobRows.map((j) => j.service_order_id).filter(Boolean) as string[])];
  const [cRes, osRes] = await Promise.all([
    contractorIds.length ? from('contractors').select('id, name, trade_name').in('id', contractorIds) : Promise.resolve({ data: [], error: null }),
    osIds.length ? from('service_orders').select('id, order_number').in('id', osIds) : Promise.resolve({ data: [], error: null }),
  ]);
  const nomes = new Map(((cRes.data ?? []) as Array<{ id: string; name: string | null; trade_name: string | null }>).map((c) => [c.id, (c.trade_name || c.name || '').trim() || null]));
  const osNum = new Map(((osRes.data ?? []) as Array<{ id: string; order_number: string | null }>).map((o) => [o.id, o.order_number]));
  const lots = (lotsRes.error ? [] : (lotsRes.data ?? [])) as AtelierLotRow[];

  return numeros.map((numero) => {
    const so = pedidos.find((p) => p.order_number === numero);
    if (!so) return { pedido: null, ops: [], jobs: [], kitPendente: [] };
    const jobs: JobAtelierFicha[] = jobRows.filter((j) => j.sale_order_id === so.id).map((j) => ({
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
    for (const lot of lots) {
      if (lot.status === 'cancelled' || lot.kit_closed || lot.open_kit_send_at) continue;
      if (!(lot.orders ?? []).some((o) => o.sale_order_id === so.id)) continue;
      for (const d of lot.debits ?? []) {
        if (!(Number(d.pending_qty) > 0)) continue;
        kitPendente.push({ lote: lot.lot_number, color: lot.color, produto: d.product_name, unidade: d.unit, falta: Number(d.pending_qty) });
      }
    }
    const itens: ItemGradePedido[] = itemRows
      .filter((i) => i.sale_order_id === so.id && !i.production_excluded_at)
      .map((i) => ({
        item_id: i.id, reference_id: i.reference_id, color: i.color, grade: i.grade,
        quantity: Number(i.quantity) || 0, fichas: i.fichas == null ? null : Number(i.fichas), created_at: i.created_at,
      }));
    const vinculos: VinculoOp[] = opRows
      .filter((o) => o.sale_order_id === so.id && !o.deleted_at && o.status !== 'Cancelada')
      .map((o) => ({ order_id: o.id, op: o.order_number, sale_order_item_id: o.sale_order_item_id, reference_id: o.reference_id }));
    return {
      pedido: { ...so, min_billing_date: minPorId.get(so.id) ?? null },
      ops: ops.filter((o) => o.pv === so.order_number),
      jobs,
      kitPendente,
      itens,
      vinculos,
    };
  });
}

export async function carregarFichaAcompanhamento(pv: string): Promise<DadosFichaAcompanhamento> {
  const [uma] = await carregarFichasAcompanhamento({ pvs: [pv] });
  return uma ?? { pedido: null, ops: [], jobs: [], kitPendente: [] };
}

/** Faixas P/M/G do Cabedal e de Tiras por OP (só leitura). Falha na leitura = sem faixa (total). */
async function anexarFacas(ops: TalaoOp[]): Promise<TalaoOp[]> {
  const refs = [...new Set(ops.map((o) => o.ref).filter(Boolean) as string[])];
  if (!refs.length) return ops;
  const [fichas, padraoRes] = await Promise.all([
    from('technical_sheets').select('name, knife_size_ranges, corte_tiras_knife_ranges').in('name', refs),
    from('system_settings').select('key, value').in('key', ['knife_facas_default']),
  ]);
  const padrao = padraoRes.error ? null : parseBoundaries(((padraoRes.data ?? []) as Array<{ value: unknown }>)[0]?.value ?? null);
  const porRef = new Map<string, { cabedal: KnifeBucket[] | null; tiras: KnifeBucket[] | null }>();
  for (const r of (fichas.error ? [] : (fichas.data ?? [])) as Array<Record<string, unknown>>) {
    porRef.set(String(r.name ?? ''), {
      cabedal: Array.isArray(r.knife_size_ranges) ? (r.knife_size_ranges as KnifeBucket[]) : null,
      tiras: Array.isArray(r.corte_tiras_knife_ranges) ? (r.corte_tiras_knife_ranges as KnifeBucket[]) : null,
    });
  }
  return ops.map((op) => {
    if (op.facasCabedal != null || op.facasTiras != null) return op;
    const numeros = sortSizes([...new Set([...Object.keys(op.grade ?? {}), ...op.lots.flatMap((l) => Object.keys(l.grade ?? {}))])].filter((k) => !k.startsWith("_")));
    const cad = op.ref ? porRef.get(op.ref) : undefined;
    return {
      ...op,
      facasCabedal: facasDoSetor('Corte Cabedal', numeros, cad, padrao),
      facasTiras: facasDoSetor('Corte de Tiras', numeros, cad, padrao),
    };
  });
}

export function useFichasAcompanhamento(sel: SelecaoFichas | null) {
  const chave = sel == null ? '' : 'todos' in sel ? 'todos' : sel.pvs.join(',');
  return useQuery({
    queryKey: ['fichas-acompanhamento', chave],
    enabled: chave.length > 0,
    queryFn: () => carregarFichasAcompanhamento(sel!),
    staleTime: 15_000,
    // Um erro real aparece logo (o padrão de 3 tentativas segurava o "Carregando").
    retry: 1,
  });
}
