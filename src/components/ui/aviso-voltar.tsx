import { ArrowLeft } from '@phosphor-icons/react';
import { Link } from 'react-router-dom';
import { useAvisoReturn } from '@/hooks/useAvisoReturn';

/**
 * Barra de retorno: aparece em qualquer tela aberta a partir de um aviso.
 *
 * No celular a classe `.aviso-voltar-bar` fixa a barra acima da navegação
 * de baixo e acima dos overlays de modal (z-index 450 > z-modal 400), para
 * o link "Voltar para A fazer" não ficar preso atrás da janela.
 */
export function AvisoVoltar() {
  const ret = useAvisoReturn();
  if (!ret) return null;

  return (
    <div
      className="aviso-voltar-bar print:hidden mb-3 rounded-md border border-primary/30 bg-primary/5 px-3 py-2"
      data-testid="aviso-voltar"
    >
      <Link
        to={ret.href}
        className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-foreground hover:text-primary"
      >
        <ArrowLeft className="h-4 w-4 shrink-0" weight="bold" aria-hidden="true" />
        Voltar para {ret.label}
      </Link>
    </div>
  );
}
