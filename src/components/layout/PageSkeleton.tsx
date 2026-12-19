import { useEffect, useState, type ReactNode } from 'react';
import { Skeleton } from '@/components/ui/skeleton';

/** Espera curta antes de pintar o skeleton: troca rápida de chunk não pisca. */
export function DelayedRouteFallback({
  children,
  delayMs = 90,
}: {
  children: ReactNode;
  delayMs?: number;
}) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setShow(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [delayMs]);
  if (!show) {
    return <div className="min-h-[40vh]" aria-hidden="true" />;
  }
  return <>{children}</>;
}

/** Casca do ERP enquanto o chunk do AppLayout ainda não chegou. */
export function AppShellSkeleton() {
  return (
    <div className="flex min-h-screen bg-background" role="status" aria-label="Carregando o sistema">
      <aside className="hidden md:flex w-[272px] shrink-0 p-3">
        <div className="flex h-[calc(100vh-1.5rem)] w-full flex-col gap-3 rounded-xl border border-border/60 bg-card p-3">
          <Skeleton className="h-10 w-10 rounded-md" />
          <Skeleton className="h-8 w-full rounded-md" />
          <div className="mt-2 space-y-2">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="h-8 w-full rounded-md" />
            ))}
          </div>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-12 items-center gap-2 border-b border-border/50 px-3 md:hidden">
          <Skeleton className="h-11 w-11 rounded-md" />
          <Skeleton className="h-5 w-32 rounded" />
        </div>
        <div className="hidden h-9 border-b border-border/50 md:block" />
        <div className="flex-1 px-4 py-4 md:px-4 lg:px-6">
          <PageSkeleton />
        </div>
      </div>
    </div>
  );
}

/** Fallback do PWA /m — mantém a silhueta da barra inferior. */
export function MobileAppSkeleton() {
  return (
    <div className="flex min-h-[100dvh] flex-col bg-background" role="status" aria-label="Carregando">
      <div className="flex items-center justify-between border-b border-border px-4 py-2">
        <Skeleton className="h-3 w-20 rounded" />
        <Skeleton className="h-3 w-16 rounded" />
      </div>
      <div className="flex-1 space-y-4 px-4 py-4">
        <Skeleton className="h-8 w-40 rounded-md" />
        <Skeleton className="h-24 w-full rounded-lg" />
        <Skeleton className="h-24 w-full rounded-lg" />
        <Skeleton className="h-24 w-full rounded-lg" />
      </div>
      <div className="flex h-[60px] items-center justify-around border-t border-border">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-8 w-10 rounded-md" />
        ))}
      </div>
    </div>
  );
}

/** Troca de aba em hub: reserva a altura da tabela em vez de um spinner solto. */
export function TabLoader() {
  return (
    <div role="status" aria-label="Carregando seção">
      <TableSkeleton rows={6} />
    </div>
  );
}

export function PageSkeleton() {
  return (
    <div className="space-y-6 animate-in fade-in duration-150" role="status" aria-label="Carregando página">
      <div className="flex items-center gap-2">
        <Skeleton className="h-3.5 w-3.5 rounded" />
        <Skeleton className="h-3 w-3 rounded" />
        <Skeleton className="h-3.5 w-20 rounded" />
        <Skeleton className="h-3 w-3 rounded" />
        <Skeleton className="h-3.5 w-28 rounded" />
      </div>
      <div className="space-y-2">
        <Skeleton className="h-7 w-48 rounded-md" />
        <Skeleton className="h-4 w-72 rounded-md" />
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-24 rounded-lg" />)}
      </div>
      <Skeleton className="h-64 rounded-lg" />
    </div>
  );
}

export default PageSkeleton;

