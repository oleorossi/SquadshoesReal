import { Check } from '@phosphor-icons/react';
import { useMinWidth } from '@/hooks/useMinWidth';
import { comUnidade, type Progresso } from '@/lib/gestaoProgresso';
import { visualDoSetor } from '@/lib/setorIcone';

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
  const faixa = item.porFaca && ok ? (item.nome === 'Costura Cabedal' ? 'por faixa' : 'por faca') : '';
  return [item.nome, extra, faixa].filter(Boolean).join(', ');
}

function resumoCurto(item: ItemSetorCompacto): { texto: string; feitoFalta?: string } | null {
  if (item.desabilitado) return null;
  const p = item.progressoFichas;
  if (p && p.total > 0) {
    const feito = p.feito.toLocaleString('pt-BR');
    const falta = p.falta.toLocaleString('pt-BR');
    return { texto: `${feito}/${falta}`, feitoFalta: `${p.feito}/${p.falta}` };
  }
  if (item.faltaPares && item.faltaPares > 0) {
    return { texto: item.faltaPares.toLocaleString('pt-BR') + 'p' };
  }
  return null;
}

/**
 * Seletor da aba Lançar: ícone colorido + nome em fonte pequena embaixo.
 * iPhone: 5 por linha (36px / 9px). iPad: 7 por linha (2 linhas), ícone um pouco maior.
 * Desktop largo: os 13 numa linha. Feito/falta aparece só no iPad/desktop, em uma linha curta.
 */
export function SeletorSetoresCompacto({ itens, selecao, 'aria-label': ariaLabel, onEscolher, dataAttrs }: Props) {
  const mostraResumo = useMinWidth(768);

  return (
    <div
      className="grid grid-cols-5 gap-x-1 gap-y-1.5 md:grid-cols-7 md:gap-x-1.5 md:gap-y-2 min-[1400px]:grid-cols-[repeat(13,minmax(0,1fr))]"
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
        const resumo = mostraResumo ? resumoCurto(item) : null;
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
              className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full md:h-11 md:w-11 min-[1400px]:h-12 min-[1400px]:w-12 ${
                on ? 'ring-2 ring-foreground ring-offset-2 ring-offset-background' : ''
              }`}
              style={{ backgroundColor: vis.bg, color: vis.fg }}
            >
              <Icone className="h-[18px] w-[18px] md:h-[22px] md:w-[22px] min-[1400px]:h-6 min-[1400px]:w-6" weight="fill" aria-hidden />
              {on && (
                <span className="absolute -right-0.5 -top-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-foreground text-background md:h-4 md:w-4">
                  <Check className="h-2.5 w-2.5 md:h-3 md:w-3" weight="bold" aria-hidden />
                </span>
              )}
            </span>
            <span className="w-full max-w-full text-center text-[9px] font-medium leading-[1.15] tracking-tight text-foreground md:tracking-tighter [text-size-adjust:100%] [-webkit-text-size-adjust:100%] min-[820px]:text-[10px] min-[1400px]:text-[11px]">
              {vis.rotuloChip}
            </span>
            {resumo && (
              <span
                className="w-full text-center font-mono text-[8px] leading-tight tabular-nums text-muted-foreground md:text-[9px]"
                data-feito-falta={resumo.feitoFalta}
              >
                {resumo.texto}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
