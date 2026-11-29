import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const SQL = readFileSync(resolve(ROOT, 'supabase/migrations/20270101070100_setores_perf_sino_fluxo.sql'), 'utf8');
const BELL = readFileSync(resolve(ROOT, 'src/hooks/useNotifications.ts'), 'utf8');
const PAGE = readFileSync(resolve(ROOT, 'src/pages/ProducaoKanbanGestao.tsx'), 'utf8');
const FLOW = readFileSync(resolve(ROOT, 'src/components/production/kanban/SectorFlowOverview.tsx'), 'utf8');
const FLOW_HOOK = readFileSync(resolve(ROOT, 'src/hooks/useSectorFlowStats.ts'), 'utf8');

describe('DES-29 · migration', () => {
  it('RPCs novas são somente leitura e respeitam a RLS de quem chama', () => {
    for (const fn of ['get_notification_bell_feed()', 'get_sector_flow_stats(p_order_ids uuid[])']) {
      const body = SQL.slice(SQL.indexOf(`FUNCTION public.${fn}`));
      expect(body).toMatch(/STABLE\s+SECURITY INVOKER/);
    }
    expect(SQL).not.toMatch(/\b(INSERT INTO|UPDATE public\.|DELETE FROM|TRUNCATE)\b/i);
    expect(SQL).toMatch(/REVOKE ALL ON FUNCTION public\.get_notification_bell_feed\(\) FROM PUBLIC, anon/);
  });

  it('políticas só trocam a forma de avaliar (SELECT helper), nunca a regra', () => {
    const alters = SQL.match(/ALTER POLICY[\s\S]*?;/g) ?? [];
    expect(alters.length).toBeGreaterThanOrEqual(10);
    for (const a of alters) {
      expect(a).toMatch(/\(SELECT public\.(is_approved_user|user_has_any_role)\(/);
      expect(a).not.toMatch(/USING \(true\)|WITH CHECK \(true\)/);
    }
    expect(SQL).toContain("(SELECT public.is_approved_user()) AND deleted_at IS NULL");
  });

  it('índice para as últimas notificações de OC de tira', () => {
    expect(SQL).toMatch(/strap_operational_notifications \(created_at DESC\)/);
  });
});

describe('DES-29 · front', () => {
  it('sino usa a RPC única e mantém o caminho antigo como fallback', () => {
    expect(BELL).toContain("rpc('get_notification_bell_feed'");
    expect(BELL).toContain('fetchBellSourcesLegacy');
    expect(BELL).toMatch(/feed \?\? await fetchBellSourcesLegacy\(\)/);
  });

  it('Central carrega aba Setores, fila do Corte Cabedal, lote e QR sob demanda', () => {
    for (const mod of ['SectorPanorama', 'CorteCabedalQueue', 'BulkMoveDialog', 'QrScanDialog']) {
      expect(PAGE).toMatch(new RegExp(`const ${mod} = lazy\\(`));
      expect(PAGE).not.toMatch(new RegExp(`^import \\{ ${mod} \\}`, 'm'));
    }
    expect(PAGE).toContain('useEngineRefetchInterval(180_000)');
  });

  it('fluxo da fábrica é somente leitura', () => {
    expect(FLOW).not.toMatch(/useMutation|\.rpc\(|\.insert\(|\.update\(/);
    expect(FLOW_HOOK).toContain("'get_sector_flow_stats'");
    expect(FLOW_HOOK).not.toMatch(/useMutation|\.insert\(|\.update\(/);
  });
});
