import type { ReactNode } from 'react';
import { Lock } from '@phosphor-icons/react';
import { useFieldAccess } from '@/hooks/useFieldAccess';
import { cn } from '@/lib/utils';

/** Marcador de valor oculto: mantém a largura da linha e avisa por quê. */
export function ValorOculto({ className, label = 'Valor restrito' }: { className?: string; label?: string }) {
  return (
    <span
      className={cn('inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-muted-foreground', className)}
      title="Você não tem permissão para ver este valor"
      aria-label={label}
    >
      <Lock className="h-3 w-3" weight="bold" aria-hidden />
      <span aria-hidden className="font-mono tracking-widest">•••</span>
    </span>
  );
}

/** Mostra `children` só para quem pode ver o campo; senão o marcador. */
export function SensitiveValue({ field, children, className }: { field: string; children: ReactNode; className?: string }) {
  const { canSee } = useFieldAccess();
  return canSee(field) ? <>{children}</> : <ValorOculto className={className} />;
}

/** Renderiza `children` se o usuário vê QUALQUER um dos campos; senão `fallback`. */
export function ValueGate({ anyOf, children, fallback = null }: { anyOf: string[]; children: ReactNode; fallback?: ReactNode }) {
  const { canSee } = useFieldAccess();
  return anyOf.some(canSee) ? <>{children}</> : <>{fallback}</>;
}

/** Painel padrão para telas inteiras de valores (ex.: aba Precificação). */
export function ValoresRestritos({ title = 'Valores restritos', hint }: { title?: string; hint?: string }) {
  return (
    <div role="status" className="flex items-start gap-3 rounded-lg border border-dashed bg-muted/30 px-4 py-6">
      <Lock className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" weight="bold" aria-hidden />
      <div className="space-y-1">
        <p className="text-md font-semibold text-foreground">{title}</p>
        <p className="text-sm text-muted-foreground">
          {hint ?? 'Preços, custos e margens são visíveis só para quem tem permissão. Peça ao administrador se precisar.'}
        </p>
      </div>
    </div>
  );
}
