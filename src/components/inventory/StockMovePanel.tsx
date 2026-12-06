import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { CircleNotch, Trash, Warning } from '@phosphor-icons/react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { SearchInput } from '@/components/ui/search-input';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { searchNormOrFilter } from '@/lib/searchUtils';
import { productsKeys } from '@/lib/queryKeys';
import { NOT_SOLADO_OR, STOCK_BALANCE_SELECT, type StockBalanceProduct } from '@/hooks/useStockBalanceProducts';
import {
  MOVEMENT_KIND_LABEL,
  MOVEMENT_REASONS,
  planMovement,
  type MovementKind,
} from '@/lib/stockCountImport';
import { adjustProductsStock } from '@/lib/stockCommand';
import {
  debitoGrandeResumo,
  defaultMoveKind,
  fmtQty,
  isDebitoGrande,
  productionOrderIdFromRows,
  readRecentes,
  rememberRecente,
} from '@/lib/ajusteRapido';

export type MoveKind = MovementKind;

const MAX_RESULTS = 15;

const KIND_COPY: Record<MoveKind, { label: string; qtyLabel: string; qtyHint: string }> = {
  entrada: {
    label: 'Entrada',
    qtyLabel: 'Quanto entra',
    qtyHint: 'Quantidade que soma no saldo',
  },
  saida: {
    label: 'Dar baixa',
    qtyLabel: 'Quanto sai',
    qtyHint: 'Quantidade que sai do saldo',
  },
  ajuste: {
    label: 'Acertar o saldo',
    qtyLabel: 'Saldo contado',
    qtyHint: 'O que tem na prateleira agora',
  },
};

type Line = { product: StockBalanceProduct; qtyText: string };

/**
 * Lançamento rápido: busca no servidor, últimos materiais, vários itens
 * no mesmo comando, motivo padrão, teclado numérico e confirmação se a
 * baixa for grande. Usado em Entrada avulsa, Contar um material e Ajuste.
 */
