/**
 * E4 · Envio e retorno no celular pelo QR do talão (Ateliê → Bipar talão).
 *
 * Enviar: escolhe o prestador, bipa os talões, confere R$/par e data de volta,
 * confirma e imprime o romaneio para assinar. O banco cria a OS oficial (com
 * preço, prazo e um despacho por talão) e a OS de talões com o mesmo número.
 *
 * Receber: bipa o talão que voltou e confere bons, defeito (volta para o
 * prestador corrigir) e perda, com motivo e foto. Vira o retorno canônico da
 * OS: conta a pagar por par bom e entra no fechamento do prestador (E2).
 * Valores só para admin/gerente (o banco devolve o preço só para a gestão).
 *
 * E5: no Enviar, a lista de separação do kit pela ficha (vai na mesma
 * transação do envio e sai no romaneio); aba Material = saldo em poder do
 * prestador, sobra que voltou e ajuste (gestão).
 *
 * E6: com talões bipados, aparece a sugestão de prestador (nota 0–100 com o
 * porquê: pontualidade, defeito e fila). Só sugere; "Usar" preenche o campo.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowCounterClockwise, Camera, CheckCircle, CircleNotch as Loader2, Printer, QrCode, Trash, Truck, Package, Warning, Stack,
} from '@phosphor-icons/react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { QrScanDialog } from '@/components/production/kanban/QrScanDialog';
import { useContractors } from '@/hooks/useContractors';
import { useCurrentUserRoles } from '@/hooks/useUserManagement';
import { useKitSugestao } from '@/hooks/useTalaoKit';
import { KitMaterialView, KitSeparacao } from '@/components/contractors/TalaoKitViews';
import { SugestaoPrestadorCard } from '@/components/contractors/PrestadorSugestao';
import { usePrestadorSugestao } from '@/hooks/usePrestadorSugestao';
import { formatQty as formatQtyShort, kitLinhas, kitPayload, linhaQty, validateKit, type KitLinha } from '@/lib/talaoKit';
import {
  buscarTalao, useConferirTalao, useEnviarTaloes, useTalaoPainel, useTalaoSugestao,
} from '@/hooks/useTalaoPrestador';
import { uploadSignedReceiptPhoto } from '@/lib/serviceOrderStock';
import { printTalaoRomaneio } from '@/lib/printTalaoRomaneio';
import { formatCurrency, cn } from '@/lib/utils';
import { formatDateBR } from '@/lib/dateOnly';
import {
  DEFECT_REASONS, PRICE_SOURCE_LABEL, addToEnvio, conferenciaAmount, envioTotals,
  rebalanceGood, stateLabel, validateConferencia, validateEnvio,
  type TalaoCard, type TalaoEnvioResult,
} from '@/lib/talaoPrestador';

type Mode = 'enviar' | 'receber' | 'material';
const fmt = (n: number) => n.toLocaleString('pt-BR');
const todayIso = () => new Date().toLocaleDateString('sv-SE');
const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);

export function TalaoQrPanel() {
  const [mode, setMode] = useState<Mode>('enviar');
  const { data: roles = [] } = useCurrentUserRoles();
  const canManage = roles.some((r) => r.role === 'admin' || r.role === 'gerente');
  return (
    <section className={cn('mx-auto w-full space-y-4', mode === 'material' ? 'max-w-5xl' : 'max-w-3xl')} data-talao-qr>
      <div className="grid grid-cols-3 gap-1 rounded-lg border border-border bg-muted/40 p-1" role="tablist" aria-label="Bipar talão">
        {([
          { id: 'enviar', label: 'Enviar', icon: Truck },
          { id: 'receber', label: 'Receber', icon: Package },
          { id: 'material', label: 'Material', icon: Stack },
        ] as const).map((m) => (
          <button
            key={m.id}
            type="button"
            role="tab"
            aria-selected={mode === m.id}
            data-modo={m.id}
            onClick={() => setMode(m.id)}
            className={cn(
              'flex min-h-11 items-center justify-center gap-2 rounded-md text-sm font-semibold transition-colors',
              mode === m.id ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <m.icon className="h-4 w-4" /> {m.label}
          </button>
        ))}
      </div>
      {mode === 'enviar' ? <EnvioView /> : mode === 'receber' ? <ConferenciaView /> : <KitMaterialView canManage={canManage} />}
    </section>
  );
}

function BipInput({ label, onCard, busyLabel }: { label: string; onCard: (c: TalaoCard) => void; busyLabel?: string }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [scan, setScan] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const lookup = async (raw: string) => {
    const v = raw.trim();
    if (!v || busy) return;
    setBusy(true);
    try {
      onCard(await buscarTalao(v));
      setCode('');
    } catch (e) {
      toast.error((e as Error).message || 'Talão não encontrado.');
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  };

  return (
    <div className="flex gap-2">
      <form
        className="flex min-w-0 flex-1 gap-2"
        onSubmit={(e) => { e.preventDefault(); void lookup(code); }}
      >
        <Input
          ref={inputRef}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="Bipe o QR ou digite 0412-T01"
          aria-label={label}
          inputMode="text"
          autoCapitalize="characters"
          className="h-11 min-w-0 flex-1 font-mono"
          data-bip-input
        />
        <Button type="submit" variant="outline" className="h-11" disabled={busy || !code.trim()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'OK'}
          <span className="sr-only">{busyLabel ?? 'Buscar talão'}</span>
        </Button>
      </form>
      <Button type="button" className="h-11 gap-2" onClick={() => setScan(true)} aria-label="Abrir a câmera para bipar o QR">
        <QrCode className="h-5 w-5" /> <span className="hidden sm:inline">Câmera</span>
      </Button>
      <QrScanDialog open={scan} onClose={() => setScan(false)} onDetect={(raw) => { setScan(false); void lookup(raw); }} />
    </div>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{children}</p>;
}

// ─────────────────────────────── Enviar ───────────────────────────────

function EnvioView() {
  const contractors = useContractors();
  const [contractorId, setContractorId] = useState<string | null>(null);
  const [list, setList] = useState<TalaoCard[]>([]);
  const [priceText, setPriceText] = useState<string | null>(null);
  const [due, setDue] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [requestId, setRequestId] = useState(newId);
  const [done, setDone] = useState<{ result: TalaoEnvioResult; list: TalaoCard[]; notes: string; kit: KitLinha[] } | null>(null);
  const [kit, setKit] = useState<KitLinha[]>([]);
  const enviar = useEnviarTaloes();

  const options = useMemo(
    () => (contractors.data ?? []).filter((c) => c.active && (c.payment_days ?? 0) < 999),
    [contractors.data],
  );
  const contractor = options.find((c) => c.id === contractorId) ?? null;
  const lotIds = useMemo(() => list.map((c) => c.lotId), [list]);
  const sug = useTalaoSugestao(contractorId, lotIds);
  const s = sug.data;
  const kitQ = useKitSugestao(lotIds);
  const rankQ = usePrestadorSugestao(lotIds);
  const choose = (id: string) => { setContractorId(id); setPriceText(null); setDue(null); };
  useEffect(() => {
    setKit((prev) => (lotIds.length ? kitLinhas(kitQ.data?.items ?? [], prev) : []));
  }, [kitQ.data, lotIds.length]);

  const unitPrice = priceText != null && s?.canEditPrice
    ? (Number(priceText.replace(',', '.')) || null)
    : (s?.unitPrice ?? null);
  const dueBackOn = due ?? s?.dueBackOn ?? '';
  const totals = envioTotals(list, unitPrice);
  const errors = validateEnvio({
    contractorId, list, unitPrice, suggestedPrice: s?.unitPrice ?? null,
    canEditPrice: !!s?.canEditPrice, mixed: !!s?.mixed, dueBackOn, today: todayIso(),
  }).concat(validateKit(kit));

  const onCard = (card: TalaoCard) => {
    const r = addToEnvio(list, card);
    if (r.error) toast.error(r.error);
    else { setList(r.list); toast.success(`${card.codigo} · ${fmt(card.quantity)} pares`); }
  };

  const reset = () => {
    setList([]); setPriceText(null); setDue(null); setNotes(''); setRequestId(newId()); setDone(null); setKit([]);
  };

  const confirm = () => {
    if (!contractorId || errors.length) return;
    enviar.mutate(
      { contractorId, lotIds, unitPrice, dueBackOn, notes: notes.trim() || null, requestId, kit: kitPayload(kit) },
      {
        onSuccess: (result) => {
          toast.success(`${result.os} enviada · ${fmt(result.pares ?? totals.pares)} pares`);
          setDone({ result, list, notes: notes.trim(), kit: kit.filter((k) => k.separado && linhaQty(k) > 0) });
        },
        onError: (e) => toast.error((e as Error).message),
      },
    );
  };

  if (done) {
    const r = done.result;
    const romaneio = () => printTalaoRomaneio({
      osNumber: r.os,
      contractorName: r.contractorName ?? contractor?.trade_name ?? contractor?.name ?? 'Prestador',
      sentAt: todayIso(),
      dueBackOn: r.dueBackOn ?? dueBackOn,
      taloes: done.list,
      unitPrice: s?.canEditPrice ? (r.unitPrice ?? unitPrice) : null,
      notes: done.notes || null,
      kit: done.kit.map((k) => ({ name: k.name, unit: k.unit, quantity: linhaQty(k) })),
    });
    return (
      <div className="space-y-4 rounded-lg border border-success/40 bg-success/10 p-4" data-envio-ok>
        <p className="flex items-center gap-2 font-display text-lg font-semibold">
          <CheckCircle className="h-6 w-6 text-success" weight="fill" /> {r.os} enviada
        </p>
        <p className="text-sm">
          {r.contractorName ?? contractor?.name} · {fmt(r.taloes)} talões · {fmt(r.pares ?? totals.pares)} pares · volta {formatDateBR(r.dueBackOn ?? dueBackOn)}
        </p>
        {done.kit.length > 0 && (
          <p className="text-sm" data-kit-enviado>
            Kit em poder do prestador: {done.kit.map((k) => `${k.name} ${formatQtyShort(linhaQty(k), k.unit)}`).join(' · ')}
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          A OS já está no Quadro, na rua. Imprima o romaneio para o prestador assinar.
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          <Button className="h-11 gap-2" onClick={romaneio}><Printer className="h-4 w-4" /> Imprimir romaneio</Button>
          <Button variant="outline" className="h-11 gap-2" onClick={reset}><ArrowCounterClockwise className="h-4 w-4" /> Novo envio</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4" data-envio>
      <div className="space-y-1.5">
        <SectionLabel>Prestador</SectionLabel>
        <Select value={contractorId ?? ''} onValueChange={choose}>
          <SelectTrigger className="h-11" aria-label="Prestador" data-prestador>
            <SelectValue placeholder={contractors.isLoading ? 'Carregando…' : 'Escolha o prestador'} />
          </SelectTrigger>
          <SelectContent>
            {options.map((c) => (
              <SelectItem key={c.id} value={c.id}>{c.trade_name || c.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-2 rounded-lg border border-border bg-card p-3">
        <SectionLabel>Talões bipados</SectionLabel>
        <BipInput label="Código do talão a enviar" onCard={onCard} />
        {list.length === 0 ? (
          <p className="py-3 text-center text-sm text-muted-foreground">Bipe o QR de cada talão que vai para o prestador.</p>
        ) : (
          <ul className="divide-y divide-border" data-lista-envio>
            {list.map((c) => (
              <li key={c.lotId} className="flex items-center gap-3 py-2" data-talao={c.codigo}>
                <div className="min-w-0 flex-1">
                  <p className="font-mono text-sm font-semibold">{c.codigo}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {[c.ref, c.color].filter(Boolean).join(' · ')}{c.pv ? ` · ${c.pv}` : ''}
                  </p>
                </div>
                <span className="text-sm font-semibold tabular-nums">{fmt(c.quantity)}</span>
                <Button
                  variant="ghost" size="icon" className="h-9 w-9"
                  aria-label={`Tirar ${c.codigo} da lista`}
                  onClick={() => setList(list.filter((x) => x.lotId !== c.lotId))}
                >
                  <Trash className="h-4 w-4" />
                </Button>
              </li>
            ))}
            <li className="flex justify-between pt-2 text-sm font-semibold">
              <span>{fmt(totals.taloes)} talões</span><span className="tabular-nums">{fmt(totals.pares)} pares</span>
            </li>
          </ul>
        )}
      </div>

      {list.length > 0 && (
        <SugestaoPrestadorCard
          sugestao={rankQ.data}
          loading={rankQ.isFetching}
          chosenId={contractorId}
          onChoose={choose}
        />
      )}

      {list.length > 0 && (
        <KitSeparacao
          pares={totals.pares}
          linhas={kit}
          semKit={kitQ.data?.semKit ?? []}
          loading={kitQ.isFetching && !kitQ.data}
          onChange={setKit}
        />
      )}

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="talao-preco" className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Preço/par</Label>
          <Input
            id="talao-preco"
            className="h-11 tabular-nums"
            inputMode="decimal"
            disabled={!s?.canEditPrice}
            value={priceText ?? (s?.unitPrice != null ? s.unitPrice.toFixed(2).replace('.', ',') : '')}
            onChange={(e) => setPriceText(e.target.value)}
            placeholder={contractorId ? 'sem tarifa' : '—'}
          />
          <p className="text-[11px] text-muted-foreground" data-preco-origem>
            {!contractorId ? 'Escolha o prestador.'
              : s?.mixed ? 'Referências com preços diferentes.'
                : s?.unitPrice != null ? (PRICE_SOURCE_LABEL[s.source ?? ''] ?? 'tabela') + (s.canEditPrice ? '' : ' · só a gestão altera')
                  : s?.canEditPrice ? 'Sem tarifa: informe o R$/par.' : 'Sem tarifa: peça à gestão.'}
          </p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="talao-volta" className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Volta até</Label>
          <Input id="talao-volta" type="date" className="h-11" min={todayIso()} value={dueBackOn} onChange={(e) => setDue(e.target.value)} />
          <p className="text-[11px] text-muted-foreground">{s ? `${s.leadDays} dias úteis${contractor?.default_lead_days ? ' (cadastro)' : ''}` : ' '}</p>
        </div>
      </div>

      <div className="space-y-1.5">
        <SectionLabel>Documento</SectionLabel>
        <div className="space-y-1 rounded-lg border border-border bg-card p-3 text-sm">
          <label className="flex items-center gap-2"><input type="radio" checked readOnly aria-label="Romaneio de remessa" /> Romaneio de remessa (assinatura)</label>
          <label className="flex items-center gap-2 text-muted-foreground"><input type="radio" disabled aria-label="NF-e de remessa" /> NF-e de remessa 5901 <span className="text-xs">(etapa fiscal)</span></label>
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="talao-obs" className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Observação (opcional)</Label>
        <Textarea id="talao-obs" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ex.: levar o elástico na quinta" />
      </div>

      {list.length > 0 && contractorId && errors.length > 0 && (
        <ul className="space-y-1 text-xs text-destructive" role="alert" data-erros-envio>
          {errors.map((e) => <li key={e} className="flex items-center gap-1.5"><Warning className="h-3.5 w-3.5" /> {e}</li>)}
        </ul>
      )}

      <Button className="h-12 w-full text-base" disabled={errors.length > 0 || enviar.isPending || sug.isFetching || kitQ.isFetching} onClick={confirm} data-confirmar-envio>
        {enviar.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
        Confirmar envio{totals.pares ? ` · ${fmt(totals.pares)} pares` : ''}{totals.total != null && s?.canEditPrice ? ` · ${formatCurrency(totals.total)}` : ''}
      </Button>
      <p className="text-xs text-muted-foreground">
        Gera a OS com preço e prazo, põe os talões na rua (Quadro), registra o kit marcado como em poder do prestador e imprime o romaneio. Não mexe no estoque.
      </p>
    </div>
  );
}

// ─────────────────────────────── Receber ───────────────────────────────

function ConferenciaView() {
  const painel = useTalaoPainel();
  const conferir = useConferirTalao();
  const [card, setCard] = useState<TalaoCard | null>(null);
  const [good, setGood] = useState(0);
  const [defect, setDefect] = useState(0);
  const [loss, setLoss] = useState(0);
  const [notes, setNotes] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [requestId, setRequestId] = useState(newId);
  const [sending, setSending] = useState(false);
  const [last, setLast] = useState<string | null>(null);

  const load = (c: TalaoCard) => {
    setCard(c); setGood(c.pending); setDefect(0); setLoss(0); setNotes(''); setPhoto(null); setRequestId(newId());
  };

  const canConfer = card?.state === 'na_rua' && card.os && !card.os.legacy && card.pending > 0;
  const errors = card && canConfer ? validateConferencia({ pending: card.pending, good, defect, loss, notes }) : [];
  const amount = conferenciaAmount(good, card?.os?.unitPrice ?? null);

  const setD = (v: number) => { setDefect(v); if (card) setGood(rebalanceGood(card.pending, v, loss)); };
  const setL = (v: number) => { setLoss(v); if (card) setGood(rebalanceGood(card.pending, defect, v)); };

  const confirm = async () => {
    if (!card || errors.length) return;
    setSending(true);
    try {
      let photoUrl: string | null = null;
      if (photo) photoUrl = (await uploadSignedReceiptPhoto(`talao-${card.os?.osNumber ?? card.lotId}`, photo)).url;
      const r = await conferir.mutateAsync({
        lotId: card.lotId, good, defect, loss, notes: notes.trim() || null, photoUrl, requestId,
      });
      const msg = `${card.codigo}: ${fmt(r.good)} ${r.good === 1 ? 'bom' : 'bons'}${r.defect ? ` · ${fmt(r.defect)} ${r.defect === 1 ? 'volta' : 'voltam'} para corrigir` : ''}${r.loss ? ` · ${fmt(r.loss)} ${r.loss === 1 ? 'perdido' : 'perdidos'}` : ''}`;
      toast.success(r.faltaTaloes ? `${msg} · falta ${r.faltaTaloes} talão(ões) na ${r.os}` : `${msg} · ${r.os} completa`);
      setLast(msg + (r.amount != null ? ` · a pagar ${formatCurrency(r.amount)}` : ''));
      setCard(null);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSending(false);
    }
  };

  const open = painel.data ?? [];
  const today = todayIso();

  return (
    <div className="space-y-4" data-conferencia>
      <BipInput label="Código do talão que voltou" onCard={load} />
      {last && !card && (
        <p className="flex items-center gap-2 rounded-md border border-success/40 bg-success/10 px-3 py-2 text-sm" data-ultima-conferencia>
          <CheckCircle className="h-4 w-4 text-success" weight="fill" /> {last}
        </p>
      )}

      {card && (
        <div className="space-y-3 rounded-lg border border-border bg-card p-4" data-cartao-conferencia={card.codigo}>
          <div>
            <p className="font-display text-lg font-semibold">
              {card.os?.contractorName ? `Receber de ${card.os.contractorName}` : `Talão ${card.codigo}`}
            </p>
            <p className="text-xs text-muted-foreground">
              {[card.os?.osNumber, [card.ref, card.color].filter(Boolean).join(' '), card.os?.sentAt ? `enviada ${formatDateBR(card.os.sentAt)}` : null, `${fmt(card.quantity)} pares`]
                .filter(Boolean).join(' · ')}
            </p>
          </div>

          {!canConfer ? (
            <div className="space-y-2 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm" role="status">
              <p className="font-semibold">{stateLabel(card)}</p>
              <p>{card.state === 'livre' ? 'Este talão não está na rua.' : card.message}</p>
              {card.os?.legacy && <Link to="/taloes" className="text-sm underline underline-offset-2">Abrir a tela de Talões</Link>}
            </div>
          ) : (
            <>
              <SectionLabel>Talão {card.codigo} · {fmt(card.pending)} pares com o prestador{card.rework ? ` (${fmt(card.rework)} em retrabalho)` : ''}</SectionLabel>
              <div className="grid grid-cols-3 gap-2">
                <BigNumber label="Bons" value={good} onChange={setGood} max={card.pending} />
                <BigNumber label="Defeito" hint="retrabalho" value={defect} onChange={setD} max={card.pending} />
                <BigNumber label="Perda" value={loss} onChange={setL} max={card.pending} />
              </div>
              {defect > 0 && (
                <div className="space-y-2" data-defeito>
                  <div className="flex flex-wrap gap-1.5">
                    {DEFECT_REASONS.map((r) => (
                      <button
                        key={r} type="button"
                        onClick={() => setNotes(notes.includes(r) ? notes : [notes.trim(), r].filter(Boolean).join(', '))}
                        className={cn('min-h-9 rounded-full border px-3 text-xs', notes.includes(r) ? 'border-warning bg-warning/15 font-semibold' : 'border-border text-muted-foreground')}
                      >{r}</button>
                    ))}
                  </div>
                  <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Qual é o defeito?" aria-label="Motivo do defeito" className="h-11" />
                </div>
              )}
              <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-dashed border-border px-3 text-sm text-muted-foreground">
                <Camera className="h-4 w-4" /> {photo ? photo.name : 'Foto (opcional): defeito ou romaneio assinado'}
                <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} aria-label="Foto da conferência" />
              </label>

              {amount != null && (
                <div className="rounded-md border border-border bg-muted/40 p-3" data-a-pagar>
                  <SectionLabel>A pagar deste retorno</SectionLabel>
                  <p className="font-display text-xl font-semibold tabular-nums">{fmt(good)} × {formatCurrency(card.os?.unitPrice ?? 0)} = {formatCurrency(amount)}</p>
                  <p className="text-xs text-muted-foreground">Defeito volta para corrigir sem custo; perda segue a regra do prestador no fechamento.</p>
                </div>
              )}

              {errors.length > 0 && (
                <ul className="space-y-1 text-xs text-destructive" role="alert">
                  {errors.map((e) => <li key={e} className="flex items-center gap-1.5"><Warning className="h-3.5 w-3.5" /> {e}</li>)}
                </ul>
              )}
              <Button className="h-12 w-full text-base" disabled={errors.length > 0 || sending} onClick={() => void confirm()} data-confirmar-conferencia>
                {sending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null} Confirmar conferência
              </Button>
              <p className="text-xs text-muted-foreground">Lança o retorno na OS, gera a conta a pagar dos bons e entra no fechamento do prestador.</p>
            </>
          )}
          <Button variant="ghost" className="w-full" onClick={() => setCard(null)}>Fechar</Button>
        </div>
      )}

      <div className="space-y-2" data-na-rua-taloes>
        <SectionLabel>Na rua por talão</SectionLabel>
        {painel.isLoading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Lendo as OS…</p>
        ) : painel.isError ? (
          <p className="text-sm text-destructive" role="alert">A lista não carregou.</p>
        ) : open.length === 0 ? (
          <p className="rounded-md border border-dashed border-border p-4 text-center text-sm text-muted-foreground">Nenhum talão na rua.</p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {open.map((os) => {
              const late = os.dueBackOn != null && os.dueBackOn < today;
              return (
                <div key={os.id} className="rounded-lg border border-border bg-card p-3" data-os-talao={os.osNumber}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold">{os.osNumber} · {os.contractorName}</p>
                      <p className="text-xs text-muted-foreground">
                        {os.sentAt ? `saiu ${formatDateBR(os.sentAt)}` : ''}{os.dueBackOn ? ` · volta ${formatDateBR(os.dueBackOn)}` : ''}
                      </p>
                    </div>
                    {os.legacy ? <Badge variant="outline">sem preço</Badge>
                      : late ? <Badge variant="destructive-soft">atrasada</Badge> : null}
                  </div>
                  <table className="mt-2 w-full text-sm">
                    <thead>
                      <tr className="text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                        <th className="py-1 font-medium">Talão</th><th className="py-1 text-right font-medium">Enviado</th>
                        <th className="py-1 text-right font-medium">Voltou</th><th className="py-1 text-right font-medium">Na rua</th>
                      </tr>
                    </thead>
                    <tbody>
                      {os.taloes.map((t) => {
                        const back = t.returned.good + t.returned.loss;
                        const street = t.state === 'na_rua' ? t.pending : 0;
                        return (
                          <tr
                            key={t.lotId}
                            className={cn('border-t border-border', street > 0 && !os.legacy && 'cursor-pointer hover:bg-muted/50')}
                            onClick={() => { if (street > 0 && !os.legacy) load(t); }}
                            data-linha-talao={t.codigo}
                          >
                            <td className="py-1.5 font-mono">{t.codigo}</td>
                            <td className="py-1.5 text-right tabular-nums">{fmt(t.quantity)}</td>
                            <td className="py-1.5 text-right tabular-nums">{back ? fmt(back) : '—'}</td>
                            <td className={cn('py-1.5 text-right tabular-nums', street > 0 && 'font-semibold')}>
                              {fmt(street)}{t.rework ? <span className="ml-1 text-xs text-warning">({t.rework} ret.)</span> : null}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {!os.legacy && os.taloes.some((t) => t.state === 'na_rua') && (
                    <p className="mt-1 text-[11px] text-muted-foreground">Toque num talão para conferir.</p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function BigNumber({ label, hint, value, onChange, max }: {
  label: string; hint?: string; value: number; onChange: (v: number) => void; max: number;
}) {
  return (
    <label className="block space-y-1">
      <span className="block min-h-8 text-xs leading-tight text-muted-foreground">{label}{hint ? <span className="block text-[10px]">({hint})</span> : null}</span>
      <Input
        type="number"
        inputMode="numeric"
        min={0}
        max={max}
        value={Number.isFinite(value) ? String(value) : ''}
        onChange={(e) => onChange(Math.max(0, Math.trunc(Number(e.target.value) || 0)))}
        onFocus={(e) => e.currentTarget.select()}
        className="h-16 text-center font-display text-3xl font-semibold tabular-nums"
        aria-label={label}
      />
    </label>
  );
}

