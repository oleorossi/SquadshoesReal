/**
 * Ateliê · Com prestadores: o que está em poder de cada prestador, por tamanho,
 * com os ajustes de quantidade (devolução, transferência, correção de envio e
 * cancelamento de saldo) sempre com motivo e histórico.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CaretDown, CaretRight, CircleNotch as Loader2, ClockCounterClockwise, LockSimple, PencilSimpleLine, Printer } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { SearchInput } from '@/components/ui/search-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { AtelierSaldoAjusteDialog } from '@/components/atelier/AtelierSaldoAjusteDialog';
import { useAccessControl } from '@/hooks/useAccessControl';
import { bucketsFor, useAtelierTamanhoRanges } from '@/hooks/useAtelierTamanho';
import { useAtelierSaldoPrestador } from '@/hooks/useAtelierSaldoPrestador';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useContractors } from '@/hooks/useContractors';
import { printAtelierShipment } from '@/lib/printAtelierShipment';
import { toast } from 'sonner';
import {
  agruparPorPrestador,
  AJUSTES,
  diasComPrestador,
  diasDeAtraso,
  FILTRO_VAZIO,
  filtrarPartes,
  osEncerrada,
  osTravadaMensagem,
  paresEmAberto,
  saldoPorNumeracao,
  SERVICO_LABEL,
  servicoDoSetor,
  type AjusteKind,
  type GrupoPrestador,
  type SaldoFiltro,
  type SaldoParte,
} from '@/lib/atelierSaldoPrestador';
import { gradeToTamanho, tamanhoFaixa, TAMANHO_TOTAL } from '@/lib/atelierTamanho';
import { cn } from '@/lib/utils';

const nf = (n: number) => n.toLocaleString('pt-BR');

function dataCurta(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}

function PrazoChip({ parte, now }: { parte: SaldoParte; now: Date }) {
  const atraso = diasDeAtraso(parte.returnOn, now);
  if (atraso == null) return <span className="text-xs text-muted-foreground">Sem prazo de volta</span>;
  const tom = atraso > 0
    ? 'border-destructive/40 bg-destructive/10 text-destructive'
    : atraso >= -1
      ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400'
      : 'border-border bg-muted/40 text-muted-foreground';
  const texto = atraso > 0
    ? `${atraso} ${atraso === 1 ? 'dia' : 'dias'} de atraso`
    : atraso === 0 ? 'Volta hoje' : `Volta em ${-atraso} ${-atraso === 1 ? 'dia' : 'dias'}`;
  return (
    <span className={cn('inline-flex min-h-6 items-center rounded-full border px-2 text-xs font-medium', tom)}>
      {texto} · {dataCurta(parte.returnOn)}
    </span>
  );
}

function TabelaTamanho({ parte, ranges }: { parte: SaldoParte; ranges: ReturnType<typeof useAtelierTamanhoRanges>['data'] }) {
  const { saldo, buckets } = useMemo(() => {
    const s = saldoPorNumeracao(parte);
    return { saldo: s, buckets: bucketsFor(ranges, parte.sheetId, Object.keys(parte.grade)) };
  }, [parte, ranges]);
  const enviado = gradeToTamanho(parte.grade, buckets);
  const aberto = gradeToTamanho(saldo.grade, buckets);
  const volta = (label: string) => Math.max(0, (enviado[label] || 0) - (aberto[label] || 0));
  const rows = buckets.filter((b) => (enviado[b.label] || 0) > 0);
  const estimado = saldo.estimado;
  return (
    <div className="overflow-hidden rounded-md border border-border">
      <div className="grid grid-cols-[minmax(0,1.1fr)_repeat(3,minmax(0,1fr))] bg-muted/40 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
        <span>Tamanho</span>
        <span className="text-right">Enviado</span>
        <span className="text-right">Voltou</span>
        <span className="text-right">Em aberto</span>
      </div>
      <ul className="divide-y divide-border/60">
        {rows.map((b) => (
          <li key={b.label} className="grid min-h-9 grid-cols-[minmax(0,1.1fr)_repeat(3,minmax(0,1fr))] items-center px-3 py-1 font-mono text-sm">
            <span className="font-semibold text-foreground">
              {b.label}
              {b.label !== TAMANHO_TOTAL && <span className="ml-1 text-[10px] font-normal text-muted-foreground">{tamanhoFaixa(b)}</span>}
            </span>
            <span className="text-right text-muted-foreground">{nf(enviado[b.label] || 0)}</span>
            <span className="text-right text-muted-foreground">
              {estimado && rows.length > 1 ? '≈' : ''}{nf(volta(b.label))}
            </span>
            <span className={cn('text-right font-semibold', (aberto[b.label] || 0) > 0 ? 'text-foreground' : 'text-muted-foreground')}>
              {estimado && rows.length > 1 ? '≈' : ''}{nf(aberto[b.label] || 0)}
            </span>
          </li>
        ))}
        <li className="grid min-h-9 grid-cols-[minmax(0,1.1fr)_repeat(3,minmax(0,1fr))] items-center bg-muted/20 px-3 py-1 font-mono text-sm font-semibold">
          <span>Total</span>
          <span className="text-right">{nf(parte.pairs)}</span>
          <span className="text-right">{nf(Math.min(parte.pairs, parte.receivedPairs))}</span>
          <span className="text-right text-foreground">{nf(paresEmAberto(parte))}</span>
        </li>
      </ul>
      {estimado && rows.length > 1 && (
        <p className="border-t border-border/60 px-3 py-1.5 text-[10px] text-muted-foreground">
          ≈ O recibo antigo guarda só o total que voltou; o tamanho foi repartido proporcional. Os novos ajustes já gravam o tamanho.
        </p>
      )}
    </div>
  );
}

const TODOS = '__todos__';

function FiltroSelect({
  label, todos, value, onChange, options, className,
}: {
  label: string;
  todos: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
  className?: string;
}) {
  return (
    <Select value={value || TODOS} onValueChange={(v) => onChange(v === TODOS ? '' : v)}>
      <SelectTrigger aria-label={label} className={cn('h-11 w-full text-base', className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={TODOS}>{todos}</SelectItem>
        {options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

const KIND_LABEL: Record<string, string> = Object.fromEntries(Object.values(AJUSTES).map((a) => [a.kind, a.curto]));

function ParteCard({
  parte,
  ranges,
  now,
  onAjustar,
}: {
  parte: SaldoParte;
  ranges: ReturnType<typeof useAtelierTamanhoRanges>['data'];
  now: Date;
  onAjustar: (parte: SaldoParte) => void;
}) {
  const [historico, setHistorico] = useState(false);
  const dias = diasComPrestador(parte.sentAt, now);
  const aberto = paresEmAberto(parte);
  const pct = parte.pairs > 0 ? Math.min(100, Math.round((Math.min(parte.pairs, parte.receivedPairs) / parte.pairs) * 100)) : 0;
  const encerrada = osEncerrada(parte.osStatus);
  return (
    <li className="space-y-3 rounded-lg border border-border bg-card p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
            <span className="font-mono font-semibold text-foreground">{parte.orderNumber ?? 'Sem OS'}</span>
            {parte.saleOrderNumber && <span className="font-mono text-xs text-muted-foreground">{parte.saleOrderNumber}</span>}
            {parte.osRevision > 0 && (
              <span className="rounded border border-amber-500/40 bg-amber-500/10 px-1.5 text-[10px] font-semibold text-amber-700 dark:text-amber-400">
                Rev. {parte.osRevision}
              </span>
            )}
          </p>
          <p className="truncate text-sm text-foreground">
            {parte.referenceCode ?? 'Sem ref.'}{parte.color ? ` · ${parte.color}` : ''}
          </p>
        </div>
        <span className="shrink-0 rounded-full border border-border bg-muted/40 px-2 py-0.5 text-xs font-medium text-foreground">
          {SERVICO_LABEL[servicoDoSetor(parte.sector)]}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">
          {dias == null ? 'Sem data de envio' : dias === 0 ? 'Enviado hoje' : `Enviado há ${dias} ${dias === 1 ? 'dia' : 'dias'}`}
          {parte.sentAt ? ` (${dataCurta(parte.sentAt)})` : ''}
        </span>
        <PrazoChip parte={parte} now={now} />
      </div>

      <div className="space-y-1" aria-label={`Voltaram ${pct}%`}>
        <div className="h-1.5 overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
        </div>
        <p className="font-mono text-xs text-muted-foreground">
          <span className="font-semibold text-foreground">{nf(aberto)}</span> em aberto de {nf(parte.pairs)} enviados
        </p>
      </div>

      <TabelaTamanho parte={parte} ranges={ranges} />

      {encerrada && (
        <p className="flex items-start gap-2 rounded-md border border-border bg-muted/50 px-3 py-2 text-xs font-medium text-foreground">
          <LockSimple className="mt-0.5 h-4 w-4 shrink-0" />
          {osTravadaMensagem(parte)}
        </p>
      )}

      <div className="flex items-center gap-2">
        <Button
          type="button"
          className="h-11 flex-1 gap-2"
          disabled={encerrada || aberto <= 0}
          onClick={() => onAjustar(parte)}
        >
          {encerrada ? <LockSimple className="h-4 w-4" /> : <PencilSimpleLine className="h-4 w-4" />}
          {encerrada ? 'Ajustes travados' : 'Ajustar quantidade'}
        </Button>
        {parte.osRevision > 0 && parte.serviceOrderId && (
          <Button
            type="button"
            variant="outline"
            className="h-11 px-3"
            aria-label={`Reimprimir a OS ${parte.orderNumber ?? ''} revisão ${parte.osRevision}`}
            onClick={() => {
              void printAtelierShipment(parte.serviceOrderId as string, {
                revision: { number: parte.osRevision, text: 'quantidade ajustada' },
              }).catch(() => toast.error('Não foi possível abrir a impressão da OS'));
            }}
          >
            <Printer className="h-4 w-4" />
          </Button>
        )}
        {parte.history.length > 0 && (
          <Button
            type="button"
            variant="outline"
            className="h-11 gap-1.5 px-3"
            aria-expanded={historico}
            onClick={() => setHistorico((v) => !v)}
          >
            <ClockCounterClockwise className="h-4 w-4" />
            {parte.history.length}
          </Button>
        )}
      </div>

      {historico && (
        <ol className="space-y-1.5 border-t border-border pt-2" aria-label="Histórico de ajustes">
          {parte.history.map((h) => (
            <li key={h.id} className="text-xs leading-snug">
              <span className="font-mono text-muted-foreground">{dataCurta(h.createdAt)}</span>{' '}
              <span className="font-semibold text-foreground">{KIND_LABEL[h.kind] ?? h.kind} · {h.pairs} pares</span>
              <span className="block text-muted-foreground">{h.reason}</span>
            </li>
          ))}
        </ol>
      )}
    </li>
  );
}

function GrupoCard({
  grupo,
  aberto,
  onToggle,
  ranges,
  now,
  onAjustar,
}: {
  grupo: GrupoPrestador;
  aberto: boolean;
  onToggle: () => void;
  ranges: ReturnType<typeof useAtelierTamanhoRanges>['data'];
  now: Date;
  onAjustar: (parte: SaldoParte) => void;
}) {
  const t = grupo.totais;
  return (
    <section aria-label={grupo.contractorName} className="overflow-hidden rounded-xl border border-border bg-card/50">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={aberto}
        className="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left"
      >
        {aberto ? <CaretDown className="h-4 w-4 shrink-0 text-muted-foreground" /> : <CaretRight className="h-4 w-4 shrink-0 text-muted-foreground" />}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-base font-semibold text-foreground">{grupo.contractorName}</span>
          <span className="block text-xs text-muted-foreground">
            {t.envios} {t.envios === 1 ? 'envio' : 'envios'} · {nf(t.enviados)} enviados · {nf(t.voltaram)} voltaram
          </span>
        </span>
        <span className="shrink-0 text-right">
          <span className="block font-mono text-xl font-semibold leading-none text-foreground">{nf(t.emAberto)}</span>
          <span className="block text-[10px] uppercase tracking-wide text-muted-foreground">em aberto</span>
          {t.atrasados > 0 && (
            <span className="mt-1 inline-block rounded-full bg-destructive/10 px-2 text-[10px] font-semibold text-destructive">
              {t.atrasados} {t.atrasados === 1 ? 'atrasado' : 'atrasados'}
            </span>
          )}
        </span>
      </button>
      {aberto && (
        <ul className="space-y-3 border-t border-border bg-background/60 p-3">
          {grupo.partes.map((p) => (
            <ParteCard key={p.partId} parte={p} ranges={ranges} now={now} onAjustar={onAjustar} />
          ))}
        </ul>
      )}
    </section>
  );
}

function CustodyByContractor() {
  const query = useQuery({
    queryKey: ['contractor-custody-balances'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('list_contractor_custody_balances' as never);
      if (error) throw error;
      return (data ?? []) as Array<{ contractor_name: string; product_name: string; balance_in_custody: number }>;
    },
  });
  if (!query.data?.length) return null;
  return (
    <div className="rounded-lg border border-border bg-card p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Material em poder do prestador</p>
      <ul className="mt-2 space-y-1 text-sm">
        {query.data.map((row, i) => (
          <li key={`${row.contractor_name}-${row.product_name}-${i}`}>
            {row.contractor_name}: {row.product_name} · {Number(row.balance_in_custody).toLocaleString('pt-BR')}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function AtelierSaldoPrestador() {
  const saldo = useAtelierSaldoPrestador();
  const contractors = useContractors();
  const { roles } = useAccessControl();
  const podeRestrito = roles.includes('admin') || roles.includes('gerente');
  const partes = useMemo(() => saldo.data ?? [], [saldo.data]);
  const ranges = useAtelierTamanhoRanges(partes.map((p) => p.sheetId ?? '')).data;
  const [searchParams, setSearchParams] = useSearchParams();
  const osLink = searchParams.get('os');
  const acaoLink = searchParams.get('acao');
  const [filtro, setFiltro] = useState<SaldoFiltro>(() => (osLink ? { ...FILTRO_VAZIO, busca: osLink } : FILTRO_VAZIO));
  const [fechados, setFechados] = useState<Set<string>>(new Set());
  const [ajuste, setAjuste] = useState<SaldoParte | null>(null);
  const [inicial, setInicial] = useState<AjusteKind | undefined>(undefined);
  const now = useMemo(() => new Date(), []);
  const linkTratado = useRef(false);

  // Atalho vindo de "Na rua" (?tab=saldo&os=OS-…&acao=transferir): filtra pela OS e
  // abre o ajuste já na ação pedida, no primeiro envio da OS com saldo em aberto.
  useEffect(() => {
    if (linkTratado.current || !osLink || !saldo.data) return;
    linkTratado.current = true;
    if (osLink) setFiltro((cur) => ({ ...cur, busca: osLink }));
    const alvo = saldo.data.find((p) => p.orderNumber === osLink && paresEmAberto(p) > 0 && !osEncerrada(p.osStatus));
    if (alvo && acaoLink && acaoLink in AJUSTES) {
      setInicial(acaoLink as AjusteKind);
      setAjuste(alvo);
    }
    const next = new URLSearchParams(searchParams);
    next.delete('os');
    next.delete('acao');
    setSearchParams(next, { replace: true });
  }, [osLink, acaoLink, saldo.data, searchParams, setSearchParams]);

  const visiveis = useMemo(() => filtrarPartes(partes, filtro), [partes, filtro]);
  const grupos = useMemo(() => agruparPorPrestador(visiveis, now), [visiveis, now]);
  const todos = useMemo(() => agruparPorPrestador(partes, now), [partes, now]);
  const prestadores = useMemo(
    () => todos.filter((g) => g.contractorId).map((g) => ({ id: g.contractorId as string, name: g.contractorName })),
    [todos],
  );
  const pedidos = useMemo(
    () => [...new Set(partes.map((p) => p.saleOrderNumber).filter((v): v is string => !!v))].sort(),
    [partes],
  );
  const destinos = useMemo(
    () => (contractors.data ?? [])
      .filter((c) => c.active)
      .map((c) => ({ id: c.id, name: c.trade_name || c.name })),
    [contractors.data],
  );
  const total = grupos.reduce((s, g) => s + g.totais.emAberto, 0);
  const atrasados = grupos.reduce((s, g) => s + g.totais.atrasados, 0);
  const filtrando = filtro.contractorId || filtro.servico || filtro.pedido || filtro.busca;

  const set = (patch: Partial<SaldoFiltro>) => setFiltro((cur) => ({ ...cur, ...patch }));
  const toggle = (key: string) => setFechados((cur) => {
    const next = new Set(cur);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  return (
    <div className="space-y-4">
      <CustodyByContractor />
      <div className="grid grid-cols-3 gap-2">
        {[
          { label: 'Prestadores', value: grupos.length, tone: '' },
          { label: 'Pares em aberto', value: total, tone: '' },
          { label: 'Atrasados', value: atrasados, tone: atrasados > 0 ? 'text-destructive' : '' },
        ].map((k) => (
          <div key={k.label} className="rounded-lg border border-border bg-card px-3 py-2">
            <p className={cn('font-mono text-2xl font-semibold leading-tight', k.tone || 'text-foreground')}>{nf(k.value)}</p>
            <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{k.label}</p>
          </div>
        ))}
      </div>

      <div className="space-y-2">
        <SearchInput
          value={filtro.busca}
          onChange={(busca) => set({ busca })}
          placeholder="Buscar prestador, OS, pedido, referência, cor…"
          aria-label="Buscar no saldo com prestadores"
          enterKeyHint="search"
          disableSlashFocus
          inputClassName="h-11 text-base"
        />
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <FiltroSelect
            label="Filtrar por prestador"
            todos="Todos os prestadores"
            value={filtro.contractorId}
            onChange={(contractorId) => set({ contractorId })}
            options={prestadores.map((p) => ({ value: p.id, label: p.name }))}
            className="col-span-2 sm:col-span-1"
          />
          <FiltroSelect
            label="Filtrar por serviço"
            todos="Todos os serviços"
            value={filtro.servico}
            onChange={(servico) => set({ servico: servico as SaldoFiltro['servico'] })}
            options={[{ value: 'costura', label: 'Costura' }, { value: 'aviamento', label: 'Aviamento' }]}
          />
          <FiltroSelect
            label="Filtrar por pedido"
            todos="Todos os pedidos"
            value={filtro.pedido}
            onChange={(pedido) => set({ pedido })}
            options={pedidos.map((p) => ({ value: p, label: p }))}
          />
        </div>
        {filtrando ? (
          <button type="button" className="min-h-9 text-xs font-medium text-primary underline-offset-2 hover:underline" onClick={() => setFiltro(FILTRO_VAZIO)}>
            Limpar filtros · {visiveis.length} de {partes.length} envios
          </button>
        ) : null}
      </div>

      {saldo.isLoading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Carregando o saldo com os prestadores…
        </div>
      ) : saldo.error ? (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          Não foi possível carregar o saldo: {saldo.error instanceof Error ? saldo.error.message : 'erro desconhecido'}
        </p>
      ) : grupos.length === 0 ? (
        <p className="rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          {filtrando ? 'Nenhum envio com esses filtros.' : 'Nenhum prestador está com pares em aberto agora.'}
        </p>
      ) : (
        <div className="space-y-3">
          {grupos.map((g) => {
            const key = g.contractorId ?? g.contractorName;
            return (
              <GrupoCard
                key={key}
                grupo={g}
                aberto={!fechados.has(key)}
                onToggle={() => toggle(key)}
                ranges={ranges}
                now={now}
                onAjustar={setAjuste}
              />
            );
          })}
        </div>
      )}

      <AtelierSaldoAjusteDialog
        parte={ajuste}
        ranges={ranges}
        destinos={destinos}
        podeRestrito={podeRestrito}
        inicial={inicial}
        onClose={() => { setAjuste(null); setInicial(undefined); }}
      />
    </div>
  );
}
