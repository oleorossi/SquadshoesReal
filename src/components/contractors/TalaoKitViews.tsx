/**
 * E5 · Kit e material em poder do prestador.
 *
 * KitSeparacao: no Enviar, a lista de separação da ficha técnica para os
 * talões bipados (material de Costura na grade de cada talão). O encarregado
 * marca o que separou e ajusta a quantidade; o que foi marcado vai junto com o
 * envio (mesma transação) e sai no romaneio.
 *
 * KitMaterialView: o "Material em poder do prestador": enviado, consumo
 * previsto (pelos pares que já voltaram), devolvido, em poder e há quantos
 * dias. Registrar a sobra que voltou; ajuste (perda/acerto) só a gestão.
 * Controle de posse: não mexe no estoque. Valores só para admin/gerente.
 */
import { useMemo, useState } from 'react';
import { CheckCircle, CircleNotch as Loader2, Package, Warning, Scissors } from '@phosphor-icons/react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAjustarKit, useDevolverKit, useKitSaldo } from '@/hooks/useTalaoKit';
import { formatCurrency, cn } from '@/lib/utils';
import { formatDateBR } from '@/lib/dateOnly';
import {
  ageTone, devolucaoPayload, formatQty, kitResumo, linhaQty, parseQty, validateDevolucao,
  type KitLinha, type KitSaldoPrestador,
} from '@/lib/talaoKit';

const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);
const fmt = (n: number) => n.toLocaleString('pt-BR');

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{children}</p>;
}

// ─────────────────────────── Lista de separação ───────────────────────────

export function KitSeparacao({
  pares, linhas, semKit, loading, onChange,
}: {
  pares: number;
  linhas: KitLinha[];
  semKit: string[];
  loading: boolean;
  onChange: (l: KitLinha[]) => void;
}) {
  const r = kitResumo(linhas);
  const set = (id: string, patch: Partial<KitLinha>) => onChange(linhas.map((l) => (l.productId === id ? { ...l, ...patch } : l)));
  return (
    <div className="space-y-2 rounded-lg border border-border bg-card p-3" data-kit>
      <div className="flex items-center justify-between gap-2">
        <SectionLabel>Kit que vai junto (da ficha técnica)</SectionLabel>
        {linhas.length > 0 && (
          <Badge variant={r.separados === r.total ? 'success-soft' : 'warning-soft'} data-kit-resumo>
            {r.separados}/{r.total} separados
          </Badge>
        )}
      </div>
      <ul className="divide-y divide-border text-sm">
        <li className="flex items-center gap-3 py-2">
          <Scissors className="h-4 w-4 text-muted-foreground" />
          <span className="flex-1">Cabedal cortado (os talões)</span>
          <span className="font-semibold tabular-nums">{fmt(pares)} pares</span>
          <Badge variant="success-soft">ok</Badge>
        </li>
        {loading && (
          <li className="flex items-center gap-2 py-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Calculando pela ficha…</li>
        )}
        {linhas.map((l) => {
          const q = linhaQty(l);
          return (
            <li key={l.productId} className="flex items-center gap-3 py-2" data-kit-item={l.name}>
              <Checkbox
                checked={l.separado}
                onCheckedChange={(v) => set(l.productId, { separado: v === true })}
                aria-label={`Separado: ${l.name}`}
                className="h-5 w-5"
              />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{l.name}</p>
                <p className="text-[11px] text-muted-foreground">
                  ficha: {formatQty(l.quantity, l.unit)}{l.taloes > 1 ? ` · ${l.taloes} talões` : ''}
                  {l.source === 'ficha_media' ? ' · média da ficha' : ''}
                </p>
              </div>
              <Input
                className={cn('h-10 w-24 text-right tabular-nums', !Number.isFinite(q) && 'border-destructive')}
                inputMode="decimal"
                value={l.qtyText ?? String(l.quantity).replace('.', ',')}
                onChange={(e) => set(l.productId, { qtyText: e.target.value })}
                onFocus={(e) => e.currentTarget.select()}
                aria-label={`Quantidade de ${l.name}`}
              />
              <span className="w-8 text-xs text-muted-foreground">{l.unit}</span>
            </li>
          );
        })}
      </ul>
      {!loading && linhas.length === 0 && pares > 0 && (
        <p className="text-xs text-muted-foreground">A ficha não tem material de Costura: vai só o cabedal cortado.</p>
      )}
      {semKit.length > 0 && linhas.length > 0 && (
        <p className="text-[11px] text-muted-foreground">Sem material de Costura na ficha: {semKit.join(', ')}.</p>
      )}
      {linhas.length > 0 && (
        <p className="text-[11px] text-muted-foreground">Marque o que separou. Só o marcado fica em poder do prestador.</p>
      )}
    </div>
  );
}

