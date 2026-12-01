/**
 * Envio e recebimento PARCIAL do talão (Ateliê › Bipar talão).
 *
 * Pedido do Leonardo: "eu envio parcial para o prestador, posso ir enviando
 * de pouco em pouco, e na hora do recebimento posso ir recebendo de pouco em
 * pouco". Cada remessa é uma OS (mesmo QR do talão para todas); o saldo fica
 * na fábrica e sai depois, para o mesmo prestador ou outro. Na volta confiro
 * só o que chegou; a remessa fecha quando todos os pares dela voltaram.
 *
 * Aqui ficam as peças da tela: o editor da grade que vai agora, o saldo na
 * fábrica, as remessas de um talão e a escolha de talão quando digita só a OP
 * ou o PV.
 */
import { Warehouse } from '@phosphor-icons/react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useSaldoFabrica } from '@/hooks/useTalaoPrestador';
import { formatDateBR } from '@/lib/dateOnly';
import { cn } from '@/lib/utils';
import { gradeLabel, gradeTotal, stateLabel, type TalaoCard, type TalaoRemessa } from '@/lib/talaoPrestador';

const fmt = (n: number) => n.toLocaleString('pt-BR');
const sizes = (g: Record<string, number>) => Object.keys(g).filter((k) => (g[k] ?? 0) > 0).sort((a, b) => Number(a) - Number(b));

/** Linha da lista de envio: quantos pares vão agora e o editor por numeração. */
export function EnvioParcialEditor({
  card, grade, onChange,
}: {
  card: TalaoCard;
  /** null = vai o saldo inteiro. */
  grade: Record<string, number> | null;
  onChange: (g: Record<string, number> | null) => void;
}) {
  const g = grade ?? card.saldoGrade;
  const vai = gradeTotal(g);
  const fica = Math.max(0, card.saldo - vai);
  const set = (t: string, q: number) => {
    const max = card.saldoGrade[t] ?? 0;
    const next = { ...g, [t]: Math.max(0, Math.min(max, Math.trunc(q) || 0)) };
    onChange(gradeTotal(next) === card.saldo && sizes(card.saldoGrade).every((k) => next[k] === card.saldoGrade[k]) ? null : next);
  };
  return (
    <div className="space-y-2 rounded-md border border-border bg-muted/30 p-2.5" data-envio-parcial={card.codigo}>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span>
          Vai agora <b className="tabular-nums">{fmt(vai)}</b> de {fmt(card.saldo)}
          {fica > 0 ? <> · <b className="tabular-nums text-warning">{fmt(fica)}</b> ficam na fábrica</> : null}
        </span>
        <span className="flex gap-1">
          <Button type="button" size="sm" variant="ghost" className="h-8 px-2 text-xs" onClick={() => onChange(null)}>Tudo</Button>
          <Button type="button" size="sm" variant="ghost" className="h-8 px-2 text-xs"
            onClick={() => onChange(Object.fromEntries(sizes(card.saldoGrade).map((t) => [t, 0])))}>Zerar</Button>
        </span>
      </div>
      <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-7">
        {sizes(card.saldoGrade).map((t) => (
          <label key={t} className="space-y-0.5 text-center">
            <span className="block text-[10px] text-muted-foreground">{t} <span className="opacity-70">/{card.saldoGrade[t]}</span></span>
            <Input
              type="number" inputMode="numeric" min={0} max={card.saldoGrade[t]}
              value={String(g[t] ?? 0)}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => set(t, Number(e.target.value))}
              className={cn('h-10 px-1 text-center tabular-nums', (g[t] ?? 0) < (card.saldoGrade[t] ?? 0) && 'border-warning')}
              aria-label={`Pares da numeração ${t} que vão agora`}
            />
          </label>
        ))}
      </div>
    </div>
  );
}

/** Talões que já foram em parte e ainda têm pares na fábrica: tocar = pôr no envio. */
export function SaldoFabricaChips({ excludeIds, onPick, sample }: {
  excludeIds: string[]; onPick: (c: TalaoCard) => void; sample?: TalaoCard[];
}) {
  const q = useSaldoFabrica(!sample);
  const rows = (sample ?? q.data ?? []).filter((c) => !excludeIds.includes(c.lotId));
  if (!rows.length) return null;
  return (
    <div className="space-y-1.5 rounded-md border border-warning/40 bg-warning/10 p-2.5" data-saldo-fabrica>
      <p className="flex items-center gap-1.5 text-xs font-semibold"><Warehouse className="h-4 w-4" /> Saldo na fábrica · toque para enviar o resto</p>
      <div className="flex flex-wrap gap-1.5">
        {rows.slice(0, 12).map((c) => (
          <button
            key={c.lotId} type="button" onClick={() => onPick(c)}
            className="min-h-9 rounded-full border border-border bg-background px-3 text-xs"
            data-saldo-talao={c.codigo}
          >
            <span className="font-mono font-semibold">{c.codigo}</span> · {fmt(c.saldo)} de {fmt(c.quantity)}
          </button>
        ))}
      </div>
    </div>
  );
}

