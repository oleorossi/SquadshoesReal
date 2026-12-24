// =============================================================================
// Hooks do MOTOR DINÂMICO DE PRODUÇÃO (specs/remodelagem-producao.md)
//
// Camada ÚNICA de leitura/escrita do motor (R2.7): Planejamento, Kanban,
// Estouro e Análises leem daqui — nenhuma tela mantém cálculo próprio.
// O recálculo acontece no servidor (recompute_production_schedule) via
// triggers; o frontend só invalida as query keys e, ao montar as telas de
// produção, garante a virada do dia com recompute_production_schedule_if_stale.
// =============================================================================
import { useQuery, useMutation, useQueryClient, QueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { queueRowVisibleOperationally } from '@/lib/operationalScope';
import { toast } from 'sonner';
import { shouldRetryProductionQueue } from '@/lib/productionLoading';

// ── Tipos ────────────────────────────────────────────────────────────────────

export interface SectorSetting {
  sector: string;
  flow_order: number;
  enabled: boolean;
  parallel_group: string | null;
  daily_capacity_pairs: number;
  team_size: number | null;
  /** Dono único da equipe (numeric). `team_size` é o espelho inteiro. */
  headcount?: number | null;
  pays_by_pair?: boolean | null;
  pays_by_difficulty?: boolean | null;
  team_notes: string | null;
  check_prev_sector_limit: boolean;
  check_material_reserved: boolean;
  ficha_capacity_column: string | null;
  /** Dias úteis de antecipação. Ausente até a migration 14100. */
  start_offset_days?: number;
  /** Lançamento do chão pede a grade. Ausente até a migration 52000. */
  point_by_size?: boolean;
  /** total | size | knife_range. Ausente até a migration 52100. */
  point_by_size_mode?: 'total' | 'size' | 'knife_range' | string | null;
  updated_at: string;
}

export interface ScheduleGridCell {
  sector: string;
  date: string;
  planned_pairs: number;
  carryover_pairs: number;
  capacity_pairs: number;
  /** Fração do dia que o motor usou (1.0 = dia cheio) — comparar por AQUI, não por pares×capacidade global */
  utilization: number;
  /** Capacidade do mix real do dia (rates de ficha ponderados); = global quando não há override */
  effective_capacity_pairs: number;
  ops: number;
  ops_ficha_override: number;
  flow_order: number;
  enabled: boolean;
  parallel_group: string | null;
}

export interface QueueDetailRow {
  order_id: string;
  order_number: string;
  reference_id: string | null;
  reference_name: string | null;
  reference_photo_url: string | null;
  color: string | null;
  quantity: number;
  order_status: string;
  sale_order_id: string | null;
  sale_order_number: string | null;
  client_name: string | null;
  /** Nome fantasia e grupo econômico do cliente — existem pra BUSCA (mig
   *  `20261101120000`). A razão social (`client_name`) segue sendo o que
   *  etiqueta/ficha exibem; estes dois só ampliam o que a busca acha. */
  client_fantasia: string | null;
  client_group_name: string | null;
  due_date: string | null;
  pinned_position: number | null;
  pinned_by: string | null;
  pinned_at: string | null;
  queue_status: string;
  projected_completion: string | null;
  next_scheduled_date: string | null;
  has_ficha_override: boolean;
  /** CARGA (pares·setor): o mesmo par conta uma vez por setor. É o que o MOTOR
   *  usa pra dimensionar fila — não mostrar cru pra humano. Ver `carryover_peak`. */
  carryover_total: number;
  /** CARGA (pares·setor). Pra tela, use `remaining_pairs_net`. */
  remaining_pairs: number;
  /** PARES FÍSICOS que ainda têm de sair da fábrica (quantidade da OP menos o
   *  que a última etapa da rota entregou). É o número honesto pra tela. */
  remaining_pairs_net: number;
  /** Maior saldo rolado num ÚNICO setor (a soma entre setores contava o mesmo
   *  par várias vezes: "96 rolados" numa OP de 24 pares). */
  carryover_peak: number;
  /**
   * % da ROTA já executada. É o único dos números de progresso que VARIA com o
   * trabalho do dia: `remaining_pairs_net` só muda quando a última etapa é
   * apontada (medido: igual ao total em 34 de 34 OPs) e `remaining_pairs` é
   * carga, não pares.
   */
  route_progress_pct: number;
  late_days: number;
  queue_position: number;
  /** OP liberada pela Fila de Corte (orders.is_ahead_of_schedule). */
  is_ahead_of_schedule?: boolean | null;
  /** Item do PV desta OP (orders.sale_order_item_id) — jobs do Ateliê são por item. */
  sale_order_item_id?: string | null;
  /** Status gravado do PV (Aprovado na fase derivada "Aguardando Cabedal"). */
  sale_order_status?: string | null;
}

export interface OverloadRow {
  kind: 'late_op' | 'no_due' | 'sem_agenda';
  order_id: string;
  order_number: string;
  reference_name: string | null;
  color: string | null;
  quantity: number;
  sale_order_id: string | null;
  sale_order_number: string | null;
  client_name: string | null;
  due_date: string | null;
  projected_completion: string | null;
  late_days: number;
  /** CARGA (pares·setor) — ver os comentários em `QueueDetailRow`. */
  carryover_total: number;
  remaining_pairs: number;
  /** PARES FÍSICOS restantes / maior rolado num único setor. Use estes na tela. */
  remaining_pairs_net: number;
  carryover_peak: number;
  route_progress_pct: number;
}

export interface ScheduleOpRow {
  order_id: string;
  sector: string;
  date: string;
  planned_pairs: number;
  carryover_pairs: number;
  capacity_source: 'global' | 'ficha_override';
}

export interface EngineRun {
  run_id: string;
  ran_at: string;
  ran_on: string;
  duration_ms: number | null;
  queue_size: number | null;
  scheduled_pairs: number | null;
  horizon_end: string | null;
  triggered_by: string | null;
}

/**
 * PISO DE ATUALIZAÇÃO das telas do motor (auditoria 2026-08-06).
 *
 * O tempo real do quadro escuta `order_stages` — ou seja, cobre APONTAMENTO e
 * mais nada. Tudo o que o motor reescreve sozinho passa longe dessa tabela e
 * nunca chegava a um quadro já aberto:
 *
 *   • virada do dia (o recálculo automático das 00:05 reescreve a fila inteira)
 *   • mudança de capacidade de setor  • reordenação/pin da fila
 *   • mudança de ficha técnica que afeta capacidade
 *
 * A Central fica num monitor o dia todo, então ela atravessava a meia-noite
 * mostrando a agenda de ONTEM: medido, 33 das 54 OPs mudam de data na virada.
 * 90s é barato (são views pequenas) e fecha a janela sem inventar um canal novo.
 *
 * P1.6: não polla com a aba oculta — o quadro em background não precisa gastar
 * rede. O hook reage a `visibilitychange` pra retomar o intervalo ao voltar
 * (só ler `document.hidden` numa função estática não re-renderiza a query).
 */
const ENGINE_REFETCH_MS = 90_000;

/** Intervalo do motor: `false` com aba oculta; baseMs quando visível. */
export function useEngineRefetchInterval(baseMs = ENGINE_REFETCH_MS): number | false {
  const [visible, setVisible] = useState(
    () => typeof document === 'undefined' || !document.hidden,
  );
  useEffect(() => {
    const onVisibility = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);
  return visible ? baseMs : false;
}

export const ENGINE_QUERY_KEYS = [
  ['sector_settings'],
  ['production_schedule_grid'],
  ['production_schedule_ops'],
  ['production_queue_detail'],
  ['production_overloads'],
  ['production_engine_runs'],
  // Gestão · Setores (RPC get_sector_panorama) — mesma fonte do motor.
  ['sector_panorama'],
] as const;

export function invalidateEngineCaches(qc: QueryClient) {
  ENGINE_QUERY_KEYS.forEach(key => qc.invalidateQueries({ queryKey: [...key] }));
  // O motor deriva de order_stages — telas que mostram os dois precisam concordar
  qc.invalidateQueries({ queryKey: ['order_stages'] });
}

// ── Leitura ──────────────────────────────────────────────────────────────────

export function useSectorSettings() {
  const refetchInterval = useEngineRefetchInterval();
  return useQuery({
    queryKey: ['sector_settings'],
    staleTime: 60_000,
    // Ordem, ativação e grupos paralelos governam colunas e elegibilidade do
    // Kanban; precisam do mesmo piso de frescor das views do motor.
    refetchInterval,
    refetchIntervalInBackground: false,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('sector_settings')
        .select('*')
        .order('flow_order');
      if (error) throw error;
      return (data || []) as SectorSetting[];
    },
  });
}

export function useProductionScheduleGrid(fromISO: string, toISO: string) {
  const refetchInterval = useEngineRefetchInterval();
  return useQuery({
    queryKey: ['production_schedule_grid', fromISO, toISO],
    refetchInterval,
    refetchIntervalInBackground: false,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('v_production_schedule_grid')
        .select('*')
        .gte('date', fromISO)
        .lte('date', toISO)
        .order('date');
      if (error) throw error;
      return (data || []) as ScheduleGridCell[];
    },
  });
}

