import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { ATELIER_HUB_TABS, resolveAtelierHubTab } from '@/components/atelier/AtelierHubChrome';

const read = (p: string) => readFileSync(resolve(__dirname, '..', '..', p), 'utf8');
const MIG = read('supabase/migrations/20270101073100_quadro_os.sql');
const PANEL = read('src/components/contractors/OsBoardPanel.tsx');
const HUB = read('src/pages/TerceirizadosHub.tsx');

describe('E3 · quadro único de OS (contrato)', () => {
  it('é só leitura: função STABLE, sem INSERT/UPDATE/DELETE nem política nova', () => {
    expect(MIG).toMatch(/RETURNS jsonb\s+LANGUAGE plpgsql\s+STABLE/);
    expect(MIG).not.toMatch(/\b(INSERT INTO|UPDATE public\.|DELETE FROM)\b/);
    expect(MIG).not.toMatch(/CREATE POLICY|DROP POLICY|ALTER POLICY/i);
  });

  it('PV fechado ou apagado não entra (mesma lista do isClosedSaleOrder)', () => {
    expect(MIG).toMatch(/pv\.deleted_at IS NULL/);
    for (const s of ['Faturado', 'Expedido', 'Concluído', 'Finalizado s/ NF', 'Cancelado']) {
      expect(MIG).toContain(`'${s}'`);
    }
    expect(MIG).toMatch(/so\.archived_at IS NULL/);
  });

  it('acesso: usuário aprovado; valores só para admin/gerente', () => {
    expect(MIG).toMatch(/IF NOT public\.is_approved_user\(\)/);
    expect(MIG).toMatch(/v_money := public\.user_has_any_role\(ARRAY\['admin', 'gerente'\]\)/);
    expect(MIG).toMatch(/'netAmount', CASE WHEN v_money/);
    expect(MIG).toMatch(/'valueOnStreet', CASE WHEN v_money/);
    expect(MIG).toMatch(/REVOKE ALL ON FUNCTION public\.list_os_board\(\) FROM PUBLIC, anon/);
  });

  it('tiras artesanais no mesmo quadro, sem mexer nas telas de tiras (DES-44)', () => {
    expect(MIG).toMatch(/v_strap_service_orders/);
    expect(PANEL).toContain('/tiras-artesanais/necessidade');
    expect(PANEL).not.toMatch(/useMutation|\.insert\(|\.update\(|\.delete\(/);
  });

  it('aba Quadro no Ateliê, carregada só quando aberta', () => {
    expect(ATELIER_HUB_TABS.has('quadro')).toBe(true);
    expect(resolveAtelierHubTab('quadro-os')).toBe('quadro');
    expect(HUB).toContain("{tab === 'quadro' && <OsBoardPanel");
    expect(resolveAtelierHubTab(null)).toBe('planejar');
  });
});
