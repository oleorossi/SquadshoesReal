/**
 * E6 · Sugestão de prestador (Enviar pelo talão) e Desempenho (Quadro).
 *
 * A sugestão é uma nota 0–100 calculada no banco (pontualidade 45 %,
 * defeito/perda 30 %, fila 25 %, últimos 90 dias) com o porquê em palavras.
 * Ela só sugere: o prestador continua sendo escolhido por quem envia.
 * Desempenho = tabela do mockup 05; R$/par só para a gestão (o banco nem manda).
 */
import { useMemo } from 'react';
import { CheckCircle, CircleNotch as Loader2, Lightbulb, Warning } from '@phosphor-icons/react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { usePrestadorDesempenho } from '@/hooks/usePrestadorSugestao';
import { formatCurrency, cn } from '@/lib/utils';
import {
  REGRAS_ALERTA, avisoEscolha, defectTone, formatDays, formatPct, previewSampleDesempenho, punctualityTone,
  resumoSugerido, scoreTone, type PrestadorDesempenho, type PrestadorSugestao, type Tone,
} from '@/lib/prestadorSugestao';

const BADGE: Record<Tone, 'success-soft' | 'warning-soft' | 'destructive-soft' | 'outline'> = {
  success: 'success-soft',
  warning: 'warning-soft',
  destructive: 'destructive-soft',
  muted: 'outline',
};
const fmt = (n: number) => n.toLocaleString('pt-BR');