/** Agenda detalhada de um setor×dia (drill-down da grade / explicabilidade R2.8). */
export function useScheduleOps(sector: string | null, dateISO: string | null) {
  return useQuery({
    queryKey: ['production_schedule_ops', sector, dateISO],
    enabled: !!sector && !!dateISO,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('production_schedule')
        .select('order_id, sector, date, planned_pairs, carryover_pairs, capacity_source')
        .eq('sector', sector!)
        .eq('date', dateISO!)
        .order('planned_pairs', { ascending: false });
      if (error) throw error;
      return (data || []) as ScheduleOpRow[];
    },
  });
}

/** Agenda completa de UMA OP (popover "como cheguei nisso" do card/fila). */
export function useOpSchedule(orderId: string | null) {
  return useQuery({
    queryKey: ['production_schedule_ops', 'op', orderId],
    enabled: !!orderId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('production_schedule')
        .select('order_id, sector, date, planned_pairs, carryover_pairs, capacity_source')
        .eq('order_id', orderId!)
        .order('date');
      if (error) throw error;
      return (data || []) as ScheduleOpRow[];
    },
  });
}

// ── Central em 1 ida (DES-30) ────────────────────────────────────────────────
// Antes a Central abria em 3 ondas: a view da fila; depois adiantamento + status
// do PV; depois etapas + gate de material. `get_production_board` devolve tudo
// numa ida só (SECURITY INVOKER = mesma RLS). A fila sai daqui e as etapas e o
// gate entram prontos no cache das chaves que `useAllOrderStages` e
// `useOrdersMaterialGate` usam, então essas duas não saem para a rede na carga.
// Se a RPC falhar (ex.: migration ainda não aplicada), cai no caminho antigo.

