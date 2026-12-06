import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  CircleNotch as Loader2,
  Warning as AlertTriangle,
  CheckCircle,
  Factory,
  ArrowSquareOut,
  FilePdf,
  Package,
} from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { SoleReceiptDialog } from '@/components/soles-hub/SoleReceiptDialog';
import { SoleSafetyMinSection, type SoleLabel } from '@/components/soles-hub/SoleSafetyMinSection';
import { Panel } from '@/components/ui/panel';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { EmptyState } from '@/components/ui/empty-state';
import { SearchInput } from '@/components/ui/search-input';
import { cn } from '@/lib/utils';
import { searchMatchesAllTerms } from '@/lib/searchUtils';
import {
  billingLabel,
  fetchInjectionPlan,
  groupByOrder,
  groupBySole,
  sumTotals,
  type InjectionTotals,
  type OrderInjection,
  type OrderInjectionSole,
  type SizeCell,
  type SoleInjection,
} from '@/lib/soleInjectionPlan';

/**
 * Solicitação de injeção de solado — integrada ao estoque (06/12/2026, t433u).
 *
 * O dono conta o físico e lança a sobra UMA VEZ no Ajuste de /estoque. Aqui o
 * sistema cobre os PVs pelo prazo de faturamento (mais cedo primeiro): o que o
 * estoque cobre não é pedido; o que já está em OC não é pedido de novo; só o
 * resto vira "a injetar", por numeração. A OC automática de solado usa a mesma
 * fila (migration 20270105010000), então as duas telas não duplicam pedido.
 *
 * Só iPad/computador (análise). No iPhone o setor usa a visão "Por pedido".
 * Quebra e segurança são SIMULAÇÃO: mudam a conta na tela e não gravam nada.
 */

const fmt = (v: number) => Math.round(v).toLocaleString('pt-BR');

type Visao = 'solado' | 'pedido' | 'minimo';

type RowDef = { key: keyof InjectionTotals; label: string; tone?: 'stock' | 'free' | 'oc' | 'inject' | 'muted' };

const ROWS: RowDef[] = [
  { key: 'necessario', label: 'Necessário' },
  { key: 'do_pedido', label: 'Do pedido (já recebido)', tone: 'stock' },
  { key: 'coberto_livre', label: 'Estoque livre (fila)', tone: 'free' },
  { key: 'em_oc', label: 'Já em OC', tone: 'oc' },
  { key: 'quebra', label: 'Quebra', tone: 'muted' },
  { key: 'a_injetar', label: 'A injetar', tone: 'inject' },
];

const SAFETY_ROWS: RowDef[] = [
  { key: 'necessario', label: 'Mínimo (meta)' },
  { key: 'coberto_estoque', label: 'Estoque livre', tone: 'free' },
  { key: 'em_oc', label: 'Sobra de OC', tone: 'oc' },
  { key: 'a_injetar', label: 'Repor (injetar)', tone: 'inject' },
];

function Kpi({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: 'alert' | 'ok' }) {
  return (
    <div
      className={cn(
        'rounded-lg border px-3 py-2 min-w-0',
        tone === 'alert' ? 'border-destructive/40 bg-destructive/[0.04]' : 'border-border bg-card',
      )}
    >
      <p className="text-[11px] uppercase tracking-wider text-muted-foreground truncate">{label}</p>
      <p className={cn('text-xl font-bold font-mono tabular-nums', tone === 'alert' && 'text-destructive')}>{value}</p>
      {hint && <p className="text-xs text-muted-foreground truncate" title={hint}>{hint}</p>}
    </div>
  );
}