export function SugestaoPrestadorCard({
  sugestao, loading, chosenId, onChoose,
}: {
  sugestao: PrestadorSugestao | undefined;
  loading: boolean;
  chosenId: string | null;
  onChoose: (contractorId: string) => void;
}) {
  const top = (sugestao?.items ?? []).slice(0, 3);
  const aviso = avisoEscolha(chosenId, sugestao);
  return (
    <div className="space-y-2 rounded-lg border border-border bg-card p-3" data-sugestao-prestador>
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          <Lightbulb className="h-3.5 w-3.5" /> Sugestão de prestador
        </p>
        {sugestao?.pares ? <span className="text-[11px] text-muted-foreground">{fmt(sugestao.pares)} pares</span> : null}
      </div>
      {loading && !sugestao ? (
        <p className="flex items-center gap-2 py-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Comparando prestadores…</p>
      ) : top.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">Nenhum prestador de costura ativo para sugerir.</p>
      ) : (
        <ul className="space-y-2">
          {top.map((p) => {
            const chosen = p.contractorId === chosenId;
            return (
              <li
                key={p.contractorId}
                className={cn('rounded-md border p-2.5', chosen ? 'border-primary/50 bg-primary/5' : 'border-border')}
                data-sugerido={p.name}
                data-nota={p.score}
              >
                <div className="flex items-start gap-2">
                  <span className="mt-0.5 w-5 shrink-0 font-mono text-xs text-muted-foreground">{p.rank}º</span>
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
                      {p.name}
                      <Badge variant={BADGE[scoreTone(p.score)]} className="whitespace-nowrap">nota {p.score}</Badge>
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{resumoSugerido(p)}</p>
                    {p.warnings.length > 0 && (
                      <p className="mt-1 flex flex-wrap gap-1">
                        {p.warnings.map((w) => (
                          <Badge key={w} variant={w.includes('atrasad') ? 'destructive-soft' : 'outline'} className="whitespace-nowrap text-[10px]">{w}</Badge>
                        ))}
                      </p>
                    )}
                  </div>
                  {chosen ? (
                    <span className="flex shrink-0 items-center gap-1 text-xs font-semibold text-primary"><CheckCircle className="h-4 w-4" weight="fill" /> escolhido</span>
                  ) : (
                    <Button size="sm" variant="outline" className="h-9 shrink-0" onClick={() => onChoose(p.contractorId)} aria-label={`Usar ${p.name}`}>
                      Usar
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {aviso && (
        <p className="flex items-center gap-1.5 text-xs text-warning" role="status" data-aviso-escolha>
          <Warning className="h-3.5 w-3.5 shrink-0" /> {aviso}
        </p>
      )}
      {sugestao?.regra && <p className="text-[11px] text-muted-foreground">{sugestao.regra}</p>}
    </div>
  );
}

export function DesempenhoPrestadores({ previa = false }: { previa?: boolean }) {
  const q = usePrestadorDesempenho(90, !previa);
  const sample = useMemo(() => (previa ? previewSampleDesempenho() : null), [previa]);
  const data = sample ?? q.data ?? null;

  return (
    <div className="grid gap-3 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]" data-desempenho>
      <div className="rounded-lg border border-border bg-card p-3">
        <h3 className="text-sm font-semibold text-foreground">Prestadores · desempenho (últimos {data?.days ?? 90} dias)</h3>
        {!data ? (
          q.isError
            ? <p className="mt-2 text-sm text-destructive" role="alert">O desempenho não carregou.</p>
            : <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Lendo os retornos…</p>
        ) : data.items.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">Nenhum prestador ativo.</p>
        ) : (
          <>
            <ul className="mt-2 divide-y divide-border sm:hidden">
              {data.items.map((p) => <DesempenhoLinhaMobile key={p.contractorId} p={p} money={data.canSeeMoney} />)}
            </ul>
            <div className="mt-2 hidden overflow-x-auto sm:block">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                    <th className="py-1 font-medium">Prestador</th>
                    <th className="py-1 text-right font-medium">Na rua</th>
                    <th className="py-1 text-right font-medium">Capacidade</th>
                    <th className="py-1 font-medium">Pontualidade</th>
                    <th className="py-1 text-right font-medium">Defeito</th>
                    <th className="whitespace-nowrap py-1 text-right font-medium">Prazo médio</th>
                    {data.canSeeMoney && <th className="whitespace-nowrap py-1 text-right font-medium">R$/par</th>}
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((p) => (
                    <tr key={p.contractorId} className="border-t border-border" data-desempenho-prestador={p.name}>
                      <td className="py-1.5">
                        <span className="block whitespace-nowrap font-semibold">{p.name}</span>
                        <span className="text-[11px] text-muted-foreground">{p.serviceType ?? '—'}</span>
                      </td>
                      <td className="whitespace-nowrap py-1.5 text-right tabular-nums">{fmt(p.streetPairs)}</td>
                      <td className="whitespace-nowrap py-1.5 text-right tabular-nums text-muted-foreground">{p.capacityDay ? `${fmt(p.capacityDay)}/dia` : '—'}</td>
                      <td className="py-1.5"><PontualidadeBadge p={p} /></td>
                      <td className="whitespace-nowrap py-1.5 text-right tabular-nums"><DefeitoText pct={p.defectPct} /></td>
                      <td className="whitespace-nowrap py-1.5 text-right tabular-nums text-muted-foreground">{formatDays(p.avgTurnaroundDays)}</td>
                      {data.canSeeMoney && (
                        <td className="whitespace-nowrap py-1.5 text-right tabular-nums">{p.avgPrice != null ? formatCurrency(p.avgPrice) : '—'}</td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[11px] text-muted-foreground">
              Pontualidade = OS que voltaram inteiras até o prazo, contando as que estão atrasadas agora. Defeito inclui perda. Capacidade vem de Motor → Capacidade por prestador.
            </p>
          </>
        )}
      </div>
      <div className="rounded-lg border border-border bg-card p-3" data-regras-alerta>
        <h3 className="text-sm font-semibold text-foreground">Regras de alerta</h3>
        <ul className="mt-2 space-y-1 text-sm">
          {REGRAS_ALERTA.map((r) => <li key={r} className="flex gap-1.5"><span aria-hidden>•</span><span>{r}</span></li>)}
        </ul>
        <p className="mt-2 text-[11px] text-muted-foreground">Os avisos entram no A fazer da manhã. Material em poder fica em Bipar talão → Material.</p>
      </div>
    </div>
  );
}

function PontualidadeBadge({ p }: { p: PrestadorDesempenho }) {
  if (p.punctualityPct == null) return <Badge variant="outline" className="whitespace-nowrap">sem dados</Badge>;
  return (
    <span className="flex flex-wrap items-center gap-1">
      <Badge variant={BADGE[punctualityTone(p)]} className="whitespace-nowrap">{formatPct(p.punctualityPct, 0)} no prazo</Badge>
      {p.overdueOpen > 0 && <span className="whitespace-nowrap text-[11px] text-destructive">{p.overdueOpen} atrasada{p.overdueOpen > 1 ? 's' : ''}</span>}
    </span>
  );
}

function DefeitoText({ pct }: { pct: number | null }) {
  const tone = defectTone(pct);
  return <span className={cn(tone === 'destructive' && 'font-semibold text-destructive', tone === 'muted' && 'text-muted-foreground')}>{formatPct(pct)}</span>;
}

function DesempenhoLinhaMobile({ p, money }: { p: PrestadorDesempenho; money: boolean }) {
  return (
    <li className="space-y-1 py-2" data-desempenho-prestador={p.name}>
      <div className="flex items-baseline justify-between gap-2">
        <p className="min-w-0 truncate text-sm font-semibold">{p.name} <span className="font-normal text-muted-foreground">· {p.serviceType ?? '—'}</span></p>
        <span className="shrink-0 font-mono text-sm tabular-nums">{fmt(p.streetPairs)} na rua</span>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <PontualidadeBadge p={p} />
        <span>defeito <DefeitoText pct={p.defectPct} /></span>
        <span>prazo {formatDays(p.avgTurnaroundDays)}</span>
        <span>{p.capacityDay ? `${fmt(p.capacityDay)}/dia` : 'sem capacidade'}</span>
        {money && p.avgPrice != null && <span>{formatCurrency(p.avgPrice)}/par</span>}
      </div>
    </li>
  );
}
