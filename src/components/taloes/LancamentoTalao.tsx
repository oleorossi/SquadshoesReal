import { useEffect, useMemo, useState } from 'react';
import { Minus, Plus, Printer } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import {
  canonicalStage, codigoTalao, distribuirLancamento, doneFor, faltaOp, faltaTalao,
  setorLancaPorNumeracao, sortSizes, validarLancamento,
  type Grade, type Talao, type TalaoOp,
} from '@/lib/taloes';
import { DestaqueCodigos } from '@/components/taloes/DestaqueCodigos';
import { itensDestaque } from '@/components/taloes/itensDestaque';

interface Props {
  op: TalaoOp;
  talao: Talao;
  stage: string;
  onStageChange: (stage: string) => void;
  onLancar: (sizes: Grade) => Promise<void> | void;
  onImprimir?: () => void;
  busy?: boolean;
  bloqueio?: string | null;
  /** Esconde a troca de setor (quando o setor já foi escolhido na Gestão). */
  travarSetor?: boolean;
}

/**
 * Lançamento por talão — o MESMO componente em celular, iPad e computador.
 * Celular: numerações empilhadas (vertical), botões grandes.
 * iPad/computador (lg): numerações lado a lado (horizontal).
 */
export function LancamentoTalao({ op, talao, stage, onStageChange, onLancar, onImprimir, busy, bloqueio, travarSetor }: Props) {
  const [marcado, setMarcado] = useState<Grade>({});
  useEffect(() => setMarcado({}), [talao.id, stage]);

  const sizes = sortSizes(Object.keys(talao.grade));
  const falta = useMemo(() => faltaTalao(talao, stage), [talao, stage]);
  const feito = useMemo(() => doneFor(talao, stage), [talao, stage]);
  const faltaTalaoTotal = Object.values(falta).reduce((s, v) => s + v, 0);
  const feitoTotal = Object.values(feito).reduce((s, v) => s + v, 0);
  const val = validarLancamento(talao, stage, marcado);
  const faltaOpSetor = faltaOp(op, stage);
  const stages = op.stages.length ? op.stages.slice().sort((a, b) => a.order - b.order).map((s) => s.name) : [stage];
  const porNumeracao = setorLancaPorNumeracao(stage);
  const marcadoTotal = Object.values(marcado).reduce((s, v) => s + v, 0);

  const set = (k: string, v: number) =>
    setMarcado((m) => ({ ...m, [k]: Math.max(0, Math.min(falta[k] ?? 0, Math.trunc(v) || 0)) }));
  const tudo = () => setMarcado({ ...falta });
  const setTotal = (v: number) => setMarcado(distribuirLancamento(falta, v));

  return (
    <section aria-label="Lançamento do talão" className="rounded-lg border border-border bg-card p-3 lg:p-4">
      <header className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-[11px] uppercase tracking-widest text-muted-foreground">Talão {talao.n} de {op.lots.length}{op.client ? ` · ${op.client}` : ''}</div>
          <DestaqueCodigos size="lg" className="mt-1.5" items={itensDestaque(op, codigoTalao(op.op, talao.n))} />
          <div className="mt-1.5 text-sm text-muted-foreground">{talao.quantity} pares · feito {feitoTotal} · falta {faltaTalaoTotal}</div>
        </div>
        {onImprimir && (
          <Button variant="outline" size="sm" onClick={onImprimir} className="h-10">
            <Printer className="mr-1 h-4 w-4" aria-hidden /> Ficha
          </Button>
        )}
      </header>

      {!travarSetor && (
        <div className="mt-3 flex flex-nowrap gap-1.5 overflow-x-auto pb-1" role="radiogroup" aria-label="Setor do lançamento">
          {stages.map((s) => {
            const on = canonicalStage(s) === canonicalStage(stage);
            return (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => onStageChange(s)}
                className={`shrink-0 min-h-11 rounded-md border px-3 text-sm font-medium lg:min-h-9 lg:text-xs ${on ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background text-foreground'}`}
              >
                {s}
              </button>
            );
          })}
        </div>
      )}
      {travarSetor && (
        <div className="mt-3 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm font-medium">{stage}</div>
      )}

      <div className="mt-3 grid grid-cols-3 gap-2 text-center" aria-live="polite">
        <Contador label="Falta no talão" valor={faltaTalaoTotal - val.total} detalhe={val.total ? `de ${faltaTalaoTotal}` : undefined} destaque />
        <Contador label="Marcando agora" valor={val.total} />
        <Contador label="Falta na OP" valor={Math.max(0, faltaOpSetor - val.total)} detalhe={`${op.quantity} p`} />
      </div>

      {porNumeracao ? (
        <div className="mt-3 grid grid-cols-1 gap-2 lg:grid-flow-col lg:auto-cols-fr lg:grid-cols-none">
          {sizes.map((k) => {
            const f = falta[k] ?? 0;
            const d = feito[k] ?? 0;
            const g = talao.grade[k] ?? 0;
            const m = marcado[k] ?? 0;
            const resta = f - m;
            return (
              <div
                key={k}
                className={`flex items-center gap-3 rounded-md border p-2 lg:flex-col lg:gap-1 lg:p-2 ${f === 0 ? 'border-border bg-muted/40 opacity-60' : 'border-border bg-background'}`}
              >
                <div className="w-12 text-center lg:w-auto">
                  <div className="text-xl font-bold lg:text-lg">{k}</div>
                  <div className="text-[11px] text-muted-foreground">grade {g}</div>
                </div>
                <div className="flex-1 text-sm lg:flex-none lg:text-center">
                  <div>
                    <span className="text-muted-foreground">feito </span>
                    <span className="font-mono font-bold">{d}</span>
                    <span className="text-muted-foreground"> / {g}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">falta </span>
                    <span className={`font-mono text-lg font-bold ${resta === 0 && f > 0 ? 'text-emerald-600' : ''}`}>{resta}</span>
                  </div>
                </div>
                <div className="flex items-center gap-1 lg:flex-col-reverse">
                  <Button type="button" variant="outline" className="h-12 w-12 lg:h-9 lg:w-full" disabled={!m} onClick={() => set(k, m - 1)} aria-label={`Menos 1 no ${k}`}>
                    <Minus className="h-5 w-5" aria-hidden />
                  </Button>
                  <input
                    inputMode="numeric"
                    aria-label={`Quantidade no ${k}`}
                    value={m || ''}
                    placeholder="0"
                    onChange={(e) => set(k, Number(e.target.value.replace(/\D/g, '')))}
                    disabled={f === 0}
                    className="h-12 w-16 rounded-md border border-border bg-background text-center font-mono text-xl font-bold lg:h-10 lg:w-full lg:text-lg"
                  />
                  <Button type="button" variant="outline" className="h-12 w-12 lg:h-9 lg:w-full" disabled={m >= f} onClick={() => set(k, m + 1)} aria-label={`Mais 1 no ${k}`}>
                    <Plus className="h-5 w-5" aria-hidden />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="mt-3 rounded-md border border-border bg-background p-3">
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground">Este setor lança só o total</div>
          <div className="mt-1 text-sm">feito {feitoTotal} / {talao.quantity} · falta {faltaTalaoTotal - marcadoTotal}</div>
          <div className="mt-2 flex items-center gap-2">
            <Button type="button" variant="outline" className="h-12 w-12" disabled={!marcadoTotal} onClick={() => setTotal(marcadoTotal - 1)} aria-label="Menos 1 par">
              <Minus className="h-5 w-5" aria-hidden />
            </Button>
            <input
              inputMode="numeric"
              aria-label="Total a lançar"
              value={marcadoTotal || ''}
              placeholder="0"
              onChange={(e) => setTotal(Number(e.target.value.replace(/\D/g, '')))}
              disabled={faltaTalaoTotal === 0}
              className="h-12 w-24 rounded-md border border-border bg-background text-center font-mono text-2xl font-bold"
            />
            <Button type="button" variant="outline" className="h-12 w-12" disabled={marcadoTotal >= faltaTalaoTotal} onClick={() => setTotal(marcadoTotal + 1)} aria-label="Mais 1 par">
              <Plus className="h-5 w-5" aria-hidden />
            </Button>
          </div>
        </div>
      )}

      {val.erros.length > 0 && val.total > 0 && (
        <div role="alert" className="mt-2 rounded-md bg-red-500/10 p-2 text-sm text-red-600">{val.erros.join(' ')}</div>
      )}
      {bloqueio && <div className="mt-2 rounded-md bg-amber-500/10 p-2 text-sm text-amber-600">{bloqueio}</div>}

      <div className="mt-3 flex flex-col gap-2 lg:flex-row">
        <Button type="button" variant="outline" className="h-14 flex-1 text-base lg:h-11" onClick={tudo} disabled={faltaTalaoTotal === 0 || !!bloqueio}>
          Lançar tudo que falta ({faltaTalaoTotal})
        </Button>
        <Button
          type="button"
          className="h-14 flex-1 text-base font-semibold lg:h-11"
          disabled={!val.ok || busy || !!bloqueio}
          onClick={async () => { await onLancar(marcado); setMarcado({}); }}
        >
          {busy ? 'Lançando…' : `Lançar ${val.total} pares`}
        </Button>
      </div>
    </section>
  );
}

function Contador({ label, valor, detalhe, destaque }: { label: string; valor: number; detalhe?: string; destaque?: boolean }) {
  return (
    <div className={`rounded-md border p-2 ${destaque ? 'border-primary bg-primary/5' : 'border-border bg-background'}`}>
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="font-mono text-2xl font-bold leading-tight">{valor}</div>
      {detalhe && <div className="text-[10px] text-muted-foreground">{detalhe}</div>}
    </div>
  );
}