export interface BoardOrderRow {
  id: string;
  is_ahead_of_schedule: boolean | null;
  sale_order_item_id: string | null;
  material_ready_date?: string | null;
  material_gate_reason?: string | null;
}
export interface BoardSaleOrderRow { id: string; status: string | null; deleted_at: string | null }
export interface ProductionBoardPayload {
  queue: QueueDetailRow[];
  orders: BoardOrderRow[];
  sale_orders: BoardSaleOrderRow[];
  stages: Array<{ order_id: string } & Record<string, unknown>>;
}

/** Junta a view com o adiantamento da OP e o status do PV (mesma regra de sempre). */
export function mergeQueueDetail(
  rows: QueueDetailRow[],
  orders: Array<Pick<BoardOrderRow, 'id' | 'is_ahead_of_schedule' | 'sale_order_item_id'>>,
  saleOrders: BoardSaleOrderRow[],
): QueueDetailRow[] {
  const aheadById = new Map<string, boolean>();
  const itemById = new Map<string, string | null>();
  for (const row of orders) {
    aheadById.set(row.id, !!row.is_ahead_of_schedule);
    itemById.set(row.id, row.sale_order_item_id ?? null);
  }
  const saleOrderStatus = new Map<string, { status: string | null; deletedAt: string | null }>();
  for (const row of saleOrders) {
    saleOrderStatus.set(row.id, { status: row.status, deletedAt: row.deleted_at });
  }
  return rows
    .filter((r) => queueRowVisibleOperationally({
      orderStatus: r.order_status,
      saleOrderStatus: r.sale_order_id ? saleOrderStatus.get(r.sale_order_id)?.status : null,
      saleOrderDeletedAt: r.sale_order_id ? saleOrderStatus.get(r.sale_order_id)?.deletedAt : null,
    }))
    .map((r) => ({
      ...r,
      is_ahead_of_schedule: aheadById.get(r.order_id) ?? false,
      sale_order_item_id: itemById.get(r.order_id) ?? null,
      sale_order_status: r.sale_order_id ? saleOrderStatus.get(r.sale_order_id)?.status ?? null : null,
    }));
}

