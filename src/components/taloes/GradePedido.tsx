import { useMinWidth } from '@/hooks/useMinWidth';
import type { CelulaGrade } from '@/lib/gestaoProgresso';

interface Props {
  celulas: CelulaGrade[];
  /** Rótulo curto da unidade ("pares"). */
  titulo?: string;
}

/**
 * Grade do pedido: números na horizontal, com Grade (total), Feito e Falta em cada número.
 * Só leitura — o lançamento é por fichas. Cabe inteira sem rolagem horizontal: no iPhone quebra em
 * linhas de 8 números; no iPad (retrato e paisagem) e no desktop mostra a grade toda de uma vez.
 */
export function GradePedido({ celulas, titulo = 'Grade do pedido (pares)' }: Props) {
  const largo = useMinWidth(700);
  if (!celulas.length) return null;
  // Cabe sem rolagem: no celular divide em linhas iguais de até 8 números (ex.: 10 → 5+5).
  const linhasNoCelular = Math.ceil(celulas.length / 8);
  const porLinha = largo ? Math.max(celulas.length, 1) : Math.ceil(celulas.length / Math.max(linhasNoCelular, 1));
  const blocos: CelulaGrade[][] = [];
  for (let i = 0; i < celulas.length; i += porLinha) blocos.push(celulas.slice(i, i + porLinha));
  const total = celulas.reduce((s, c) => s + c.total, 0);
  const feito = celulas.reduce((s, c) => s + c.feito, 0);
  return (
    <section aria-label="Grade do pedido" className="rounded-md border border-border bg-background p-2" data-grade-pedido="1">
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <h4 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{titulo}</h4>
        <span className="font-mono text-[11px] text-muted-foreground">{feito.toLocaleString('pt-BR')} de {total.toLocaleString('pt-BR')}</span>
      </div>
      <div className="flex flex-col gap-2">
        {blocos.map((bloco, bi) => (
          <div
            key={bi}
            className="grid items-stretch gap-x-0.5 gap-y-0.5 text-center"
            style={{ gridTemplateColumns: `3.25rem repeat(${bloco.length}, minmax(0, 1fr))` }}
            role="table"
          >
            <Linha rotulo="Nº" celulas={bloco} campo="numero" cabecalho />
            <Linha rotulo="Grade" celulas={bloco} campo="total" />
            <Linha rotulo="Feito" celulas={bloco} campo="feito" />
            <Linha rotulo="Falta" celulas={bloco} campo="falta" destaque />
          </div>
        ))}
      </div>
    </section>
  );
}

function Linha({ rotulo, celulas, campo, cabecalho, destaque }: { rotulo: string; celulas: CelulaGrade[]; campo: keyof CelulaGrade; cabecalho?: boolean; destaque?: boolean }) {
  return (
    <>
      <div role="rowheader" className="flex items-center justify-start px-1 text-left text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{rotulo}</div>
      {celulas.map((c) => {
        const v = c[campo];
        const zerado = !cabecalho && campo === 'falta' && c.falta === 0;
        return (
          <div
            key={c.numero}
            role="cell"
            data-numero-grade={c.numero}
            data-campo={campo}
            className={[
              'flex min-h-8 items-center justify-center rounded-sm font-mono text-[13px] sm:text-sm',
              cabecalho ? 'bg-foreground font-bold text-background' : 'bg-muted/50',
              destaque && !zerado ? 'bg-primary/10 font-bold text-foreground' : '',
              zerado ? 'bg-emerald-500/15 font-bold text-emerald-600' : '',
            ].join(' ')}
          >
            {typeof v === 'number' ? v.toLocaleString('pt-BR') : v}
          </div>
        );
      })}
    </>
  );
}
