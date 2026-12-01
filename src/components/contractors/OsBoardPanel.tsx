/**
 * E3 · Quadro único de OS (Ateliê → Quadro). Só leitura.
 *
 * Junta numa tela o que hoje fica em Planejar/Corte/Lançar/Na rua/Receber/
 * Fechamento e na Necessidade de tiras (DES-44): demanda sem OS, OS a enviar,
 * OS na rua com semáforo de prazo (tiras artesanais incluídas) e o que já foi
 * conferido e falta fechar por prestador. PV fechado não aparece (regra do
 * banco, ver list_os_board). Cada cartão leva para a aba onde a ação acontece.
 *
 * E6: embaixo, o desempenho por prestador (90 dias) e as regras de alerta
 * que vão para o A fazer.
 *
 * ?previa=1 mostra dados de exemplo e não lê nada.
 */
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowRight, CircleNotch as Loader2, Package, Receipt, Scissors, Truck, Warning,
} from '@phosphor-icons/react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useOsBoard } from '@/hooks/useOsBoard';
import { DesempenhoPrestadores } from '@/components/contractors/PrestadorSugestao';
import { useArtisanalStrapNeeds } from '@/hooks/useArtisanalStrapNeeds';
import { useAtelierHubKpis } from '@/components/atelier/AtelierHubChrome';
import { formatCurrency, cn } from '@/lib/utils';
import { formatDateBR } from '@/lib/dateOnly';
import { formatPeriodLabel } from '@/lib/contractorSettlement';
import {
  deadlineLabel, previewSampleOsBoard, splitOsBoard, summarizeOsBoard,
  type OsBoardDemand, type OsBoardItem, type OsDeadlineState,
} from '@/lib/osBoard';

type ColumnId = 'demanda' | 'enviar' | 'rua' | 'fechar';

const DEADLINE_BADGE: Record<OsDeadlineState, 'destructive-soft' | 'warning-soft' | 'success-soft' | 'outline'> = {
  atrasado: 'destructive-soft',
  vence: 'warning-soft',
  no_prazo: 'success-soft',
  sem_prazo: 'outline',
};

const PERIOD_LABEL = { semanal: 'semanal', quinzenal: 'quinzenal', mensal: 'mensal' } as const;

const fmt = (n: number) => n.toLocaleString('pt-BR');

