import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  CircleNotch as Loader2,
  Warning as AlertTriangle,
  CheckCircle,
  Factory,
  ArrowSquareOut,
} from '@phosphor-icons/react';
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

type Visao = 'solado' | 'pedido';

const ROWS: Array<{ key: keyof InjectionTotals; label: string; tone?: 'stock' | 'oc' | 'inject' | 'muted' }> = [
  { key: 'necessario', label: 'Necessário' },
  { key: 'coberto_estoque', label: 'Coberto pelo estoque', tone: 'stock' },
  { key: 'em_oc', label: 'Já em OC', tone: 'oc' },
  { key: 'quebra', label: 'Quebra', tone: 'muted' },
  { key: 'a_injetar', label: 'A injetar', tone: 'inject' },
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
function GradeTable({ sizes, totals, showBreakage, caption }: {
  sizes: SizeCell[];
  totals: InjectionTotals;
  showBreakage: boolean;
  caption?: string;
}) {
  const rows = ROWS.filter((r) => r.key !== 'quebra' || showBreakage);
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

function SoleBlock({ sole, showBreakage }: { sole: SoleInjection; showBreakage: boolean }) {
  return (
    <Panel
      title={soleTitle(sole)}
      subtitle={`${sole.pedidos} ${sole.pedidos === 1 ? 'pedido' : 'pedidos'} · físico ${fmt(sole.sizes.reduce((a, s) => a + s.fisico, 0))} pares`}
      actions={<InjectStatus totals={sole.totals} />}
    >
      <GradeTable sizes={sole.sizes} totals={sole.totals} showBreakage={showBreakage} caption={`${sole.sole_name} por numeração`} />
    </Panel>
  );
}

function OrderBlock({ order, position, showBreakage }: { order: OrderInjection; position: number; showBreakage: boolean }) {
  const isSafety = !order.sale_order_id;
  return (
    <Panel
      eyebrow={isSafety ? 'ESTOQUE DE SEGURANÇA' : `${position}º NA FILA · FATURA ${billingLabel(order.billing_week).toUpperCase()}`}
      title={
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-mono">{order.order_number}</span>
          {order.client_name && <span className="font-normal text-muted-foreground">{order.client_name}</span>}
        </span>
      }
      subtitle={isSafety ? 'Só nas numerações de giro alto (simulação)' : order.pv_status ?? undefined}
      actions={<InjectStatus totals={order.totals} />}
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
            </div>
            <GradeTable sizes={s.sizes} totals={s.totals} showBreakage={showBreakage} caption={`${order.order_number} ${s.sole_name}`} />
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
  const [safety, setSafety] = useState(false);
  const [onlyInject, setOnlyInject] = useState(false);

  const breakage = useMemo(() => {
    const n = Number(breakageRaw.replace(',', '.'));
    return breakageRaw.trim() === '' || !Number.isFinite(n) ? null : Math.min(Math.max(n, 0), 30);
  }, [breakageRaw]);

  const { data, isLoading, error } = useQuery({
    queryKey: ['sole_injection_plan', breakage, safety],
    queryFn: () => fetchInjectionPlan({ breakagePct: breakage, applySafety: safety ? true : null }),
    staleTime: 30_000,
  });

  const rows = useMemo(() => {
    const all = data?.rows ?? [];
    if (!search.trim()) return all;
    return all.filter((r) => searchMatchesAllTerms(search, r.order_number, r.client_name, r.sole_name, r.color, r.sku));
  }, [data, search]);

  const soles = useMemo(() => groupBySole(rows).filter((s) => !onlyInject || s.totals.a_injetar > 0), [rows, onlyInject]);
  const orders = useMemo(() => groupByOrder(rows).filter((o) => !onlyInject || o.totals.a_injetar > 0), [rows, onlyInject]);
  const totals = useMemo(() => sumTotals(rows), [rows]);
  const showBreakage = (breakage ?? 0) > 0 || totals.quebra > 0;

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
          O estoque contado cobre primeiro quem fatura antes. Só o que faltar, descontado o que já está em OC, é pedido para injetar — por numeração.
          {' '}
          <Link to="/estoque?tab=ajuste&vista=planilha" className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-foreground">
            Lançar contagem no Ajuste <ArrowSquareOut className="h-3 w-3" aria-hidden="true" />
          </Link>
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        <Kpi label="Necessário" value={fmt(totals.necessario)} hint="PVs aprovados e em produção + furos" />
        <Kpi label="Coberto pelo estoque" value={fmt(totals.coberto_estoque)} hint="pela ordem de faturamento" />
        <Kpi label="Já em OC" value={fmt(totals.em_oc)} hint="não pede de novo" />
        <Kpi
          label="A injetar"
          value={fmt(totals.a_injetar)}
          hint={totals.quebra > 0 ? `inclui ${fmt(totals.quebra)} de quebra` : 'pares, somando numeração a numeração'}
          tone={totals.a_injetar > 0 ? 'alert' : 'ok'}
        />
      </div>

      <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <div role="tablist" aria-label="Visão da injeção" className="inline-flex rounded-lg border border-border/60 bg-muted/40 p-1 gap-0.5">
            {([
              { value: 'solado', label: 'Por solado' },
              { value: 'pedido', label: 'Pedido a pedido' },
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
          <Label className="flex items-center gap-2 text-sm font-normal" title="Simulação: estoque de segurança só nas numerações de giro alto (90 dias)">
            <Switch checked={safety} onCheckedChange={setSafety} aria-label="Simular estoque de segurança" />
            Segurança no giro alto
          </Label>
        </div>
      </div>

      {(breakage != null || safety) && (
        <p className="text-xs text-muted-foreground">
          Simulação na tela — quebra e segurança não ficam salvas e a OC automática continua sem elas até você decidir.
        </p>
      )}

      {visao === 'solado' ? (
        soles.length === 0 ? (
          <EmptyState size="sm" icon={CheckCircle} title="Nada a injetar" description="O estoque e as OCs abertas cobrem os pedidos aprovados." />
        ) : (
          <div className="space-y-3">
            {soles.map((s) => <SoleBlock key={s.product_id} sole={s} showBreakage={showBreakage} />)}
          </div>
        )
      ) : orders.length === 0 ? (
        <EmptyState size="sm" icon={CheckCircle} title="Nenhum pedido com solado a cobrir" />
      ) : (
        <div className="space-y-3">
          {orders.map((o, i) => (
            <OrderBlock key={o.key} order={o} position={i + 1} showBreakage={showBreakage} />
          ))}
        </div>
      )}
    </div>
  );
}
