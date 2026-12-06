import type { Progresso } from '@/lib/gestaoProgresso';

interface Props {
  prog: Progresso;
  /** Unidade do texto: 'fichas' (padrão) ou 'p' (pares). */
  unidade?: 'fichas' | 'p';
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
  /** Esconde a linha "feito/falta · de N" (útil em chips estreitos). */
  semLegenda?: boolean;
  /** Fundo claro por padrão; no chip ativo (texto claro sobre fundo escuro) use `invertido`. */
  invertido?: boolean;
  /** Rótulo opcional acima (ex.: "agora" quando há acréscimo em prévia). */
  titulo?: string;
}

const fmt = (n: number) => n.toLocaleString('pt-BR');

/**
 * Regra do Leonardo: todo lançamento mostra o FEITO e o que FALTA, com o total visível.
 * Ex.: OP de 80 fichas, setor fez 20 → "20/60" · de 80 fichas.
 */
export function FeitoFalta({ prog, unidade = 'fichas', size = 'md', className = '', semLegenda, invertido, titulo }: Props) {
  const pct = prog.total > 0 ? Math.min(100, Math.round((prog.feito / prog.total) * 100)) : 0;
  const numero = size === 'lg' ? 'text-2xl' : size === 'md' ? 'text-lg' : 'text-sm';
  const muted = invertido ? 'opacity-80' : 'text-muted-foreground';
  const un = (n: number) => (unidade === 'fichas' ? (n === 1 ? 'ficha' : 'fichas') : n === 1 ? 'par' : 'pares');
  // xs: uma ou duas linhas curtas + barra fina, para o seletor compacto de setores.
  if (size === 'xs') {
    return (
      <div className={className} data-feito-falta={`${prog.feito}/${prog.falta}`} data-total={prog.total} data-unidade={unidade}>
        {titulo && <div className="mb-0.5 text-[10px] font-bold uppercase tracking-wide">{titulo}</div>}
        <div className={`font-mono text-[10px] leading-tight tabular-nums ${muted}`}>
          <div><b className="font-bold">{fmt(prog.feito)}</b>/{fmt(prog.falta)} {un(prog.total)}</div>
          <div>de {fmt(prog.total)} {un(prog.total)}</div>
        </div>
        <div
          className={`mt-0.5 h-1 w-full overflow-hidden rounded-full ${invertido ? 'bg-background/25' : 'bg-muted'}`}
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={prog.total}
          aria-valuenow={prog.feito}
          aria-label={`${fmt(prog.feito)} ${un(prog.feito)} feitas de ${fmt(prog.total)} ${un(prog.total)}`}
        >
          <div className={`h-full rounded-full ${invertido ? 'bg-background' : 'bg-emerald-500'}`} style={{ width: `${pct}%` }} />
        </div>
      </div>
    );
  }
  const linha = (rotulo: string, n: number, verde?: boolean) => (
    <div className="flex items-baseline justify-between gap-2 whitespace-nowrap">
      <span className={`text-[11px] leading-tight ${muted}`}>{rotulo}</span>
      <span className={verde ? 'text-emerald-600' : ''}>
        <b className={`font-mono font-bold leading-none ${numero}`}>{fmt(n)}</b>
        <span className="ml-1 text-[11px] font-medium">{un(n)}</span>
      </span>
    </div>
  );
  return (
    <div className={className} data-feito-falta={`${prog.feito}/${prog.falta}`} data-total={prog.total} data-unidade={unidade}>
      {titulo && <div className="mb-0.5 text-[11px] font-bold uppercase tracking-wide">{titulo}</div>}
      <div className="space-y-0.5">
        {linha('feito', prog.feito)}
        {linha('falta', prog.falta, prog.falta === 0)}
      </div>
      {!semLegenda && (
        <div className={`mt-1 whitespace-nowrap text-[11px] leading-tight ${muted}`}>
          de {fmt(prog.total)} {un(prog.total)} no total
        </div>
      )}
      <div
        className={`mt-1 h-1.5 w-full overflow-hidden rounded-full ${invertido ? 'bg-background/25' : 'bg-muted'}`}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={prog.total}
        aria-valuenow={prog.feito}
        aria-label={`${fmt(prog.feito)} ${un(prog.feito)} feitas de ${fmt(prog.total)} ${un(prog.total)}`}
      >
        <div className={`h-full rounded-full ${invertido ? 'bg-background' : 'bg-emerald-500'}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
