import { Check } from '@phosphor-icons/react';
import { FeitoFalta } from '@/components/taloes/FeitoFalta';
import { useMinWidth } from '@/hooks/useMinWidth';
import { comUnidade, type Progresso } from '@/lib/gestaoProgresso';
import { visualDoSetor } from '@/lib/setorIcone';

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

function rotuloAcessivel(item: ItemSetorCompacto): string {
  const ok = !item.desabilitado;
  const extra = item.desabilitado
    ? (item.motivoDesabilitado ?? 'fora do roteiro')
    : item.progressoFichas && item.progressoFichas.total > 0
      ? `feito ${comUnidade(item.progressoFichas.feito)} , falta ${comUnidade(item.progressoFichas.falta)}`
      : item.faltaPares && item.faltaPares > 0
        ? `faltam ${comUnidade(item.faltaPares, 'pares')}`
        : 'em dia';
  return [item.nome, extra, item.porFaca && ok ? 'por faca' : ''].filter(Boolean).join(', ');
}

/**
 * Seletor da aba Lançar.
 * iPhone: ícone colorido + nome em fonte pequena embaixo, 5 por linha, cabem os 13.
 * iPad e desktop: tile compacto com nome + feito/falta e barra — 4 / 6 / 8 por linha.
 */
export function SeletorSetoresCompacto({ itens, selecao, 'aria-label': ariaLabel, onEscolher, dataAttrs }: Props) {
  const isIpadOuDesktop = useMinWidth(768);

  if (!isIpadOuDesktop) {
    return (
      <div
        className="grid grid-cols-5 gap-x-1 gap-y-1.5"
        role={selecao === 'single' ? 'radiogroup' : 'group'}
        aria-label={ariaLabel}
        data-seletor-setores="icones"
      >
        {itens.map((item) => {
          const on = item.selecionado;
          const ok = !item.desabilitado;
          const vis = visualDoSetor(item.nome);
          const Icone = vis.Icon;
          const aria = rotuloAcessivel(item);
          return (
            <button
              key={item.nome}
              type="button"
              role={selecao === 'single' ? 'radio' : undefined}
              aria-checked={selecao === 'single' ? on : undefined}
              aria-pressed={selecao === 'multi' ? on : undefined}
              aria-label={aria}
              title={aria}
              disabled={!ok}
              {...(dataAttrs?.(item.nome) ?? {})}
              onClick={() => onEscolher(item.nome)}
              className={`flex min-h-11 min-w-0 flex-col items-center gap-0.5 px-0 ${ok ? '' : 'cursor-not-allowed opacity-40'}`}
            >
              <span
                className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
                  on ? 'ring-2 ring-foreground ring-offset-2 ring-offset-background' : ''
                }`}
                style={{ backgroundColor: vis.bg, color: vis.fg }}
              >
                <Icone size={18} weight="fill" aria-hidden />
                {on && (
                  <span className="absolute -right-0.5 -top-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-foreground text-background">
                    <Check size={10} weight="bold" aria-hidden />
                  </span>
                )}
              </span>
              <span className="w-full max-w-full break-words text-center text-[9px] font-medium leading-[1.15] tracking-tight text-foreground [text-size-adjust:100%] [-webkit-text-size-adjust:100%]">
                {vis.rotuloChip}
              </span>
            </button>
          );
        })}
      </div>
    );
  }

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
        const aria = rotuloAcessivel(item);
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
