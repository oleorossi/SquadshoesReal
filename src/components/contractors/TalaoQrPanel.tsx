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
import { formatQty as formatQtyShort, kitLinhas, kitPayload, linhaQty, validateKit, type KitLinha } from '@/lib/talaoKit';
import {
  buscarTalao, opcoesTalao, useConferirTalao, useEnviarTaloes, useTalaoPainel, useTalaoSugestao,
} from '@/hooks/useTalaoPrestador';
import { uploadSignedReceiptPhoto } from '@/lib/serviceOrderStock';
import { printTalaoRomaneio } from '@/lib/printTalaoRomaneio';
import { envioParcialStore, useEnvioParcial } from '@/hooks/useEnvioParcial';
import { EnvioParcialEditor, OpcoesTalaoLista, RemessasResumo, SaldoFabricaChips } from '@/components/contractors/TalaoParcialViews';
import { formatCurrency, cn } from '@/lib/utils';
import { formatDateBR } from '@/lib/dateOnly';
import {
  DEFECT_REASONS, PRICE_SOURCE_LABEL, addToEnvio, conferenciaAmount, conferenciaResumo, envioGrade, envioPayload,
  envioQty, envioTotals, pareceTalaoDigitado, rebalanceParcial, remessaParaConferir, stateLabel, validateConferencia,
  validateEnvio, validateEnvioParcial,
  type TalaoCard, type TalaoEnviado, type TalaoEnvioResult,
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

/**
 * Entrada do talão. No iPhone (Safari sem câmera) o campo de DIGITAR é a
 * entrada principal: 06277-T01, 6277-T1, 6277 t1 ou o QR lido por leitor.
 * Digitou só a OP (6277) ou o PV (PV 257): lista os talões para tocar.
 * A câmera fica como opção secundária.
 */
function BipInput({ label, onCard, busyLabel }: { label: string; onCard: (c: TalaoCard) => void; busyLabel?: string }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [scan, setScan] = useState(false);
  const [opcoes, setOpcoes] = useState<(Awaited<ReturnType<typeof opcoesTalao>> & { code: string }) | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const lookup = async (raw: string) => {
    const v = raw.trim();
    if (!v || busy) return;
    setBusy(true);
    try {
      if (pareceTalaoDigitado(v)) {
        onCard(await buscarTalao(v));
        setOpcoes(null);
      } else {
        setOpcoes({ ...(await opcoesTalao(v)), code: v.toUpperCase() });
      }
      setCode('');
    } catch (e) {
      toast.error((e as Error).message || 'Talão não encontrado.');
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  };

  return (
    <div className="space-y-2" data-bip>
      <div className="flex gap-2">
        <form
          className="flex min-w-0 flex-1 gap-2"
          onSubmit={(e) => { e.preventDefault(); void lookup(code); }}
        >
          <Input
            ref={inputRef}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="Ex.: 6277-T1"
            aria-label={label}
            inputMode="text"
            enterKeyHint="search"
            autoCapitalize="characters"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            className="h-12 min-w-0 flex-1 border-2 font-mono text-lg"
            data-bip-input
          />
          <Button type="submit" className="h-12 px-4 text-base" disabled={busy || !code.trim()} data-bip-buscar>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Buscar'}
            <span className="sr-only">{busyLabel ?? 'Buscar talão'}</span>
          </Button>
        </form>
        <Button type="button" variant="outline" className="h-12 w-12 shrink-0 p-0" onClick={() => setScan(true)} aria-label="Ler o QR pela câmera (se o aparelho deixar)" title="Câmera" data-bip-camera>
          <QrCode className="h-5 w-5" />
        </Button>
      </div>
      <p className="text-[11px] text-muted-foreground">
        OP + T + nº (06277-T01, 6277-T1) ou leitor de QR. Só a OP (6277) ou o PV (PV 257) lista os talões.
      </p>
      {opcoes && (
        <OpcoesTalaoLista
          code={opcoes.code} kind={opcoes.kind} total={opcoes.total} taloes={opcoes.taloes}
          onPick={(c) => { onCard(c); }}
          onClose={() => setOpcoes(null)}
        />
      )}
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
  const [done, setDone] = useState<{ result: TalaoEnvioResult; list: TalaoEnviado[]; notes: string; kit: KitLinha[] } | null>(null);
  const [kit, setKit] = useState<KitLinha[]>([]);
  const enviar = useEnviarTaloes();
  // Envio parcial: grade escolhida por talão (sem escolha = o saldo inteiro).
  const grades = useEnvioParcial();
  const [abertoParcial, setAbertoParcial] = useState<string | null>(null);
  useEffect(() => () => envioParcialStore.clear(), []);

  const options = useMemo(
    () => (contractors.data ?? []).filter((c) => c.active && (c.payment_days ?? 0) < 999),
    [contractors.data],
  );
  const contractor = options.find((c) => c.id === contractorId) ?? null;
  const lotIds = useMemo(() => list.map((c) => c.lotId), [list]);
  const sug = useTalaoSugestao(contractorId, lotIds);
  const s = sug.data;
  const kitQ = useKitSugestao(lotIds);
  useEffect(() => {
    setKit((prev) => (lotIds.length ? kitLinhas(kitQ.data?.items ?? [], prev) : []));
  }, [kitQ.data, lotIds.length]);

  const unitPrice = priceText != null && s?.canEditPrice
    ? (Number(priceText.replace(',', '.')) || null)
    : (s?.unitPrice ?? null);
  const dueBackOn = due ?? s?.dueBackOn ?? '';
  const totals = envioTotals(list, unitPrice, grades);
  const errors = validateEnvio({
    contractorId, list, unitPrice, suggestedPrice: s?.unitPrice ?? null,
    canEditPrice: !!s?.canEditPrice, mixed: !!s?.mixed, dueBackOn, today: todayIso(),
  }).concat(validateEnvioParcial(list, grades), validateKit(kit));

  const onCard = (card: TalaoCard) => {
    const r = addToEnvio(list, card);
    if (r.error) toast.error(r.error);
    else {
      setList(r.list);
      toast.success(card.saldo < card.quantity
        ? `${card.codigo} · saldo ${fmt(card.saldo)} de ${fmt(card.quantity)} pares`
        : `${card.codigo} · ${fmt(card.quantity)} pares`);
    }
  };

  const reset = () => {
    setList([]); setPriceText(null); setDue(null); setNotes(''); setRequestId(newId()); setDone(null); setKit([]);
    envioParcialStore.clear(); setAbertoParcial(null);
  };

  const confirm = () => {
    if (!contractorId || errors.length) return;
    enviar.mutate(
      { contractorId, lotIds, unitPrice, dueBackOn, notes: notes.trim() || null, requestId, kit: kitPayload(kit), envio: envioPayload(list, grades) },
      {
        onSuccess: (result) => {
          toast.success(`${result.os} enviada · ${fmt(result.pares ?? totals.pares)} pares`);
          // O romaneio leva o que foi agora e o que ficou na fábrica.
          const sentList = list.map((c) => ({ ...c, envioQty: envioQty(c, grades), envioGrade: envioGrade(c, grades) }));
          setDone({ result, list: sentList, notes: notes.trim(), kit: kit.filter((k) => k.separado && linhaQty(k) > 0) });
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
        {(r.saldoFabrica ?? 0) > 0 && (
          <p className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm" data-saldo-depois>
            Remessa parcial: <b className="tabular-nums">{fmt(r.saldoFabrica ?? 0)}</b> pares ficaram na fábrica
            ({done.list.filter((c) => (c.envioQty ?? c.saldo) < c.saldo).map((c) => `${c.codigo} ${fmt(c.saldo - (c.envioQty ?? c.saldo))}`).join(' · ')}).
            Saem depois com o mesmo QR.
          </p>
        )}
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
        <Select value={contractorId ?? ''} onValueChange={(v) => { setContractorId(v); setPriceText(null); setDue(null); }}>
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
        <SaldoFabricaChips excludeIds={lotIds} onPick={onCard} />
        {list.length === 0 ? (
          <p className="py-3 text-center text-sm text-muted-foreground">Bipe o QR de cada talão que vai para o prestador.</p>
        ) : (
          <ul className="divide-y divide-border" data-lista-envio>
            {list.map((c) => {
              const vai = envioQty(c, grades);
              const parcial = vai < c.quantity;
              const aberto = abertoParcial === c.lotId;
              return (
                <li key={c.lotId} className="space-y-2 py-2" data-talao={c.codigo}>
                  <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-mono text-sm font-semibold">
                        {c.codigo}
                        {parcial && <Badge variant="warning-soft" className="ml-2 align-middle text-[10px]">parcial</Badge>}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {[c.ref, c.color].filter(Boolean).join(' · ')}{c.pv ? ` · ${c.pv}` : ''}
                        {c.sent > 0 ? ` · já foram ${fmt(c.sent)}` : ''}
                      </p>
                    </div>
                    <span className="text-right text-sm font-semibold tabular-nums">
                      {fmt(vai)}
                      {parcial && <span className="block text-[11px] font-normal text-muted-foreground">de {fmt(c.quantity)}</span>}
                    </span>
                    <Button
                      variant="ghost" size="icon" className="h-9 w-9"
                      aria-label={`Tirar ${c.codigo} da lista`}
                      onClick={() => { setList(list.filter((x) => x.lotId !== c.lotId)); envioParcialStore.set(c.lotId, null); }}
                    >
                      <Trash className="h-4 w-4" />
                    </Button>
                  </div>
                  <button
                    type="button"
                    className="text-xs font-semibold text-primary underline-offset-2 hover:underline"
                    onClick={() => setAbertoParcial(aberto ? null : c.lotId)}
                    aria-expanded={aberto}
                    data-abrir-parcial={c.codigo}
                  >
                    {aberto ? 'Fechar grade' : 'Enviar só parte (escolher pares por numeração)'}
                  </button>
                  {aberto && (
                    <EnvioParcialEditor card={c} grade={grades[c.lotId] ?? null} onChange={(g) => envioParcialStore.set(c.lotId, g)} />
                  )}
                </li>
              );
            })}
            <li className="flex justify-between pt-2 text-sm font-semibold">
              <span>{fmt(totals.taloes)} talões</span><span className="tabular-nums">{fmt(totals.pares)} pares</span>
            </li>
          </ul>
        )}
      </div>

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
  // Recebimento parcial: a remessa (OS) que está voltando.
  const [osId, setOsId] = useState<string | null>(null);

  const load = (c: TalaoCard, chosen?: string | null) => {
    const rm = remessaParaConferir(c, chosen ?? null);
    setCard(c); setOsId(rm?.id ?? null); setGood(rm?.pending ?? c.pending); setDefect(0); setLoss(0); setNotes(''); setPhoto(null); setRequestId(newId());
  };

  const rm = card ? remessaParaConferir(card, osId) : null;
  const pending = rm?.pending ?? 0;
  const canConfer = !!card && !!rm && pending > 0;
  const errors = card && canConfer ? validateConferencia({ pending, good, defect, loss, notes }) : [];
  const amount = conferenciaAmount(good, rm?.unitPrice ?? card?.os?.unitPrice ?? null);
  const resumo = conferenciaResumo(pending, good, defect, loss);
  const abertas = card ? card.remessas.filter((r) => r.open && !r.legacy && r.pending > 0) : [];

  const setD = (v: number) => { setGood(rebalanceParcial(pending, good, { defect, loss }, { defect: v, loss })); setDefect(v); };
  const setL = (v: number) => { setGood(rebalanceParcial(pending, good, { defect, loss }, { defect, loss: v })); setLoss(v); };

  const confirm = async () => {
    if (!card || errors.length) return;
    setSending(true);
    try {
      let photoUrl: string | null = null;
      if (photo) photoUrl = (await uploadSignedReceiptPhoto(`talao-${rm?.osNumber ?? card.lotId}`, photo)).url;
      const r = await conferir.mutateAsync({
        lotId: card.lotId, good, defect, loss, notes: notes.trim() || null, photoUrl, requestId,
        // Só manda a OS quando o talão está em mais de uma remessa aberta.
        osId: abertas.length > 1 ? rm?.id ?? null : null,
      });
      const msg = `${card.codigo}: ${fmt(r.good)} ${r.good === 1 ? 'bom' : 'bons'}${r.defect ? ` · ${fmt(r.defect)} ${r.defect === 1 ? 'volta' : 'voltam'} para corrigir` : ''}${r.loss ? ` · ${fmt(r.loss)} ${r.loss === 1 ? 'perdido' : 'perdidos'}` : ''}`;
      const falta = r.pendingTalao ? ` · ainda ${fmt(r.pendingTalao)} com o prestador` : '';
      toast.success(r.faltaTaloes ? `${msg}${falta} · falta ${r.faltaTaloes} talão(ões) na ${r.os}` : `${msg} · ${r.os} completa`);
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
              {(rm ?? card.os)?.contractorName ? `Receber de ${(rm ?? card.os)?.contractorName}` : `Talão ${card.codigo}`}
            </p>
            <p className="text-xs text-muted-foreground">
              {[(rm ?? card.os)?.osNumber, [card.ref, card.color].filter(Boolean).join(' '), (rm ?? card.os)?.sentAt ? `enviada ${formatDateBR((rm ?? card.os)!.sentAt!)}` : null,
                rm && rm.qtySent < card.quantity ? `${fmt(rm.qtySent)} de ${fmt(card.quantity)} pares nesta OS` : `${fmt(card.quantity)} pares`]
                .filter(Boolean).join(' · ')}
            </p>
          </div>
          <RemessasResumo
            card={card}
            selectedId={abertas.length > 1 ? rm?.id ?? null : null}
            onSelect={abertas.length > 1 ? (r) => load(card, r.id) : undefined}
          />
          {abertas.length > 1 && <p className="text-[11px] text-muted-foreground">Este talão está em {abertas.length} OS: toque na que está voltando.</p>}

          {!canConfer ? (
            <div className="space-y-2 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm" role="status">
              <p className="font-semibold">{stateLabel(card)}</p>
              <p>{card.state === 'livre' ? (card.sent > 0 ? `Nada na rua: ${fmt(card.saldo)} pares estão na fábrica para enviar.` : 'Este talão não está na rua.') : card.message}</p>
              {card.os?.legacy && <Link to="/taloes" className="text-sm underline underline-offset-2">Abrir a tela de Talões</Link>}
            </div>
          ) : (
            <>
              <SectionLabel>Talão {card.codigo} · {fmt(pending)} pares com o prestador{rm?.rework ? ` (${fmt(rm.rework)} em retrabalho)` : ''}</SectionLabel>
              <div className="grid grid-cols-3 gap-2">
                <BigNumber label="Bons" value={good} onChange={setGood} max={pending} />
                <BigNumber label="Defeito" hint="retrabalho" value={defect} onChange={setD} max={pending} />
                <BigNumber label="Perda" value={loss} onChange={setL} max={pending} />
              </div>
              <p className={cn('rounded-md px-3 py-2 text-sm', resumo.parcial ? 'border border-warning/40 bg-warning/10' : 'bg-muted/40')} data-resumo-recebimento>
                {resumo.agora === 0 ? 'Digite quantos pares voltaram agora.'
                  : resumo.fecha ? <>Recebendo <b>{fmt(resumo.agora)}</b> · fecha o talão nesta OS.</>
                    : <>Recebimento parcial: <b>{fmt(resumo.agora)}</b> agora · <b>{fmt(resumo.ficam)}</b> continuam com o prestador (confere depois, com o mesmo QR).</>}
              </p>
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
                  <p className="font-display text-xl font-semibold tabular-nums">{fmt(good)} × {formatCurrency(rm?.unitPrice ?? card.os?.unitPrice ?? 0)} = {formatCurrency(amount)}</p>
                  <p className="text-xs text-muted-foreground">Defeito volta para corrigir sem custo; perda segue a regra do prestador no fechamento.</p>
                </div>
              )}

              {errors.length > 0 && (
                <ul className="space-y-1 text-xs text-destructive" role="alert">
                  {errors.map((e) => <li key={e} className="flex items-center gap-1.5"><Warning className="h-3.5 w-3.5" /> {e}</li>)}
                </ul>
              )}
              <Button className="h-12 w-full text-base" disabled={errors.length > 0 || sending} onClick={() => void confirm()} data-confirmar-conferencia>
                {sending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null} {resumo.parcial ? `Confirmar ${fmt(resumo.agora)} pares` : 'Confirmar conferência'}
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
                        // Painel: a remessa DESTA OS (envio parcial: pode haver outras).
                        const street = t.remessa ? (t.remessa.open ? t.remessa.pending : 0) : t.state === 'na_rua' ? t.pending : 0;
                        const enviado = t.remessa?.qtySent ?? t.quantity;
                        return (
                          <tr
                            key={t.lotId}
                            className={cn('border-t border-border', street > 0 && !os.legacy && 'cursor-pointer hover:bg-muted/50')}
                            onClick={() => { if (street > 0 && !os.legacy) load(t, os.id); }}
                            data-linha-talao={t.codigo}
                          >
                            <td className="py-1.5 font-mono">
                              {t.codigo}
                              {enviado < t.quantity && <span className="block font-sans text-[10px] text-muted-foreground">{fmt(enviado)} de {fmt(t.quantity)}{t.saldo > 0 ? ` · ${fmt(t.saldo)} na fábrica` : ''}</span>}
                            </td>
                            <td className="py-1.5 text-right tabular-nums">{fmt(enviado)}</td>
                            <td className="py-1.5 text-right tabular-nums">{back ? fmt(back) : '—'}</td>
                            <td className={cn('py-1.5 text-right tabular-nums', street > 0 && 'font-semibold')}>
                              {fmt(street)}{t.rework ? <span className="ml-1 text-xs text-warning">({t.rework} ret.)</span> : null}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {!os.legacy && os.taloes.some((t) => (t.remessa ? t.remessa.open : t.state === 'na_rua')) && (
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

