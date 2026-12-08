import { readFileSync } from 'node:fs';
import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import {
  SOLE_MODELS_QUERY_KEY,
  SOLE_MODELS_SELECT,
  SOLE_MODELS_STALE_MS,
  groupSoleProducts,
  soleModelsQueryOptions,
  subscribeSoleCatalogInvalidation,
  type SoleProductRow,
} from '@/hooks/useSoleModels';

const row = (patch: Partial<SoleProductRow> & Pick<SoleProductRow, 'id' | 'name'>): SoleProductRow => ({
  sku: null,
  color: null,
  group_id: 'g1',
  quantity: 0,
  product_groups: { id: 'g1', name: 'SOLADO 01' },
  ...patch,
});

describe('groupSoleProducts', () => {
  it('agrupa cores do mesmo modelo e escolhe o SKU com mais estoque', () => {
    const models = groupSoleProducts([
      row({ id: 'preto', name: 'SOLADO 01 - PRETO', sku: 'S-PRETO', color: 'PRETO', quantity: 2 }),
      row({ id: 'branco', name: 'SOLADO 01 - BRANCO', sku: 'S-BRANCO', color: 'BRANCO', quantity: 9, group_id: 'g1' }),
    ]);

    expect(models).toHaveLength(1);
    expect(models[0]).toMatchObject({
      id: 'branco',
      name: 'SOLADO 01',
      sku: 'S-BRANCO',
      group_id: 'g1',
      groupName: 'SOLADO 01',
      totalStock: 11,
      variantCount: 2,
    });
  });

  it('empate de estoque mantém a primeira variante', () => {
    const models = groupSoleProducts([
      row({ id: 'a', name: 'SALTO BLOCO - PRETO', color: 'PRETO', quantity: 4 }),
      row({ id: 'b', name: 'SALTO BLOCO - BRANCO', color: 'BRANCO', quantity: 4 }),
    ]);
    expect(models[0].id).toBe('a');
    expect(models[0].variantCount).toBe(2);
  });

  it('ordena os modelos pelo nome', () => {
    const models = groupSoleProducts([
      row({ id: '2', name: 'SOLADO 180', product_groups: { name: 'SOLADO 180' } }),
      row({ id: '1', name: 'INFANTIL', product_groups: { name: 'INFANTIL' } }),
    ]);
    expect(models.map((model) => model.name)).toEqual(['INFANTIL', 'SOLADO 180']);
  });
});

describe('soleModelsQueryOptions', () => {
  it('compartilha chave, select sem preço e staleTime de 10 minutos', () => {
    const options = soleModelsQueryOptions();
    expect(options.queryKey).toEqual(SOLE_MODELS_QUERY_KEY);
    expect(options.queryKey).toEqual(['products', 'solado_groups_unified']);
    expect(options.staleTime).toBe(SOLE_MODELS_STALE_MS);
    expect(options.staleTime).toBe(10 * 60 * 1000);
    expect(SOLE_MODELS_SELECT).not.toContain('unit_price');
    expect(SOLE_MODELS_SELECT).toContain('quantity');
    expect(SOLE_MODELS_SELECT).toContain('product_groups!products_group_id_fkey');

    const source = readFileSync('src/hooks/useSoleModels.ts', 'utf8');
    expect(source).toContain('.select(SOLE_MODELS_SELECT)');

    const page = readFileSync('src/pages/TechnicalSheets.tsx', 'utf8');
    expect(page).toContain('prefetchQuery(soleModelsQueryOptions())');
  });

  it('invalidar products, product_groups ou soles_hub_products marca o catálogo de solados', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(SOLE_MODELS_QUERY_KEY, []);
    await client.invalidateQueries({ queryKey: ['products'] });
    expect(client.getQueryState(SOLE_MODELS_QUERY_KEY)?.isInvalidated).toBe(true);

    const watched = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const unsubscribe = subscribeSoleCatalogInvalidation(watched);
    try {
      for (const root of ['product_groups', 'soles_hub_products'] as const) {
        watched.setQueryData(SOLE_MODELS_QUERY_KEY, []);
        watched.setQueryData([root], []);
        expect(watched.getQueryState(SOLE_MODELS_QUERY_KEY)?.isInvalidated).toBe(false);
        await watched.invalidateQueries({ queryKey: [root] });
        expect(watched.getQueryState(SOLE_MODELS_QUERY_KEY)?.isInvalidated).toBe(true);
      }
      watched.setQueryData(SOLE_MODELS_QUERY_KEY, []);
      watched.setQueryData(['clients'], []);
      await watched.invalidateQueries({ queryKey: ['clients'] });
      expect(watched.getQueryState(SOLE_MODELS_QUERY_KEY)?.isInvalidated).toBe(false);
    } finally {
      unsubscribe();
    }
  });
});
