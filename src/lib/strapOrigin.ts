/**
 * Origem operacional da tira.
 *
 * Quando a view ou a RPC já devolve `origin`, `recipe_origin` ou o resultado de
 * `canonical_strap_measure_origin`, esse valor manda. `isOverlock5mmStrap` fica
 * só como fallback de rascunho de PV, enquanto a resposta do banco ainda não
 * chegou.
 */
import { isOverlock5mmStrap } from '@/lib/strapColorEdit';

export type StrapOperationalOrigin = 'fabrica' | 'prestador' | 'sku_acabado';

export function strapOriginFromEngine(value: unknown): StrapOperationalOrigin | null {
  const raw = String(value ?? '').trim().toLowerCase();
  if (raw === 'fabrica' || raw === 'prestador' || raw === 'sku_acabado') return raw;
  if (raw === 'factory') return 'fabrica';
  if (raw === 'contractor') return 'prestador';
  if (raw === 'buy_ready' || raw === 'comprar_pronto') return 'sku_acabado';
  return null;
}

export function resolveStrapOperationalOrigin(input: {
  origin?: unknown;
  recipeOrigin?: unknown;
  canonicalOrigin?: unknown;
  identityBasis?: string | null;
  typeName?: string | null;
  widthMm?: number | null;
  groupName?: string | null;
  measureName?: string | null;
}): StrapOperationalOrigin {
  if (input.identityBasis === 'finished_product_group') return 'sku_acabado';
  const fromEngine = strapOriginFromEngine(input.canonicalOrigin)
    ?? strapOriginFromEngine(input.recipeOrigin)
    ?? strapOriginFromEngine(input.origin);
  if (fromEngine) return fromEngine;
  // Fallback só no rascunho, antes da RPC: a regra local espelha o banco
  // (apenas overlock 5 mm é fábrica).
  return isOverlock5mmStrap(input) ? 'fabrica' : 'prestador';
}
