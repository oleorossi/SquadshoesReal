import { FeitoFalta } from '@/components/taloes/FeitoFalta';
import { comUnidade, type Progresso } from '@/lib/gestaoProgresso';

const curtoSetor = (s: string) => s.replace('Palmilha · ', '');

export type ItemSetorCompacto = {
  nome: string;
  selecionado: boolean;
  desabilitado?: boolean;
  motivoDesabilitado?: string;
  porFaca?: boolean;
  progressoFichas?: Progresso | null;
  faltaPares?: number;
};

interface Props {
  itens: ItemSetorCompacto[];
  selecao: 'multi' | 'single';
  'aria-label': string;
  onEscolher: (nome: string) => void;
  /** Atributos data-* por item (ex.: data-setor-corte nos de corte). */
  dataAttrs?: (nome: string) => Record<string, string>;
}

/**
 * Seletor compacto da aba Lançar: nome + feito/falta em uma ou duas linhas + barra fina.
 * iPhone 390: 3 por linha; telefone largo/iPad retrato (sidebar): 4; iPad paisagem: 6; desktop largo: 8.
 */
export function SeletorSetoresCompacto({ itens, selecao, 'aria-label': ariaLabel, onEscolher, dataAttrs }: Props) {
  return (
    <div
      className="grid grid-cols-3 gap-1.5 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8"
      role={selecao === 'single' ? 'radiogroup' : 'group'}
      aria-label={ariaLabel}
      data-seletor-setores="compacto"
    >
      {itens.map((item) => {
        const on = item.selecionado;
        const ok = !item.desabilitado;
        const extra = item.desabilitado
          ? (item.motivoDesabilitado ?? 'fora do roteiro')
          : item.progressoFichas && item.progressoFichas.total > 0
            ? `feito ${comUnidade(item.progressoFichas.feito)} , falta ${comUnidade(item.progressoFichas.falta)}`
            : item.faltaPares && item.faltaPares > 0
              ? `faltam ${comUnidade(item.faltaPares, 'pares')}`
              : 'em dia';
        const aria = [item.nome, extra, item.porFaca && ok ? 'por faca' : ''].filter(Boolean).join(', ');
        return (
          <button
            key={item.nome}
            type="button"
            role={selecao === 'single' ? 'radio' : undefined}
            aria-checked={selecao === 'single' ? on : undefined}
            aria-pressed={selecao === 'multi' ? on : undefined}
            aria-label={aria}
            disabled={!ok}
            {...(dataAttrs?.(item.nome) ?? {})}
            onClick={() => onEscolher(item.nome)}
            className={`flex min-h-11 flex-col justify-between gap-0.5 rounded-md border px-1.5 py-1 text-left ${
              on ? 'border-foreground bg-foreground text-background' : 'border-border bg-background'
            } ${ok ? '' : 'cursor-not-allowed opacity-40'}`}
          >
            <div className="flex items-start justify-between gap-0.5">
              <span className="line-clamp-2 text-[11px] font-semibold leading-tight">
                {on && selecao === 'multi' ? '✓ ' : ''}
                {curtoSetor(item.nome)}
              </span>
              {item.porFaca && ok && (
                <span
                  className={`shrink-0 rounded px-0.5 text-[8px] font-bold uppercase leading-4 tracking-wide ${
                    on ? 'bg-background/20' : 'bg-muted text-muted-foreground'
                  }`}
                >
                  por faca
                </span>
              )}
            </div>
            {ok && item.progressoFichas && item.progressoFichas.total > 0 ? (
              <FeitoFalta prog={item.progressoFichas} size="xs" invertido={on} />
            ) : (
              <div className={`text-[10px] leading-tight ${on ? 'opacity-90' : 'text-muted-foreground'}`}>
                {ok
                  ? (item.faltaPares && item.faltaPares > 0 ? `faltam ${comUnidade(item.faltaPares, 'pares')}` : 'em dia')
                  : (item.motivoDesabilitado ?? 'fora do roteiro')}
              </div>
            )}
          </button>
        );
      })}
    </div>
  );
}