/** Grade: colunas = numerações, linhas = necessário / estoque / OC / quebra / injetar. */
function GradeTable({ sizes, totals, showBreakage, caption, rowsDef = ROWS }: {
  sizes: SizeCell[];
  totals: InjectionTotals;
  showBreakage: boolean;
  caption?: string;
  rowsDef?: RowDef[];
}) {
  const rows = rowsDef.filter((r) => r.key !== 'quebra' || showBreakage);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm tabular-nums" aria-label={caption}>
        <thead>
          <tr className="border-b border-border text-[11px] uppercase tracking-wider text-muted-foreground">
            <th scope="col" className="py-1.5 pr-3 text-left font-medium">Nº</th>
            {sizes.map((s) => (
              <th key={s.size_key} scope="col" className="px-2 py-1.5 text-right font-mono font-semibold text-foreground">
                {s.size_key}
              </th>
            ))}
            <th scope="col" className="pl-3 py-1.5 text-right font-medium">Total</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.key}
              className={cn(
                'border-b border-border/60 last:border-0',
                r.tone === 'inject' && 'bg-muted/40 font-semibold',
              )}
            >
              <th scope="row" className="py-1.5 pr-3 text-left font-normal text-muted-foreground whitespace-nowrap">
                {r.label}
              </th>
              {sizes.map((s) => {
                const v = s[r.key];
                return (
                  <td
                    key={s.size_key}
                    className={cn(
                      'px-2 py-1.5 text-right font-mono',
                      v === 0 && 'text-muted-foreground/50',
                      r.tone === 'inject' && v > 0 && 'text-destructive',
                      r.tone === 'stock' && v > 0 && 'text-success',
                      r.tone === 'free' && v > 0 && 'text-warning',
                    )}
                  >
                    {v === 0 ? '–' : fmt(v)}
                  </td>
                );
              })}
              <td
                className={cn(
                  'pl-3 py-1.5 text-right font-mono font-semibold',
                  r.tone === 'inject' && totals[r.key] > 0 && 'text-destructive',
                )}
              >
                {fmt(totals[r.key])}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function soleTitle(s: { sole_name: string; color: string | null; sku: string | null }) {
  return (
    <span className="flex flex-wrap items-baseline gap-x-2">
      <span>{s.sole_name}{s.color ? ` · ${s.color}` : ''}</span>
      {s.sku && <span className="font-mono text-xs font-normal text-muted-foreground">{s.sku}</span>}
    </span>
  );
}

function InjectStatus({ totals }: { totals: InjectionTotals }) {
  if (totals.a_injetar > 0) {
    return <Badge variant="destructive-soft" className="font-mono">injetar {fmt(totals.a_injetar)}</Badge>;
  }
  return <Badge variant="success-soft" className="gap-1"><CheckCircle className="h-3 w-3" aria-hidden="true" />coberto</Badge>;
}

function SoleBlock({ sole, safety, showBreakage }: { sole: SoleInjection | null; safety: SoleInjection | null; showBreakage: boolean }) {
  const base = sole ?? safety!;
  const total = (sole?.totals.a_injetar ?? 0) + (safety?.totals.a_injetar ?? 0);
  const fisico = (sole ?? safety)!.sizes.reduce((a, s) => a + s.fisico, 0);
  return (
    <Panel
      title={soleTitle(base)}
      subtitle={`${sole?.pedidos ?? 0} ${sole?.pedidos === 1 ? 'pedido' : 'pedidos'} · físico ${fmt(fisico)} pares${base.injetor ? ` · injetor ${base.injetor}` : ''}`}
      actions={<InjectStatus totals={{ ...base.totals, a_injetar: total }} />}
    >
      <div className="space-y-3">
        {sole && <GradeTable sizes={sole.sizes} totals={sole.totals} showBreakage={showBreakage} caption={`${sole.sole_name} pedidos por numeração`} />}
        {safety && (
          <div className="space-y-1 rounded-md border border-dashed border-border p-2">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Estoque mínimo — reposição (fora dos PVs)</p>
            <GradeTable sizes={safety.sizes} totals={safety.totals} showBreakage={false} rowsDef={SAFETY_ROWS} caption={`${base.sole_name} estoque mínimo`} />
          </div>
        )}
        {sole && safety && total > 0 && (
          <p className="text-right text-sm">
            Total a injetar <span className="font-mono font-bold">{fmt(total)}</span>
            <span className="text-muted-foreground"> = PVs {fmt(sole.totals.a_injetar)} + mínimo {fmt(safety.totals.a_injetar)}</span>
          </p>
        )}
      </div>
    </Panel>
  );
}

