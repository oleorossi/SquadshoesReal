import { Backspace, X } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';

interface Props {
  titulo: string;
  detalhe?: string;
  valor: number;
  max: number;
  onValor: (v: number) => void;
  onFechar: () => void;
  onProx?: (() => void) | null;
  onTudo?: (() => void) | null;
  atalho?: { rotulo: string; somar: number } | null;
}

/** Teclado numérico grande (folha de baixo no celular, painel no iPad). */
export function TecladoNumerico({ titulo, detalhe, valor, max, onValor, onFechar, onProx, onTudo, atalho }: Props) {
  const digitar = (d: number) => onValor(Math.min(max, Number(`${valor || ''}${d}`) || 0));
  const apagar = () => onValor(Math.floor(valor / 10));
  return (
    <div className="fixed inset-0 z-[60] flex items-end bg-black/30 lg:items-center lg:justify-center" onClick={onFechar} data-teclado="1">
      <div
        role="dialog"
        aria-label={`Teclado · ${titulo}`}
        className="w-full rounded-t-2xl border-t border-border bg-background p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-xl lg:w-[420px] lg:rounded-2xl lg:border"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{titulo}</div>
            {detalhe && <div className="text-xs text-muted-foreground">{detalhe}</div>}
          </div>
          <Button type="button" variant="ghost" className="h-10 w-10 p-0" onClick={onFechar} aria-label="Fechar teclado">
            <X className="h-5 w-5" aria-hidden />
          </Button>
        </div>
        <div className="my-1 text-center font-mono text-5xl font-bold" aria-live="polite" data-teclado-valor>{valor}</div>
        <div className="mb-2 text-center text-xs text-muted-foreground">máximo {max}</div>
        <div className="grid grid-cols-3 gap-2">
          {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => (
            <Button key={d} type="button" variant="outline" className="h-14 font-mono text-2xl" onClick={() => digitar(d)}>{d}</Button>
          ))}
          {atalho ? (
            <Button type="button" variant="outline" className="h-14 text-sm" onClick={() => onValor(Math.min(max, valor + atalho.somar))}>{atalho.rotulo}</Button>
          ) : onTudo ? (
            <Button type="button" variant="outline" className="h-14 text-sm" onClick={onTudo}>Tudo</Button>
          ) : <div />}
          <Button type="button" variant="outline" className="h-14 font-mono text-2xl" onClick={() => digitar(0)}>0</Button>
          <Button type="button" variant="outline" className="h-14" onClick={apagar} aria-label="Apagar">
            <Backspace className="h-6 w-6" aria-hidden />
          </Button>
        </div>
        <div className="mt-2 grid grid-cols-2 gap-2">
          {atalho && onTudo ? (
            <Button type="button" variant="outline" className="h-12" onClick={onTudo}>Tudo</Button>
          ) : (
            <Button type="button" variant="outline" className="h-12" onClick={() => onValor(0)}>Zerar</Button>
          )}
          {onProx ? (
            <Button type="button" className="h-12 font-semibold" onClick={onProx}>Próx ▸</Button>
          ) : (
            <Button type="button" className="h-12 font-semibold" onClick={onFechar}>OK</Button>
          )}
        </div>
      </div>
    </div>
  );
}