export function OsBoardPanel({ onTabChange }: { onTabChange?: (tab: string) => void }) {
  const [params] = useSearchParams();
  const previa = params.get('previa') === '1';
  const query = useOsBoard(!previa);
  const strapNeeds = useArtisanalStrapNeeds(!previa);
  const hubKpis = useAtelierHubKpis();
  const [mobileCol, setMobileCol] = useState<ColumnId>('rua');

  const sample = useMemo(() => (previa ? previewSampleOsBoard() : null), [previa]);
  const board = sample?.board ?? query.data ?? null;

  const demand: OsBoardDemand = useMemo(() => {
    if (sample) return sample.demand;
    const missing = (strapNeeds.data?.lines ?? []).filter((l) => l.missingM > 0);
    return {
      awaitingCutLots: hubKpis.awaitingCutLots,
      readyToLaunchJobs: hubKpis.readyToLaunchJobs,
      strapMissingMeters: strapNeeds.data ? Math.round(missing.reduce((s, l) => s + l.missingM, 0)) : null,
      strapMissingOrders: strapNeeds.data ? new Set(missing.map((l) => l.saleOrderId)).size : null,
    };
  }, [sample, strapNeeds.data, hubKpis.awaitingCutLots, hubKpis.readyToLaunchJobs]);

  if (!board) {
    if (query.isError) {
      return <p className="text-sm text-destructive" role="alert">O quadro não carregou. Tente de novo em instantes.</p>;
    }
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Montando o quadro…
      </p>
    );
  }

  const cols = splitOsBoard(board);
  const k = summarizeOsBoard(board, demand);
  const go = (tab: string) => onTabChange?.(tab);
  const demandCount = (demand.awaitingCutLots > 0 ? 1 : 0) + (demand.readyToLaunchJobs > 0 ? 1 : 0)
    + ((demand.strapMissingOrders ?? 0) > 0 ? 1 : 0);

  const chips: { id: ColumnId; label: string; count: number }[] = [
    { id: 'demanda', label: 'Demanda', count: demandCount },
    { id: 'enviar', label: 'A enviar', count: cols.aEnviar.length },
    { id: 'rua', label: 'Na rua', count: cols.naRua.length },
    { id: 'fechar', label: 'A fechar', count: cols.fechar.length },
  ];
  const colClass = (id: ColumnId) => cn('min-w-0 space-y-2', mobileCol !== id && 'hidden md:block');

  return (
    <section className="space-y-4" data-quadro-os>
      {previa && (
        <p className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-foreground">
          Prévia com dados de exemplo — nada foi lido nem gravado.
        </p>
      )}

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4" data-kpis-quadro>
        <Kpi label="A enviar" value={`${fmt(k.toSendPairs)} pares`} hint={`${k.toSendOs} OS`} />
        <Kpi
          label="Na rua"
          value={`${fmt(k.streetPairs)} pares`}
          hint={`${k.streetContractors} prestadores${k.streetValue != null ? ` · ${formatCurrency(k.streetValue)}` : ''}`}
        />
        <Kpi
          label="Atrasado"
          value={`${fmt(k.latePairs)} pares`}
          hint={`${k.lateOs} OS · ${k.dueSoonOs} vencem hoje/amanhã`}
          tone={k.lateOs > 0 ? 'danger' : undefined}
        />
        <Kpi
          label="A fechar"
          value={k.toCloseAmount != null ? formatCurrency(k.toCloseAmount) : `${k.toCloseContractors} prestadores`}
          hint={`${k.toCloseContractors} prestadores com conferido em aberto`}
        />
      </div>

      <div className="flex gap-1.5 overflow-x-auto md:hidden" role="tablist" aria-label="Colunas do quadro">
        {chips.map((c) => (
          <button
            key={c.id}
            type="button"
            role="tab"
            aria-selected={mobileCol === c.id}
            onClick={() => setMobileCol(c.id)}
            className={cn(
              'flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm',
              mobileCol === c.id ? 'border-foreground bg-foreground text-background' : 'border-border bg-card text-foreground',
            )}
            data-coluna-chip={c.id}
          >
            {c.label}
            <span className="font-mono text-xs tabular-nums">{c.count}</span>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
        <div className={colClass('demanda')} data-coluna="demanda">
          <ColumnTitle n={1} label="Demanda (sem OS)" count={demandCount} />
          {demandCount === 0 && <Empty text="Nenhum lote esperando corte ou lançamento." />}
          {demand.awaitingCutLots > 0 && (
            <DemandCard
              icon={<Scissors className="h-4 w-4" />}
              title={`${fmt(demand.awaitingCutLots)} lote${demand.awaitingCutLots > 1 ? 's' : ''} aguardando corte`}
              hint="Cortar antes de lançar a OS."
              action={<Button variant="ghost" size="sm" className="h-10" onClick={() => go('corte')}>Corte <ArrowRight className="ml-1 h-3.5 w-3.5" /></Button>}
            />
          )}
          {demand.readyToLaunchJobs > 0 && (
            <DemandCard
              icon={<Package className="h-4 w-4" />}
              title={`${fmt(demand.readyToLaunchJobs)} job${demand.readyToLaunchJobs > 1 ? 's' : ''} pronto${demand.readyToLaunchJobs > 1 ? 's' : ''} para lançar`}
              hint="Cortados, ainda sem OS para o prestador."
              action={<Button variant="ghost" size="sm" className="h-10" onClick={() => go('lancar')}>Lançar <ArrowRight className="ml-1 h-3.5 w-3.5" /></Button>}
            />
          )}
          {(demand.strapMissingOrders ?? 0) > 0 && (
            <DemandCard
              icon={<Package className="h-4 w-4" />}
              title={`Tira artesanal · faltam ${fmt(demand.strapMissingMeters ?? 0)} m`}
              hint={`${demand.strapMissingOrders} pedido${(demand.strapMissingOrders ?? 0) > 1 ? 's' : ''} sem tira suficiente.`}
              action={(
                <Button asChild variant="ghost" size="sm" className="h-10">
                  <Link to="/tiras-artesanais/necessidade">Necessidade de tiras <ArrowRight className="ml-1 h-3.5 w-3.5" /></Link>
                </Button>
              )}
            />
          )}
        </div>

        <div className={colClass('enviar')} data-coluna="enviar">
          <ColumnTitle n={2} label="A enviar" count={cols.aEnviar.length} />
          {cols.aEnviar.length === 0 && <Empty text="Nada esperando envio." />}
          {cols.aEnviar.map((o) => <OsCard key={o.id} os={o} today={board.today} onOpen={() => go('rua')} />)}
        </div>

        <div className={colClass('rua')} data-coluna="rua">
          <ColumnTitle n={3} label="Na rua" count={cols.naRua.length} tone={k.lateOs > 0 ? 'danger' : undefined} />
          {cols.naRua.length === 0 && <Empty text="Nenhuma OS no prestador." />}
          {cols.naRua.map((o) => <OsCard key={o.id} os={o} today={board.today} onOpen={() => go('rua')} />)}
        </div>

        <div className={colClass('fechar')} data-coluna="fechar">
          <ColumnTitle n={4} label="Conferido → fechar" count={cols.fechar.length} />
          {cols.fechar.length === 0 && <Empty text="Nada conferido esperando fechamento." />}
          {cols.fechar.map((f) => (
            <article key={f.contractorId} className="space-y-1.5 rounded-md border border-border bg-card p-3" data-cartao-fechar>
              <div className="flex items-start justify-between gap-2">
                <p className="min-w-0 text-sm font-semibold text-foreground">{f.contractorName}</p>
                {f.netAmount != null && (
                  <span className="shrink-0 font-mono text-sm tabular-nums text-foreground">{formatCurrency(f.netAmount)}</span>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                {fmt(f.goodPairs)} pares bons{f.lostPairs ? ` · ${fmt(f.lostPairs)} perdidos` : ''} · {f.lines} lançamento{f.lines > 1 ? 's' : ''}
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="outline">Fecha {PERIOD_LABEL[f.paymentPeriod] ?? f.paymentPeriod} · {formatPeriodLabel(f.period.start, f.period.end)}</Badge>
                {f.previousPeriod && <Badge variant="warning-soft">tem pendência anterior</Badge>}
              </div>
              <Button variant="ghost" size="sm" className="h-10 px-2" onClick={() => go('fechamento')}>
                <Receipt className="mr-1 h-3.5 w-3.5" /> Abrir fechamento
              </Button>
            </article>
          ))}
        </div>
      </div>

      <DesempenhoPrestadores previa={previa} />

      <p className="text-xs text-muted-foreground">
        Um quadro só para OS de costura, aviamento, palmilha e tiras artesanais. Pedidos faturados ou finalizados não aparecem.
        {board.generatedAt && !previa ? ` Atualizado ${new Date(board.generatedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.` : ''}
      </p>
    </section>
  );
}

function Kpi({ label, value, hint, tone }: { label: string; value: string; hint: string; tone?: 'danger' }) {
  return (
    <div className={cn('rounded-md border bg-card p-3', tone === 'danger' ? 'border-destructive/40' : 'border-border')}>
      <p className="eyebrow">{label}</p>
      <p className={cn('mt-1 font-mono text-lg tabular-nums', tone === 'danger' ? 'text-destructive' : 'text-foreground')}>{value}</p>
      <p className="text-[11px] text-muted-foreground">{hint}</p>
    </div>
  );
}

function ColumnTitle({ n, label, count, tone }: { n: number; label: string; count: number; tone?: 'danger' }) {
  return (
    <h3 className="flex items-center justify-between gap-2 text-sm font-semibold text-foreground">
      <span>{n} · {label}</span>
      <span className={cn('rounded-full px-2 font-mono text-xs tabular-nums', tone === 'danger' ? 'bg-destructive/10 text-destructive' : 'bg-muted text-muted-foreground')}>{count}</span>
    </h3>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="rounded-md border border-dashed border-border p-3 text-xs text-muted-foreground">{text}</p>;
}

function DemandCard({ icon, title, hint, action }: { icon: React.ReactNode; title: string; hint: string; action: React.ReactNode }) {
  return (
    <article className="space-y-1 rounded-md border border-border bg-card p-3" data-cartao-demanda>
      <p className="flex items-center gap-1.5 text-sm font-semibold text-foreground">{icon} {title}</p>
      <p className="text-xs text-muted-foreground">{hint}</p>
      {action}
    </article>
  );
}

function OsCard({ os, today, onOpen }: { os: OsBoardItem; today: string; onOpen: () => void }) {
  const state = os.deadlineState;
  const unit = os.kind === 'tira' ? 'm' : 'pares';
  return (
    <button
      type="button"
      onClick={onOpen}
      className="block w-full space-y-1 rounded-md border border-border bg-card p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      data-cartao-os={os.osNumber}
      data-prazo={state ?? ''}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 text-sm text-foreground">
          <span className="font-semibold">{os.osNumber}</span> · {os.contractorName}
        </p>
        {os.kind === 'tira' && <Badge variant="outline" className="shrink-0">Tira</Badge>}
      </div>
      <p className="truncate text-xs text-muted-foreground">
        {os.description}{os.saleOrderNumber ? ` · ${os.saleOrderNumber}` : ''}
      </p>
      <p className="font-mono text-sm tabular-nums text-foreground">
        {os.stage === 'na_rua'
          ? `${fmt(os.street)} ${unit} na rua`
          : `${fmt(os.toSend)} ${unit} a enviar`}
        {os.stage === 'na_rua' && os.toSend > 0 ? <span className="text-muted-foreground"> · {fmt(os.toSend)} a enviar</span> : null}
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        {state && (
          <Badge variant={DEADLINE_BADGE[state]}>
            {state === 'atrasado' && <Warning className="mr-1 h-3 w-3" />}
            {deadlineLabel(os, today)}
          </Badge>
        )}
        {os.deadline && <span className="text-[11px] text-muted-foreground">prazo {formatDateBR(os.deadline)}</span>}
        {os.received > 0 && <span className="text-[11px] text-muted-foreground">· {fmt(os.received)} já voltaram</span>}
        {os.stage === 'a_enviar' && <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground"><Truck className="h-3 w-3" /> separar e enviar</span>}
      </div>
    </button>
  );
}

export default OsBoardPanel;