function OrderBlock({ order, position, showBreakage, onPdf, onReceive }: {
  order: OrderInjection;
  position: number;
  showBreakage: boolean;
  onPdf: (o: OrderInjection) => void;
  onReceive: (o: OrderInjection, s: OrderInjectionSole) => void;
}) {
  const isSafety = !order.sale_order_id;
  return (
    <Panel
      eyebrow={isSafety ? 'ESTOQUE MÍNIMO · REPOSIÇÃO' : `${position}º NA FILA · FATURA ${billingLabel(order.billing_week).toUpperCase()}`}
      title={
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-mono">{order.order_number}</span>
          {order.client_name && <span className="font-normal text-muted-foreground">{order.client_name}</span>}
        </span>
      }
      subtitle={isSafety ? 'Curva A do mix de grade — não é de nenhum PV' : order.pv_status ?? undefined}
      actions={
        <div className="flex items-center gap-2">
          <InjectStatus totals={order.totals} />
          <Button size="sm" variant="outline" onClick={() => onPdf(order)} aria-label={`PDF da injeção ${order.order_number}`}>
            <FilePdf className="mr-1 h-4 w-4" aria-hidden="true" />PDF
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {order.soles.map((s) => (
          <div key={`${s.product_id}-${s.origem}`} className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
              {soleTitle(s)}
              {s.origem === 'furo' && (
                <Badge variant="warning-soft">
                  furo da Solagem — baixa primeiro na entrada
                </Badge>
              )}
              {s.origem === 'pedido' && <Badge variant="outline">sem OP ainda</Badge>}
              {s.oc_numeros.length > 0 && (
                <span className="text-xs font-normal text-muted-foreground font-mono">{s.oc_numeros.join(', ')}</span>
              )}
              {!isSafety && (
                <Button size="sm" variant="secondary" className="ml-auto" onClick={() => onReceive(order, s)}>
                  <Package className="mr-1 h-4 w-4" aria-hidden="true" />Dar entrada
                </Button>
              )}
            </div>
            <GradeTable
              sizes={s.sizes}
              totals={s.totals}
              showBreakage={showBreakage}
              rowsDef={isSafety ? SAFETY_ROWS : ROWS}
              caption={`${order.order_number} ${s.sole_name}`}
            />
          </div>
        ))}
      </div>
    </Panel>
  );
}

export default function SoleInjectionView() {
  const [visao, setVisao] = useState<Visao>('solado');
  const [search, setSearch] = useState('');
  const [breakageRaw, setBreakageRaw] = useState('');
  const [monthlyRaw, setMonthlyRaw] = useState('');
  const [coverageRaw, setCoverageRaw] = useState('');
  const [onlyInject, setOnlyInject] = useState(false);
  const [receipt, setReceipt] = useState<{ order: OrderInjection; sole: OrderInjectionSole } | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const monthly = monthlyRaw.trim() === '' ? null : Number(monthlyRaw);
  const coverage = coverageRaw.trim() === '' ? null : Number(coverageRaw.replace(',', '.'));

  const breakage = useMemo(() => {
    const n = Number(breakageRaw.replace(',', '.'));
    return breakageRaw.trim() === '' || !Number.isFinite(n) ? null : Math.min(Math.max(n, 0), 30);
  }, [breakageRaw]);

  const { data, isLoading, error } = useQuery({
    queryKey: ['sole_injection_plan', breakage, monthly, coverage],
    queryFn: () => fetchInjectionPlan({ breakagePct: breakage, monthlyPairs: monthly, coverageDays: coverage }),
    staleTime: 30_000,
  });

  const rows = useMemo(() => {
    const all = data?.rows ?? [];
    if (!search.trim()) return all;
    return all.filter((r) => searchMatchesAllTerms(search, r.order_number, r.client_name, r.sole_name, r.color, r.sku));
  }, [data, search]);

  const soles = useMemo(() => {
    const pv = new Map(groupBySole(rows.filter((r) => r.origem !== 'seguranca')).map((s) => [s.product_id, s]));
    const seg = new Map(groupBySole(rows.filter((r) => r.origem === 'seguranca')).map((s) => [s.product_id, s]));
    const ids = [...new Set([...pv.keys(), ...seg.keys()])];
    return ids
      .map((id) => ({ id, sole: pv.get(id) ?? null, safety: seg.get(id) ?? null }))
      .map((g) => ({ ...g, inject: (g.sole?.totals.a_injetar ?? 0) + (g.safety?.totals.a_injetar ?? 0) }))
      .filter((g) => !onlyInject || g.inject > 0)
      .sort((a, b) => b.inject - a.inject);
  }, [rows, onlyInject]);
  const orders = useMemo(() => groupByOrder(rows).filter((o) => !onlyInject || o.totals.a_injetar > 0), [rows, onlyInject]);
  const totals = useMemo(() => sumTotals(rows.filter((r) => r.origem !== 'seguranca')), [rows]);
  const safetyTotals = useMemo(() => sumTotals(rows.filter((r) => r.origem === 'seguranca')), [rows]);
  const labels = useMemo(() => {
    const m = new Map<string, SoleLabel>();
    for (const r of data?.rows ?? []) if (!m.has(r.product_id)) m.set(r.product_id, { sku: r.sku, sole_name: r.sole_name, color: r.color });
    return m;
  }, [data]);
  const showBreakage = (breakage ?? 0) > 0 || totals.quebra > 0;

  const pdf = async (list: OrderInjection[], byInjector = false) => {
    if (list.length === 0 || pdfBusy) return;
    setPdfBusy(true);
    try {
      const mod = await import('@/lib/soleInjectionPdf');
      if (byInjector) {
        const n = await mod.downloadSoleInjectionPdfByInjector(list);
        toast.success(`${n} ${n === 1 ? 'PDF gerado' : 'PDFs gerados'} (um por injetor).`);
      } else {
        await mod.downloadSoleInjectionPdf(list);
      }
    } catch (err) {
      toast.error((err as Error).message || 'Não foi possível gerar o PDF.');
    } finally {
      setPdfBusy(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (error) {
    return <EmptyState icon={AlertTriangle} title="Não foi possível calcular a injeção" description={(error as Error).message} />;
  }
  if (data?.missing) {
    return (
      <EmptyState
        icon={Factory}
        title="Solicitação de injeção aguardando atualização do banco"
        description="A migration 20270105010000 (solado sob pedido) ainda não foi aplicada."
      />
    );
  }

  return (
    <div className="space-y-4" data-view="injecao">
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-semibold">Solicitação de injeção</h2>
        <p className="text-sm text-muted-foreground max-w-3xl">
          Pede = necessário do PV − estoque livre − OC aberta, e repõe o estoque mínimo nas numerações de maior giro (linha separada). A entrada é lançada pedido a pedido; o que passar vira estoque livre.
          {' '}
          <Link to="/estoque?tab=ajuste&vista=planilha" className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-foreground">
            Lançar contagem no Ajuste <ArrowSquareOut className="h-3 w-3" aria-hidden="true" />
          </Link>
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        <Kpi label="Necessário" value={fmt(totals.necessario)} hint="PVs aprovados e em produção + furos" />
        <Kpi label="Do estoque" value={fmt(totals.coberto_estoque)} hint={`${fmt(totals.do_pedido)} do pedido · ${fmt(totals.coberto_livre)} livre`} />
        <Kpi label="Já em OC" value={fmt(totals.em_oc)} hint="não pede de novo" />
        <Kpi
          label="A injetar"
          value={fmt(totals.a_injetar + safetyTotals.a_injetar)}
          hint={`PVs ${fmt(totals.a_injetar)} + estoque mínimo ${fmt(safetyTotals.a_injetar)}`}
          tone={totals.a_injetar + safetyTotals.a_injetar > 0 ? 'alert' : 'ok'}
        />
      </div>

      <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <div role="tablist" aria-label="Visão da injeção" className="inline-flex rounded-lg border border-border/60 bg-muted/40 p-1 gap-0.5">
            {([
              { value: 'solado', label: 'Por solado' },
              { value: 'pedido', label: 'Pedido a pedido' },
              { value: 'minimo', label: 'Estoque mínimo' },
            ] as const).map((v) => (
              <button
                key={v.value}
                type="button"
                role="tab"
                aria-selected={visao === v.value}
                onClick={() => setVisao(v.value)}
                className={cn(
                  'min-h-8 rounded-md px-3 text-sm font-medium transition-colors',
                  visao === v.value ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {v.label}
              </button>
            ))}
          </div>
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="PV, cliente, solado, cor…"
            className="w-full sm:w-64"
            inputClassName="h-9 text-sm"
          />
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <Label className="flex items-center gap-2 text-sm font-normal">
            <Switch checked={onlyInject} onCheckedChange={setOnlyInject} aria-label="Só o que precisa injetar" />
            Só a injetar
          </Label>
          <Label className="flex items-center gap-2 text-sm font-normal" title="Simulação: não grava">
            Quebra %
            <Input
              inputMode="decimal"
              value={breakageRaw}
              onChange={(e) => setBreakageRaw(e.target.value)}
              placeholder="0"
              aria-label="Quebra em porcentagem (simulação)"
              className="h-8 w-16 text-right font-mono"
            />
          </Label>
          <Button size="sm" variant="outline" disabled={pdfBusy || orders.length === 0} onClick={() => void pdf(orders)}>
            <FilePdf className="mr-1 h-4 w-4" aria-hidden="true" />PDF dos pedidos
          </Button>
          <Button size="sm" variant="outline" disabled={pdfBusy || orders.length === 0} onClick={() => void pdf(orders, true)}>
            <FilePdf className="mr-1 h-4 w-4" aria-hidden="true" />Por injetor
          </Button>
        </div>
      </div>

      {breakage != null && (
        <p className="text-xs text-muted-foreground">
          Quebra é simulação na tela — não fica salva.
        </p>
      )}

      {visao === 'minimo' ? (
        <SoleSafetyMinSection
          monthly={monthlyRaw}
          coverage={coverageRaw}
          onMonthly={setMonthlyRaw}
          onCoverage={setCoverageRaw}
          labels={labels}
        />
      ) : visao === 'solado' ? (
        soles.length === 0 ? (
          <EmptyState size="sm" icon={CheckCircle} title="Nada a injetar" description="O estoque e as OCs abertas cobrem os pedidos e o estoque mínimo." />
        ) : (
          <div className="space-y-3">
            {soles.map((g) => <SoleBlock key={g.id} sole={g.sole} safety={g.safety} showBreakage={showBreakage} />)}
          </div>
        )
      ) : orders.length === 0 ? (
        <EmptyState size="sm" icon={CheckCircle} title="Nenhum pedido com solado a cobrir" />
      ) : (
        <div className="space-y-3">
          {orders.map((o, i) => (
            <OrderBlock
              key={o.key}
              order={o}
              position={i + 1}
              showBreakage={showBreakage}
              onPdf={(x) => void pdf([x])}
              onReceive={(order, sole) => setReceipt({ order, sole })}
            />
          ))}
        </div>
      )}

      {receipt && (
        <SoleReceiptDialog
          open
          onOpenChange={(v) => { if (!v) setReceipt(null); }}
          order={receipt.order}
          sole={receipt.sole}
        />
      )}
    </div>
  );
}
