import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isClosedSaleOrder } from '@/lib/saleOrderStateMachine';

const CONTRACTORS = readFileSync('src/pages/Contractors.tsx', 'utf8');
const CABEDAL = readFileSync('src/hooks/useCabedalPrep.ts', 'utf8');
const PCC = readFileSync('src/pages/ProductionControlCenter.tsx', 'utf8');

describe('PV faturado/finalizado não gera demanda', () => {
  it('status fechados reconhecidos', () => {
    for (const s of ['Faturado', 'Expedido', 'Concluído', 'Finalizado s/ NF', 'Cancelado']) {
      expect(isClosedSaleOrder(s)).toBe(true);
    }
    for (const s of ['Rascunho', 'Aprovado', 'Em Produção']) {
      expect(isClosedSaleOrder(s)).toBe(false);
    }
  });

  it('OS de PV fechado sai de Ativas/Na rua/Atrasados/Paradas e vai para chip próprio', () => {
    expect(CONTRACTORS).toContain("value: 'pedido_fechado'");
    expect(CONTRACTORS).toContain('const osOrderClosed = useCallback');
    expect(CONTRACTORS).toContain("if (chip === 'active') return isOsActive(o.status) && !osOrderClosed(o);");
    expect(CONTRACTORS).toMatch(/osInField[\s\S]*!osOrderClosed\(o\)/);
    expect(CONTRACTORS).toContain('if (!isOsActive(o.status) || osOrderClosed(o)) return false;');
    // OS avulsa (sem PV) nunca é tratada como "pedido fechado"
    expect(CONTRACTORS).toContain('if (ids.length === 0) return false;');
  });

  it('fila de preparação de cabedal ignora PV fechado', () => {
    expect(CABEDAL).toContain('sale_orders!inner(order_number, client_name, billing_week, status, deleted_at)');
    expect(CABEDAL).toContain('!isClosedSaleOrder(r.sale_orders?.status)');
  });

  it('alertas de demanda de OP/PV fechado somem; auditoria de estoque fica', () => {
    expect(PCC).toContain("DEMAND_ALERT_TYPES = new Set(['op_overload', 'reserva_incompleta', 'consumo_esperado_sem_reserva'])");
    expect(PCC).not.toMatch(/DEMAND_ALERT_TYPES = new Set\([^)]*furo_baixa/);
  });
});
