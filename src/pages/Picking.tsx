import { useState, useRef, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent } from '@/components/ui/card';
import { Panel } from '@/components/ui/panel';
import { StatCard, StatGrid } from '@/components/ui/stat-card';
import { EmptyState } from '@/components/ui/empty-state';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SearchableSelect } from '@/components/ui/searchable-select';
import { Progress } from '@/components/ui/progress';
import { ClipboardText as ClipboardCheck, Plus, ArrowLeft, Scan as ScanLine, CircleNotch as Loader2, CheckCircle as CheckCircle2, Trash as Trash2, Warning as AlertTriangle, Play, X, CaretRight as ChevronRight, Package } from '@phosphor-icons/react';
import { format } from 'date-fns';
import { toast } from 'sonner';
import { EditorialPageHeader } from '@/components/layout/EditorialPageHeader';
import DeleteConfirmButton from '@/components/ui/delete-confirm-button';

type PickingStatus = 'aberta' | 'em_separacao' | 'conferida' | 'divergencia' | 'concluida' | 'cancelada';

const STATUS_COLOR: Record<string, string> = {
  aberta: 'bg-blue-500/10 text-blue-600 border-blue-500/30',
  em_separacao: 'bg-amber-500/10 text-amber-600 border-amber-500/30',
  conferida: 'bg-indigo-500/10 text-indigo-600 border-indigo-500/30',
  divergencia: 'bg-destructive/10 text-destructive border-destructive/30',
  concluida: 'bg-emerald-500/10 text-emerald-600 border-emerald-500/30',
  cancelada: 'bg-muted text-muted-foreground border-border',
};

export default function Picking() {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  if (selectedId) {
    return <PickingSession id={selectedId} onBack={() => setSelectedId(null)} />;
  }

  return (
    <div className="space-y-4">
      <PickingList onOpen={setSelectedId} onCreate={() => setCreating(true)} />
      <NewSessionDialog
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(id) => { setCreating(false); setSelectedId(id); }}
      />
    </div>
  );
}

