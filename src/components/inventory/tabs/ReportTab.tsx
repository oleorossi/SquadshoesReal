import { useMemo } from 'react';
import { useInventoryStats } from '@/hooks/useInventoryStats';
import { useStockBalanceProducts } from '@/hooks/useStockBalanceProducts';
import { StockCharts } from '@/components/inventory/StockCharts';
import { buildFamilyBalances, computeBalanceKpis, isBalanceCandidate } from '@/lib/stockBalances';
import { formatMoney } from '@/lib/utils';
import type { Product } from '@/types/inventory';

/**
 * Estoque › Análises › Valor do estoque (só iPad e computador).
 *
 * Correções do menu único (05/12/2026):
 *  - "Capital imobilizado" abria /financeiro?tab=patrimonio, que não é o
 *    valor do estoque; agora os números ficam aqui, com a base escrita.
 *  - O valor desta tela e o da aba Saldo vinham de bases diferentes sem
 *    aviso (get_inventory_summary soma todos os produtos ativos, inclusive
 *    solados, mais as caixas). Agora a tela mostra os dois, cada um com a sua
 *    base, e o primeiro bate com o "Valor em estoque" do Saldo.
 *  - "Top modelos" listava as 4 fichas técnicas editadas por último (não era
 *    "top" de nada) e os links iam para /produtos, rota que não existe. Saiu.
 *  - Os gráficos usavam useProducts() (todos os produtos, ~40 colunas); agora
 *    usam a mesma consulta enxuta do Saldo.
 */
export function ReportTab() {
  const { data: stats, isLoading: loadingStats } = useInventoryStats();
  const { data: rows = [], isLoading: loadingRows } = useStockBalanceProducts();

  const materiais = useMemo(() => rows.filter(isBalanceCandidate), [rows]);
  const kpis = useMemo(() => computeBalanceKpis(buildFamilyBalances(materiais, new Map())), [materiais]);
  // Embalagens têm módulo próprio — fora dos gráficos, como antes.
  const chartRows = useMemo(
    () => materiais.filter((p) => !['embalagem', 'embalagens'].includes((p.category || '').toLowerCase().trim())),
    [materiais],
  ) as unknown as Product[];

  const blocks: { label: string; value: string; base: string; loading: boolean }[] = [
    {
      label: 'Materiais',
      value: formatMoney(kpis.valor),
      base: `Saldo × preço de ${kpis.ativos} materiais ativos, sem solado. É o mesmo número da aba Saldo.`,
      loading: loadingRows,
    },
    {
      label: 'Total geral',
      value: formatMoney(stats?.totalValue ?? 0),
      base: `Todos os ${stats?.activeItems ?? '…'} itens ativos, incluindo solados e caixas.`,
      loading: loadingStats,
    },
    {
      label: 'Sem preço',
      value: String(kpis.semPreco),
      base: 'Materiais com saldo e sem preço: ficam fora do valor.',
      loading: loadingRows,
    },
  ];

  return (
    <div className="space-y-6">
      <dl className="grid gap-6 sm:grid-cols-3">
        {blocks.map((b, i) => (
          <div key={b.label} className={i === 0 ? 'sm:border-r sm:border-border sm:pr-6' : undefined}>
            <dt className="text-sm text-muted-foreground">{b.label}</dt>
            <dd className={i === 0 ? 'text-3xl font-semibold tabular-nums tracking-tight' : 'text-xl font-semibold tabular-nums'}>
              {b.loading ? <span className="inline-block h-7 w-28 animate-pulse rounded bg-muted" /> : b.value}
            </dd>
            <p className="mt-1 text-xs text-muted-foreground">{b.base}</p>
          </div>
        ))}
      </dl>

      <StockCharts products={chartRows} />
    </div>
  );
}

export default ReportTab;
