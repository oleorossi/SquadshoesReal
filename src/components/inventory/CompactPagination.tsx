import { Button } from '@/components/ui/button';
import { CaretLeft, CaretRight } from '@phosphor-icons/react';

/**
 * Paginação curta: "Anterior · página X de Y · Próxima".
 * Substitui a fileira com TODOS os números de página do Histórico, que no
 * iPhone passava da largura da tela (83 botões com 826 movimentos).
 */
export function CompactPagination({
  page,
  totalPages,
  totalItems,
  itemLabel,
  onChange,
}: {
  page: number;
  totalPages: number;
  totalItems?: number;
  itemLabel?: string;
  onChange: (page: number) => void;
}) {
  if (totalPages <= 1 && !totalItems) return null;
  return (
    <nav className="flex items-center justify-between gap-3 text-sm" aria-label="Paginação">
      <span className="text-muted-foreground tabular-nums">
        {typeof totalItems === 'number' ? `${totalItems.toLocaleString('pt-BR')} ${itemLabel ?? 'itens'}` : ''}
      </span>
      {totalPages > 1 && (
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => onChange(page - 1)} disabled={page <= 1} aria-label="Página anterior">
            <CaretLeft className="h-4 w-4" />
            <span className="hidden sm:inline">Anterior</span>
          </Button>
          <span className="tabular-nums text-muted-foreground">
            Página {page} de {totalPages}
          </span>
          <Button variant="outline" size="sm" onClick={() => onChange(page + 1)} disabled={page >= totalPages} aria-label="Próxima página">
            <span className="hidden sm:inline">Próxima</span>
            <CaretRight className="h-4 w-4" />
          </Button>
        </div>
      )}
    </nav>
  );
}