/** Chaves de cache EXATAMENTE como `useAllOrderStages` / `useOrdersMaterialGate` montam. */
export function boardCacheKeys(orderIds: string[]) {
  const stagesKey = ['order_stages', [...orderIds].sort().join(',')] as const;
  const gateIds = Array.from(new Set(orderIds.filter(Boolean))).sort();
  const gateKey = ['orders-material-gate', gateIds.join(',')] as const;
  return { stagesKey, gateKey, gateIds };
}

/** Semeia etapas e gate a partir do payload da RPC (só das OPs que ficaram na fila). */
export function seedBoardCaches(qc: QueryClient, visible: QueueDetailRow[], board: ProductionBoardPayload) {
  const orderIds = visible.map((q) => q.order_id);
  if (orderIds.length === 0) return;
  const { stagesKey, gateKey, gateIds } = boardCacheKeys(orderIds);
  const wanted = new Set(orderIds);
  qc.setQueryData(stagesKey, (board.stages || []).filter((s) => wanted.has(s.order_id)));
  const gate = new Map<string, { ready_date: string | null; reason: string | null }>();
  const gateSet = new Set(gateIds);
  for (const o of board.orders || []) {
    if (!gateSet.has(o.id)) continue;
    if (o.material_ready_date == null && o.material_gate_reason == null) continue;
    gate.set(o.id, { ready_date: o.material_ready_date ?? null, reason: o.material_gate_reason ?? null });
  }
  qc.setQueryData(gateKey, gate);
}

let boardRpcMissing = false;

async function fetchProductionBoard(): Promise<ProductionBoardPayload | null> {
  if (boardRpcMissing) return null;
  try {
    const { data, error } = await supabase.rpc('get_production_board' as never);
    if (error) {
      // Função inexistente no schema (migration não aplicada): não insiste.
      if ((error as { code?: string }).code === 'PGRST202') boardRpcMissing = true;
      return null;
    }
    const board = data as unknown as ProductionBoardPayload | null;
    if (!board || !Array.isArray(board.queue)) return null;
    return board;
  } catch {
    return null;
  }
}

