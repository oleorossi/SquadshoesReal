import { FeitoFalta } from '@/components/taloes/FeitoFalta';
import { fichasDaOp, paresDaOp, rotuloAtraso, type CorteOp } from '@/lib/modoOperador';
import type { ModoUx } from '@/lib/gestaoUxPrevia';

export function PassoPares({
  numero, valor, falta, cortado, total, teto, onChange, grande, invert,
}: {
  numero: string;
  valor: number;
  falta: number;
  cortado: number;
  total: number;
  teto: number;
  onChange: (pares: number) => void;
  grande?: boolean;
  /** Sobre fundo escuro (cartão "agora"). */
  invert?: boolean;
}) {
  const botao = grande ? 'h-16 text-2xl' : 'h-12 text-xl';
  const menos = invert ? 'bg-background text-foreground' : 'border border-border bg-card text-foreground';
  const completo = total > 0 && cortado >= total;
  const leitura = completo ? 'text-emerald-600' : invert ? 'text-background' : 'text-foreground';
  return (
    <div data-numero={numero} data-falta-numero={falta} data-cortado={cortado} data-total={total} data-completo={completo ? '1' : '0'} data-rascunho-numero={valor}>
      <div className="grid grid-cols-[4.5rem_minmax(0,1fr)_4.5rem] items-center gap-2">
        <button
          type="button"
          className={`${botao} rounded-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 ${menos}`}
          aria-label={`Diminuir pares do ${numero}`}
          disabled={valor <= 0}
          onClick={() => onChange(valor - 1)}
        >
          −
        </button>
        <div className="text-center">
          <div className={`font-display leading-none ${grande ? 'text-5xl' : 'text-4xl'} ${leitura}`}>{cortado}/{total}</div>
          <div className={`mt-1 text-xs ${completo ? 'font-semibold text-emerald-600' : invert ? 'text-background/70' : 'text-muted-foreground'}`}>
            {completo ? 'completo' : `cortado no ${numero}`}
          </div>
        </div>
        <button
          type="button"
          className={`${botao} rounded-sm bg-primary font-semibold text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40`}
          aria-label={`Aumentar pares do ${numero}`}
          disabled={valor >= teto}
          onClick={() => onChange(valor + 1)}
        >
          +
        </button>
      </div>
      <button
        type="button"
        className={`mt-2 h-11 w-full rounded-sm text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 ${completo ? 'bg-emerald-500/15 text-emerald-600' : invert ? 'bg-background text-foreground' : 'border border-border bg-card text-foreground'}`}
        aria-label={`Tudo no ${numero}`}
        disabled={valor >= teto}
        onClick={() => onChange(teto)}
      >
        Tudo
      </button>
    </div>
  );
}

export function PassoFichas({
  valor, max, onChange, onLancar,
}: {
  valor: number;
  max: number;
  onChange: (n: number) => void;
  onLancar: () => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-[4.5rem_minmax(0,1fr)_4.5rem] items-center gap-2">
        <button
          type="button"
          className="h-12 rounded-sm border border-border bg-card text-2xl font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
          aria-label="Diminuir fichas"
          disabled={valor <= 1}
          onClick={() => onChange(valor - 1)}
        >
          −
        </button>
        <div className="text-center text-foreground">
          <div className="font-display text-4xl leading-none">{valor}</div>
          <div className="mt-1 text-xs text-muted-foreground">{valor === 1 ? 'ficha' : 'fichas'}</div>
        </div>
        <button
          type="button"
          className="h-12 rounded-sm border border-border bg-card text-2xl font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
          aria-label="Aumentar fichas"
          disabled={valor >= max}
          onClick={() => onChange(valor + 1)}
        >
          +
        </button>
      </div>
      <button
        type="button"
        className="h-12 rounded-sm bg-primary text-base font-semibold text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
        disabled={max <= 0}
        onClick={onLancar}
      >
        Lançar {valor} {valor === 1 ? 'ficha' : 'fichas'}
      </button>
    </div>
  );
}

export function AlternarModo({ modo, onModo }: { modo: ModoUx; onModo: (m: ModoUx) => void }) {
  return (
    <div role="radiogroup" aria-label="O que fazer" className="mb-3 grid grid-cols-2 gap-1 rounded-lg border border-border bg-muted/40 p-1">
      {([['cortar', 'Cortar'], ['lancar', 'Lançar']] as const).map(([id, rotulo]) => {
        const on = modo === id;
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={on}
            className={`h-11 rounded-md text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${on ? 'bg-foreground text-background' : 'text-muted-foreground'}`}
            onClick={() => onModo(id)}
          >
            {rotulo}
          </button>
        );
      })}
    </div>
  );
}

/** Leitura de atraso, cliente e progresso. Só iPad e desktop. */
export function FaixaAnalise({ op, hoje, coluna }: { op: CorteOp | null; hoje?: Date; coluna?: boolean }) {
  if (!op) return null;
  const f = fichasDaOp(op);
  const p = paresDaOp(op);
  const atraso = rotuloAtraso(op.prazo, hoje);
  return (
    <aside className={`mb-3 hidden rounded-lg border border-border bg-card p-3 md:grid ${coluna ? 'gap-3' : 'items-center gap-4 md:grid-cols-[13rem_minmax(0,1fr)]'}`} data-analise>
      <FeitoFalta prog={{ total: f.total, feito: f.lancadas, falta: Math.max(0, f.total - f.lancadas) }} />
      <div className="min-w-0 text-sm">
        <div className="font-semibold text-foreground">{op.ref} {op.color}</div>
        <div className="truncate text-muted-foreground">{op.client ?? 'Sem cliente'} · {op.pv}</div>
        {atraso && <div className="mt-1 font-semibold text-amber-600" data-atraso={op.numeroOp}>{atraso}</div>}
        {p.rascunho > 0 && (
          <div className="mt-1 text-muted-foreground">
            {p.rascunho.toLocaleString('pt-BR')} pares digitados, ainda fora do setor
          </div>
        )}
      </div>
    </aside>
  );
}
