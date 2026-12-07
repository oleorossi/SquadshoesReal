/**
 * Ateliê → aba Tiras (produção interna): agrupa por família+cor e subtotaliza
 * a napa por cor (o material base é o mesmo, independentemente da espessura).
 * specs/tira-material-de-estoque.md R16–R18.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { StrapContextFilters } from '@/components/artisanal-straps/StrapContextFilters';
import { StrapMeterBreakdownView } from '@/components/artisanal-straps/StrapOperateChrome';
import { useStrapOperateFilter } from '@/hooks/useStrapOperateFilter';
import { useStrapOrderMeta } from '@/hooks/useStrapOrderMeta';
import {
  scopeShortageRows,
  strapContextView,
  strapMeterSlices,
  type StrapOrderMeta,
} from '@/lib/strapContextFilter';
import { strapScopeLabel, strapScopeParts } from '@/lib/strapOperateView';
import {
  CircleNotch as Loader2,
  Factory,
  Package,
  Scissors,
} from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { EmptyState } from '@/components/ui/empty-state';
import { Panel } from '@/components/ui/panel';
import {
  useAtelierSetStrapYield,
  useAtelierStrapJobs,
  useAtelierStrapShortages,
  useGenerateAtelierStrapService,
  useRegisterAtelierInternalStrapProduced,
  useRegisterAtelierStrapProduced,
  useRegisterAtelierStrapReceived,
  type AtelierStrapJob,
  type AtelierStrapShortage,
} from '@/hooks/useAtelierStraps';
import {
  emEstoqueAProduzirLabel,
  groupInternalShortagesByColor,
  napaNeededForStrap,
} from '@/lib/atelierInternalStrapGroups';

function fmt(n: number | null | undefined, digits = 2) {
  if (n == null || !Number.isFinite(n)) return '—';
  return new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  }).format(n);
}

function napaNeeded(strapM: number, yieldM: number | null | undefined) {
  return napaNeededForStrap(strapM, yieldM);
}

function motorOsNumbers(row: AtelierStrapShortage): string[] {
  const seen = new Set<string>();
  const numbers: string[] = [];
  for (const detail of row.details ?? []) {
    const number = detail.service_order_number?.trim();
    if (!number || seen.has(number)) continue;
    seen.add(number);
    numbers.push(number);
  }
  return numbers;
}

function ShortageCard({ row }: { row: AtelierStrapShortage }) {
  const generate = useGenerateAtelierStrapService();
  const produceInternal = useRegisterAtelierInternalStrapProduced();
  const produceLegacy = useRegisterAtelierStrapProduced();
  const setYield = useAtelierSetStrapYield();

  const [yieldDraft, setYieldDraft] = useState(
    row.yield_m_per_m != null ? String(row.yield_m_per_m) : '',
  );
  const [strapM, setStrapM] = useState(String(row.to_produce_m || row.shortage_m || ''));
  const [napaMDraft, setNapaMDraft] = useState('');

  const strapNum = Number(String(strapM).replace(',', '.')) || 0;
  const yieldNum = row.yield_m_per_m;
  const suggestedNapa = napaNeeded(strapNum, yieldNum);
  const missingYield = !(yieldNum && yieldNum > 0);
  const inStockM = row.in_stock_m ?? 0;
  const canReserve = inStockM > 0;
  const canProduceOrBuy = row.to_produce_m > 0 && !missingYield;
  const busy = generate.isPending || produceInternal.isPending || produceLegacy.isPending || setYield.isPending;
  const osNumbers = row.origin === 'prestador' ? motorOsNumbers(row) : [];

  const saveYield = () => {
    if (!row.napa_group_id) return;
    const v = Number(String(yieldDraft).replace(',', '.'));
    if (!(v > 0)) return;
    setYield.mutate({
      strapGroupId: row.group_id,
      napaGroupId: row.napa_group_id,
      yieldMPerM: v,
    });
  };

  return (
    <div className="space-y-2 border border-border/60 bg-card p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">
            {row.order_number}
            {row.client_name ? (
              <span className="ml-1.5 font-normal text-muted-foreground">· {row.client_name}</span>
            ) : null}
          </p>
          <p className="truncate text-xs text-foreground">{row.group_name || row.product_name}</p>
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
            {row.origin === 'prestador' ? 'Prestador' : row.origin === 'fabrica' ? 'Fábrica' : row.origin}
            {row.color ? ` · ${row.color}` : ''}
            {row.finished_sku ? ` · ${row.finished_sku}` : ''}
          </p>
          {(row.details ?? []).length > 0 && (
            <ul className="mt-1 space-y-0.5 text-[11px] text-muted-foreground">
              {row.details!.map((d) => (
                <li key={d.demand_id}>
                  {d.order_number}{d.ficha ? ` · ${d.ficha}` : ''} — {fmt(d.shortage_m)} m
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="text-right font-mono text-xs tabular-nums">
          <div>Falta <strong>{fmt(row.shortage_m)}</strong> m</div>
          {row.in_progress_m > 0 && (
            <div className="text-muted-foreground">Em curso {fmt(row.in_progress_m)} m</div>
          )}
          <div className="text-muted-foreground">
            {emEstoqueAProduzirLabel(inStockM, row.to_produce_m)}
          </div>
        </div>
      </div>

      {missingYield ? (
        <div className="flex flex-wrap items-end gap-2 border border-amber-500/30 bg-amber-500/10 p-2">
          <p className="w-full text-[11px] text-amber-800 dark:text-amber-300">
            Informe o rendimento (m de tira por m de napa) para{' '}
            <strong>{row.napa_group_name || 'a napa'}</strong>. Grava no grupo da tira.
          </p>
          <Input
            className="h-8 w-24 font-mono text-xs"
            inputMode="decimal"
            value={yieldDraft}
            onChange={(e) => setYieldDraft(e.target.value)}
            placeholder="70"
            disabled={!row.napa_group_id || busy}
          />
          <span className="text-[10px] text-muted-foreground">m/m</span>
          <Button
            type="button"
            size="sm"
            className="h-8"
            disabled={!row.napa_group_id || busy}
            onClick={saveYield}
          >
            Salvar rendimento
          </Button>
        </div>
      ) : (
        <p className="text-[11px] text-muted-foreground">
          Rend. {fmt(yieldNum, 0)} m/m
          {suggestedNapa != null && (
            <> · napa ≈ <strong className="text-foreground">{fmt(suggestedNapa)} m</strong>
              {row.napa_product_name ? ` de ${row.napa_product_name}` : ''}
            </>
          )}
          {row.napa_supplier_name ? ` · forn. ${row.napa_supplier_name}` : ''}
        </p>
      )}

      {row.origin === 'prestador' && (osNumbers.length > 0 || canReserve) && (
        <div className="flex flex-wrap items-center gap-2">
          {osNumbers.map((number) => (
            <Button key={number} asChild type="button" size="sm" variant="outline" className="h-8">
              <Link to={`/terceirizados?tab=orders&q=${encodeURIComponent(number)}`}>
                OS automática: {number}
              </Link>
            </Button>
          ))}
          {canReserve && (
            <Button
              type="button"
              size="sm"
              className="h-8"
              disabled={busy}
              onClick={() => generate.mutate({
                saleOrderId: row.sale_order_id,
                productId: row.product_id,
                strapM: 0,
                napaProductId: row.napa_product_id,
                contractorId: row.default_contractor_id,
                laborCostPerM: row.labor_cost_per_m,
              })}
            >
              {generate.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              Reservar estoque
            </Button>
          )}
        </div>
      )}

      {row.origin !== 'prestador' && (row.to_produce_m > 0 || inStockM > 0) && (
        <div className="flex flex-wrap items-end gap-2">
          {row.to_produce_m > 0 && (
          <div>
            <label className="text-[10px] uppercase text-muted-foreground">Metros de tira</label>
            <Input
              className="mt-0.5 h-8 w-28 font-mono text-xs"
              inputMode="decimal"
              value={strapM}
              onChange={(e) => setStrapM(e.target.value)}
              disabled={busy}
            />
          </div>
          )}

          {row.origin === 'fabrica' && row.to_produce_m > 0 && (
            <div>
              <label className="text-[10px] uppercase text-muted-foreground">
                Napa usada (m)
              </label>
              <Input
                className="mt-0.5 h-8 w-28 font-mono text-xs"
                inputMode="decimal"
                value={napaMDraft || (suggestedNapa != null ? String(suggestedNapa) : '')}
                onChange={(e) => setNapaMDraft(e.target.value)}
                disabled={busy}
              />
            </div>
          )}

          <Button
              type="button"
              size="sm"
              className="h-8"
              disabled={
                busy
                || (row.to_produce_m > 0 && (
                  !canProduceOrBuy
                  || !row.napa_product_id
                  || !(Number(String(napaMDraft || suggestedNapa).replace(',', '.')) > 0)
                ))
                || (row.to_produce_m <= 0 && !canReserve)
              }
              onClick={() => {
                const reserveOnly = row.to_produce_m <= 0;
                const napaM = reserveOnly
                  ? 0
                  : Number(String(napaMDraft || suggestedNapa).replace(',', '.'));
                if (!reserveOnly && (!row.napa_product_id || !(napaM > 0))) return;
                if (row.color_id && row.group_id) {
                  produceInternal.mutate({
                    groupId: row.group_id,
                    colorId: row.color_id,
                    strapM: reserveOnly ? 0 : strapNum,
                    napaProductId: row.napa_product_id,
                    napaM,
                    demandIds: row.demand_ids ?? [],
                  });
                } else {
                  produceLegacy.mutate({
                    saleOrderId: row.sale_order_id,
                    productId: row.product_id,
                    strapM: reserveOnly ? 0 : strapNum,
                    napaProductId: row.napa_product_id,
                    napaM,
                  });
                }
              }}
            >
              {produceInternal.isPending || produceLegacy.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Factory className="h-3.5 w-3.5" />}
              {row.to_produce_m > 0 ? 'Produzido' : 'Reservar estoque'}
            </Button>
        </div>
      )}
    </div>
  );
}

function JobReceiveRow({ job }: { job: AtelierStrapJob }) {
  const receive = useRegisterAtelierStrapReceived();
  const [received, setReceived] = useState(String(job.pending_m || ''));
  const busy = receive.isPending;
  const receivedNum = Number(String(received).replace(',', '.')) || 0;

  return (
    <div className="flex flex-wrap items-center gap-2 border border-border/60 bg-card px-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium">
          {job.order_number || 'PV'} · {job.product_name}
        </p>
        <p className="text-[10px] text-muted-foreground">
          Encomendado {fmt(job.strap_m)} m · recebido {fmt(job.received_m)} m · pendente{' '}
          {fmt(job.pending_m)} m
          {job.contractor_name ? ` · ${job.contractor_name}` : ''}
          {job.purchase_order_number ? (
            <> · OC {job.purchase_order_number} ({job.purchase_order_status})</>
          ) : null}
        </p>
      </div>
      <Input
        className="h-8 w-24 font-mono text-xs"
        inputMode="decimal"
        value={received}
        onChange={(e) => setReceived(e.target.value)}
        disabled={busy}
        aria-label="Metros recebidos"
      />
      <Button
        type="button"
        size="sm"
        className="h-8"
        disabled={busy || !(receivedNum > 0)}
        onClick={() => receive.mutate({
          jobId: job.id,
          receivedM: receivedNum,
          close: receivedNum >= job.pending_m - 1e-6,
        })}
      >
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Package className="h-3.5 w-3.5" />}
        Recebido
      </Button>
    </div>
  );
}

export function AtelierStrapsView() {
  const shortagesQ = useAtelierStrapShortages(true);
  const jobsQ = useAtelierStrapJobs(false, true);
  const urlFilter = useStrapOperateFilter();
  const shortages = useMemo(() => shortagesQ.data ?? [], [shortagesQ.data]);
  const jobs = jobsQ.data ?? [];
  const orderIds = useMemo(() => {
    const ids = new Set<string>();
    for (const row of shortages) {
      if (row.sale_order_id) ids.add(row.sale_order_id);
      for (const detail of row.details ?? []) {
        if (detail.sale_order_id) ids.add(detail.sale_order_id);
      }
    }
    return [...ids];
  }, [shortages]);
  const metaQ = useStrapOrderMeta(orderIds);
  const metaByOrder = useMemo(() => {
    const map = new Map<string, StrapOrderMeta>();
    for (const row of metaQ.data?.byId.values() ?? []) {
      map.set(row.orderNumber, {
        clientName: row.clientName,
        billingWeek: row.billingWeek,
        status: row.status,
      });
    }
    return map;
  }, [metaQ.data]);
  const contextRows = useMemo(() => shortages.flatMap((row) => {
    const parts = row.details?.length
      ? row.details
      : [{
        order_number: row.order_number,
        client_name: row.client_name,
        shortage_m: row.shortage_m,
        needed_m: row.needed_m,
      }];
    return parts.map((part) => {
      const meta = metaByOrder.get(part.order_number);
      return {
        orderNumber: part.order_number,
        clientName: (meta?.clientName || part.client_name || '').trim(),
        billingWeek: meta?.billingWeek || '',
        orderStatus: meta?.status ?? null,
        label: row.group_name || row.product_name,
        meters: part.shortage_m,
      };
    });
  }), [shortages, metaByOrder]);
  const context = useMemo(() => strapContextView(contextRows, {
    order: urlFilter.filter.order,
    client: urlFilter.filter.client,
    billingWeek: urlFilter.filter.billingWeek,
  }, (row) => row), [contextRows, urlFilter.filter.order, urlFilter.filter.client, urlFilter.filter.billingWeek]);
  const scoped = useMemo(
    () => scopeShortageRows(shortages, context.active, metaByOrder),
    [shortages, context.active, metaByOrder],
  );
  const colorGroups = useMemo(() => groupInternalShortagesByColor(scoped), [scoped]);
  const breakdown = useMemo(
    () => strapMeterSlices(context.rows.map((row) => ({ label: row.label, meters: row.meters }))),
    [context.rows],
  );
  const filterActive = Boolean(context.active.order || context.active.client || context.active.billingWeek);

  const openJobs = jobs.filter((j) => j.origin === 'prestador');

  if (shortagesQ.isLoading || jobsQ.isLoading) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        Carregando faltas de tira…
      </div>
    );
  }

  if (shortagesQ.isError || jobsQ.isError) {
    return (
      <p className="text-sm text-destructive">
        Não foi possível carregar as tiras do Ateliê. Recarregue a página.
      </p>
    );
  }

  const empty = scoped.length === 0 && openJobs.length === 0 && !filterActive;

  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-border bg-card p-3 sm:flex sm:items-center sm:justify-between sm:gap-3">
        <p className="text-sm text-foreground">
          Ver todas as tiras artesanais que os pedidos ativos precisam, com estoque, OS na rua e o que falta.
        </p>
        <Button asChild size="sm" variant="outline" className="mt-2 min-h-11 sm:mt-0">
          <Link to="/tiras-artesanais/necessidade">Necessidade de tiras artesanais</Link>
        </Button>
      </div>

      <StrapContextFilters
        orders={context.orders}
        clients={context.clients}
        weeks={context.weeks}
        value={context.active}
        onChange={(next) => urlFilter.setFilter({ ...urlFilter.filter, ...next })}
      />
      {(scoped.length > 0 || filterActive) && (
        <StrapMeterBreakdownView
          scopeLabel={strapScopeLabel(context.active)}
          scopeParts={strapScopeParts(context.active)}
          breakdown={breakdown}
        />
      )}

      <p className="text-sm text-muted-foreground">
        Produção interna de tiras dos PVs aprovados, agrupada por família e cor. O material
        base (napa) é o mesmo para todos os tipos da mesma cor — a tela mostra a quantidade
        de cada tipo e o <strong>subtotal de napa por cor</strong>. Overlock:{' '}
        <strong>Produzido</strong> consome a napa resolvida, dá entrada no SKU canônico e
        atende as demandas, sem gerar OC. Prestador: a napa é comprada automaticamente
        (OC «Pedido de tiras») e a OS de mão de obra nasce no motor. O card abre essa OS.
        Ao voltar, <strong>Recebido</strong> entra a tira.
      </p>

      {empty ? (
        <EmptyState
          icon={Scissors}
          title="Nenhuma falta de tira"
          description="Quando um PV com tira de Fábrica ou Prestador for aprovado e faltar estoque, a falta aparece aqui."
        />
      ) : (
        <>
          {openJobs.length > 0 && (
            <Panel className="space-y-2 p-3">
              <h3 className="text-sm font-semibold">Prestador — receber tira</h3>
              <div className="space-y-1.5">
                {openJobs.map((job) => (
                  <JobReceiveRow key={job.id} job={job} />
                ))}
              </div>
            </Panel>
          )}

          {filterActive && colorGroups.length === 0 && (
            <p className="text-sm text-muted-foreground">Nenhuma tira neste filtro.</p>
          )}

          {colorGroups.map((group) => (
            <section key={group.key} className="space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border/60 pb-1">
                <h3 className="text-sm font-semibold">
                  {group.colorName}
                  {group.napaGroupName ? (
                    <span className="ml-1.5 font-normal text-muted-foreground">· {group.napaGroupName}</span>
                  ) : null}
                </h3>
                <p className="font-mono text-xs tabular-nums">
                  Subtotal napa: <strong>{fmt(group.napaRequiredM)} m</strong>
                  {group.napaStockM != null && (
                    <span className="ml-1.5 text-muted-foreground">
                      · estoque {fmt(group.napaStockM)} m
                    </span>
                  )}
                  {group.napaInPurchaseM ? (
                    <span className="ml-1.5 text-muted-foreground">
                      · em compra {fmt(group.napaInPurchaseM)} m
                    </span>
                  ) : null}
                </p>
              </div>
              <div className="space-y-2">
                {group.types.map((row) => (
                  <ShortageCard
                    key={`${row.group_id}:${row.color_id || row.color}:${row.origin}`}
                    row={row}
                  />
                ))}
              </div>
            </section>
          ))}
        </>
      )}

      <p className="text-[11px] text-muted-foreground">
        Rendimento e origem padrão editam-se no{' '}
        <Link to="/estoque" className="underline underline-offset-2">
          grupo da tira no Estoque
        </Link>
        . A falta para compra (depois do estoque pronto e da produção interna) gera OC
        automática, avulsa da OC de materiais do pedido, com a observação «Pedido de tiras»,
        uma por fornecedor por pedido. O resync atualiza a OC aberta e não duplica.
        OC-01313 e OC-01314 permanecem como cobertura já emitida.
      </p>
    </div>
  );
}
