/**
 * Expedição › Saída: uma tela para o que deixa a fábrica.
 * Busca digitada (talão ou PV) primeiro; câmera opcional. Destino Cliente
 * (expedição) ou Prestador (OS). O Expedir só grava depois de digitar EXPEDIR.
 * O checklist não trava a expedição. PVs antigos acham-se pela busca.
 * O envio ao prestador reutiliza o EnvioView já existente.
 */
import { useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  CircleNotch as Loader2, MagnifyingGlass, Package, Printer, QrCode, Truck, X,
} from '@phosphor-icons/react';
import { supabase } from '@/integrations/supabase/client';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { EditorialPageHeader } from '@/components/layout/EditorialPageHeader';
import { QrScanDialog } from '@/components/production/kanban/QrScanDialog';
import { EnvioView } from '@/components/contractors/TalaoQrPanel';
import { useSaidaPedidos, SAIDA_PEDIDOS_KEY } from '@/hooks/useSaidaPedidos';
import { buscarTalao } from '@/hooks/useTalaoPrestador';
import { useSaleOrderDisplayStatus } from '@/hooks/useSaleOrderDisplayStatus';
import { EXPEDIR_CONFIRM_WORD, expedirBlockedReason } from '@/lib/saidaExpedir';
import { classifySaidaQuery, suggestedDestino, type SaidaDestino } from '@/lib/saidaLookup';
import {
  findPedidosByQuery, gradeLabel, pedidosHojeNoChao, todayIsoLocal,
  type SaidaPedido,
} from '@/lib/saidaPedidos';
import { type TalaoCard } from '@/lib/talaoPrestador';
import { cn } from '@/lib/utils';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';

interface ShipmentCommandResponse {
  ok: boolean;
  shipped_count?: number;
  error?: { message?: string };
}

