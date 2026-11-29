import { describe, expect, it } from 'vitest';
import { opFlags, type PanoramaOp, type PanoramaScheduleRow, type PanoramaSector } from '@/lib/sectorPanorama';
import { buildBlockers, buildFlowStages, priorityOf, sectorsOutOfFlow, stalledDaysOf, STALLED_WORKDAYS } from '@/lib/sectorFlow';

const TODAY = '2026-11-30'; // segunda

const sectors: PanoramaSector[] = [
  { sector: 'Palmilha · Fibra', flow_order: 10, enabled: true, parallel_group: 'corte', daily_capacity_pairs: 600 },
  { sector: 'Palmilha · Forração', flow_order: 20, enabled: true, parallel_group: 'corte', daily_capacity_pairs: 600 },
  { sector: 'Montagem', flow_order: 80, enabled: true, parallel_group: null, daily_capacity_pairs: 500 },
  { sector: 'Desligado', flow_order: 90, enabled: false, parallel_group: null, daily_capacity_pairs: 100 },
];
const groupOf = new Map(sectors.map(s => [s.sector, s.parallel_group]));

function op(p: Partial<PanoramaOp> & { order_id: string }): PanoramaOp {
  return {
    order_number: p.order_id.toUpperCase(), order_status: 'Em Produção', queue_status: 'em_producao',
    queue_position: 1, pinned_position: null, sale_order_id: 'pv1', sale_order_number: 'PV-1',
    sale_order_status: 'Em Produção', sale_order_deleted_at: null, client_name: 'X', reference_id: 'r',
    reference_name: 'INL01', color: 'ROSADO', quantity: 600, remaining_pairs_net: 600, due_date: '2026-12-18',
    projected_completion: '2026-12-10', next_scheduled_date: TODAY, late_days: 0, route_progress_pct: 0,
    is_ahead_of_schedule: false, material_ready_date: null, material_gate_reason: null, atelier: [],
    open_stages: [
      { sector: 'Palmilha · Fibra', stage_order: 10, status: 'pendente', remaining: 600, blocked_until: null },
      { sector: 'Palmilha · Forração', stage_order: 20, status: 'pendente', remaining: 600, blocked_until: null },
      { sector: 'Montagem', stage_order: 80, status: 'pendente', remaining: 600, blocked_until: null },
    ],
    ...p,
  };
}

describe('stalledDaysOf', () => {
  it('conta dias úteis depois do último movimento, sem contar hoje', () => {
    // sexta 20/11 → seg 23 … sex 27 = 5 dias úteis até segunda 30/11
    expect(stalledDaysOf({ order_id: 'a', created_at: '2026-11-10T10:00:00Z', last_movement_at: '2026-11-20T12:00:00Z', pointings: 0 }, TODAY)).toBe(5);
    expect(stalledDaysOf({ order_id: 'a', created_at: '2026-11-27T10:00:00Z', last_movement_at: null, pointings: 0 }, TODAY)).toBe(0);
    expect(stalledDaysOf({ order_id: 'a', created_at: '2026-11-30T10:00:00Z', last_movement_at: null, pointings: 0 }, TODAY)).toBe(0);
  });
  it('sem dado da RPC não inventa parada', () => {
    expect(stalledDaysOf(undefined, TODAY)).toBeNull();
  });
});

describe('priorityOf', () => {
  it('atrasada e travada = crítica; atrasada = alta; parada = alta', () => {
    const late = op({ order_id: 'a', late_days: 20, motor: { item_class: 'simples', billing_anchor: '2026-11-23', billing_week: null, is_urgent: false, motor_position: 1, earliest_start: null, cabedal_expected_return: null, material_eta: '2026-12-09', wait_reason: 'aguardando_material', days_vs_billing: 20 } });
    expect(priorityOf(late, opFlags(late, TODAY, groupOf), 0, TODAY)).toBe('critica');
    const lateFree = op({ order_id: 'b', late_days: 3 });
    expect(priorityOf(lateFree, opFlags(lateFree, TODAY, groupOf), 0, TODAY)).toBe('alta');
    const stalled = op({ order_id: 'c' });
    expect(priorityOf(stalled, opFlags(stalled, TODAY, groupOf), STALLED_WORKDAYS, TODAY)).toBe('alta');
  });
  it('prazo em até 3 dias úteis = atenção; folga = no prazo', () => {
    const soon = op({ order_id: 'd', due_date: '2026-12-02' });
    expect(priorityOf(soon, opFlags(soon, TODAY, groupOf), 0, TODAY)).toBe('media');
    const ok = op({ order_id: 'e' });
    expect(priorityOf(ok, opFlags(ok, TODAY, groupOf), 0, TODAY)).toBe('normal');
  });
});

