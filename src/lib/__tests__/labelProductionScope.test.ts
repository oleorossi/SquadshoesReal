import { describe, expect, it } from 'vitest';
import {
  productionOrdersMissingFromLabels,
  saleOrderEligibleForLabels,
} from '@/lib/labelProductionScope';

describe('etiquetagem — PV em produção', () => {
  it('mostra o PV-00255 mesmo quando a fila paginada não devolveu a OP', () => {
    expect(saleOrderEligibleForLabels({
      saleOrderId: 'pv-255',
      scheduled: false,
      saleOrderStatus: 'Em Produção',
    })).toBe(true);
  });

  it('mantém o portão para pedido que ainda não entrou em produção nem na fila', () => {
    expect(saleOrderEligibleForLabels({
      saleOrderId: 'pv-rascunho',
      scheduled: false,
      saleOrderStatus: 'Aprovado',
    })).toBe(false);
    expect(saleOrderEligibleForLabels({
      saleOrderId: 'pv-fila',
      scheduled: true,
      saleOrderStatus: 'Aprovado',
    })).toBe(true);
  });

  it('não inventa etiqueta para OP sem pedido', () => {
    expect(saleOrderEligibleForLabels({
      saleOrderId: null,
      scheduled: true,
      saleOrderStatus: 'Em Produção',
    })).toBe(false);
  });

  it('alerta PV em produção sem nenhuma OP na lista', () => {
    expect(productionOrdersMissingFromLabels([
      { id: 'pv-255', order_number: 'PV-00255', status: 'Em Produção' },
      { id: 'pv-1', order_number: 'PV-00001', status: 'Em Produção' },
      { id: 'pv-2', order_number: 'PV-00002', status: 'Aprovado' },
    ], new Set(['pv-1']))).toEqual(['PV-00255']);
  });

  it('PV apagado não entra no aviso nem pela onda', () => {
    expect(productionOrdersMissingFromLabels([
      { id: 'pv-142', order_number: 'PV-00142', status: 'Em Produção', deleted_at: '2026-09-07T00:00:00Z' },
      { id: 'pv-236', order_number: 'PV-00236', status: 'Em Produção', deleted_at: '2026-10-17T00:00:00Z' },
    ], new Set())).toEqual([]);
    expect(saleOrderEligibleForLabels({
      saleOrderId: 'pv-142',
      scheduled: true,
      saleOrderStatus: 'Em Produção',
      saleOrderDeletedAt: '2026-09-07T00:00:00Z',
    })).toBe(false);
  });
});

describe('etiquetagem — fase Aguardando Cabedal (PV-00250 / PV-00255)', () => {
  it('PV Aprovado com cabedal no Ateliê entra, com ou sem fila', () => {
    for (const scheduled of [true, false]) {
      expect(saleOrderEligibleForLabels({
        saleOrderId: 'pv-250', scheduled, saleOrderStatus: 'Aprovado', awaitingCabedal: true,
      })).toBe(true);
    }
  });

  it('PV-00272: Aprovado programado entra mesmo sem aguardar cabedal', () => {
    expect(saleOrderEligibleForLabels({
      saleOrderId: 'pv-272',
      scheduled: true,
      saleOrderStatus: 'Aprovado',
      awaitingCabedal: false,
    })).toBe(true);
    expect(saleOrderEligibleForLabels({
      saleOrderId: 'pv-272',
      scheduled: true,
      saleOrderStatus: 'Aprovado',
    })).toBe(true);
  });

  it('Aprovado não programado e sem cabedal no ateliê fica fora', () => {
    expect(saleOrderEligibleForLabels({
      saleOrderId: 'pv-x',
      scheduled: false,
      saleOrderStatus: 'Aprovado',
      awaitingCabedal: false,
    })).toBe(false);
  });

  it('Rascunho, Pendente e Cancelado ficam fora mesmo na fila', () => {
    for (const saleOrderStatus of ['Rascunho', 'Pendente', 'Cancelado']) {
      expect(saleOrderEligibleForLabels({
        saleOrderId: 'pv-x', scheduled: true, saleOrderStatus, awaitingCabedal: false,
      })).toBe(false);
    }
    expect(saleOrderEligibleForLabels({
      saleOrderId: 'pv-x', scheduled: true, saleOrderStatus: 'Rascunho', awaitingCabedal: true,
    })).toBe(false);
  });

  it('Em Produção segue entrando independente do cabedal', () => {
    expect(saleOrderEligibleForLabels({
      saleOrderId: 'pv-1', scheduled: false, saleOrderStatus: 'Em Produção', awaitingCabedal: false,
    })).toBe(true);
  });

  it('alerta também PV Aguardando Cabedal sem OP na lista', () => {
    expect(productionOrdersMissingFromLabels([
      { id: 'pv-255', order_number: 'PV-00255', status: 'Aprovado' },
      { id: 'pv-2', order_number: 'PV-00002', status: 'Aprovado' },
    ], new Set(), new Set(['pv-255']))).toEqual(['PV-00255']);
  });

  it('alerta Aprovado programado sem OP visível e ignora o que já aparece', () => {
    expect(productionOrdersMissingFromLabels([
      { id: 'pv-272', order_number: 'PV-00272', status: 'Aprovado' },
      { id: 'pv-2', order_number: 'PV-00002', status: 'Aprovado' },
    ], new Set(), new Set(), new Set(['pv-272']))).toEqual(['PV-00272']);
    expect(productionOrdersMissingFromLabels([
      { id: 'pv-272', order_number: 'PV-00272', status: 'Aprovado' },
    ], new Set(['pv-272']), new Set(), new Set(['pv-272']))).toEqual([]);
    expect(productionOrdersMissingFromLabels([
      { id: 'pv-272', order_number: 'PV-00272', status: 'Aprovado', deleted_at: '2026-12-15T00:00:00Z' },
    ], new Set(), new Set(), new Set(['pv-272']))).toEqual([]);
  });
});
