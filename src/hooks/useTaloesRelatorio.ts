import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { endOfCalendarWeek } from '@/lib/purchaseProjectionWeekly';
import { montarRelatorioSemanal, type CapacidadeSetor, type PointingSemanal, type RelatorioSemanalTaloes } from '@/lib/taloesRelatorio';
import type { TalaoOp } from '@/lib/taloes';

type Rpc = (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
const rpc = supabase.rpc as unknown as Rpc;

type Fatias = { capacidades?: CapacidadeSetor[]; pointings?: PointingSemanal[]; week_start?: string; setores?: RelatorioSemanalTaloes['setores'] };

async function viaConsultasLeves(weekStart: string): Promise<Fatias> {
  const weekEnd = endOfCalendarWeek(new Date(`${weekStart}T00:00:00`));
  weekEnd.setDate(weekEnd.getDate() + 1);
  const ate = weekEnd.toISOString();
  const [{ data: caps, error: capErr }, { data: pts, error: ptErr }] = await Promise.all([
    supabase.from('sector_settings').select('sector, daily_capacity_pairs'),
    supabase.from('production_pointings').select('stage_name, quantity, created_at')
      .gte('created_at', `${weekStart}T00:00:00-03:00`)
      .lt('created_at', ate),
  ]);
  if (capErr) throw new Error(capErr.message);
  if (ptErr) throw new Error(ptErr.message);
  return {
    capacidades: (caps ?? []).map((r: { sector: string; daily_capacity_pairs: number | null }) => ({
      setor: r.sector, meta_dia: Number(r.daily_capacity_pairs) || 0,
    })),
    pointings: (pts ?? []).map((r: { stage_name: string; quantity: number; created_at: string }) => ({
      stage_name: r.stage_name, quantity: Number(r.quantity) || 0, created_at: r.created_at,
    })),
  };
}

export function useTaloesRelatorio(weekStart: string, ops: TalaoOp[], setorFiltro: string | null, enabled = true) {
  return useQuery({
    queryKey: ['taloes-relatorio', weekStart, setorFiltro, ops.map((o) => o.order_id).join(',')],
    placeholderData: keepPreviousData,
    enabled,
    staleTime: 30_000,
    queryFn: async (): Promise<RelatorioSemanalTaloes> => {
      let fatias: Fatias | null = null;
      const { data, error } = await rpc('get_taloes_relatorio_semanal', {
        p_week_start: weekStart,
        p_sector: setorFiltro,
      });
      if (!error && data && typeof data === 'object') {
        const raw = data as Fatias;
        if (Array.isArray(raw.setores) && raw.setores.length >= 0 && 'week_label' in (data as object)) {
          return data as RelatorioSemanalTaloes;
        }
        fatias = raw;
      }
      if (!fatias?.capacidades || !fatias.pointings) fatias = await viaConsultasLeves(weekStart);
      return montarRelatorioSemanal({
        weekStart,
        ops,
        pointings: fatias.pointings ?? [],
        capacidades: fatias.capacidades ?? [],
        setorFiltro,
      });
    },
  });
}
