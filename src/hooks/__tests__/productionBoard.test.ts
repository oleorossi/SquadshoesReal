import { describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

import {
  boardCacheKeys, mergeQueueDetail, seedBoardCaches,
  type ProductionBoardPayload, type QueueDetailRow,
} from '@/hooks/useProductionEngine';

const row = (over: Partial<QueueDetailRow>): QueueDetailRow => ({
  order_id: 'o1', sale_order_id: 's1', order_status: 'Em Produção', queue_position: 1,
  ...over,
} as QueueDetailRow);

describe('get_production_board no cliente', () => {
  const queue = [
    row({ order_id: 'o2', sale_order_id: 's1', queue_position: 1 }),
    row({ order_id: 'o1', sale_order_id: 's1', queue_position: 2 }),
    row({ order_id: 'o3', sale_order_id: 's9', queue_position: 3 }),
  ];
  const board: ProductionBoardPayload = {
    queue,
    orders: [
      { id: 'o1', is_ahead_of_schedule: true, sale_order_item_id: 'i1', material_ready_date: '2026-12-09', material_gate_reason: 'falta' },
      { id: 'o2', is_ahead_of_schedule: null, sale_order_item_id: null, material_ready_date: null, material_gate_reason: null },
      { id: 'o3', is_ahead_of_schedule: false, sale_order_item_id: null, material_ready_date: '2026-12-01', material_gate_reason: null },
    ],
    sale_orders: [
      { id: 's1', status: 'Em Produção', deleted_at: null },
      { id: 's9', status: 'Em Produção', deleted_at: '2026-11-01T00:00:00+00:00' },
    ],
    stages: [
      { order_id: 'o1', stage_order: 1 }, { order_id: 'o2', stage_order: 1 }, { order_id: 'o3', stage_order: 1 },
    ],
  };

  it('mesma junção do caminho antigo: adiantamento, item, status do PV e PV apagado fora', () => {
    const out = mergeQueueDetail(board.queue, board.orders, board.sale_orders);
    expect(out.map(r => r.order_id)).toEqual(['o2', 'o1']);
    expect(out[1]).toMatchObject({ is_ahead_of_schedule: true, sale_order_item_id: 'i1', sale_order_status: 'Em Produção' });
    expect(out[0]).toMatchObject({ is_ahead_of_schedule: false, sale_order_item_id: null });
  });

  it('semeia etapas e gate nas chaves que os hooks usam, só das OPs visíveis', () => {
    const qc = new QueryClient();
    const visible = mergeQueueDetail(board.queue, board.orders, board.sale_orders);
    seedBoardCaches(qc, visible, board);
    const ids = visible.map(v => v.order_id);
    const { stagesKey, gateKey } = boardCacheKeys(ids);
    expect(stagesKey).toEqual(['order_stages', 'o1,o2']);
    expect(gateKey).toEqual(['orders-material-gate', 'o1,o2']);
    expect((qc.getQueryData(stagesKey) as unknown[]).length).toBe(2);
    const gate = qc.getQueryData(gateKey) as Map<string, unknown>;
    expect([...gate.keys()]).toEqual(['o1']);
    expect(gate.get('o1')).toEqual({ ready_date: '2026-12-09', reason: 'falta' });
  });
});
