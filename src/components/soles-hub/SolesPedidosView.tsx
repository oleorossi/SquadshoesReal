import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Panel } from '@/components/ui/panel';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { SearchInput } from '@/components/ui/search-input';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import {
  CircleNotch as Loader2,
  Package,
  Footprints,
  Warning as AlertTriangle,
  CheckCircle,
  CaretDown,
  CaretRight,
} from '@phosphor-icons/react';
import { cn } from '@/lib/utils';
import { useMinWidth } from '@/hooks/useMinWidth';
import { searchMatchesAllTerms } from '@/lib/searchUtils';
import { useSolesPackagingIssues, useSolesPackagingLines } from '@/hooks/useSolesPackagingByOrder';
import {
  ISSUE_LABEL,
  PACKAGING_MODE_LABEL,
  PACKAGING_STATUS_LABEL,
  boxShort,
  groupByBoxType,
  groupByOrder,
  groupBySoleType,
  groupIssues,
  isClosedOrder,
  sectorTotals,
  sortedSizes,
  type BoxTypeGroup,
  type OrderGroup,
  type PackagingPlanItem,
  type SolePackagingLine,
  type SoleTypeGroup,
} from '@/lib/solesPackagingByOrder';

/**
 * Solados e embalagem por pedido — visão única do setor (06/12/2026).
 *
 * Junta, por PV e OP, o que antes ficava em três telas: o empenho de solado
 * (Solados → Estoque), o plano de caixas (Embalagens → Conferência de Débitos)
 * e a OC do pedido (Compras). Só leitura.
 *
 * iPhone (< 768 px): só o operacional. Agrupa por tipo de solado (código,
 * ex. SL01-02) + cor, somando a grade de todas as referências, OPs e PVs
 * (t443u). Caixas ficam num bloco próprio por tipo (o físico é um só).
 * Totais e pendências de cadastro/dados ficam no iPad e no computador.
 */

const fmt = (v: number) => Math.round(v).toLocaleString('pt-BR');

function soleLabel(l: SolePackagingLine) {
  if (!l.sole_sku) return l.sole_group_name ?? 'Sem solado';
  return `${l.sole_sku}${l.sole_color ? ` · ${l.sole_color}` : ''}`;
}

function boxLabel(p: PackagingPlanItem) {
  return p.box_name ?? (p.packaging_type ? `Sem caixa (${p.packaging_type})` : 'Sem caixa');
}

function IssueChips({ issues, className }: { issues: string[]; className?: string }) {
  if (!issues.length) {
    return (
      <Badge variant="success-soft" className={cn('gap-1 text-xs', className)}>
        <CheckCircle className="h-3 w-3" aria-hidden="true" /> Pronto
      </Badge>
    );
  }
  return (
    <div className={cn('flex flex-wrap gap-1', className)}>
      {issues.map((i) => (
        <Badge
          key={i}
          variant={i === 'falta_solado' || i === 'falta_caixa' ? 'destructive-soft' : 'warning-soft'}
          className="text-xs whitespace-nowrap"
        >
          {ISSUE_LABEL[i] ?? i}
        </Badge>
      ))}
    </div>
  );
}

/** Grade a consumir por numeração; numeração sem físico suficiente fica em vermelho. */
function GradeStrip({ pending, stock, compact }: { pending: Record<string, number>; stock: Record<string, number>; compact?: boolean }) {
  const sizes = sortedSizes(pending);
  if (!sizes.length) return <span className="text-xs text-muted-foreground">—</span>;
  return (
    <div className={cn('flex flex-wrap gap-1', compact ? 'gap-0.5' : 'gap-1')}>
      {sizes.map((s) => {
        const need = pending[s] ?? 0;
        const have = stock[s] ?? 0;
        const short = need > have;
        return (
          <span
            key={s}
            title={`Nº ${s}: precisa ${fmt(need)} · físico ${fmt(have)}`}
            className={cn(
              'inline-flex flex-col items-center rounded-md border px-1.5 py-0.5 font-mono leading-tight tabular-nums',
              short ? 'border-destructive/40 bg-destructive/[0.06] text-destructive' : 'border-border bg-muted/30',
            )}
          >
            <span className="text-[10px] text-muted-foreground">{s}</span>
            <span className="text-xs font-semibold">{fmt(need)}</span>
          </span>
        );
      })}
    </div>
  );
}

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

