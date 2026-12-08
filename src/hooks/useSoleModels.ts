import { useQuery, type QueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { getSoleModelName } from '@/lib/utils';

/**
 * Catálogo de modelos de solado da ficha técnica.
 *
 * A chave fica sob `products` de propósito: `invalidateQueries({ queryKey:
 * ['products'] })` — o que quase toda tela de estoque já faz — também marca
 * esta lista. `unit_price` fica de fora: o seletor escolhe modelo, grupo e
 * SKU, não preço.
 */
export const SOLE_MODELS_QUERY_KEY = ['products', 'solado_groups_unified'] as const;

/** Telas que não tocam em `products` e mesmo assim mudam o que o seletor mostra. */
const SOLE_CATALOG_INVALIDATION_ROOTS = new Set(['product_groups', 'soles_hub_products']);

/** A lista muda pouco e a ficha fica aberta por um bom tempo. */
export const SOLE_MODELS_STALE_MS = 10 * 60 * 1000;

export const SOLE_MODELS_SELECT =
  'id, name, sku, color, group_id, quantity, product_groups!products_group_id_fkey(id, name)';

export type SoleProductRow = {
  id: string;
  name: string;
  sku?: string | null;
  color?: string | null;
  group_id?: string | null;
  quantity?: number | null;
  product_groups?: { id?: string; name?: string | null } | null;
};

export type SoleModelOption = {
  id: string;
  name: string;
  group_id: string | null;
  groupName: string;
  totalStock: number;
  primaryStock: number;
  variantCount: number;
  sku: string | null;
};

/**
 * Um modelo de solado é a cor independente do nome-base. O UUID gravado na
 * ficha é o fallback do motor de consumo: entre as cores, fica a variante
 * ativa com mais estoque, não a que o SELECT devolveu primeiro.
 */
export function groupSoleProducts(rows: readonly SoleProductRow[]): SoleModelOption[] {
  const modelMap = new Map<string, SoleModelOption>();
  for (const row of rows) {
    const key = getSoleModelName(row.name, row.color).toLowerCase();
    const groupName = row.product_groups?.name || '';
    const displayName = getSoleModelName(row.name, row.color);
    const stock = Number(row.quantity || 0);
    const existing = modelMap.get(key);
    if (existing) {
      existing.totalStock += stock;
      existing.variantCount += 1;
      if (stock > existing.primaryStock) {
        existing.id = row.id;
        existing.sku = row.sku ?? null;
        existing.primaryStock = stock;
      }
    } else {
      modelMap.set(key, {
        id: row.id,
        name: displayName,
        group_id: row.group_id ?? null,
        groupName,
        totalStock: stock,
        primaryStock: stock,
        variantCount: 1,
        sku: row.sku ?? null,
      });
    }
  }
  return Array.from(modelMap.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export async function fetchSoleModels(): Promise<SoleModelOption[]> {
  // Antes filtrava product_groups por nome ILIKE '%solado%' — perdia grupos
  // como "SALTINHO BLOCO" cujo nome não contém 'solado'. Filtra direto pela
  // categoria do produto pra cobrir todos os saltos/solados, independente
  // do nome do grupo.
  // Qualificador explícito do FK (products_group_id_fkey) evita
  // "more than one relationship was found" se o schema cache do
  // PostgREST estiver stale ou alguma FK secundária for adicionada.
  const { data, error } = await supabase
    .from('products')
    .select(SOLE_MODELS_SELECT)
    .ilike('category', '%solado%')
    .eq('active', true)
    .order('name');
  if (error) throw error;
  return groupSoleProducts((data || []) as SoleProductRow[]);
}

export function soleModelsQueryOptions() {
  return {
    queryKey: SOLE_MODELS_QUERY_KEY,
    queryFn: fetchSoleModels,
    staleTime: SOLE_MODELS_STALE_MS,
  };
}

export function useSoleModels() {
  return useQuery(soleModelsQueryOptions());
}

/** Produto ou grupo mudou: o catálogo de solados não pode esperar o staleTime. */
export function invalidateSoleModels(qc: QueryClient) {
  return qc.invalidateQueries({ queryKey: SOLE_MODELS_QUERY_KEY });
}

/**
 * Liga uma vez no QueryClient da aplicação. Invalidar `product_groups` ou
 * `soles_hub_products` também invalida o catálogo de solados, sem cada tela
 * precisar conhecer esta chave. `products` já cobre pelo prefixo da própria chave.
 */
export function subscribeSoleCatalogInvalidation(queryClient: QueryClient) {
  return queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'invalidate') return;
    const root = event.query.queryKey[0];
    if (typeof root !== 'string' || !SOLE_CATALOG_INVALIDATION_ROOTS.has(root)) return;
    void invalidateSoleModels(queryClient);
  });
}
