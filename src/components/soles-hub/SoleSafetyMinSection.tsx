import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowCounterClockwise, CircleNotch as Loader2, FloppyDisk } from '@phosphor-icons/react';
import { Panel } from '@/components/ui/panel';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import {
  compareSizes,
  fetchSafetyTargets,
  saveManualMin,
  saveSafetyParams,
  type SafetyTarget,
} from '@/lib/soleInjectionPlan';

const fmt = (v: number) => Math.round(v).toLocaleString('pt-BR');

export interface SoleLabel { sku: string | null; sole_name: string; color: string | null }

/**
 * Estoque mínimo por numeração (t438u/t439u). Meta = produção mensal ÷ dias
 * úteis do mês × dias de cobertura, distribuída pelo mix de grade dos PVs na
 * curva A. O mínimo digitado numa numeração prevalece ("manual") e pode voltar
 * ao automático. Os dois parâmetros simulam na hora e só gravam em "Salvar".
 * iPad/computador.
 */
export function SoleSafetyMinSection({ monthly, coverage, onMonthly, onCoverage, labels }: {
  monthly: string;
  coverage: string;
  onMonthly: (v: string) => void;
  onCoverage: (v: string) => void;
  labels: Map<string, SoleLabel>;
}) {
  const qc = useQueryClient();
  const monthlyN = monthly.trim() === '' ? null : Number(monthly.replace(/\D/g, ''));
  const coverageN = coverage.trim() === '' ? null : Number(coverage.replace(',', '.'));
  const { data, isLoading } = useQuery({
    queryKey: ['sole_safety_targets', monthlyN, coverageN],
    queryFn: () => fetchSafetyTargets({ monthlyPairs: monthlyN, coverageDays: coverageN }),
    staleTime: 30_000,
  });
  // Base salva = cálculo sem parâmetros de simulação (o que está gravado na política).
  const saved = useQuery({
    queryKey: ['sole_safety_targets', null, null],
    queryFn: () => fetchSafetyTargets({}),
    staleTime: 30_000,
    enabled: monthlyN != null || coverageN != null,
  });
  const [editing, setEditing] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const groups = useMemo(() => {
    const map = new Map<string, SafetyTarget[]>();
    for (const r of data?.rows ?? []) {
      if (r.meta <= 0 && r.pares_mix <= 0 && r.meta_manual == null) continue;
      map.set(r.product_id, [...(map.get(r.product_id) ?? []), r]);
    }
    return [...map.entries()]
      .map(([pid, rows]) => ({ pid, rows: rows.sort(compareSizes), total: rows.reduce((a, r) => a + r.meta, 0) }))
      .filter((g) => g.rows.some((r) => r.meta > 0 || r.curva_a))
      .sort((a, b) => b.total - a.total);
  }, [data]);

  const p = monthlyN != null || coverageN != null ? saved.data?.params : data?.params;
  const dirtyParams = p != null && ((monthlyN != null && monthlyN !== p.producao_mensal) || (coverageN != null && coverageN !== p.dias_cobertura));
  const cur = data?.params;

  const refresh = () => {
    for (const key of ['sole_safety_targets', 'sole_injection_plan']) qc.invalidateQueries({ queryKey: [key] });
  };

  const saveParams = async () => {
    if (!p) return;
    setSaving(true);
    try {
      await saveSafetyParams(monthlyN ?? p.producao_mensal, coverageN ?? p.dias_cobertura);
      toast.success('Estoque mínimo atualizado.');
      onMonthly(''); onCoverage('');
      refresh();
    } catch (err) {
      toast.error((err as Error).message || 'Sem permissão para salvar.');
    } finally {
      setSaving(false);
    }
  };

  const commitManual = async (pid: string, size: string, value: string | null) => {
    const key = `${pid}|${size}`;
    try {
      await saveManualMin(pid, size, value == null || value === '' ? null : Number(value));
      setEditing((e) => { const n = { ...e }; delete n[key]; return n; });
      toast.success(value == null ? `Nº ${size} voltou ao automático.` : `Mínimo manual do nº ${size}: ${value}.`);
      refresh();
    } catch (err) {
      toast.error((err as Error).message || 'Sem permissão para salvar.');
    }
  };

  return (
    <Panel
      eyebrow="ESTOQUE MÍNIMO"
      title="Estoque mínimo por numeração"
      subtitle="Produção mensal ÷ dias úteis × dias de cobertura, pelo mix de grade dos PVs (curva A). Manual prevalece."
      actions={cur?.ligada ? <Badge variant="success-soft">ligado</Badge> : <Badge variant="outline">desligado</Badge>}
    >
      <div className="space-y-4" data-section="estoque-minimo">
        <div className="flex flex-wrap items-end gap-3">
          <label className="space-y-1 text-xs text-muted-foreground">
            Produção mensal (pares)
            <Input
              inputMode="numeric"
              value={monthly}
              onChange={(e) => onMonthly(e.target.value.replace(/[^0-9]/g, ''))}
              placeholder={p ? fmt(p.producao_mensal) : '10.000'}
              aria-label="Produção mensal planejada em pares"
              className="h-9 w-32 text-right font-mono text-sm text-foreground"
            />
          </label>
          <label className="space-y-1 text-xs text-muted-foreground">
            Dias de cobertura
            <Input
              inputMode="decimal"
              value={coverage}
              onChange={(e) => onCoverage(e.target.value.replace(/[^0-9,.]/g, ''))}
              placeholder={p ? String(p.dias_cobertura) : '3'}
              aria-label="Dias úteis de cobertura"
              className="h-9 w-20 text-right font-mono text-sm text-foreground"
            />
          </label>
          {cur && (
            <div className="rounded-md border border-border bg-muted/30 px-3 py-1.5 text-sm">
              <span className="font-mono">{fmt(cur.producao_mensal)}</span>
              <span className="text-muted-foreground"> ÷ {cur.dias_uteis} dias úteis × {String(cur.dias_cobertura).replace('.', ',')} = </span>
              <span className="font-mono font-bold">{fmt(cur.meta_total)} pares</span>
            </div>
          )}
          {dirtyParams && (
            <Button size="sm" onClick={() => void saveParams()} disabled={saving}>
              {saving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <FloppyDisk className="mr-1.5 h-4 w-4" aria-hidden="true" />}
              Salvar parâmetros
            </Button>
          )}
          {dirtyParams && <span className="text-xs text-warning">Simulando — a tela já recalculou; nada gravado.</span>}
        </div>

        {isLoading ? (
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        ) : groups.length === 0 ? (
          <p className="text-sm text-muted-foreground">Sem mix de grade nos últimos 90 dias.</p>
        ) : groups.map((g) => {
          const l = labels.get(g.pid);
          return (
            <div key={g.pid} className="space-y-1.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm font-semibold">
                <span>
                  {l ? `${l.sole_name}${l.color ? ` · ${l.color}` : ''}` : 'Solado'}
                  {l?.sku && <span className="ml-2 font-mono text-xs font-normal text-muted-foreground">{l.sku}</span>}
                </span>
                <span className="font-mono text-xs text-muted-foreground">mínimo {fmt(g.total)} pares</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm tabular-nums" aria-label={`Estoque mínimo ${l?.sole_name ?? ''}`}>
                  <thead>
                    <tr className="border-b border-border text-[11px] uppercase tracking-wider text-muted-foreground">
                      <th scope="col" className="py-1.5 pr-3 text-left font-medium">Nº</th>
                      {g.rows.map((r) => (
                        <th key={r.size_key} scope="col" className="px-1.5 py-1.5 text-right font-mono font-semibold text-foreground">{r.size_key}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="border-b border-border/60">
                      <th scope="row" className="py-1.5 pr-3 text-left font-normal text-muted-foreground whitespace-nowrap">Mix de grade</th>
                      {g.rows.map((r) => (
                        <td key={r.size_key} className={cn('px-1.5 py-1.5 text-right font-mono text-xs', r.curva_a ? 'text-foreground' : 'text-muted-foreground/60')}>
                          {(r.participacao * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%
                        </td>
                      ))}
                    </tr>
                    <tr className="border-b border-border/60">
                      <th scope="row" className="py-1.5 pr-3 text-left font-normal text-muted-foreground whitespace-nowrap">Calculado</th>
                      {g.rows.map((r) => (
                        <td key={r.size_key} className={cn('px-1.5 py-1.5 text-right font-mono', r.meta_auto === 0 && 'text-muted-foreground/50')}>
                          {r.meta_auto === 0 ? '–' : fmt(r.meta_auto)}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <th scope="row" className="py-1.5 pr-3 text-left font-semibold whitespace-nowrap">Mínimo</th>
                      {g.rows.map((r) => {
                        const key = `${g.pid}|${r.size_key}`;
                        const manual = r.origem === 'manual';
                        return (
                          <td key={r.size_key} className="px-1 py-1 text-right align-top">
                            <Input
                              inputMode="numeric"
                              value={editing[key] ?? String(Math.round(r.meta))}
                              onChange={(e) => setEditing((s) => ({ ...s, [key]: e.target.value.replace(/[^0-9]/g, '') }))}
                              onBlur={() => {
                                const v = editing[key];
                                if (v != null && v !== String(Math.round(r.meta))) void commitManual(g.pid, r.size_key, v);
                              }}
                              aria-label={`Mínimo numeração ${r.size_key}`}
                              className={cn(
                                'ml-auto h-8 w-14 px-1.5 text-right font-mono text-sm',
                                manual && 'border-warning bg-warning/[0.08] font-bold',
                              )}
                            />
                            {manual && (
                              <button
                                type="button"
                                onClick={() => void commitManual(g.pid, r.size_key, null)}
                                className="mt-0.5 inline-flex items-center gap-0.5 text-[10px] text-warning hover:underline"
                                title={`Voltar ao automático (${fmt(r.meta_auto)})`}
                              >
                                <ArrowCounterClockwise className="h-2.5 w-2.5" aria-hidden="true" />manual
                              </button>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          );
        })}
        <p className="text-xs text-muted-foreground">
          Digite um valor para fixar o mínimo daquela numeração (fica <span className="font-semibold text-warning">manual</span>); clique em “manual” para voltar ao calculado.
          A reposição aparece separada como “Estoque mínimo” — nunca dentro do PV.
        </p>
      </div>
    </Panel>
  );
}

export default SoleSafetyMinSection;