describe('buildFlowStages', () => {
  const a = op({ order_id: 'a', late_days: 5 });
  const b = op({ order_id: 'b', remaining_pairs_net: 300, open_stages: [
    { sector: 'Montagem', stage_order: 80, status: 'em_andamento', remaining: 300, blocked_until: null },
  ] });
  const flags = new Map([a, b].map(o => [o.order_id, opFlags(o, TODAY, groupOf)]));
  const schedule: PanoramaScheduleRow[] = [
    { order_id: 'b', sector: 'Montagem', date: '2026-12-01', planned_pairs: 300, carryover_pairs: 0, day_fraction: 0.6 },
    { order_id: 'a', sector: 'Palmilha · Fibra', date: '2026-12-09', planned_pairs: 600, carryover_pairs: 0, day_fraction: 1 },
  ];
  const stages = buildFlowStages(sectors, [a, b], flags, schedule, new Map([['a', 4], ['b', 0]]), TODAY);

  it('só setores ligados, na ordem do fluxo', () => {
    expect(stages.map(s => s.sector)).toEqual(['Palmilha · Fibra', 'Palmilha · Forração', 'Montagem']);
  });
  it('WIP = etapa atual (com paralelas do grupo); fila = tudo que ainda passa', () => {
    const fibra = stages[0];
    expect(fibra).toMatchObject({ wipOps: 1, wipPairs: 600, pendingPairs: 600, lateOps: 1, stalledOps: 1 });
    expect(stages[1]).toMatchObject({ wipOps: 1, wipPairs: 600 }); // paralela do grupo corte
    expect(stages[2]).toMatchObject({ wipOps: 1, wipPairs: 300, pendingPairs: 900 });
    expect(stages[2].daysOfWork).toBeCloseTo(900 / 500);
  });
  it('setor com pares a passar e sem agenda na semana fica marcado com o 1º dia', () => {
    expect(stages[0]).toMatchObject({ idleThisWeek: true, firstScheduled: '2026-12-09' });
    expect(stages[2].idleThisWeek).toBe(false);
  });
});

describe('buildBlockers', () => {
  it('material tem precedência sobre prestador; prazo do prestador vencido é contado', () => {
    const mat = op({ order_id: 'm', remaining_pairs_net: 900, motor: { item_class: 'simples', billing_anchor: null, billing_week: null, is_urgent: false, motor_position: 1, earliest_start: null, cabedal_expected_return: null, material_eta: '2026-12-09', wait_reason: 'aguardando_material', days_vs_billing: null } });
    const pre = op({ order_id: 'p', remaining_pairs_net: 420, atelier: [{ sector: 'costura_cabedal', status: 'sent_to_contractor', mode: 'outsourced', pairs: 420, received_pairs: 0, target_end: '2026-11-16' }], motor: { item_class: 'complexo', billing_anchor: null, billing_week: null, is_urgent: false, motor_position: 2, earliest_start: null, cabedal_expected_return: '2026-12-04', material_eta: null, wait_reason: 'aguardando_prestador', days_vs_billing: null } });
    const free = op({ order_id: 'f', remaining_pairs_net: 100 });
    const flags = new Map([mat, pre, free].map(o => [o.order_id, opFlags(o, TODAY, groupOf)]));
    const [m, p, l] = buildBlockers([mat, pre, free], flags, TODAY);
    expect(m).toMatchObject({ kind: 'material', ops: 1, pairs: 900, releaseBy: '2026-12-09' });
    expect(p).toMatchObject({ kind: 'prestador', ops: 1, pairs: 420, releaseBy: '2026-12-04', overdueContractor: 1 });
    expect(l).toMatchObject({ kind: 'livre', ops: 1, pairs: 100 });
  });
});

describe('sectorsInRoute / sectorsOutOfFlow', () => {
  const all: PanoramaSector[] = [
    { sector: 'Corte Fibra', flow_order: 10, enabled: true, parallel_group: null, daily_capacity_pairs: 600 },
    ...sectors,
    { sector: 'Costura Cabedal', flow_order: 40, enabled: true, parallel_group: null, daily_capacity_pairs: 600 },
  ];
  const g = new Map(all.map(s => [s.sector, s.parallel_group]));
  const fora = op({ order_id: 'x', atelier: [{ sector: 'costura_cabedal', status: 'sent_to_contractor', mode: 'outsourced', pairs: 600, received_pairs: 0, target_end: null }],
    open_stages: [
      { sector: 'Palmilha · Fibra', stage_order: 10, status: 'pendente', remaining: 600, blocked_until: null },
      { sector: 'Costura Cabedal', stage_order: 40, status: 'pendente', remaining: 600, blocked_until: null },
      { sector: 'Montagem', stage_order: 80, status: 'pendente', remaining: 600, blocked_until: null },
    ] });
  const flags = new Map([[fora.order_id, opFlags(fora, TODAY, g)]]);

  it('fluxo mostra só setores com etapa aberta feita na fábrica', () => {
    const st = buildFlowStages(all, [fora], flags, [], new Map(), TODAY);
    expect(st.map(s => s.sector)).toEqual(['Palmilha · Fibra', 'Montagem']);
  });
  it('lista o que ficou fora e por quê; desligado nem aparece', () => {
    expect(sectorsOutOfFlow(all, [fora], flags)).toEqual([
      { sector: 'Corte Fibra', reason: 'sem_uso', ops: 0 },
      { sector: 'Palmilha · Forração', reason: 'sem_uso', ops: 0 },
      { sector: 'Costura Cabedal', reason: 'prestador', ops: 1 },
    ]);
  });
  it('sem OP aberta mostra todos os ligados', () => {
    expect(buildFlowStages(all, [], new Map(), [], new Map(), TODAY).length).toBe(5);
  });
});