/** As remessas de um talão: foi / voltou / falta, e o saldo na fábrica. */
export function RemessasResumo({ card, selectedId, onSelect }: {
  card: TalaoCard; selectedId?: string | null; onSelect?: (r: TalaoRemessa) => void;
}) {
  if (!card.remessas.length && card.sent === 0) return null;
  return (
    <div className="space-y-1.5" data-remessas={card.codigo}>
      <div className="grid grid-cols-3 gap-2 text-center">
        <Mini label="Na fábrica" value={card.saldo} tone={card.saldo > 0 ? 'warning' : undefined} />
        <Mini label="Na rua" value={card.naRua} />
        <Mini label="Voltou" value={card.voltou} />
      </div>
      {card.remessas.length > 0 && (
        <ul className="divide-y divide-border rounded-md border border-border text-xs">
          {card.remessas.map((r) => {
            const back = r.returned.good + r.returned.loss;
            const choosable = !!onSelect && r.open && !r.legacy && r.pending > 0;
            const sel = selectedId === r.id;
            return (
              <li key={r.itemId || r.id}>
                <button
                  type="button"
                  disabled={!choosable}
                  onClick={() => choosable && onSelect?.(r)}
                  className={cn('flex w-full items-center gap-2 px-2.5 py-2 text-left', choosable && 'hover:bg-muted/50', sel && 'bg-primary/10')}
                  data-remessa={r.osNumber}
                  aria-pressed={sel}
                >
                  <span className="min-w-0 flex-1">
                    <span className="font-semibold">{r.osNumber}</span> · {r.contractorName ?? '—'}
                    <span className="block text-[11px] text-muted-foreground">
                      {r.sentAt ? `saiu ${formatDateBR(r.sentAt)}` : ''}{r.dueBackOn && r.open ? ` · volta ${formatDateBR(r.dueBackOn)}` : ''}
                      {r.partial ? ` · ${gradeLabel(r.grade)}` : ''}
                    </span>
                  </span>
                  <span className="text-right tabular-nums">
                    {fmt(r.qtySent)} foram · {fmt(back)} voltaram
                    <span className={cn('block', r.open ? 'font-semibold' : 'text-muted-foreground')}>
                      {r.open ? `${fmt(r.pending)} na rua${r.rework ? ` (${r.rework} ret.)` : ''}` : 'fechada'}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function Mini({ label, value, tone }: { label: string; value: number; tone?: 'warning' }) {
  return (
    <div className={cn('rounded-md border border-border p-1.5', tone === 'warning' && 'border-warning/40 bg-warning/10')}>
      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className="font-display text-lg font-semibold tabular-nums">{fmt(value)}</p>
    </div>
  );
}

/** Digitou só a OP ou o PV: escolher o talão. */
export function OpcoesTalaoLista({ code, kind, total, taloes, onPick, onClose }: {
  code: string; kind: 'op' | 'pv'; total: number; taloes: TalaoCard[];
  onPick: (c: TalaoCard) => void; onClose: () => void;
}) {
  return (
    <div className="space-y-2 rounded-lg border border-border bg-card p-3" data-opcoes-talao>
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold">
          {kind === 'pv' ? 'PV' : 'OP'} {code} · {fmt(total)} talão(ões){total > taloes.length ? ` (mostrando ${taloes.length})` : ''}
        </p>
        <Button type="button" variant="ghost" size="sm" className="h-8" onClick={onClose}>Fechar</Button>
      </div>
      {taloes.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhum talão encontrado.</p>
      ) : (
        <ul className="divide-y divide-border">
          {taloes.map((c) => (
            <li key={c.lotId}>
              <button type="button" onClick={() => onPick(c)} className="flex min-h-11 w-full items-center gap-2 py-1.5 text-left" data-opcao={c.codigo}>
                <span className="font-mono text-sm font-semibold">{c.codigo}</span>
                <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{[c.ref, c.color, c.pv].filter(Boolean).join(' · ')}</span>
                <Badge variant={c.state === 'livre' || c.state === 'parcial' ? 'outline' : 'secondary'} className="shrink-0 text-[10px]">
                  {stateLabel(c)}
                </Badge>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Quadro de OS (coluna Demanda): talões que foram em parte e têm saldo na fábrica. */
export function SaldoFabricaDemandCard({ previa, onGo }: { previa?: boolean; onGo: () => void }) {
  const q = useSaldoFabrica(!previa);
  const rows = previa ? PREVIA_SALDO : q.data ?? [];
  if (!rows.length) return null;
  const pares = rows.reduce((s, c) => s + c.saldo, 0);
  return (
    <article className="space-y-1.5 rounded-md border border-warning/40 bg-warning/10 p-3" data-demanda-saldo-fabrica>
      <p className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
        <Warehouse className="h-4 w-4" /> Saldo na fábrica · {fmt(pares)} pares
      </p>
      <p className="text-xs text-muted-foreground">
        {rows.length} talão(ões) foram em parte: {rows.slice(0, 4).map((c) => `${c.codigo} ${fmt(c.saldo)}`).join(' · ')}{rows.length > 4 ? '…' : ''}
      </p>
      <Button variant="ghost" size="sm" className="h-10 px-2" onClick={onGo}>Enviar o resto</Button>
    </article>
  );
}

const PREVIA_SALDO = [
  { codigo: '0412-T02', saldo: 24 },
  { codigo: '0415-T01', saldo: 12 },
].map((x, i) => ({
  lotId: `previa-saldo-${i}`, codigo: x.codigo, op: '', n: i + 1, quantity: 60, grade: {}, pv: null, pvStatus: null, client: null,
  pedidoCliente: null, ref: null, sheetId: null, color: null, state: 'parcial' as const, message: null, os: null,
  returned: { good: 0, defect: 0, loss: 0 }, pending: 0, rework: 0, sent: 60 - x.saldo, saldo: x.saldo, saldoGrade: {},
  naRua: 60 - x.saldo, voltou: 0, remessas: [], remessa: null,
})) satisfies TalaoCard[];
