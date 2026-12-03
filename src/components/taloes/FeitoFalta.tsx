import type { Progresso } from '@/lib/gestaoProgresso';

interface Props {
  prog: Progresso;
  /** Unidade do texto: 'fichas' (padrão) ou 'p' (pares). */
  unidade?: 'fichas' | 'p';
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  /** Esconde a linha "feito/falta · de N" (útil em chips estreitos). */
  semLegenda?: boolean;
  /** Fundo claro por padrão; no chip ativo (texto claro sobre fundo escuro) use `invertido`. */
  invertido?: boolean;
}

const fmt = (n: number) => n.toLocaleString('pt-BR');

/**
 * Regra do Leonardo: todo lançamento mostra o FEITO e o que FALTA, com o total visível.
 * Ex.: OP de 80 fichas, setor fez 20 → "20/60" · de 80 fichas.
 */
export function FeitoFalta({ prog, unidade = 'fichas', size = 'md', className = '', semLegenda, invertido }: Props) {
  const pct = prog.total > 0 ? Math.min(100, Math.round((prog.feito / prog.total) * 100)) : 0;
  const numero = size === 'lg' ? 'text-3xl' : size === 'md' ? 'text-xl' : 'text-base';
  const muted = invertido ? 'opacity-80' : 'text-muted-foreground';
  const sufixo = unidade === 'fichas' ? (prog.total === 1 ? 'ficha' : 'fichas') : 'pares';
  return (
    <div className={className} data-feito-falta={`${prog.feito}/${prog.falta}`} data-total={prog.total}>
      <div className={`whitespace-nowrap font-mono font-bold leading-none ${numero}`}>
        <span>{fmt(prog.feito)}</span>
        <span className={muted}>/</span>
        <span className={prog.falta > 0 ? '' : 'text-emerald-600'}>{fmt(prog.falta)}</span>
      </div>
      {!semLegenda && (
        <div className={`mt-1 whitespace-nowrap text-[11px] leading-tight ${muted}`}>
          {size === 'sm' ? '' : 'feito/falta · '}de {fmt(prog.total)} {sufixo}
        </div>
      )}
      <div
        className={`mt-1 h-1.5 w-full overflow-hidden rounded-full ${invertido ? 'bg-background/25' : 'bg-muted'}`}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={prog.total}
        aria-valuenow={prog.feito}
        aria-label={`${fmt(prog.feito)} feitas de ${fmt(prog.total)}`}
      >
        <div className={`h-full rounded-full ${invertido ? 'bg-background' : 'bg-emerald-500'}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