async function fetchQueueDetailLegacy(): Promise<QueueDetailRow[]> {
  const { data, error } = await supabase
    .from('v_production_queue_detail')
    .select('*')
    .order('queue_position');
  if (error) throw error;
  const rows = (data || []) as QueueDetailRow[];
  const orderIds = rows.map((r) => r.order_id).filter(Boolean);
  if (orderIds.length === 0) return rows;

  // PERF (25/11/2026): as duas leituras de apoio (adiantamento da OP e
  // status do PV) são independentes e saem juntas, em paralelo.
  const CHUNK = 200;
  const chunked = (ids: string[]): string[][] => {
    const out: string[][] = [];
    for (let i = 0; i < ids.length; i += CHUNK) out.push(ids.slice(i, i + CHUNK));
    return out;
  };
  const saleOrderIds = [...new Set(rows.map((r) => r.sale_order_id).filter(Boolean))] as string[];
  const [aheadChunks, saleChunks] = await Promise.all([
    Promise.all(chunked(orderIds).map(async (chunk) => {
      const { data: aheadRows, error: aheadErr } = await supabase
        .from('orders')
        .select('id, is_ahead_of_schedule, sale_order_item_id')
        .in('id', chunk);
      if (aheadErr) throw aheadErr;
      return aheadRows || [];
    })),
    Promise.all(chunked(saleOrderIds).map(async (chunk) => {
      const { data: saleRows, error: saleErr } = await supabase
        .from('sale_orders')
        .select('id, status, deleted_at')
        .in('id', chunk);
      if (saleErr) throw saleErr;
      return saleRows || [];
    })),
  ]);
  return mergeQueueDetail(
    rows,
    aheadChunks.flat() as BoardOrderRow[],
    saleChunks.flat() as BoardSaleOrderRow[],
  );
}

export function useProductionQueueDetail() {
  const refetchInterval = useEngineRefetchInterval();
  const qc = useQueryClient();
  return useQuery({
    queryKey: ['production_queue_detail'],
    refetchInterval,
    refetchIntervalInBackground: false,
    retry: shouldRetryProductionQueue,
    queryFn: async () => {
      const board = await fetchProductionBoard();
      if (board) {
        const visible = mergeQueueDetail(board.queue, board.orders || [], board.sale_orders || []);
        seedBoardCaches(qc, visible, board);
        return visible;
      }
      return fetchQueueDetailLegacy();
    },
  });
}

export function useProductionOverloads() {
  const refetchInterval = useEngineRefetchInterval();
  return useQuery({
    queryKey: ['production_overloads'],
    refetchInterval,
    refetchIntervalInBackground: false,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('v_production_overloads')
        .select('*')
        .order('late_days', { ascending: false });
      if (error) throw error;
      return (data || []) as OverloadRow[];
    },
  });
}

export function useLastEngineRun() {
  return useQuery({
    queryKey: ['production_engine_runs'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('production_engine_runs')
        .select('*')
        .order('ran_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return (data || null) as EngineRun | null;
    },
  });
}

// ── Escrita ──────────────────────────────────────────────────────────────────

export function useUpdateSectorSetting() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: Partial<SectorSetting> & { sector: string }) => {
      const { sector, ...fields } = p;
      const { error } = await supabase
        .from('sector_settings')
        .update({ ...fields, updated_at: new Date().toISOString() })
        .eq('sector', sector);
      if (error) throw error;
    },
    onSuccess: () => {
      // O trigger do banco já recalculou TODAS as OPs abertas (R1.4)
      invalidateEngineCaches(qc);
      toast.success('Setor atualizado — fila recalculada.');
    },
    onError: (err: Error) => toast.error(`Erro ao salvar setor: ${err.message}`),
  });
}

export interface SectorCapacityBatchChange {
  sector: string;
  daily_capacity_pairs: number;
  headcount: number | null;
  start_offset_days: number;
  pays_by_pair: boolean;
  pays_by_difficulty: boolean;
  enabled: boolean;
  check_prev_sector_limit: boolean;
  check_material_reserved: boolean;
  point_by_size: boolean;
  point_by_size_mode: 'total' | 'size' | 'knife_range';
  team_notes: string | null;
}

/** Grava vários setores de uma vez. Não recalcula a fila aqui — o trigger do
 *  banco já dispara no UPDATE, e a tela oferece o recálculo autenticado depois. */
