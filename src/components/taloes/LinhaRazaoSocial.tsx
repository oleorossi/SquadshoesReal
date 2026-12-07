import { cn } from '@/lib/utils';
import { rotuloRazaoSocial, tituloRazaoSocial } from '@/lib/taloes';

interface Props {
  ops: { client?: string | null }[];
  className?: string;
  /** No painel aberto, lista todos os nomes (pode quebrar linha). */
  detalhe?: boolean;
}

/**
 * Linha da razão social abaixo de OP/PV nos cartões da Gestão.
 * No iPhone (e em faixas estreitas) o nome longo fica com reticências;
 * o title leva o texto completo, inclusive quando o cartão mostra "N clientes".
 */
export function LinhaRazaoSocial({ ops, className, detalhe }: Props) {
  const rotulo = rotuloRazaoSocial(ops, { resumir: !detalhe });
  if (!rotulo) return null;
  return (
    <div
      className={cn(detalhe ? 'text-xs text-muted-foreground' : 'truncate text-xs text-muted-foreground', className)}
      title={tituloRazaoSocial(ops)}
      data-razao-social={rotulo}
    >
      {rotulo}
    </div>
  );
}