// ─────────────────────────── Material em poder ───────────────────────────

export function KitMaterialView({ canManage }: { canManage: boolean }) {
  const saldo = useKitSaldo();
  const data = saldo.data ?? [];
  const total = data.reduce((s, c) => s + (c.value ?? 0), 0);
  return (
    <div className="space-y-3" data-material>
      <div className="flex items-end justify-between gap-2">
        <div>
          <SectionLabel>Material em poder do prestador</SectionLabel>
          <p className="text-xs text-muted-foreground">Enviado no kit − consumo previsto (pares que voltaram) − sobra devolvida.</p>
        </div>
        {canManage && data.length > 0 && <p className="text-sm font-semibold tabular-nums" data-total-material>{formatCurrency(total)}</p>}
      </div>
      {saldo.isLoading ? (
        <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Carregando…</p>
      ) : saldo.error ? (
        <p className="text-sm text-destructive">{(saldo.error as Error).message}</p>
      ) : data.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          <Package className="mx-auto mb-2 h-6 w-6" /> Nenhum material em poder de prestador.
        </div>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {data.map((c) => <PrestadorMaterialCard key={c.contractorId} c={c} canManage={canManage} />)}
        </div>
      )}
    </div>
  );
}

function PrestadorMaterialCard({ c, canManage }: { c: KitSaldoPrestador; canManage: boolean }) {
  const [mode, setMode] = useState<'ver' | 'devolver' | 'ajustar'>('ver');
  const worst = c.materials.reduce<number | null>((m, x) => (x.dias != null && (m == null || x.dias > m) ? x.dias : m), null);
  const tone = ageTone(worst);
  return (
    <div className="rounded-lg border border-border bg-card p-3" data-material-prestador={c.contractorName}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-semibold">{c.contractorName}</p>
          <p className="text-xs text-muted-foreground">
            {c.materials.length} {c.materials.length === 1 ? 'material' : 'materiais'}
            {worst != null ? ` · mais antigo há ${worst} ${worst === 1 ? 'dia' : 'dias'}` : ''}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {tone === 'alerta' && <Badge variant="destructive-soft" className="whitespace-nowrap">revisar &gt; 30 dias</Badge>}
          {canManage && c.value != null && <span className="text-sm font-semibold tabular-nums">{formatCurrency(c.value)}</span>}
        </div>
      </div>
      <ul className="mt-2 divide-y divide-border text-sm sm:hidden" data-lista-material>
        {c.materials.map((m) => (
          <li key={m.productId} className="py-2" data-linha-material={m.name}>
            <div className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 truncate font-medium">{m.name}</span>
              <span className="whitespace-nowrap font-semibold tabular-nums">{formatQty(m.emPoder, m.unit)}</span>
            </div>
            <p className="text-[11px] text-muted-foreground">
              enviado {formatQty(m.enviado, m.unit)} · consumo {formatQty(m.consumo, m.unit)}
              {m.devolvido ? ` · voltou ${formatQty(m.devolvido, m.unit)}` : ''}
            </p>
            <p className="text-[11px] text-muted-foreground">
              {m.desde ? `desde ${formatDateBR(m.desde.slice(0, 10))}` : 'sem OS aberta'}
              {m.osAbertas > 1 ? ` · ${m.osAbertas} OS` : ''}
              {canManage && m.value != null && m.value > 0 ? ` · ${formatCurrency(m.value)}` : ''}
            </p>
          </li>
        ))}
      </ul>
      <div className="mt-2 hidden overflow-x-auto sm:block">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-[11px] uppercase tracking-wider text-muted-foreground">
              <th className="py-1 font-medium">Material</th>
              <th className="py-1 text-right font-medium">Enviado</th>
              <th className="py-1 text-right font-medium">Consumo</th>
              <th className="py-1 text-right font-medium">Voltou</th>
              <th className="whitespace-nowrap py-1 text-right font-medium">Em poder</th>
            </tr>
          </thead>
          <tbody>
            {c.materials.map((m) => (
              <tr key={m.productId} className="border-t border-border">
                <td className="py-1.5">
                  <span className="block">{m.name}</span>
                  <span className="text-[11px] text-muted-foreground">
                    {m.desde ? `desde ${formatDateBR(m.desde.slice(0, 10))}` : 'sem OS aberta'}
                    {m.osAbertas > 1 ? ` · ${m.osAbertas} OS` : ''}
                    {canManage && m.value != null && m.value > 0 ? ` · ${formatCurrency(m.value)}` : ''}
                  </span>
                </td>
                <td className="whitespace-nowrap py-1.5 text-right tabular-nums">{formatQty(m.enviado, m.unit)}</td>
                <td className="whitespace-nowrap py-1.5 text-right tabular-nums text-muted-foreground">{formatQty(m.consumo, m.unit)}</td>
                <td className="whitespace-nowrap py-1.5 text-right tabular-nums text-muted-foreground">{m.devolvido ? formatQty(m.devolvido, m.unit) : '—'}</td>
                <td className="whitespace-nowrap py-1.5 text-right font-semibold tabular-nums">{formatQty(m.emPoder, m.unit)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {mode === 'ver' ? (
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <Button variant="outline" className="h-10" onClick={() => setMode('devolver')} data-devolver>Registrar sobra que voltou</Button>
          {canManage && <Button variant="ghost" className="h-10" onClick={() => setMode('ajustar')} data-ajustar>Ajustar (perda / acerto)</Button>}
        </div>
      ) : mode === 'devolver' ? (
        <DevolucaoForm c={c} onDone={() => setMode('ver')} />
      ) : (
        <AjusteForm c={c} onDone={() => setMode('ver')} />
      )}
    </div>
  );
}

function DevolucaoForm({ c, onDone }: { c: KitSaldoPrestador; onDone: () => void }) {
  const [qty, setQty] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState('');
  const [requestId] = useState(newId);
  const dev = useDevolverKit();
  const avail = c.materials.filter((m) => m.emPoder > 0);
  const errors = validateDevolucao(avail, qty);
  const touched = Object.values(qty).some((v) => v.trim() !== '');
  const save = () => dev.mutate(
    { contractorId: c.contractorId, items: devolucaoPayload(avail, qty), notes: notes.trim() || null, requestId },
    {
      onSuccess: () => { toast.success('Sobra registrada. O saldo em poder foi atualizado.'); onDone(); },
      onError: (e) => toast.error((e as Error).message),
    },
  );
  return (
    <div className="mt-3 space-y-2 rounded-md border border-border bg-muted/30 p-3" data-form-devolucao>
      <SectionLabel>Sobra que voltou do prestador</SectionLabel>
      {avail.map((m) => (
        <label key={m.productId} className="flex items-center gap-2 text-sm">
          <span className="min-w-0 flex-1 truncate">{m.name} <span className="text-xs text-muted-foreground">(em poder {formatQty(m.emPoder, m.unit)})</span></span>
          <Input
            className="h-10 w-24 text-right tabular-nums" inputMode="decimal" placeholder="0"
            value={qty[m.productId] ?? ''} onChange={(e) => setQty({ ...qty, [m.productId]: e.target.value })}
            aria-label={`Voltou de ${m.name}`}
          />
          <span className="w-8 text-xs text-muted-foreground">{m.unit}</span>
        </label>
      ))}
      <Input className="h-10" placeholder="Observação (opcional)" value={notes} onChange={(e) => setNotes(e.target.value)} aria-label="Observação da devolução" />
      {touched && errors.length > 0 && (
        <ul className="space-y-1 text-xs text-destructive" role="alert">
          {errors.map((e) => <li key={e} className="flex items-center gap-1.5"><Warning className="h-3.5 w-3.5" /> {e}</li>)}
        </ul>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Button variant="ghost" className="h-10" onClick={onDone}>Cancelar</Button>
        <Button className="h-10 gap-2" disabled={errors.length > 0 || dev.isPending} onClick={save} data-confirmar-devolucao>
          {dev.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />} Registrar
        </Button>
      </div>
    </div>
  );
}

function AjusteForm({ c, onDone }: { c: KitSaldoPrestador; onDone: () => void }) {
  const [pid, setPid] = useState<string>(c.materials[0]?.productId ?? '');
  const [tipo, setTipo] = useState<'perda' | 'acerto'>('perda');
  const [qtyText, setQtyText] = useState('');
  const [reason, setReason] = useState('');
  const [requestId] = useState(newId);
  const aj = useAjustarKit();
  const m = useMemo(() => c.materials.find((x) => x.productId === pid), [c.materials, pid]);
  const q = parseQty(qtyText);
  const signed = q == null ? null : tipo === 'perda' ? -Math.abs(q) : q;
  const err = !m ? 'Escolha o material.'
    : q == null || q === 0 ? 'Informe a quantidade.'
      : tipo === 'perda' && Math.abs(q) > m.emPoder + 1e-6 ? `Em poder: ${formatQty(m.emPoder, m.unit)}.`
        : !reason.trim() ? 'Informe o motivo.' : null;
  const save = () => {
    if (err || signed == null || !m) return;
    aj.mutate(
      { contractorId: c.contractorId, productId: m.productId, quantity: signed, reason: reason.trim(), requestId },
      {
        onSuccess: () => { toast.success('Ajuste registrado.'); onDone(); },
        onError: (e) => toast.error((e as Error).message),
      },
    );
  };
  return (
    <div className="mt-3 space-y-2 rounded-md border border-border bg-muted/30 p-3" data-form-ajuste>
      <SectionLabel>Ajuste do material em poder (gestão)</SectionLabel>
      <Select value={pid} onValueChange={setPid}>
        <SelectTrigger className="h-10" aria-label="Material do ajuste"><SelectValue /></SelectTrigger>
        <SelectContent>{c.materials.map((x) => <SelectItem key={x.productId} value={x.productId}>{x.name}</SelectItem>)}</SelectContent>
      </Select>
      <div className="grid grid-cols-2 gap-1 rounded-md border border-border bg-background p-1 text-sm" role="radiogroup" aria-label="Tipo de ajuste">
        {(['perda', 'acerto'] as const).map((t) => (
          <button key={t} type="button" role="radio" aria-checked={tipo === t} onClick={() => setTipo(t)}
            className={cn('h-9 rounded', tipo === t ? 'bg-muted font-semibold' : 'text-muted-foreground')}>
            {t === 'perda' ? 'Perda (tira do saldo)' : 'Acerto (soma ao saldo)'}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-2">
        <Input className="h-10 w-28 text-right tabular-nums" inputMode="decimal" placeholder="0" value={qtyText}
          onChange={(e) => setQtyText(e.target.value)} aria-label="Quantidade do ajuste" />
        <span className="text-xs text-muted-foreground">{m?.unit}</span>
      </div>
      <Input className="h-10" placeholder="Motivo (obrigatório)" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Motivo do ajuste" />
      {err && (qtyText || reason) ? <p className="text-xs text-destructive">{err}</p> : null}
      <div className="grid grid-cols-2 gap-2">
        <Button variant="ghost" className="h-10" onClick={onDone}>Cancelar</Button>
        <Button className="h-10" disabled={!!err || aj.isPending} onClick={save}>Registrar ajuste</Button>
      </div>
    </div>
  );
}
