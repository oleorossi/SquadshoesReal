/**
 * Pedido fechado/cancelado/excluído não mantém demanda.
 * Fonte: supabase/migrations/20270109020000_pedido_fechado_sem_demanda.sql
 *
 * Não cobre o PR #875 (20270108010000) nem o cron do worker.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const MIG = readFileSync(
  resolve(ROOT, 'supabase/migrations/20270109020000_pedido_fechado_sem_demanda.sql'),
  'utf8',
);

describe('pedido fechado não tem demanda', () => {
  it('documenta que Entregue não é status de pedido', () => {
    expect(MIG).toContain('Entregue NAO e status de sale_orders');
    expect(MIG).toContain('is_closed_sale_order_status');
    expect(MIG).not.toMatch(/'Entregue'/);
    expect(MIG).toContain('sale_order_is_closed_for_demand');
    expect(MIG).toContain('deleted_at IS NOT NULL');
  });

  it('função única on_sale_order_closed encerra tira, cabedal, dublagem e PCP', () => {
    expect(MIG).toContain('CREATE OR REPLACE FUNCTION public.on_sale_order_closed(');
    expect(MIG).toContain("d.status IN ('pending', 'planned', 'suspended', 'allocated')");
    expect(MIG).toContain("d.status = 'fulfilled' AND coalesce(d.fulfilled_m, 0) = 0");
    expect(MIG).toContain("'pedido fechado'");
    expect(MIG).toContain("d.status IN ('open', 'planned', 'stale')");
    expect(MIG).toContain("d.status IN ('open', 'reserved')");
    expect(MIG).toContain("s.status IN ('open', 'accepted')");
    expect(MIG).toContain('PERFORM public.on_sale_order_closed(');
    expect(MIG).not.toContain('cron.schedule');
  });

  it('OC/OS enviada não muda; rascunho e aprovada viram pendência', () => {
    expect(MIG).toContain('CREATE TABLE IF NOT EXISTS public.closed_order_document_pendencies');
    expect(MIG).toContain('SELECT public.aplicar_bloqueio_operador_corte();');
    expect(MIG).toContain('purchase_order_document_is_frozen');
    for (const status of ['parcial', 'received', 'exported', 'enviada']) {
      expect(MIG).toContain(`'${status}'`);
    }
    expect(MIG).toContain("'per_pv', 'auto_pv', 'cabedal_prep', 'strap_demand'");
    expect(MIG).toContain("'draft', 'suggested', 'pending', 'pendente', 'approved', 'aprovada'");
    expect(MIG).toContain("'pendente', 'pending', 'draft', 'rascunho'");
    expect(MIG).not.toContain('DELETE FROM public.purchase_orders');
    expect(MIG).not.toContain('DELETE FROM public.service_orders');
    expect(MIG).toContain('c.purchase_order_id IS NULL');
    expect(MIG).toContain('j.service_order_id IS NULL');
    expect(MIG).toContain('i.sent_at IS NOT NULL');
  });

  it('worker encerra o restante e enqueue/reconcile/reprocess ignoram PV fechado', () => {
    expect(MIG).toContain("on_sale_order_closed(v_job.source_id, 'job_cancelled')");
    expect(MIG).toContain("on_sale_order_closed(v_job.source_id, 'job_pv_excluido')");
    expect(MIG).toContain("on_sale_order_closed(v_job.source_id, 'job_pv_fechado')");
    expect(MIG).toContain('RETURN NULL;');
    expect(MIG).toContain('sale_order_is_closed_for_demand(d.sale_order_id)');
    expect(MIG).toContain('sale_order_is_closed_for_demand(sale_order_id)');
    expect(MIG).toContain("'pv_aberto'");
  });

  it('motores de geração de OC, cabedal, compromisso e onda ignoram PV fechado', () => {
    expect(MIG).toContain('materialize_cabedal_prep_demands(uuid)');
    expect(MIG).toContain('materialize_dublagem_demands(uuid)');
    expect(MIG).toContain('OR public.is_closed_sale_order_status(v_status)');
    expect(MIG).toContain('preview_auto_purchase_orders_base(uuid[])');
    expect(MIG).toContain('NOT public.is_closed_sale_order_status(so.status)');
    expect(MIG).toContain('compute_per_pv_purchase_needs(uuid[])');
    expect(MIG).toContain('commit_sale_order_material_demand(uuid)');
    expect(MIG).toContain('auto_create_wave_from_sale_order(uuid)');
    expect(MIG).toContain("reason', 'pv_fechado'");
  });

  it('o patch do enqueue não cola um END IF em outro END IF', () => {
    const block = MIG.slice(MIG.indexOf('DO $patch_enqueue$'), MIG.indexOf('$patch_enqueue$;'));
    expect(block).toContain("E'  END IF;\\n' || v_guard || v_sync_tail");
    expect(block).not.toMatch(/\$n\$\s*\|\|\s*v_sync_anchor/);
    expect(block).not.toMatch(/\|\|\s*v_sync_anchor/);
    expect(block).not.toMatch(/\|\|\s*v_before_sync\b/);
    expect(block).toContain('ancora antes do sync nao encontrada');
    expect(block).toContain('END IF duplicado consecutivo apos o patch');
    expect(block).toContain('funcao resultante nao compila');

    const tail = '  -- strass_buy_ready_sku_reserva_' + '20270101065100'
      + '\n  PERFORM public.sync_buy_ready_strap_sku_reservations_for_sale_order(';
    const anchor = '  END IF;\n' + tail;
    const guard = '  -- pedido_fechado_20270109020000: PV fechado/excluido nao gera demanda.\n'
      + '  IF EXISTS (SELECT 1) THEN\n    RETURN NULL;\n  END IF;\n';
    const corrected = '  END IF;\n' + guard + tail;
    const duplicated = '  END IF;\n' + guard + anchor;
    expect(duplicated).toMatch(/END IF;\n {2}END IF;/);
    expect(corrected).not.toMatch(/END IF;\s*END IF;/);
  });

  it('o reprocesso só guarda o UPDATE de demanda, não o piso de estoque', () => {
    const block = MIG.slice(MIG.indexOf('DO $patch_reprocess$'), MIG.indexOf('$patch_reprocess$;'));
    expect(block).toContain('UPDATE public.sale_order_strap_demands SET');
    expect(block).toContain('AND NOT public.sale_order_is_closed_for_demand(sale_order_id)');
    expect(block).toContain('ancora do UPDATE de sale_order_strap_demands nao encontrada');
    expect(block).toContain('ancora do UPDATE de sale_order_strap_demands nao e unica');
    expect(block).toContain('piso de estoque nao tem sale_order_id');
    expect(block).not.toContain('UPDATE public.strap_stock_floor_contributions SET\n    status=');
    const whereOnly = "WHERE is_current AND status='suspended'\n     AND suspension_reason='Capacidade diaria do executor nao cadastrada';";
    const demandsUpdate = block.indexOf('UPDATE public.sale_order_strap_demands SET');
    expect(demandsUpdate).toBeGreaterThan(0);
    expect(block.indexOf(whereOnly)).toBeGreaterThan(demandsUpdate);
  });

  it('backfill só dos fantasmas do PV-00168', () => {
    expect(MIG).toContain("so.order_number = 'PV-00168'");
    expect(MIG).toContain("d.status = 'fulfilled'");
    expect(MIG).toContain('coalesce(d.fulfilled_m, 0) = 0');
    expect(MIG).toContain('coalesce(d.cancelled_m, 0) = d.gross_required_m');
    expect(MIG).toContain('backfill_fantasma_fulfilled_m_0');
    expect(MIG).toContain("'closed_by', '20270109020000'");
    expect(MIG).toContain('20270109010000 já é a migration do PR #882');
    const backfill = MIG.slice(MIG.indexOf('$backfill_pv_00168$'));
    expect(backfill).toContain("'PV-00168'");
    expect(backfill).not.toContain('on_sale_order_closed');
    for (const fora of ['PV-00249', 'PV-00250', 'PV-00268', 'LOTE-00004', 'OC-01396', 'OC-01509']) {
      expect(backfill).not.toContain(fora);
    }
  });
});