export function useSaveSectorCapacityBatch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (changes: SectorCapacityBatchChange[]) => {
      for (const change of changes) {
        const { sector, ...fields } = change;
        const { error } = await supabase
          .from('sector_settings')
          .update({ ...fields, updated_at: new Date().toISOString() })
          .eq('sector', sector);
        if (error) throw error;
      }
      return changes.length;
    },
    onSuccess: (n) => {
      invalidateEngineCaches(qc);
      qc.invalidateQueries({ queryKey: ['sector-team'] });
      qc.invalidateQueries({ queryKey: ['sector-headcount'] });
      qc.invalidateQueries({ queryKey: ['planning-capacity-comparison'] });
      qc.invalidateQueries({ queryKey: ['production-sectors'] });
      if (n > 0) toast.success(`${n} setor${n === 1 ? '' : 'es'} salvo${n === 1 ? '' : 's'}.`);
    },
    onError: (err: Error) => toast.error(`Erro ao salvar setores: ${err.message}`),
  });
}

/** Pin manual da fila (R2.5). position=null despina. */
export function usePinOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: { orderId: string; position: number | null }) => {
      const { data: userData } = await supabase.auth.getUser();
      const { error } = await supabase
        .from('production_queue')
        .update({
          pinned_position: p.position,
          pinned_by: p.position === null ? null : (userData?.user?.id ?? null),
          pinned_at: p.position === null ? null : new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('order_id', p.orderId);
      if (error) throw error;
    },
    onSuccess: (_d, p) => {
      invalidateEngineCaches(qc);
      toast.success(p.position === null ? 'OP despinada — volta pra ordenação por prazo.' : 'Prioridade fixada.');
    },
    onError: (err: Error) => toast.error(`Erro ao priorizar: ${err.message}`),
  });
}

/**
 * Pin por drag (R2.5): fixa a OP NA posição onde foi solta. O RPC renumera o
 * bloco de pins (pinadas sempre vêm antes na fila do motor) — gravar
 * queue_position cru em pinned_position colocava a OP na posição errada.
 */
export function usePinOrderAt() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: { orderId: string; position: number }) => {
      const { error } = await supabase.rpc('pin_order_at', {
        p_order_id: p.orderId,
        p_target_position: p.position,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      invalidateEngineCaches(qc);
      toast.success('OP fixada na posição — fila recalculada.');
    },
    onError: (err: Error) => toast.error(`Erro ao priorizar: ${err.message}`),
  });
}

/** Aceitar um estouro (R4.3) — some da lista ativa, fica registrado com autoria. */
export function useAcceptOverload() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: { scopeKey: string; orderId?: string; sector?: string; reason?: string }) => {
      const { error } = await supabase.from('overload_acknowledgements').insert({
        scope_key: p.scopeKey,
        order_id: p.orderId ?? null,
        sector: p.sector ?? null,
        reason: p.reason ?? null,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['production_overloads'] });
      toast.success('Atraso aceito — registrado com sua autoria.');
    },
    onError: (err: Error) => toast.error(`Erro ao aceitar: ${err.message}`),
  });
}

export function useRecomputeSchedule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc('recompute_production_schedule', {
        p_triggered_by: 'manual',
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      invalidateEngineCaches(qc);
      toast.success('Fila recalculada.');
    },
    onError: (err: Error) => toast.error(`Erro no recálculo: ${err.message}`),
  });
}

/**
 * Virada do dia sem cron (R2.3/R2.6): ao montar qualquer tela de produção,
 * garante que existe um run de HOJE — se não, o saldo de ontem rola agora.
 */
export function useEnsureFreshSchedule() {
  const qc = useQueryClient();
  useEffect(() => {
    supabase.rpc('recompute_production_schedule_if_stale').then(({ data, error }) => {
      if (!error && (data as { recomputed?: boolean } | null)?.recomputed) {
        invalidateEngineCaches(qc);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