export default function SaidaPage() {
  const [params] = useSearchParams();
  const previa = params.get('previa') === '1';
  const initialDestino = params.get('destino') === 'prestador' || params.get('destino') === 'cliente'
    ? (params.get('destino') as SaidaDestino)
    : null;

  const { data: pedidos = [], isLoading, isError, error } = useSaidaPedidos();
  const displayPvStatus = useSaleOrderDisplayStatus(pedidos);
  const today = useMemo(() => todayIsoLocal(), []);
  const hoje = useMemo(() => pedidosHojeNoChao(pedidos, today), [pedidos, today]);

  const [code, setCode] = useState(params.get('q') ?? '');
  const [busy, setBusy] = useState(false);
  const [scan, setScan] = useState(false);
  const [destino, setDestino] = useState<SaidaDestino | null>(initialDestino);
  const [lista, setLista] = useState<SaidaPedido[]>([]);
  const [talao, setTalao] = useState<TalaoCard | null>(null);
  const [checklist, setChecklist] = useState({ nf: false, etiqueta: false, romaneio: false });
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmWord, setConfirmWord] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const qc = useQueryClient();

  const addPedidos = (found: SaidaPedido[]) => {
    setLista((curr) => {
      const ids = new Set(curr.map((o) => o.id));
      const next = [...curr];
      for (const o of found) if (!ids.has(o.id)) next.push(o);
      return next;
    });
  };

  const lookup = async (raw: string) => {
    const v = raw.trim();
    if (!v || busy) return;
    setBusy(true);
    try {
      const kind = classifySaidaQuery(v);
      let foundTalao: TalaoCard | null = null;
      if (kind === 'talao' || kind === 'texto') {
        try { foundTalao = await buscarTalao(v); } catch { foundTalao = null; }
      }
      const foundPvs = findPedidosByQuery(pedidos, foundTalao?.pv ?? v);
      if (foundTalao) {
        setTalao(foundTalao);
        if (foundPvs.length) addPedidos(foundPvs);
        if (!destino) setDestino(suggestedDestino('talao'));
        setCode('');
        toast.success(`Talão ${foundTalao.codigo} · ${foundTalao.quantity.toLocaleString('pt-BR')} pares`);
        return;
      }
      if (foundPvs.length) {
        addPedidos(foundPvs);
        if (!destino) setDestino(suggestedDestino('pv'));
        setCode('');
        toast.success(foundPvs.map((o) => o.order_number).filter(Boolean).join(' · '));
        return;
      }
      toast.error('Talão ou pedido não encontrado.');
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  };

  const ship = useMutation({
    mutationFn: async (ids: string[]) => {
      const selected = ids.map((id) => pedidos.find((o) => o.id === id) ?? lista.find((o) => o.id === id));
      if (selected.some((o) => !o || !Number.isInteger(o.order_version))) {
        throw new Error('Versão de um ou mais PVs não está disponível. Recarregue a saída.');
      }
      const expectedVersions = Object.fromEntries(selected.map((o) => [o!.id, o!.order_version]));
      const requestId = crypto.randomUUID();
      const { data, error: rpcErr } = await supabase.rpc('register_order_shipment_command' as never, {
        p_sale_order_ids: ids,
        p_expected_versions: expectedVersions,
        p_manifest_id: null,
        p_checked_by: null,
        p_client_request_id: requestId,
      } as never);
      if (rpcErr) throw rpcErr;
      const response = data as unknown as ShipmentCommandResponse;
      if (!response?.ok) throw new Error(response?.error?.message || 'Expedição recusada pelo servidor.');
      return Number(response.shipped_count ?? ids.length);
    },
    onSuccess: (count, ids) => {
      toast.success(count < ids.length
        ? `${count} de ${ids.length} pedido(s) expedido(s) — alguns já estavam expedidos.`
        : `${count} pedido(s) registrado(s) como expedido(s).`);
      setLista([]);
      setConfirmOpen(false);
      setConfirmWord('');
      qc.invalidateQueries({ queryKey: SAIDA_PEDIDOS_KEY });
      qc.invalidateQueries({ queryKey: ['expedicaoStats'] });
      qc.invalidateQueries({ queryKey: ['sale_orders'] });
    },
    onError: (err: Error) => toast.error(`Erro: ${err.message}`),
  });

  const tryExpedir = () => {
    if (previa) {
      toast.message('Prévia: a expedição não é disparada.');
      return;
    }
    if (lista.length === 0) {
      toast.error('Localize ao menos 1 pedido.');
      return;
    }
    setConfirmWord('');
    setConfirmOpen(true);
  };

  const confirmExpedir = () => {
    const reason = expedirBlockedReason({ previa, confirmWord, orderCount: lista.length });
    if (reason) {
      toast.error(reason);
      return;
    }
    ship.mutate(lista.map((o) => o.id));
  };

  const pvLabels = lista.map((o) => o.order_number).filter(Boolean).join(' · ') || 'os pedidos';

  return (
    <div className="space-y-5 page-enter p-6">
      <EditorialPageHeader
        sectionLabel="EXPEDIÇÃO · SAÍDA"
        title="Saída"
        description="Bipe ou digite o talão ou o PV, escolha o destino e confira a lista. Expedir o cliente e enviar ao prestador são ações diferentes."
        actions={
          <Button variant="outline" className="h-9 gap-2" asChild>
            <Link to="/expedicao/ficha-conferencia">
              <Printer className="h-4 w-4" /> Ficha de conferência
            </Link>
          </Button>
        }
      />

      {isError && (
        <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
          Falha ao carregar dados{error instanceof Error ? `: ${error.message}` : '.'}
        </p>
      )}

      <section className="space-y-2" data-saida-busca>
        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Localizar</p>
        <div className="flex flex-wrap gap-2">
          <form
            className="flex min-w-0 flex-1 gap-2"
            onSubmit={(e) => { e.preventDefault(); void lookup(code); }}
          >
            <Input
              ref={inputRef}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="Talão ou PV, ex.: 06277-T01 ou PV-00257"
              aria-label="Código do talão ou do PV"
              inputMode="text"
              autoCapitalize="characters"
              className="h-11 min-w-0 flex-1 font-mono"
              data-saida-input
            />
            <Button type="submit" variant="outline" className="h-11 gap-2" disabled={busy || !code.trim()} data-saida-localizar>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <MagnifyingGlass className="h-4 w-4" />}
              Localizar
            </Button>
          </form>
          <Button type="button" variant="outline" className="h-11 gap-2" onClick={() => setScan(true)} aria-label="Abrir a câmera para bipar o QR">
            <QrCode className="h-5 w-5" /> <span className="hidden sm:inline">Câmera</span>
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          No iPhone, pelo Safari, digite o código e toque em Localizar. A câmera é opcional e pode não abrir.
        </p>
        <QrScanDialog open={scan} onClose={() => setScan(false)} onDetect={(raw) => { setScan(false); void lookup(raw); }} />
      </section>

      <section className="space-y-2" data-saida-destino>
        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Destino</p>
        <div className="grid grid-cols-2 gap-2 max-w-xl">
          <DestinoCard
            id="cliente"
            title="Cliente"
            detail="Expedição do pedido. Fecha o PV só depois de digitar EXPEDIR."
            active={destino === 'cliente'}
            onClick={() => setDestino('cliente')}
          />
          <DestinoCard
            id="prestador"
            title="Prestador"
            detail="OS de costura, kit e romaneio de remessa. Não é NF e não expede o PV."
            active={destino === 'prestador'}
            onClick={() => setDestino('prestador')}
          />
        </div>
      </section>

      {destino === 'prestador' ? (
        <section className="space-y-3" data-saida-prestador>
          <p className="text-xs text-muted-foreground">
            Este caminho reutiliza o envio pelo QR do talão. O retorno, com defeito e perda, continua em Ateliê › Receber.
          </p>
          <EnvioView seed={talao} />
        </section>
      ) : destino === 'cliente' ? (
        <ClientePanel
          lista={lista}
          onRemove={(id) => setLista((curr) => curr.filter((o) => o.id !== id))}
          checklist={checklist}
          setChecklist={setChecklist}
          displayPvStatus={displayPvStatus}
          onExpedir={tryExpedir}
          pending={ship.isPending}
          previa={previa}
        />
      ) : (
        <p className="text-sm text-muted-foreground">Localize um talão ou um PV e escolha o destino.</p>
      )}

      {destino !== 'prestador' && (
        <HojeNoChao
          loading={isLoading}
          hoje={hoje}
          onPick={(o) => {
            addPedidos([o]);
            setDestino('cliente');
          }}
        />
      )}

      <Dialog open={confirmOpen} onOpenChange={(open) => { setConfirmOpen(open); if (!open) setConfirmWord(''); }}>
        <DialogContent data-saida-confirmar-expedir>
          <DialogHeader>
            <DialogTitle>Expedir estes pedidos?</DialogTitle>
            <DialogDescription asChild>
              <div className="space-y-2 text-sm">
                <p>
                  Isso marca {pvLabels} como Expedido ou Finalizado s/ NF, preenche a data de saída e fecha as etapas da OP.
                  Não é envio ao prestador e não dá para desfazer por aqui.
                </p>
                <p>Digite <span className="font-mono font-semibold">{EXPEDIR_CONFIRM_WORD}</span> para confirmar.</p>
              </div>
            </DialogDescription>
          </DialogHeader>
          <Input
            value={confirmWord}
            onChange={(e) => setConfirmWord(e.target.value)}
            placeholder={EXPEDIR_CONFIRM_WORD}
            aria-label={`Digite ${EXPEDIR_CONFIRM_WORD} para confirmar`}
            autoComplete="off"
            autoCapitalize="characters"
            className="font-mono"
            data-saida-expedir-palavra
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); confirmExpedir(); } }}
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirmOpen(false)}>Cancelar</Button>
            <Button
              type="button"
              variant="destructive"
              disabled={!!expedirBlockedReason({ previa, confirmWord, orderCount: lista.length }) || ship.isPending}
              onClick={confirmExpedir}
              data-dialog-primary="true"
              data-saida-expedir-agora
            >
              {ship.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Expedir agora
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function DestinoCard({ id, title, detail, active, onClick }: {
  id: string; title: string; detail: string; active: boolean; onClick: () => void;
}) {
  return (
    <button
      type="button"
      data-destino={id}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'rounded-xl border p-3 text-left transition-colors',
        active ? 'border-foreground bg-background shadow-sm' : 'border-border bg-card text-muted-foreground hover:text-foreground',
      )}
    >
      <span className="block font-semibold text-foreground">{title}</span>
      <span className="mt-1 block text-xs leading-snug">{detail}</span>
    </button>
  );
}

