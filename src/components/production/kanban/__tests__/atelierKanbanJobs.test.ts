import { describe, expect, it } from 'vitest';
import {
  atelierCapForOwner,
  atelierRawForCard,
  buildAtelierKanbanIndex,
  type AtelierKanbanJobRow,
} from '../atelierKanbanJobs';
import { atelierBlocksKanbanPointing } from '@/lib/atelier';

// Retrato real do PV-00250 (28/11/2026): três itens de cabedal complexo,
// cada um com o seu job no prestador.
const PV = 'pv-250';
const I90_OFF = 'item-i90-off';
const I90_ROSA = 'item-i90-rosado';
const I701 = 'item-i701';
const SIMPLES = 'item-simples';

const jobs: AtelierKanbanJobRow[] = [
  { sale_order_id: PV, sale_order_item_id: I90_ROSA, sector: 'aviamento', pipeline_status: 'sent_to_contractor', pairs: 360, received_pairs: 0 },
  { sale_order_id: PV, sale_order_item_id: I90_OFF, sector: 'aviamento', pipeline_status: 'received_at_factory', pairs: 588, received_pairs: 588 },
  { sale_order_id: PV, sale_order_item_id: I701, sector: 'costura_cabedal', pipeline_status: 'sent_to_contractor', pairs: 420, received_pairs: 0 },
];

describe('índice do Ateliê no quadro de Gestão — por item do PV', () => {
  const index = buildAtelierKanbanIndex(jobs);

  it('OP do I701 (só costura na rua) não herda a trava do aviamento do I90', () => {
    const owner = { sale_order_id: PV, sale_order_item_id: I701 };
    expect(atelierRawForCard(index, owner, 'Aviamento')).toBeNull();
    expect(atelierBlocksKanbanPointing(atelierRawForCard(index, owner, 'Aviamento')?.split('|')[0])).toBe(false);
    expect(atelierRawForCard(index, owner, 'Costura Cabedal')).toBe('sent_to_contractor|0/420');
  });

  it('saldo conferido é o do próprio item, não o menor do PV', () => {
    expect(atelierCapForOwner(index, { sale_order_id: PV, sale_order_item_id: I90_OFF })).toBe(588);
    expect(atelierCapForOwner(index, { sale_order_id: PV, sale_order_item_id: I90_ROSA })).toBe(0);
  });

  it('item simples num PV misto não fica travado nem limitado', () => {
    const owner = { sale_order_id: PV, sale_order_item_id: SIMPLES };
    expect(atelierRawForCard(index, owner, 'Aviamento')).toBeNull();
    expect(atelierCapForOwner(index, owner)).toBeNull();
  });

  it('job legado sem item continua valendo pelo PV', () => {
    const legacy = buildAtelierKanbanIndex([
      { sale_order_id: 'pv-x', sale_order_item_id: null, sector: 'aviamento', pipeline_status: 'sent_to_contractor', pairs: 100, received_pairs: 20 },
    ]);
    expect(atelierRawForCard(legacy, { sale_order_id: 'pv-x', sale_order_item_id: 'qualquer' }, 'Aviamento'))
      .toBe('sent_to_contractor|20/100');
    expect(atelierCapForOwner(legacy, { sale_order_id: 'pv-x' })).toBe(20);
  });

  it('job cancelado é ignorado', () => {
    const idx = buildAtelierKanbanIndex([
      { sale_order_id: PV, sale_order_item_id: I701, sector: 'aviamento', pipeline_status: 'cancelled', pairs: 10, received_pairs: 0 },
    ]);
    expect(atelierCapForOwner(idx, { sale_order_id: PV, sale_order_item_id: I701 })).toBeNull();
  });
});