export function DashboardSkeleton() {
  return (
    <div className="space-y-6 animate-in fade-in duration-150">
      <div className="space-y-1">
        <Skeleton className="h-7 w-56 rounded-md" />
        <Skeleton className="h-4 w-40 rounded" />
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="rounded-lg border p-4 space-y-3">
            <div className="flex justify-between">
              <Skeleton className="h-3 w-20 rounded" />
              <Skeleton className="h-8 w-8 rounded-xl" />
            </div>
            <Skeleton className="h-6 w-24 rounded" />
            <Skeleton className="h-3 w-16 rounded" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-lg border p-4 space-y-3">
          <Skeleton className="h-5 w-32 rounded" />
          <Skeleton className="h-[220px] w-full rounded-md" />
        </div>
        <div className="rounded-lg border p-4 space-y-3">
          <Skeleton className="h-5 w-32 rounded" />
          <Skeleton className="h-[220px] w-full rounded-md" />
        </div>
      </div>
    </div>
  );
}

export function InventorySkeleton() {
  return (
    <div className="space-y-5 animate-in fade-in duration-150">
      <div className="space-y-1">
        <Skeleton className="h-7 w-48 rounded-md" />
        <Skeleton className="h-4 w-64 rounded" />
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-20 rounded-lg" />)}
      </div>
      <div className="flex gap-3">
        <Skeleton className="h-9 flex-1 rounded-md" />
        <Skeleton className="h-9 w-44 rounded-md" />
        <Skeleton className="h-9 w-44 rounded-md" />
      </div>
      <div className="rounded-lg border overflow-hidden">
        <div className="bg-muted/50 px-4 py-2.5 flex gap-4">
          {[60, 140, 100, 80, 80, 80].map((w, i) => (
            <Skeleton key={i} className="h-3 rounded" style={{ width: w }} />
          ))}
        </div>
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="px-4 py-3 flex gap-4 border-t items-center">
            <Skeleton className="h-14 w-14 rounded shrink-0" />
            <Skeleton className="h-4 w-36 rounded" />
            <Skeleton className="h-4 w-24 rounded" />
            <Skeleton className="h-5 w-14 rounded-full" />
            <Skeleton className="h-4 w-16 rounded ml-auto" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function FinanceSkeleton() {
  return (
    <div className="space-y-5 animate-in fade-in duration-150">
      <div className="space-y-1">
        <Skeleton className="h-7 w-52 rounded-md" />
        <Skeleton className="h-4 w-80 rounded" />
      </div>
      <div className="flex gap-1 flex-wrap">
        {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-7 w-20 rounded-md" />)}
      </div>
      <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
        {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-24 rounded-lg" />)}
      </div>
      <div className="rounded-lg border overflow-hidden">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="px-4 py-3 flex gap-6 border-t items-center">
            <Skeleton className="h-4 w-28 rounded" />
            <Skeleton className="h-4 w-32 rounded" />
            <Skeleton className="h-5 w-16 rounded-full" />
            <Skeleton className="h-4 w-24 rounded ml-auto" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function OrdersSkeleton() {
  return (
    <div className="space-y-5 animate-in fade-in duration-150">
      <div className="space-y-1">
        <Skeleton className="h-7 w-52 rounded-md" />
        <Skeleton className="h-4 w-64 rounded" />
      </div>
      <div className="flex gap-2 justify-between">
        <div className="flex gap-2">
          <Skeleton className="h-9 w-32 rounded-md" />
          <Skeleton className="h-9 w-24 rounded-md" />
        </div>
        <Skeleton className="h-9 w-40 rounded-md" />
      </div>
      <div className="rounded-lg border overflow-hidden">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="px-4 py-3.5 flex gap-4 border-t items-center">
            <Skeleton className="h-4 w-4 rounded" />
            <Skeleton className="h-4 w-28 rounded" />
            <Skeleton className="h-4 w-24 rounded" />
            <Skeleton className="h-5 w-20 rounded-full" />
            <Skeleton className="h-7 w-16 rounded ml-auto" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function PCPSkeleton() {
  return (
    <div className="space-y-5 animate-in fade-in duration-150">
      <div className="space-y-1">
        <Skeleton className="h-7 w-44 rounded-md" />
        <Skeleton className="h-4 w-72 rounded" />
      </div>
      <div className="flex gap-2 bg-muted/50 p-1 rounded-lg w-fit">
        {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-8 w-24 rounded-md" />)}
      </div>
      <Skeleton className="h-96 rounded-lg" />
    </div>
  );
}

/**
 * Body-only skeletons (SEM header) — usados junto do <EditorialPageHeader> REAL
 * montado durante isLoading, pra não piscar o chrome da página (eyebrow/título/
 * sidebar). Padrão do Lote 1 (auditoria visual 2026-06-30):
 *
 *   if (isLoading) return (
 *     <div className="w-full space-y-6 page-enter">
 *       <EditorialPageHeader sectionLabel=… title=… description=… />
 *       <StatGridSkeleton count={4} />
 *       <TableSkeleton rows={8} />
 *     </div>
 *   );
 */
export function StatGridSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 animate-in fade-in duration-150">
      {Array.from({ length: count }).map((_, i) => (
        <Skeleton key={i} className="h-24 rounded-lg" />
      ))}
    </div>
  );
}

/**
 * Formulário de página inteira — título, blocos de campos e barra de ações.
 *
 * Existe porque `PageSkeleton` abre com uma grade de 4 KPIs: numa tela de
 * formulário isso desenha uma estrutura que nunca vai aparecer, que é
 * justamente o defeito que o skeleton deveria corrigir.
 */
export function FormSkeleton({ blocks = 3, fieldsPerBlock = 4 }: { blocks?: number; fieldsPerBlock?: number }) {
  return (
    <div className="space-y-6 animate-in fade-in duration-150">
      <div className="space-y-2">
        <Skeleton className="h-7 w-64 rounded-md" />
        <Skeleton className="h-4 w-96 max-w-full rounded" />
      </div>
      {Array.from({ length: blocks }).map((_, b) => (
        <div key={b} className="rounded-lg border p-4 space-y-4">
          <Skeleton className="h-4 w-40 rounded" />
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {Array.from({ length: fieldsPerBlock }).map((_, f) => (
              <div key={f} className="space-y-1.5">
                <Skeleton className="h-3 w-24 rounded" />
                <Skeleton className="h-9 w-full rounded-md" />
              </div>
            ))}
          </div>
        </div>
      ))}
      <div className="flex justify-end gap-2">
        <Skeleton className="h-10 w-24 rounded-md" />
        <Skeleton className="h-10 w-32 rounded-md" />
      </div>
    </div>
  );
}

export function TableSkeleton({
  rows = 8,
  withToolbar = true,
}: {
  rows?: number;
  withToolbar?: boolean;
}) {
  return (
    <div className="space-y-4 animate-in fade-in duration-150">
      {withToolbar && (
        <div className="flex gap-2 justify-between flex-wrap">
          <div className="flex gap-2">
            <Skeleton className="h-9 w-32 rounded-md" />
            <Skeleton className="h-9 w-24 rounded-md" />
          </div>
          <Skeleton className="h-9 w-56 rounded-md" />
        </div>
      )}
      <div className="rounded-lg border overflow-hidden">
        <div className="bg-muted/40 px-4 py-2.5 flex gap-4">
          {[16, 120, 90, 80, 70].map((w, i) => (
            <Skeleton key={i} className="h-3 rounded" style={{ width: w }} />
          ))}
        </div>
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="px-4 py-3.5 flex gap-4 border-t items-center">
            <Skeleton className="h-4 w-4 rounded" />
            <Skeleton className="h-4 w-32 rounded" />
            <Skeleton className="h-4 w-24 rounded" />
            <Skeleton className="h-5 w-20 rounded-full" />
            <Skeleton className="h-7 w-16 rounded ml-auto" />
          </div>
        ))}
      </div>
    </div>
  );
}