function PickingList({ onOpen, onCreate }: { onOpen: (id: string) => void; onCreate: () => void }) {
  const { data: items = [], isLoading } = useQuery({
    queryKey: ['picking_sessions'],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from('picking_sessions')
        .select('*, sale_orders(order_number, client_name)')
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) throw error;
      return data || [];
    },
  });

  return (
    <>
      <EditorialPageHeader
        sectionLabel="LOGÍSTICA · SEPARAÇÃO"
        title="Picking · Separação"
        description="Sessões de separação com bipagem EAN. Selecione um pedido pra começar."
        actions={
          <Button onClick={onCreate} className="gap-1.5">
            <Plus className="h-4 w-4" /> Nova Sessão
          </Button>
        }
      />

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Carregando…</p>
      ) : items.length === 0 ? (
        <Panel flush>
          <EmptyState
            icon={ClipboardCheck}
            title="Nenhuma sessão de picking"
            description="Crie a primeira sessão de separação para começar a bipagem."
            action={<Button variant="outline" size="sm" onClick={onCreate}>Criar primeira sessão</Button>}
          />
        </Panel>
      ) : (
        <div className="space-y-2">
          {items.map((r: any) => {
            const progress = r.total_pairs > 0 ? Math.round((r.total_volumes / r.total_pairs) * 100) : 0;
            return (
              <Card key={r.id} className="cursor-pointer hover:shadow-md transition-shadow" onClick={() => onOpen(r.id)}>
                <CardContent className="p-3 flex items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono font-bold text-xs">{r.session_number}</span>
                      <Badge variant="outline" className={`text-xs capitalize ${STATUS_COLOR[r.status]}`}>
                        {r.status.replace('_', ' ')}
                      </Badge>
                      <Badge variant="outline" className="text-xs capitalize">{r.picking_type}</Badge>
                      {r.sale_orders?.order_number && (
                        <span className="text-xs text-muted-foreground">
                          {r.sale_orders.order_number} · {r.sale_orders.client_name}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {r.total_pairs} pares · {r.total_volumes} volumes · {r.total_weight_kg} kg
                      {r.started_at && ` · iniciada ${format(new Date(r.started_at), 'dd/MM HH:mm')}`}
                    </p>
                  </div>
                  <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0" />
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}

function PickingSession({ id, onBack }: { id: string; onBack: () => void }) {
  const qc = useQueryClient();
  const [confirmCommit, setConfirmCommit] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);

  const { data: session } = useQuery({
    queryKey: ['picking_session', id],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from('picking_sessions')
        .select('*, sale_orders(order_number, client_name)')
        .eq('id', id).single();
      if (error) throw error;
      return data;
    },
  });

  const { data: items = [] } = useQuery({
    queryKey: ['picking_items', id],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from('picking_items')
        // products NÃO tem code/ean nesse schema (EAN mora em technical_sheets);
        // o select antigo errava em runtime. Usa colunas reais (sku/location).
        .select('*, products(name, sku, color, unit, location), technical_sheets:reference_id(name)')
        .eq('picking_session_id', id)
        // Coleta ordenada por endereço de prateleira (bin) pra rota curta;
        // itens sem bin caem pro fim.
        .order('bin_location', { ascending: true, nullsFirst: false })
        .order('created_at', { ascending: true });
      if (error) throw error;
      return data || [];
    },
  });

  const updateStatus = useMutation({
    mutationFn: async (newStatus: PickingStatus) => {
      const patch: any = { status: newStatus };
      if (newStatus === 'em_separacao' && !session?.started_at) {
        patch.started_at = new Date().toISOString();
      }
      if (newStatus === 'concluida') {
        patch.completed_at = new Date().toISOString();
      }
      const { error } = await (supabase as any).from('picking_sessions').update(patch).eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['picking_session', id] });
      qc.invalidateQueries({ queryKey: ['picking_sessions'] });
      toast.success('Status atualizado.');
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Separar tudo por botão (sem leitor): marca picked_qty = expected_qty em
  // todos os itens ainda pendentes. Depois é só "Dar baixa no estoque".
  const bulkFill = useMutation({
    mutationFn: async () => {
      const pend = items.filter((it: any) => Number(it.picked_qty) < Number(it.expected_qty));
      for (const it of pend) {
        const { error } = await (supabase as any)
          .from('picking_items')
          .update({ picked_qty: it.expected_qty, picked_at: new Date().toISOString(), status: 'separado' })
          .eq('id', it.id);
        if (error) throw error;
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['picking_items', id] });
      toast.success('Tudo marcado como separado.');
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Baixa de estoque real (idempotente, por delta) via RPC.
  const commitStock = useMutation({
    mutationFn: async () => {
      const { data, error } = await (supabase as any).rpc('commit_picking_session', { p_session_id: id });
      if (error) throw new Error(error.message);
      return data as { committed_count: number; skipped_count: number; insufficient: string[] };
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['picking_items', id] });
      qc.invalidateQueries({ queryKey: ['picking_session', id] });
      qc.invalidateQueries({ queryKey: ['picking_sessions'] });
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['stock_movements'] });
      qc.invalidateQueries({ queryKey: ['material_reservations'] });
      qc.invalidateQueries({ queryKey: ['picking_active_sale_orders'] });
      const c = res?.committed_count ?? 0;
      const s = res?.skipped_count ?? 0;
      if (c === 0 && s === 0) toast.info('Nada novo pra dar baixa.');
      else if (s > 0) toast.warning(`Baixa parcial: ${c} item(ns) debitado(s), ${s} sem estoque suficiente.`, { duration: 10000 });
      else toast.success(`Baixa concluída — ${c} item(ns) debitado(s) do estoque.`);
    },
    onError: (e: Error) => toast.error(`Erro na baixa: ${e.message}`),
  });

  if (!session) return <p className="p-6 text-sm text-muted-foreground">Carregando…</p>;

  const totalExpected = items.reduce((acc: number, it: any) => acc + Number(it.expected_qty), 0);
  const totalPicked = items.reduce((acc: number, it: any) => acc + Number(it.picked_qty), 0);
  const totalConferred = items.reduce((acc: number, it: any) => acc + Number(it.conferred_qty), 0);
  const pickProgress = totalExpected > 0 ? (totalPicked / totalExpected) * 100 : 0;
  const confProgress = totalPicked > 0 ? (totalConferred / totalPicked) * 100 : 0;

  const committed = !!session.stock_committed_at;
  const hasPendingPick = items.some((it: any) => Number(it.picked_qty) < Number(it.expected_qty));
  // Algo separado mas ainda não debitado do estoque.
  const hasUncommitted = items.some((it: any) => Number(it.picked_qty) > Number(it.committed_qty ?? 0));

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="icon" onClick={onBack}><ArrowLeft className="h-4 w-4" /></Button>
          <div>
            <h1 className="text-xl font-bold flex items-center gap-2">
              <ClipboardCheck className="h-5 w-5 text-primary" /> {session.session_number}
              <Badge variant="outline" className={`text-xs capitalize ${STATUS_COLOR[session.status]}`}>
                {session.status.replace('_', ' ')}
              </Badge>
            </h1>
            <p className="text-xs text-muted-foreground">
              {session.sale_orders?.order_number ? `${session.sale_orders.order_number} · ${session.sale_orders.client_name}` : 'Sem PV vinculado'}
              {session.started_at && ` · iniciada ${format(new Date(session.started_at), 'dd/MM HH:mm')}`}
              {committed && ` · baixa dada ${format(new Date(session.stock_committed_at), 'dd/MM HH:mm')}`}
            </p>
          </div>
        </div>
        <div className="flex gap-1.5">
          {session.status === 'em_separacao' && hasPendingPick && (
            <Button size="sm" variant="outline" className="gap-1.5"
              onClick={() => bulkFill.mutate()} disabled={bulkFill.isPending}>
              {bulkFill.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />} Separar tudo
            </Button>
          )}
          {!['concluida', 'cancelada'].includes(session.status) && hasUncommitted && (
            <Button size="sm" className="gap-1.5"
              onClick={() => setConfirmCommit(true)}
              disabled={commitStock.isPending}>
              {commitStock.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Package className="h-3.5 w-3.5" />} Dar baixa no estoque
            </Button>
          )}
          {session.status === 'aberta' && (
            <Button size="sm" className="gap-1.5" onClick={() => updateStatus.mutate('em_separacao')}>
              <Play className="h-3.5 w-3.5" /> Iniciar separação
            </Button>
          )}
          {session.status === 'em_separacao' && (
            <Button size="sm" className="gap-1.5" onClick={() => updateStatus.mutate('conferida')}
              disabled={totalPicked < totalExpected}>
              <CheckCircle2 className="h-3.5 w-3.5" /> Marcar conferida
            </Button>
          )}
          {session.status === 'conferida' && (
            <Button size="sm" className="gap-1.5" onClick={() => updateStatus.mutate('concluida')}
              disabled={totalConferred < totalPicked}>
              <CheckCircle2 className="h-3.5 w-3.5" /> Finalizar
            </Button>
          )}
          {!['concluida','cancelada'].includes(session.status) && (
            <Button size="sm" variant="outline" className="gap-1.5 text-destructive" onClick={() => setConfirmCancel(true)}>
              <X className="h-3.5 w-3.5" /> Cancelar
            </Button>
          )}
        </div>
      </div>

      <div className="grid sm:grid-cols-3 gap-3">
        <Card>
          <CardContent className="p-3">
            <p className="text-xs font-bold text-muted-foreground uppercase">Esperado</p>
            <p className="text-2xl font-bold">{totalExpected}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3 space-y-1.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold text-muted-foreground uppercase">Separados</p>
              <span className="text-xs font-mono">{totalPicked}/{totalExpected}</span>
            </div>
            <p className="text-2xl font-bold text-amber-600">{totalPicked}</p>
            <Progress value={pickProgress} className="h-1.5" />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3 space-y-1.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold text-muted-foreground uppercase">Conferidos</p>
              <span className="text-xs font-mono">{totalConferred}/{totalPicked}</span>
            </div>
            <p className="text-2xl font-bold text-emerald-600">{totalConferred}</p>
            <Progress value={confProgress} className="h-1.5" />
          </CardContent>
        </Card>
      </div>

      {session.status === 'em_separacao' && (
        <ScannerBar sessionId={id} items={items} />
      )}

      <PickingItemsTable
        sessionId={id}
        items={items}
        sessionStatus={session.status}
      />

      <AlertDialog open={confirmCommit} onOpenChange={setConfirmCommit}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Dar baixa no estoque?</AlertDialogTitle>
            <AlertDialogDescription>
              Os itens separados serão debitados do estoque real. A baixa não é estornada automaticamente.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Voltar</AlertDialogCancel>
            <AlertDialogAction onClick={() => { setConfirmCommit(false); commitStock.mutate(); }}>
              Dar baixa
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmCancel} onOpenChange={setConfirmCancel}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancelar esta sessão?</AlertDialogTitle>
            <AlertDialogDescription>
              A sessão será marcada como cancelada. Esta ação não pode ser revertida.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Voltar</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => { setConfirmCancel(false); updateStatus.mutate('cancelada'); }}
            >
              Cancelar sessão
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function ScannerBar({ sessionId, items }: { sessionId: string; items: any[] }) {
  const qc = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState('');
  const [lastMatch, setLastMatch] = useState<{ ok: boolean; msg: string } | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const pickItem = useMutation({
    // Incremento ATÔMICO no banco (auditoria T4/concorrência): o `picked_qty+1`
    // calculado aqui perdia unidade quando dois leitores bipavam o mesmo item —
    // os dois liam 0 e os dois gravavam 1. A RPC lê sob FOR UPDATE.
    mutationFn: async (item: any) => {
      const { data, error } = await (supabase as any).rpc('pick_item_increment', {
        p_item_id: item.id,
        p_ean: code,
        p_delta: 1,
      });
      if (error) throw error;
      if (data?.ja_completo) {
        throw new Error('Item já estava completo — a bipagem não foi contada.');
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['picking_items', sessionId] });
    },
    onError: (e: Error) => {
      setLastMatch({ ok: false, msg: e.message });
      toast.error(e.message);
    },
  });

  const handleScan = async () => {
    const c = code.trim();
    if (!c) return;
    // Match por SKU do produto ou por código já bipado antes. (EAN por
    // numeração mora em technical_sheets.ean_by_size — fica pra quando houver
    // leitor; hoje o fluxo principal é baixa por botão.)
    const matching = items.find((it: any) => {
      const sku = it.products?.sku;
      return (sku && String(sku) === c) || it.ean_scanned === c;
    });
    if (!matching) {
      setLastMatch({ ok: false, msg: `Código "${c}" não bate com nenhum item desta sessão.` });
      setCode('');
      inputRef.current?.focus();
      return;
    }
    if (Number(matching.picked_qty) >= Number(matching.expected_qty)) {
      setLastMatch({ ok: false, msg: `${matching.products?.name}: já tem ${matching.expected_qty} bipados (esperado).` });
      setCode('');
      inputRef.current?.focus();
      return;
    }
    await pickItem.mutateAsync(matching);
    setLastMatch({ ok: true, msg: `${matching.products?.name}: ${Number(matching.picked_qty) + 1}/${matching.expected_qty}` });
    setCode('');
    inputRef.current?.focus();
  };

  return (
    <Card className="border-primary/30 bg-primary/5">
      <CardContent className="p-3 space-y-2">
        <div className="flex items-center gap-2">
          <ScanLine className="h-5 w-5 text-primary" />
          <Label className="text-sm font-medium flex-1">Bipar EAN / código</Label>
        </div>
        {/* iPhone sem leitor: digitar o código e tocar em Buscar. */}
        <form className="flex gap-2" onSubmit={e => { e.preventDefault(); handleScan(); }}>
          <Input
            ref={inputRef}
            value={code}
            onChange={e => setCode(e.target.value)}
            placeholder="Digite ou bipe o EAN / código"
            className="text-base font-mono h-11 flex-1"
            inputMode="text"
            enterKeyHint="search"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
          />
          <Button type="submit" className="h-11" disabled={!code.trim()}>Buscar</Button>
        </form>
        {lastMatch && (
          <div className={`flex items-center gap-1.5 text-xs rounded px-2 py-1 ${
            lastMatch.ok
              ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
              : 'bg-destructive/10 text-destructive'
          }`}>
            {lastMatch.ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
            {lastMatch.msg}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function PickingItemsTable({
  sessionId, items, sessionStatus,
}: {
  sessionId: string;
  items: any[];
  sessionStatus: string;
}) {
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const editable = !['concluida', 'cancelada'].includes(sessionStatus);

  const updateField = useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: any }) => {
      const { error } = await (supabase as any).from('picking_items').update(patch).eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['picking_items', sessionId] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const delItem = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await (supabase as any).from('picking_items').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['picking_items', sessionId] });
      toast.success('Item removido.');
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="space-y-3">
      <Panel
        eyebrow="LOGÍSTICA · SEPARAÇÃO"
        title={`Itens da separação (${items.length})`}
        actions={editable && (
          <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setAdding(true)}>
            <Plus className="h-3.5 w-3.5" /> Adicionar item
          </Button>
        )}
        flush
      >
      {items.length === 0 ? (
        <EmptyState
          icon={ClipboardCheck}
          title="Nenhum item"
          description="Adicione o que precisa ser separado."
          size="sm"
        />
      ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-muted/40 [&_th]:text-xs [&_th]:font-bold [&_th]:uppercase [&_th]:tracking-wider [&_th]:text-muted-foreground">
                  <th className="text-left p-2">Produto</th>
                  <th className="text-left p-2">Cor / Tam</th>
                  <th className="text-left p-2">Bin</th>
                  <th className="text-right p-2">Esperado</th>
                  <th className="text-right p-2">Picked</th>
                  <th className="text-right p-2">Conferido</th>
                  <th className="text-left p-2">Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {items.map((it: any) => {
                  const ok = Number(it.picked_qty) >= Number(it.expected_qty);
                  return (
                    <tr key={it.id} className="border-b border-border/40">
                      <td className="p-2">
                        <p className="font-medium">{it.products?.name || it.technical_sheets?.name || '—'}</p>
                        <p className="text-xs text-muted-foreground font-mono">
                          {it.products?.sku || it.technical_sheets?.name || it.product_id?.slice(0, 8)}
                          {Number(it.committed_qty ?? 0) > 0 && ` · baixado ${it.committed_qty}`}
                        </p>
                      </td>
                      <td className="p-2">
                        {it.color && <span>{it.color}</span>}
                        {it.size && <span className="text-muted-foreground"> · {it.size}</span>}
                      </td>
                      <td className="p-2">
                        {editable ? (
                          <Input
                            defaultValue={it.bin_location ?? ''}
                            className="h-7 text-xs w-20"
                            onBlur={e => {
                              if (e.target.value !== (it.bin_location ?? '')) {
                                updateField.mutate({ id: it.id, patch: { bin_location: e.target.value } });
                              }
                            }}
                          />
                        ) : (it.bin_location || '—')}
                      </td>
                      <td className="p-2 text-right font-mono">{it.expected_qty}</td>
                      <td className="p-2 text-right">
                        {editable ? (
                          <Input
                            type="number" min={0} max={it.expected_qty * 2}
                            defaultValue={it.picked_qty}
                            className="h-7 text-xs w-16 text-right font-mono"
                            onBlur={e => {
                              const v = +e.target.value;
                              if (v !== Number(it.picked_qty)) {
                                updateField.mutate({
                                  id: it.id,
                                  patch: {
                                    picked_qty: v,
                                    picked_at: v > 0 ? new Date().toISOString() : null,
                                    status: v >= Number(it.expected_qty) ? 'separado' : (v > 0 ? 'em_andamento' : 'pendente'),
                                  },
                                });
                              }
                            }}
                          />
                        ) : (
                          <span className={`font-mono ${ok ? 'text-emerald-600' : 'text-amber-600'}`}>{it.picked_qty}</span>
                        )}
                      </td>
                      <td className="p-2 text-right">
                        {editable ? (
                          <Input
                            type="number" min={0} max={it.picked_qty}
                            defaultValue={it.conferred_qty}
                            className="h-7 text-xs w-16 text-right font-mono"
                            onBlur={e => {
                              const v = +e.target.value;
                              if (v !== Number(it.conferred_qty)) {
                                updateField.mutate({
                                  id: it.id,
                                  patch: {
                                    conferred_qty: v,
                                    conferred_at: v > 0 ? new Date().toISOString() : null,
                                    status: v >= Number(it.picked_qty) && v > 0 ? 'conferido' : 'separado',
                                  },
                                });
                              }
                            }}
                          />
                        ) : (
                          <span className="font-mono">{it.conferred_qty}</span>
                        )}
                      </td>
                      <td className="p-2">
                        <Badge variant="outline" className="text-xs capitalize">{it.status?.replace('_', ' ')}</Badge>
                      </td>
                      <td className="p-2 text-right">
                        {editable && (
                          <DeleteConfirmButton onConfirm={() => delItem.mutate(it.id)} title="Remover item da separação?" description="O item sai da lista de picking. Esta ação não pode ser desfeita." />
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
      )}
      </Panel>

      <AddItemDialog
        sessionId={sessionId}
        open={adding}
        onClose={() => setAdding(false)}
      />
    </div>
  );
}

function AddItemDialog({ sessionId, open, onClose }: { sessionId: string; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [productId, setProductId] = useState('');
  const [expectedQty, setExpectedQty] = useState<number>(1);
  const [color, setColor] = useState('');
  const [size, setSize] = useState('');

  const { data: products = [] } = useQuery({
    queryKey: ['products_for_picking'],
    queryFn: async () => {
      // products.code/ean NÃO existem neste schema (EAN mora em
      // technical_sheets.ean_by_size). Identidade comercial = sku.
      const { data, error } = await (supabase as any)
        .from('products')
        .select('id, name, sku, unit')
        .eq('active', true)
        .order('name')
        .limit(2000);
      if (error) throw error;
      return data || [];
    },
    enabled: open,
  });

  const add = useMutation({
    mutationFn: async () => {
      const { error } = await (supabase as any).from('picking_items').insert({
        picking_session_id: sessionId,
        product_id: productId,
        expected_qty: expectedQty,
        color,
        size,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['picking_items', sessionId] });
      setProductId(''); setExpectedQty(1); setColor(''); setSize('');
      toast.success('Item adicionado.');
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Adicionar item à sessão</DialogTitle>
          <DialogDescription>Escolha o produto e a quantidade esperada para separação.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <div>
            <Label>Produto</Label>
            <SearchableSelect
              value={productId}
              onChange={setProductId}
              options={products.map((p: any) => ({
                value: p.id,
                label: p.name,
                description: p.sku ? `(${p.sku})` : undefined,
                keywords: p.sku || '',
              }))}
              placeholder="Selecionar..."
            />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <Label>Cor</Label>
              <Input value={color} onChange={e => setColor(e.target.value)} />
            </div>
            <div>
              <Label>Tamanho</Label>
              <Input value={size} onChange={e => setSize(e.target.value)} />
            </div>
            <div>
              <Label>Qtd esperada</Label>
              <Input type="number" min={1} value={expectedQty} onChange={e => setExpectedQty(+e.target.value)} />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button onClick={() => add.mutate()} disabled={!productId || expectedQty < 1 || add.isPending}>
            {add.isPending && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Adicionar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function NewSessionDialog({
  open, onClose, onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const [pickingType, setPickingType] = useState('pedido');
  const [saleOrderId, setSaleOrderId] = useState('');
  const [notes, setNotes] = useState('');

  const { data: saleOrders = [] } = useQuery({
    queryKey: ['sale_orders_for_picking'],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from('sale_orders')
        .select('id, order_number, client_name, status')
        // sale_orders canonical statuses (saleOrderStateMachine): só 'Em Produção'
        // é elegível pra picking. 'Aprovado' (inclui a fase derivada Aguardando
        // Cabedal) não entra na sessão — o comentário acima já pedia isso.
        .in('status', ['Em Produção'])
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) throw error;
      return data || [];
    },
    enabled: open,
  });

  const create = useMutation({
    mutationFn: async () => {
      const { data, error } = await (supabase as any)
        .from('picking_sessions')
        .insert({
          picking_type: pickingType,
          sale_order_id: pickingType === 'pedido' ? saleOrderId : null,
          divergence_notes: notes,
          status: 'aberta',
        })
        .select('id').single();
      if (error) throw error;
      const newId = data.id as string;
      // Sessão de PV: puxa os itens das reservas do pedido automaticamente.
      if (pickingType === 'pedido' && saleOrderId) {
        const { data: pop, error: popErr } = await (supabase as any)
          .rpc('populate_picking_session_from_sale_order', { p_session_id: newId });
        if (popErr) throw new Error(`Sessão criada, mas falhou ao puxar itens do PV: ${popErr.message}`);
        return { id: newId, inserted: (pop?.inserted as number) ?? 0 };
      }
      return { id: newId, inserted: 0 };
    },
    onSuccess: (res) => {
      toast.success(res.inserted > 0
        ? `Sessão criada — ${res.inserted} item(ns) puxado(s) do pedido.`
        : 'Sessão criada.');
      setPickingType('pedido'); setSaleOrderId(''); setNotes('');
      onCreated(res.id);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><ClipboardCheck className="h-4 w-4" /> Nova Sessão de Picking</DialogTitle>
          <DialogDescription>Escolha o tipo de separação e, se for por pedido, o PV de origem dos itens.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <div>
            <Label>Tipo de separação</Label>
            <Select value={pickingType} onValueChange={setPickingType}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="pedido">Por Pedido (PV)</SelectItem>
                <SelectItem value="onda">Por Onda</SelectItem>
                <SelectItem value="livre">Livre</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {pickingType === 'pedido' && (
            <div>
              <Label>Pedido de venda</Label>
              <Select value={saleOrderId} onValueChange={setSaleOrderId}>
                <SelectTrigger><SelectValue placeholder="Selecionar PV pronto..." /></SelectTrigger>
                <SelectContent>
                  {saleOrders.map((s: any) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.order_number} — {s.client_name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div>
            <Label>Observações</Label>
            <Textarea rows={2} value={notes} onChange={e => setNotes(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button onClick={() => create.mutate()}
            disabled={create.isPending || (pickingType === 'pedido' && !saleOrderId)}>
            {create.isPending && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Criar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