function ClientePanel({
  lista, onRemove, checklist, setChecklist, displayPvStatus, onExpedir, pending, previa,
}: {
  lista: SaidaPedido[];
  onRemove: (id: string) => void;
  checklist: { nf: boolean; etiqueta: boolean; romaneio: boolean };
  setChecklist: (v: { nf: boolean; etiqueta: boolean; romaneio: boolean }) => void;
  displayPvStatus: (id: string, status: string) => string;
  onExpedir: () => void;
  pending: boolean;
  previa: boolean;
}) {
  const pares = lista.reduce((s, o) => s + o.total_pairs, 0);
  return (
    <section className="space-y-3" data-saida-cliente>
      <div className="rounded-xl border border-border bg-card p-4 space-y-3">
        {lista.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhum pedido na conferência. Digite o PV e toque em Localizar.</p>
        ) : (
          lista.map((o) => (
            <div key={o.id} className="border-t border-border first:border-0 first:pt-0 pt-3" data-saida-pv={o.order_number ?? o.id}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-semibold">
                    {o.order_number ?? '—'}{' '}
                    <Badge variant="outline" className="text-[10px] font-sans font-normal">{displayPvStatus(o.id, o.status)}</Badge>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {o.client_name ?? '—'} · {o.total_pairs.toLocaleString('pt-BR')} pares
                    {o.delivery_deadline ? ` · prazo ${format(new Date(o.delivery_deadline + 'T00:00:00'), 'dd/MM/yy', { locale: ptBR })}` : ''}
                    {o.packaging_mode ? ` · ${o.packaging_mode}` : ''}
                  </p>
                </div>
                <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => onRemove(o.id)} aria-label={`Tirar ${o.order_number} da lista`}>
                  <X className="h-4 w-4" />
                </button>
              </div>
              <ul className="mt-2 space-y-1">
                {o.items.map((item) => (
                  <li key={item.id} className="flex justify-between gap-3 text-sm">
                    <span>
                      <span className="font-medium">{item.reference_name ?? '—'}</span>
                      {item.color ? ` · ${item.color}` : ''}
                      <span className="block font-mono text-[11px] text-muted-foreground">{gradeLabel(item.grade, item.quantity)}</span>
                    </span>
                    <span className="tabular-nums font-semibold">{item.quantity.toLocaleString('pt-BR')}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
      </div>

      <div className="rounded-xl border border-border bg-card p-4 space-y-2" data-saida-checklist>
        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Checklist de saída (só conferência)</p>
        <label className="flex min-h-9 items-center gap-2 text-sm">
          <input type="checkbox" checked={checklist.nf} onChange={(e) => setChecklist({ ...checklist, nf: e.target.checked })} /> NF impressa
        </label>
        <label className="flex min-h-9 items-center gap-2 text-sm">
          <input type="checkbox" checked={checklist.etiqueta} onChange={(e) => setChecklist({ ...checklist, etiqueta: e.target.checked })} /> Etiqueta
        </label>
        <label className="flex min-h-9 items-center gap-2 text-sm">
          <input type="checkbox" checked={checklist.romaneio} onChange={(e) => setChecklist({ ...checklist, romaneio: e.target.checked })} /> Romaneio
        </label>
        <p className="text-xs text-muted-foreground">Pode expedir sem marcar. A confirmação é digitar EXPEDIR.</p>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button variant="outline" className="h-11 gap-2" asChild>
          <Link to="/expedicao/ficha-conferencia"><Printer className="h-4 w-4" /> Imprimir ficha</Link>
        </Button>
        <Button
          className="h-11 gap-2"
          onClick={onExpedir}
          disabled={pending || lista.length === 0}
          title={previa ? 'Prévia: a expedição não é disparada.' : undefined}
          data-saida-expedir
        >
          <Truck className="h-4 w-4" /> Expedir{lista.length ? ` · ${lista.length} PV · ${pares.toLocaleString('pt-BR')} pares` : ''}
        </Button>
      </div>
    </section>
  );
}

function HojeNoChao({ loading, hoje, onPick }: {
  loading: boolean; hoje: SaidaPedido[]; onPick: (o: SaidaPedido) => void;
}) {
  return (
    <section className="space-y-2" data-saida-hoje>
      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Hoje no chão</p>
      {loading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Carregando pedidos…</p>
      ) : hoje.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">
          Nenhum PV atual aguardando expedição. Os faturados antigos não aparecem nesta lista: digite o número do PV para localizar.
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border bg-card">
          {hoje.map((o) => (
            <li key={o.id}>
              <button type="button" className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left hover:bg-muted/40" onClick={() => onPick(o)}>
                <span>
                  <span className="font-mono font-semibold">{o.order_number ?? '—'}</span>
                  <span className="block text-xs text-muted-foreground">{o.client_name ?? '—'} · {o.total_pairs.toLocaleString('pt-BR')} pares</span>
                </span>
                <Package className="h-4 w-4 text-muted-foreground" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
