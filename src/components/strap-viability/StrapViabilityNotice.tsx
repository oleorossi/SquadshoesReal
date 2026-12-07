import { Link } from 'react-router-dom';
import { Warning, WarningCircle, ArrowRight } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { suggestStrapFix, type StrapViabilityIssue } from '@/lib/strapViability';

interface Props {
  /** Linhas novas/alteradas que travam o save. */
  blocking: StrapViabilityIssue[];
  /** Linhas legadas intactas: avisam, não travam. */
  warnings?: StrapViabilityIssue[];
  context: 'ficha' | 'pv';
  onFix: (issue: StrapViabilityIssue, related: StrapViabilityIssue[]) => void;
  correctionHref?: string;
  onDismiss?: () => void;
  className?: string;
}

/**
 * Bloco de bloqueio da ficha/pedido: diz qual tira não gera consumo, OC nem
 * OS, o motivo e abre o cadastro do que falta. Mesma linguagem do "A fazer".
 */
export default function StrapViabilityNotice({
  blocking, warnings = [], context, onFix, correctionHref, onDismiss, className,
}: Props) {
  if (blocking.length === 0 && warnings.length === 0) return null;
  const isBlock = blocking.length > 0;
  const rows = isBlock ? blocking : warnings;
  return (
    <section
      role={isBlock ? 'alert' : 'status'}
      className={cn(
        'rounded-lg border p-3 text-sm sm:p-4',
        isBlock ? 'border-destructive/40 bg-destructive/5' : 'border-warning/40 bg-warning/10',
        className,
      )}
    >
      <div className="flex items-start gap-2">
        {isBlock
          ? <WarningCircle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" weight="fill" />
          : <Warning className="mt-0.5 h-5 w-5 shrink-0 text-warning" weight="fill" />}
        <div className="min-w-0 flex-1">
          <p className="font-semibold leading-snug">
            {isBlock
              ? `Não dá para salvar ${context === 'ficha' ? 'a ficha' : 'o pedido'}: ${rows.length === 1 ? '1 linha não gera' : `${rows.length} linhas não geram`} consumo, OC nem OS`
              : `${rows.length === 1 ? '1 tira desta ficha não gera' : `${rows.length} tiras desta ficha não geram`} consumo, OC nem OS`}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {isBlock
              ? 'Cadastre o que falta (ou troque a origem) e salve de novo.'
              : 'Linhas antigas, não alteradas agora: o save segue, mas o pedido vai travar nelas.'}
          </p>
        </div>
        {onDismiss && !isBlock && (
          <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-xs" onClick={onDismiss}>Ocultar</Button>
        )}
      </div>
      <ul className="mt-3 space-y-2">
        {rows.map((issue, idx) => {
          const fix = suggestStrapFix(issue);
          const related = rows.filter((other, j) => j !== idx && other.fix_key === issue.fix_key);
          return (
            <li key={`${issue.line_id ?? issue.label}-${idx}`}
              className="flex flex-col gap-2 rounded-md border border-border bg-background p-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 text-xs">
                <p className="font-semibold text-foreground">
                  {issue.label}
                  {issue.group_name ? <span className="font-normal text-muted-foreground"> · {issue.group_name}</span> : null}
                  {issue.color ? <span className="font-normal text-muted-foreground"> · {issue.color}</span> : null}
                </p>
                <p className="mt-0.5 text-muted-foreground">{issue.reasons?.[0]?.message ?? 'cadastro incompleto'}</p>
              </div>
              <Button type="button" size="sm" variant={isBlock ? 'default' : 'outline'} className="h-10 shrink-0 gap-1.5 sm:h-9"
                onClick={() => onFix(issue, related)}>
                {fix.title} <ArrowRight className="h-4 w-4" />
              </Button>
            </li>
          );
        })}
      </ul>
      {correctionHref && (
        <Link to={correctionHref} className="mt-2 inline-block text-xs font-semibold text-primary hover:underline">
          Ver todas as correções de tiras
        </Link>
      )}
    </section>
  );
}