// ── Grupo por tipo de solado + cor (t443u) ────────────────────────────────
function soleTypeLabel(g: SoleTypeGroup) {
  if (!g.sole_sku && !g.sole_group_name) return 'Sem solado';
  const name = g.sole_sku ?? g.sole_group_name;
  return `${name}${g.sole_color ? ` · ${g.sole_color}` : ''}`;
}

function SoleTypeCard({ group, defaultOpen = false }: { group: SoleTypeGroup; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <li className="rounded-lg border border-border bg-card overflow-hidden" data-sole-type={group.key}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full text-left p-3 space-y-2 hover:bg-muted/30"
        aria-expanded={open}
        aria-label={`${soleTypeLabel(group)}, ${fmt(group.pairs)} pares, ${open ? 'recolher' : 'ver'} pedidos`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground">Tipo de solado</p>
            <p className="text-sm font-semibold truncate">
              <Footprints className="mr-1 inline h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
              {soleTypeLabel(group)}
            </p>
            <p className="text-xs text-muted-foreground">
              {group.ops} {group.ops === 1 ? 'OP' : 'OPs'} · {group.orders} {group.orders === 1 ? 'PV' : 'PVs'}
            </p>
          </div>
          <span className="shrink-0 text-right">
            <span className="block text-lg font-bold font-mono tabular-nums leading-none">{fmt(group.pairs)}</span>
            <span className="text-[11px] text-muted-foreground">pares</span>
            {group.soleShort > 0
              ? <span className="block text-xs font-mono text-destructive">falta {fmt(group.soleShort)}</span>
              : <span className="block text-xs text-muted-foreground">físico {fmt(group.soleStock)}</span>}
          </span>
        </div>
        <GradeStrip pending={group.pendingGrade} stock={group.stockGrade} compact />
        {group.boxes.length > 0 && (
          <p className="text-[11px] text-muted-foreground truncate">
            Caixas deste tipo: {group.boxes.map((b) => `${b.box_name ?? 'Sem caixa'} ${fmt(b.remaining)}`).join(' · ')}
          </p>
        )}
        <IssueChips issues={group.issues.filter((i) => i === 'falta_solado' || i === 'falta_caixa' || i === 'embalagem_nao_configurada')} />
        <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
          {open ? <CaretDown className="h-3.5 w-3.5" aria-hidden="true" /> : <CaretRight className="h-3.5 w-3.5" aria-hidden="true" />}
          {open ? 'Pedidos neste solado' : 'Ver pedidos e referências'}
        </span>
      </button>
      {open && (
        <ul className="border-t border-border bg-muted/20 p-2 space-y-2">
          {group.lines.map((l) => <OpCard key={l.order_id} line={l} nested />)}
        </ul>
      )}
    </li>
  );
}

function BoxTypeCard({ group, defaultOpen = false }: { group: BoxTypeGroup; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <li className="rounded-lg border border-border bg-card overflow-hidden" data-box-type={group.key}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full text-left p-3 space-y-1.5 hover:bg-muted/30"
        aria-expanded={open}
        aria-label={`${group.box_name ?? 'Sem caixa'}, ${fmt(group.remaining)} ${group.unit ?? 'cx'}, ${open ? 'recolher' : 'ver'} pedidos`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground">Tipo de caixa</p>
            <p className="text-sm font-semibold truncate">
              <Package className="mr-1 inline h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
              {group.box_name ?? 'Sem caixa'}
            </p>
            <p className="text-xs text-muted-foreground">
              {group.ops} {group.ops === 1 ? 'OP' : 'OPs'} · {group.orders} {group.orders === 1 ? 'PV' : 'PVs'}
            </p>
          </div>
          <span className="shrink-0 text-right font-mono tabular-nums">
            <span className="block text-lg font-bold leading-none">{fmt(group.remaining)}</span>
            <span className="text-[11px] font-sans font-normal text-muted-foreground">{group.unit ?? 'caixas'}</span>
            <span className={cn('block text-xs', group.short > 0 ? 'text-destructive' : 'text-muted-foreground')}>
              físico {fmt(group.available)}{group.short > 0 ? ` · falta ${fmt(group.short)}` : ''}
            </span>
          </span>
        </div>
        <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
          {open ? <CaretDown className="h-3.5 w-3.5" aria-hidden="true" /> : <CaretRight className="h-3.5 w-3.5" aria-hidden="true" />}
          {open ? 'Pedidos nesta caixa' : 'Ver pedidos'}
        </span>
      </button>
      {open && (
        <ul className="border-t border-border divide-y divide-border/60">
          {group.lines.map((l) => {
            const items = l.packaging.filter((p) => (p.box_type_id ?? p.box_name) && (p.box_type_id === group.box_type_id || (!group.box_type_id && p.box_name === group.box_name)));
            const need = items.reduce((s, p) => s + (p.remaining ?? 0), 0);
            return (
              <li key={l.order_id} className="px-3 py-2 text-xs">
                <span className="font-medium">{l.reference_code} · {l.color}</span>
                <span className="ml-1 font-mono text-muted-foreground">{l.sale_order_number} · {l.order_number}</span>
                <span className="float-right font-mono tabular-nums">{fmt(need)} {group.unit ?? 'cx'}</span>
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}

function SoleTypeBlock({ group }: { group: SoleTypeGroup }) {
  const [open, setOpen] = useState(true);
  const tableFits = useMinWidth(1280);
  const pvGroups = groupByOrder(group.lines);
  return (
    <section className="rounded-lg border border-border overflow-hidden" data-sole-type={group.key}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 bg-muted/30 text-left hover:bg-muted/50"
        aria-expanded={open}
      >
        {open ? <CaretDown className="h-3.5 w-3.5" aria-hidden="true" /> : <CaretRight className="h-3.5 w-3.5" aria-hidden="true" />}
        <span className="font-semibold">{soleTypeLabel(group)}</span>
        <span className="text-xs text-muted-foreground">{group.ops} OPs · {group.orders} PVs</span>
        <span className="ml-auto flex items-center gap-3 text-xs font-mono tabular-nums">
          <span>{fmt(group.pairs)} pares</span>
          <span className="text-muted-foreground">físico {fmt(group.soleStock)}</span>
          <span className={group.soleShort > 0 ? 'text-destructive' : 'text-muted-foreground'}>
            falta {fmt(group.soleShort)}
            {group.soleOnOrder > 0 && <span className="text-muted-foreground"> · OC {fmt(group.soleOnOrder)}</span>}
          </span>
        </span>
      </button>
      {open && (
        <div className="p-3 space-y-3 border-t border-border">
          <div>
            <p className="text-[11px] uppercase tracking-wider text-muted-foreground mb-1">Grade somada (todas as referências)</p>
            <GradeStrip pending={group.pendingGrade} stock={group.stockGrade} />
          </div>
          {group.boxes.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Caixas deste solado: {group.boxes.map((b) => `${b.box_name ?? 'Sem caixa'} ${fmt(b.remaining)} ${b.unit ?? 'cx'}`).join(' · ')}
              <span className="text-muted-foreground"> (o físico da caixa está no bloco de caixas, para não repetir o estoque)</span>
            </p>
          )}
          {tableFits ? (
            pvGroups.map((g) => <OrderBlock key={g.sale_order_id} group={g} />)
          ) : (
            <ul className="grid gap-2 grid-cols-1 lg:grid-cols-2">
              {group.lines.map((l) => <OpCard key={l.order_id} line={l} nested />)}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

function BoxTypeBlock({ groups }: { groups: BoxTypeGroup[] }) {
  if (!groups.length) return null;
  return (
    <Panel
      title="Caixas por tipo"
      subtitle="O físico é um só por tipo de caixa, somado entre todos os solados, PVs e referências."
      flush
    >
      <ul className="divide-y divide-border">
        {groups.map((g) => <BoxTypeRow key={g.key} group={g} />)}
      </ul>
    </Panel>
  );
}

function BoxTypeRow({ group }: { group: BoxTypeGroup }) {
  const [open, setOpen] = useState(false);
  return (
    <li data-box-type={group.key}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-left hover:bg-muted/40"
        aria-expanded={open}
      >
        {open ? <CaretDown className="h-3.5 w-3.5" aria-hidden="true" /> : <CaretRight className="h-3.5 w-3.5" aria-hidden="true" />}
        <span className="font-semibold">{group.box_name ?? 'Sem caixa'}</span>
        <span className="text-xs text-muted-foreground">{group.ops} OPs · {group.orders} PVs</span>
        <span className="ml-auto flex items-center gap-3 text-xs font-mono tabular-nums">
          <span>{fmt(group.remaining)} {group.unit ?? 'cx'}</span>
          <span className="text-muted-foreground">físico {fmt(group.available)}</span>
          <span className={group.short > 0 ? 'text-destructive' : 'text-muted-foreground'}>falta {fmt(group.short)}</span>
          {group.onOrder > 0 && <span className="text-muted-foreground">OC {fmt(group.onOrder)}</span>}
        </span>
      </button>
      {open && (
        <ul className="px-8 pb-3 space-y-1">
          {group.lines.map((l) => {
            const need = l.packaging
              .filter((p) => (group.box_type_id && p.box_type_id === group.box_type_id) || (!group.box_type_id && p.box_name === group.box_name))
              .reduce((s, p) => s + (p.remaining ?? 0), 0);
            return (
              <li key={l.order_id} className="text-xs flex justify-between gap-3">
                <span><span className="font-medium">{l.reference_code} · {l.color}</span> <span className="font-mono text-muted-foreground">{l.sale_order_number} · {l.order_number}</span></span>
                <span className="font-mono tabular-nums shrink-0">{fmt(need)}</span>
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}

// ── Cartão operacional por OP (detalhe do grupo) ──────────────────────────
// ── iPhone: cartão operacional por OP ─────────────────────────────────────
function OpCard({ line, nested }: { line: SolePackagingLine; nested?: boolean }) {
  return (
    <li className={cn("rounded-lg p-3 space-y-2", nested ? "border border-border/60 bg-card" : "border border-border bg-card")} data-op-card>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold truncate">
            {line.reference_code} <span className="font-normal text-muted-foreground">· {line.color}</span>
          </p>
          <p className="text-xs text-muted-foreground font-mono truncate">
            {line.sale_order_number} · {line.order_number}
          </p>
        </div>
        <span className="shrink-0 text-right">
          <span className="block text-lg font-bold font-mono tabular-nums leading-none">{fmt(line.pairs)}</span>
          <span className="text-[11px] text-muted-foreground">pares</span>
        </span>
      </div>
      <div className="space-y-1">
        <p className="flex items-center gap-1.5 text-xs font-medium">
          <Footprints className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
          Solado {soleLabel(line)}
          {line.sole_short_pairs > 0 && (
            <span className="ml-auto text-destructive font-mono">falta {fmt(line.sole_short_pairs)}</span>
          )}
        </p>
        <GradeStrip pending={line.sole_pending_grade} stock={line.sole_stock_grade} compact />
      </div>
      {line.packaging.map((p, i) => (
        <p key={`${p.box_type_id ?? i}`} className="flex items-center gap-1.5 text-xs">
          <Package className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
          <span className="font-medium truncate">{boxLabel(p)}</span>
          <span className="font-mono tabular-nums">{fmt(p.remaining ?? 0)} {p.unit ?? 'cx'}</span>
          <span className={cn('ml-auto font-mono', boxShort(p) > 0 ? 'text-destructive' : 'text-muted-foreground')}>
            físico {fmt(p.available ?? 0)}
          </span>
        </p>
      ))}
      <IssueChips issues={line.issues.filter((i) => i === 'falta_solado' || i === 'falta_caixa' || i === 'embalagem_nao_configurada')} />
    </li>
  );
}

// ── iPad / computador: bloco por PV ───────────────────────────────────────
function OrderBlock({ group }: { group: OrderGroup }) {
  const [open, setOpen] = useState(true);
  // iPad (retrato e paisagem): a tabela não cabe ao lado do menu; usa os cartões da OP.
  const tableFits = useMinWidth(1280);
  const lines = group.lines;
  if (!lines.length) return null;
  return (
    <section className="rounded-lg border border-border overflow-hidden" data-pv-block>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 bg-muted/30 text-left hover:bg-muted/50"
        aria-expanded={open}
      >
        {open ? <CaretDown className="h-3.5 w-3.5" aria-hidden="true" /> : <CaretRight className="h-3.5 w-3.5" aria-hidden="true" />}
        <span className="font-mono font-semibold">{group.sale_order_number}</span>
        <span className="text-sm truncate max-w-[220px]">{group.client_name}</span>
        <Badge variant="secondary" className="text-xs">{group.sale_order_status}</Badge>
        {group.billing_week && <span className="text-xs text-muted-foreground font-mono">fat. {group.billing_week}</span>}
        <span className="text-xs text-muted-foreground">
          {PACKAGING_MODE_LABEL[group.packaging_mode ?? ''] ?? group.packaging_mode ?? 'modo ?'}
        </span>
        <span className="ml-auto flex items-center gap-3 text-xs font-mono tabular-nums">
          <span>{fmt(group.pairs)} pares</span>
          <span className={group.soleShort > 0 ? 'text-destructive' : 'text-muted-foreground'}>
            solado falta {fmt(group.soleShort)}
            {group.soleOnOrder > 0 && <span className="text-muted-foreground"> · OC {fmt(group.soleOnOrder)}</span>}
          </span>
          <span className={group.boxesShort > 0 ? 'text-destructive' : 'text-muted-foreground'}>
            caixas falta {fmt(group.boxesShort)}
            <span className="text-muted-foreground"> · OC {fmt(group.boxesOnOrder)}</span>
          </span>
        </span>
      </button>
      {open && !tableFits && (
        <ul className="grid gap-2 p-2 grid-cols-1 lg:grid-cols-2">
          {lines.map((l) => <OpCard key={l.order_id} line={l} />)}
        </ul>
      )}
      {open && tableFits && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-[11px] uppercase tracking-wider text-muted-foreground border-b border-border">
                <th className="text-left font-medium px-3 py-1.5">OP</th>
                <th className="text-left font-medium px-3 py-1.5">Ficha · cor</th>
                <th className="text-right font-medium px-3 py-1.5">Pares</th>
                <th className="text-left font-medium px-3 py-1.5">Solado a consumir (por nº)</th>
                <th className="hidden lg:table-cell text-right font-medium px-3 py-1.5" title="Pares que já tiveram baixa na Solagem">Baixado</th>
                <th className="text-left font-medium px-3 py-1.5">Caixa</th>
                <th className="text-right font-medium px-3 py-1.5" title="Necessário ainda sem baixa / físico">Falta / físico</th>
                <th className="hidden lg:table-cell text-left font-medium px-3 py-1.5">Situação</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.order_id} className={cn('border-b border-border/60 align-top', isClosedOrder(l.order_status) && 'opacity-60')}>
                  <td className="px-3 py-2 font-mono text-xs whitespace-nowrap">
                    {l.order_number}
                    <span className="block text-muted-foreground">{l.order_status}</span>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <span className="font-medium">{l.reference_code}</span>
                    <span className="block text-xs text-muted-foreground">{l.color}</span>
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{fmt(l.pairs)}</td>
                  <td className="px-3 py-2 min-w-[240px] lg:min-w-[340px]">
                    <p className="text-xs mb-1">
                      <span className="font-medium">{soleLabel(l)}</span>
                      <span className="text-muted-foreground"> · físico {fmt(l.sole_stock_pairs)}</span>
                      {l.sole_short_pairs > 0 && <span className="text-destructive"> · falta {fmt(l.sole_short_pairs)}</span>}
                    </p>
                    <GradeStrip pending={l.sole_pending_grade} stock={l.sole_stock_grade} />
                  </td>
                  <td className="hidden lg:table-cell px-3 py-2 text-right font-mono tabular-nums text-xs">
                    {fmt(l.sole_debited_pairs)}
                    {l.solagem_processed > 0 && (
                      <span className="block text-muted-foreground" title="Pares apontados na Solagem">Solagem {fmt(l.solagem_processed)}</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-xs">
                    {l.packaging.map((p, i) => (
                      <p key={`${p.box_type_id ?? i}`} className="whitespace-nowrap">
                        <span className="font-medium">{boxLabel(p)}</span>
                        <span className="text-muted-foreground"> · {PACKAGING_STATUS_LABEL[p.status ?? ''] ?? p.status}</span>
                      </p>
                    ))}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums text-xs">
                    {l.packaging.map((p, i) => (
                      <p key={`${p.box_type_id ?? i}`} className={boxShort(p) > 0 ? 'text-destructive' : undefined}>
                        {fmt(p.remaining ?? 0)} / {fmt(p.available ?? 0)}
                      </p>
                    ))}
                  </td>
                  <td className="hidden lg:table-cell px-3 py-2"><IssueChips issues={l.issues} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function IssuesPanel() {
  const { data, isLoading } = useSolesPackagingIssues(true);
  const groups = useMemo(() => groupIssues(data?.rows ?? []), [data]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  if (isLoading) return <Skeleton className="h-24 w-full" />;
  if (data?.missing) return null;
  if (!groups.length) {
    return (
      <Panel title="Pendências do setor" bodyClassName="py-3">
        <p className="text-sm text-muted-foreground">Nenhuma pendência de solado ou embalagem.</p>
      </Panel>
    );
  }
  const high = groups.filter((g) => g.severity === 'alta').reduce((s, g) => s + g.items.length, 0);
  // Urgentes sempre à vista; o resto (cadastro) abre sob demanda para não
  // empurrar a lista de pedidos para baixo da dobra.
  const urgent = groups.filter((g) => g.severity === 'alta');
  const visible = showAll || urgent.length === 0 ? groups : urgent;
  const hidden = groups.length - visible.length;
  return (
    <Panel
      title={<span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 text-destructive" aria-hidden="true" /> Pendências do setor</span>}
      subtitle="Dados que travam a separação, a baixa ou a compra. Nada é corrigido sozinho."
      actions={high > 0 ? <Badge variant="destructive-soft">{high} urgentes</Badge> : undefined}
      flush
    >
      <ul className="divide-y divide-border">
        {visible.map((g) => {
          const isOpen = expanded === g.code;
          return (
            <li key={g.code} data-issue={g.code}>
              <button
                type="button"
                onClick={() => setExpanded(isOpen ? null : g.code)}
                className="w-full flex items-start gap-3 px-3 py-2 text-left hover:bg-muted/40"
                aria-expanded={isOpen}
              >
                <span
                  className={cn(
                    'mt-1.5 h-2 w-2 rounded-full shrink-0',
                    g.severity === 'alta' ? 'bg-destructive' : g.severity === 'media' ? 'bg-[hsl(var(--warning))]' : 'bg-muted-foreground/50',
                  )}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">
                    {g.title}
                    <span className="ml-2 text-xs font-mono text-muted-foreground">
                      {g.items.length} {g.items.length === 1 ? 'caso' : 'casos'}
                      {g.quantity > 0 && ` · ${fmt(g.quantity)}`}
                    </span>
                  </span>
                  <span className="block text-xs text-muted-foreground truncate">
                    {g.items.slice(0, 3).map((i) => i.subject).join(' · ')}
                    {g.items.length > 3 && ` · +${g.items.length - 3}`}
                  </span>
                </span>
                {isOpen ? <CaretDown className="h-3.5 w-3.5 mt-1" aria-hidden="true" /> : <CaretRight className="h-3.5 w-3.5 mt-1" aria-hidden="true" />}
              </button>
              {isOpen && (
                <div className="px-8 pb-3 space-y-1.5">
                  {g.action && <p className="text-xs"><span className="font-semibold">O que fazer:</span> {g.action}</p>}
                  <ul className="space-y-1">
                    {g.items.map((i, idx) => (
                      <li key={`${i.subject}-${idx}`} className="text-xs">
                        <span className="font-mono font-medium">{i.subject}</span>
                        {i.detail && <span className="text-muted-foreground"> — {i.detail}</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {(hidden > 0 || showAll) && (
        <div className="px-3 py-2 border-t border-border">
          <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setShowAll((v) => !v)}>
            {showAll ? 'Mostrar só as urgentes' : `Mostrar outras ${hidden} pendências de cadastro e baixa`}
          </Button>
        </div>
      )}
    </Panel>
  );
}

export default function SolesPedidosView() {
  const wide = useMinWidth(768);
  const { data, isLoading, error } = useSolesPackagingLines();
  const [search, setSearch] = useState('');
  const [onlyShort, setOnlyShort] = useState(false);
  const [showClosed, setShowClosed] = useState(false);

  const lines = useMemo(() => data?.rows ?? [], [data]);
  const filtered = useMemo(() => {
    let out = lines;
    if (search.trim()) {
      out = out.filter((l) => searchMatchesAllTerms(
        search, l.sale_order_number, l.order_number, l.reference_code, l.color, l.client_name, l.sole_sku, l.sole_color,
      ));
    }
    if (onlyShort) out = out.filter((l) => l.issues.includes('falta_solado') || l.issues.includes('falta_caixa'));
    // OP encerrada só entra quando pedida: senão os totais do PV misturam o que
    // já saiu da fábrica com o que ainda falta separar.
    if (!showClosed || !wide) out = out.filter((l) => !isClosedOrder(l.order_status));
    return out;
  }, [lines, search, onlyShort, showClosed, wide]);
  const soleGroups = useMemo(() => groupBySoleType(filtered), [filtered]);
  const boxGroups = useMemo(() => groupByBoxType(filtered), [filtered]);
  const totals = useMemo(() => sectorTotals(lines), [lines]);
  const openLines = filtered;

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (error) {
    return <EmptyState icon={AlertTriangle} title="Não foi possível carregar os pedidos" description={(error as Error).message} />;
  }
  if (data?.missing) {
    return (
      <EmptyState
        icon={Package}
        title="Visão por pedido aguardando atualização do banco"
        description="A migration 20270104050000 (solados e embalagem por pedido) ainda não foi aplicada."
      />
    );
  }

  const toolbar = (
    <div className="flex flex-col gap-2 md:flex-row md:items-center">
      <SearchInput
        value={search}
        onChange={setSearch}
        placeholder="PV, OP, ficha, cor, solado…"
        resultCount={wide ? filtered.length : openLines.length}
        totalCount={lines.length}
        className="md:max-w-sm"
        inputClassName="h-9 text-sm"
      />
      <div className="flex items-center gap-4">
        <Label className="flex items-center gap-2 text-sm font-normal">
          <Switch checked={onlyShort} onCheckedChange={setOnlyShort} aria-label="Só com falta" />
          Só com falta
        </Label>
        {wide && (
          <Label className="flex items-center gap-2 text-sm font-normal">
            <Switch checked={showClosed} onCheckedChange={setShowClosed} aria-label="Mostrar OPs encerradas" />
            OPs encerradas
          </Label>
        )}
      </div>
    </div>
  );

  // ── iPhone: só o operacional ──
  if (!wide) {
    return (
      <div className="space-y-3" data-view="pedidos-iphone">
        <div>
          <h2 className="text-base font-semibold">Separar solado e caixa</h2>
          <p className="text-xs text-muted-foreground">
            {fmt(openLines.length)} OPs abertas · somadas por tipo de solado e cor, independente da referência
          </p>
        </div>
        {toolbar}
        {openLines.length === 0 ? (
          <EmptyState size="sm" icon={CheckCircle} title="Nada para separar" />
        ) : (
          <div className="space-y-3">
            {boxGroups.length > 0 && (
              <div className="space-y-1.5">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Caixas</h3>
                <ul className="space-y-2">
                  {boxGroups.map((g) => <BoxTypeCard key={g.key} group={g} />)}
                </ul>
              </div>
            )}
            <div className="space-y-1.5">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Solados</h3>
              <ul className="space-y-2">
                {soleGroups.map((g) => <SoleTypeCard key={g.key} group={g} />)}
              </ul>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ── iPad / computador ──
  return (
    <div className="space-y-4" data-view="pedidos">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        <Kpi label="Pares em produção" value={fmt(totals.pairs)} hint={`${totals.orders} PVs · ${totals.ops} OPs abertas`} />
        <Kpi
          label="Solado a dar entrada"
          value={fmt(totals.soleShort)}
          hint={`de ${fmt(totals.solePending)} a consumir · em OC dos PVs ${fmt(totals.soleOnOrder)}`}
          tone={totals.soleShort > 0 ? 'alert' : 'ok'}
        />
        <Kpi
          label="Caixas necessárias"
          value={fmt(totals.boxesRemaining)}
          hint={`físico ${fmt(totals.boxesAvailable)} · sem baixa ainda`}
        />
        <Kpi
          label="Caixas faltando"
          value={fmt(totals.boxesShort)}
          hint={`em OC ${fmt(totals.boxesOnOrder)} · a OC automática não compra caixa`}
          tone={totals.boxesShort > 0 ? 'alert' : 'ok'}
        />
      </div>

      <IssuesPanel />

      <BoxTypeBlock groups={boxGroups} />

      <Panel
        title="Por tipo de solado"
        subtitle="Mesmo código e cor (ex. SL01-02 · Caramelo) somam a grade de todas as referências, OPs e PVs. Abra o grupo para ver cada pedido."
        actions={
          <div className="flex items-center gap-2">
            <Button asChild variant="outline" size="sm"><Link to="/embalagens?tab=soles">Caixas por solado</Link></Button>
            <Button asChild variant="outline" size="sm"><Link to="/purchase-orders/per-pv">Ordens de compra</Link></Button>
          </div>
        }
      >
        <div className="space-y-3">
          {toolbar}
          {soleGroups.length === 0 ? (
            <EmptyState size="sm" icon={CheckCircle} title="Nenhum pedido com esse filtro" />
          ) : (
            soleGroups.map((g) => <SoleTypeBlock key={g.key} group={g} />)
          )}
        </div>
      </Panel>
    </div>
  );
}