export function StockMovePanel({
  kinds = ['entrada', 'saida', 'ajuste'],
  title = 'Qual material?',
  hint = 'Digite família, cor ou SKU e escolha o tipo.',
  planilhaHref,
}: {
  kinds?: MoveKind[];
  title?: string;
  hint?: string;
  /** Atalho para a planilha antiga (só iPad/computador). */
  planilhaHref?: string;
}) {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<MoveKind>(() => defaultMoveKind(kinds));
  const [lines, setLines] = useState<Line[]>([]);
  const [reasonKey, setReasonKey] = useState(() => MOVEMENT_REASONS[defaultMoveKind(kinds)][0].key);
  const [detail, setDetail] = useState('');
  const [orderNumber, setOrderNumber] = useState('');
  const [saving, setSaving] = useState(false);
  const [askGrande, setAskGrande] = useState(false);
  const [recentIds, setRecentIds] = useState<string[]>(() => readRecentes());
  const filter = searchNormOrFilter(search);

  useEffect(() => {
    if (!kinds.includes(kind)) {
      const next = defaultMoveKind(kinds);
      setKind(next);
      setReasonKey(MOVEMENT_REASONS[next][0].key);
    }
  }, [kinds, kind]);

  const chooseKind = (k: MoveKind) => {
    setKind(k);
    setReasonKey(MOVEMENT_REASONS[k][0].key);
    setLines((prev) => prev.map((l) => ({ ...l, qtyText: '' })));
  };

  const { data: matches = [], isFetching } = useQuery({
    queryKey: [...productsKeys.all, 'busca-movimentar', filter],
    enabled: !!filter,
    queryFn: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any)
        .from('products')
        .select(STOCK_BALANCE_SELECT)
        .eq('active', true)
        .or(NOT_SOLADO_OR)
        .or(filter)
        .order('name', { ascending: true })
        .limit(MAX_RESULTS);
      if (error) throw error;
      return (data ?? []) as StockBalanceProduct[];
    },
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });

  const { data: recentProducts = [] } = useQuery({
    queryKey: [...productsKeys.all, 'ajuste-recentes', recentIds],
    enabled: !filter && recentIds.length > 0,
    queryFn: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any)
        .from('products')
        .select(STOCK_BALANCE_SELECT)
        .eq('active', true)
        .or(NOT_SOLADO_OR)
        .in('id', recentIds);
      if (error) throw error;
      const byId = new Map(((data ?? []) as StockBalanceProduct[]).map((p) => [p.id, p]));
      return recentIds.map((id) => byId.get(id)).filter((p): p is StockBalanceProduct => !!p);
    },
    staleTime: 30_000,
  });

  const reason = MOVEMENT_REASONS[kind].find((r) => r.key === reasonKey);
  const copy = KIND_COPY[kind];

  const planned = useMemo(
    () =>
      lines.map((l) => {
        const current = Number(l.product.quantity) || 0;
        const reserved = Number(l.product.reserved_stock) || 0;
        const qty = parseQty(l.qtyText);
        const plan = planMovement({
          kind,
          current,
          reserved,
          unit: l.product.unit,
          qty,
          reasonKey,
          detail,
          orderNumber,
        });
        return { line: l, current, reserved, qty, plan, grande: plan.ok && isDebitoGrande(current, plan.newQty) };
      }),
    [lines, kind, reasonKey, detail, orderNumber],
  );

  const allOk = planned.length > 0 && planned.every((p) => p.plan.ok);
  const grandes = planned.filter((p) => p.grande);

  const addProduct = (p: StockBalanceProduct) => {
    setLines((prev) => {
      if (prev.some((l) => l.product.id === p.id)) return prev;
      return [...prev, { product: p, qtyText: '' }];
    });
    setRecentIds(rememberRecente(p.id));
    setSearch('');
    requestAnimationFrame(() => {
      document.getElementById(`ajuste-qty-${p.id}`)?.focus();
    });
  };

  const setQty = (id: string, qtyText: string) => {
    setLines((prev) => prev.map((l) => (l.product.id === id ? { ...l, qtyText } : l)));
  };

  const removeLine = (id: string) => {
    setLines((prev) => prev.filter((l) => l.product.id !== id));
  };

  const submit = async () => {
    if (!allOk || saving) return;
    if (grandes.length > 0 && !askGrande) {
      setAskGrande(true);
      return;
    }
    setAskGrande(false);
    setSaving(true);
    try {
      let orderId: string | null = null;
      if (kind === 'saida' && reasonKey === 'consumo_manual' && orderNumber.trim()) {
        // FK de stock_movements.order_id é orders (OP). UUID de PV quebra o save.
        const { data: ops } = await supabase
          .from('orders')
          .select('id')
          .ilike('order_number', orderNumber.trim())
          .limit(2);
        orderId = productionOrderIdFromRows(ops);
      }
      const result = await adjustProductsStock(
        planned.map((p) => ({
          product_id: p.line.product.id,
          expected_previous_qty: p.current,
          new_qty: p.plan.newQty,
          reason: p.plan.description,
          order_id: orderId,
          enforce_reserved: p.plan.enforceReserved,
        })),
      );
      if (result.success === false) {
        const code = result.errors?.[0]?.error;
        throw new Error(
          code === 'CONCURRENCY_ERROR'
            ? 'Estoque foi alterado por outro usuário. Recarregue e tente novamente.'
            : code === 'NEGATIVE_QTY_NOT_ALLOWED'
              ? 'Quantidade negativa não permitida.'
              : code === 'RESERVADO_PARA_OP'
                ? 'A baixa deixaria o estoque abaixo do que já está reservado pra OP aberta.'
                : (code || 'Falha ao movimentar estoque'),
        );
      }
      for (const p of planned) rememberRecente(p.line.product.id);
      setRecentIds(readRecentes());
      qc.invalidateQueries({ queryKey: productsKeys.all });
      qc.invalidateQueries({ queryKey: ['stock_movements'] });
      const n = planned.length;
      toast.success(
        n === 1
          ? `${MOVEMENT_KIND_LABEL[kind]} registrada em "${labelOf(planned[0].line.product)}".`
          : `${MOVEMENT_KIND_LABEL[kind]} registrada em ${n} materiais.`,
      );
      setLines([]);
      setDetail('');
      setOrderNumber('');
    } catch (err: unknown) {
      toast.error(`Erro ao movimentar: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="space-y-3 rounded-md border border-border bg-card p-4">
        <div>
          <div className="font-semibold">{title}</div>
          <div className="text-sm text-muted-foreground">{hint}</div>
        </div>

        {kinds.length > 1 && (
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Tipo de lançamento">
            {kinds.map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kind === k}
                onClick={() => chooseKind(k)}
                className={cn(
                  'h-11 rounded-md border px-3 text-sm sm:h-9',
                  kind === k
                    ? 'border-foreground bg-foreground text-background font-medium'
                    : 'border-border text-muted-foreground hover:text-foreground',
                )}
              >
                {KIND_COPY[k].label}
              </button>
            ))}
          </div>
        )}

        <SearchInput
          className="max-w-xl"
          inputClassName="h-11 text-base sm:h-10 sm:text-sm"
          placeholder="Ex.: napa soft cappuccino"
          value={search}
          onChange={setSearch}
          debounceMs={250}
        />
        {planilhaHref && (
          <p className="hidden text-sm text-muted-foreground md:block">
            Para colar uma lista ou acertar solado por numeração, use a{' '}
            <Link to={planilhaHref} className="underline underline-offset-2 hover:text-foreground">
              planilha de contagem
            </Link>
            .
          </p>
        )}
      </div>

      {!filter && recentProducts.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-sm font-medium">Usados recentemente</h3>
          <ul className="flex flex-col gap-2">
            {recentProducts.map((p) => (
              <ProductRow key={p.id} product={p} added={lines.some((l) => l.product.id === p.id)} onAdd={addProduct} />
            ))}
          </ul>
        </section>
      )}

      {filter && isFetching && matches.length === 0 && (
        <div className="flex justify-center py-6"><CircleNotch className="h-5 w-5 animate-spin text-muted-foreground" /></div>
      )}
      {filter && !isFetching && matches.length === 0 && (
        <p className="text-sm text-muted-foreground">Nenhum material encontrado.</p>
      )}

      {filter && matches.length > 0 && (
        <ul className="divide-y divide-border rounded-md border border-border bg-card">
          {matches.map((p) => (
            <ProductRow key={p.id} product={p} added={lines.some((l) => l.product.id === p.id)} onAdd={addProduct} />
          ))}
        </ul>
      )}
      {matches.length === MAX_RESULTS && (
        <p className="text-xs text-muted-foreground">Mostrando os {MAX_RESULTS} primeiros. Digite mais para afinar.</p>
      )}

      {lines.length > 0 && (
        <section className="space-y-3 rounded-md border border-border bg-card p-4">
          <h3 className="font-semibold">Neste lançamento</h3>
          <ul className="space-y-4">
            {planned.map(({ line, current, reserved, plan, grande }) => {
              const p = line.product;
              const unit = p.unit || '';
              return (
                <li key={p.id} className="space-y-2 border-b border-border pb-4 last:border-b-0 last:pb-0">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-medium">{labelOf(p)}</div>
                      <div className="text-xs text-muted-foreground tabular-nums">
                        Saldo {fmtQty(current)} {unit}
                        {reserved > 0 && `, reservado ${fmtQty(reserved)}`}
                        {p.sku ? `. SKU ${p.sku}` : ''}
                      </div>
                    </div>
                    <Button type="button" variant="ghost" size="sm" className="shrink-0" onClick={() => removeLine(p.id)} aria-label={`Tirar ${labelOf(p)}`}>
                      <Trash className="h-4 w-4" />
                    </Button>
                  </div>
                  <div>
                    <Label htmlFor={`ajuste-qty-${p.id}`}>{copy.qtyLabel}{unit ? ` (${unit})` : ''}</Label>
                    <Input
                      id={`ajuste-qty-${p.id}`}
                      inputMode="decimal"
                      enterKeyHint="done"
                      autoComplete="off"
                      value={line.qtyText}
                      onChange={(e) => setQty(p.id, e.target.value)}
                      className="mt-1 h-12 font-mono text-lg tabular-nums sm:h-10 sm:text-base"
                      placeholder="0"
                    />
                    {plan.ok && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        Saldo fica: <span className="font-mono font-medium text-foreground">{fmtQty(current)} → {fmtQty(plan.newQty)} {unit}</span>
                        {' '}({plan.delta > 0 ? '+' : ''}{fmtQty(plan.delta)})
                      </p>
                    )}
                    {!plan.ok && line.qtyText.trim() !== '' && (
                      <p className="mt-1 text-xs text-destructive">{plan.error}</p>
                    )}
                    {grande && (
                      <p className="mt-1 flex items-start gap-1.5 text-xs text-warning">
                        <Warning className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        Isso {debitoGrandeResumo(current, plan.newQty, unit)}. Vamos pedir confirmação ao gravar.
                      </p>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>

          <div>
            <Label>Motivo</Label>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {MOVEMENT_REASONS[kind].map((r) => (
                <button
                  key={r.key}
                  type="button"
                  onClick={() => setReasonKey(r.key)}
                  className={cn(
                    'min-h-11 rounded-full border px-3 py-1.5 text-sm sm:min-h-0',
                    reasonKey === r.key
                      ? 'border-foreground bg-foreground text-background font-medium'
                      : 'border-border text-muted-foreground hover:text-foreground',
                  )}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>

          {kind === 'saida' && reasonKey === 'consumo_manual' && (
            <div>
              <Label htmlFor="ajuste-pedido">Nº do pedido / OP</Label>
              <Input
                id="ajuste-pedido"
                value={orderNumber}
                onChange={(e) => setOrderNumber(e.target.value)}
                className="mt-1 font-mono"
                placeholder="Ex.: PV-00250"
                autoComplete="off"
              />
            </div>
          )}

          <div>
            <Label htmlFor="ajuste-detalhe">
              Detalhe {reason?.needsDetail ? '(obrigatório)' : <span className="text-muted-foreground">(opcional)</span>}
            </Label>
            <Textarea
              id="ajuste-detalhe"
              value={detail}
              onChange={(e) => setDetail(e.target.value)}
              className="mt-1"
              rows={2}
              placeholder="Ex.: rasgou no corte, sobra da OP, devolução da NF…"
            />
          </div>

          <div className="sticky bottom-[calc(5rem+env(safe-area-inset-bottom))] -mx-4 -mb-4 border-t border-border bg-card/95 px-4 py-3 backdrop-blur md:static md:mx-0 md:mb-0 md:border-0 md:bg-transparent md:p-0 md:backdrop-blur-0">
            <Button
              type="button"
              className="h-12 w-full sm:h-10 sm:w-auto"
              variant={kind === 'saida' ? 'destructive' : 'default'}
              disabled={saving || !allOk}
              onClick={() => void submit()}
            >
              {saving
                ? 'Gravando…'
                : lines.length <= 1
                  ? `Confirmar ${copy.label.toLowerCase()}`
                  : `Confirmar ${copy.label.toLowerCase()} em ${lines.length} materiais`}
            </Button>
          </div>
        </section>
      )}

      <AlertDialog open={askGrande} onOpenChange={setAskGrande}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Confirmar baixa grande?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground">
                <p>Isso tira metade ou mais do saldo, ou zera o material:</p>
                <ul className="list-disc space-y-1 pl-4">
                  {grandes.map((g) => (
                    <li key={g.line.product.id}>
                      <span className="text-foreground">{labelOf(g.line.product)}</span>
                      {' — '}
                      {debitoGrandeResumo(g.current, g.plan.newQty, g.line.product.unit || '')}
                    </li>
                  ))}
                </ul>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Revisar</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(e) => {
                e.preventDefault();
                void submit();
              }}
            >
              Confirmar mesmo assim
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function labelOf(p: StockBalanceProduct): string {
  const base = (p.name || p.product_groups?.name || 'Material').trim();
  const color = (p.color || '').trim();
  if (color && !base.toLocaleLowerCase('pt-BR').includes(color.toLocaleLowerCase('pt-BR'))) {
    return `${base}, ${color}`;
  }
  return base;
}

function parseQty(text: string): number | null {
  const t = text.trim().replace(/\s/g, '').replace(',', '.');
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

function ProductRow({
  product: p,
  added,
  onAdd,
}: {
  product: StockBalanceProduct;
  added: boolean;
  onAdd: (p: StockBalanceProduct) => void;
}) {
  const qty = Number(p.quantity) || 0;
  const res = Number(p.reserved_stock) || 0;
  return (
    <li className="flex flex-wrap items-center gap-3 px-3 py-3">
      <div className="min-w-0 flex-1 basis-56">
        <div className="font-medium">{labelOf(p)}</div>
        <div className="text-xs text-muted-foreground tabular-nums">
          Saldo {fmtQty(qty)} {p.unit}
          {res > 0 && `, reservado ${fmtQty(res)}`}
          {p.sku ? `. SKU ${p.sku}` : ''}
        </div>
      </div>
      <Button
        type="button"
        size="sm"
        variant={added ? 'secondary' : 'default'}
        className="h-10 sm:h-8"
        disabled={added}
        onClick={() => onAdd(p)}
      >
        {added ? 'Já na lista' : 'Adicionar'}
      </Button>
    </li>
  );
}

export default StockMovePanel;
