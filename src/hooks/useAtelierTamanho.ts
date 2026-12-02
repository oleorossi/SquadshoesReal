/**
 * Faixas P/M/G do Cabedal para o Ateliê (só leitura): navalhas da ficha ou o
 * padrão global knife_facas_default — a mesma fonte da ficha de acompanhamento.
 */
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { parseBoundaries } from '@/hooks/useKnifeFacasDefault';
import type { FacaBoundary, KnifeBucket } from '@/lib/knifeFacas';
import { tamanhoBuckets, type TamanhoBucket } from '@/lib/atelierTamanho';

export interface AtelierTamanhoRanges {
  bySheet: Map<string, KnifeBucket[] | null>;
  padrao: FacaBoundary[] | null;
}

export function useAtelierTamanhoRanges(sheetIds: string[]) {
  const ids = [...new Set(sheetIds.filter(Boolean))].sort();
  return useQuery({
    queryKey: ['atelier-tamanho-ranges', ids],
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<AtelierTamanhoRanges> => {
      const [sheets, padrao] = await Promise.all([
        ids.length
          ? supabase.from('technical_sheets').select('id, knife_size_ranges').in('id', ids)
          : Promise.resolve({ data: [], error: null }),
        supabase.from('system_settings').select('value').eq('key', 'knife_facas_default').maybeSingle(),
      ]);
      const bySheet = new Map<string, KnifeBucket[] | null>();
      for (const row of ((sheets.error ? [] : sheets.data) ?? []) as Array<{ id: string; knife_size_ranges: unknown }>) {
        bySheet.set(row.id, Array.isArray(row.knife_size_ranges) ? (row.knife_size_ranges as KnifeBucket[]) : null);
      }
      return {
        bySheet,
        padrao: padrao.error ? null : parseBoundaries((padrao.data as { value?: unknown } | null)?.value ?? null),
      };
    },
  });
}

/** Tamanhos de um job, com as numerações que ele tem. Enquanto carrega: total. */
export function bucketsFor(
  ranges: AtelierTamanhoRanges | undefined,
  sheetId: string | null | undefined,
  numeros: string[],
): TamanhoBucket[] {
  return tamanhoBuckets(numeros, sheetId ? ranges?.bySheet.get(sheetId) ?? null : null, ranges?.padrao ?? null);
}
