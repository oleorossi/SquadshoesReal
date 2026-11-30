import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useKnifeFacasDefault } from '@/hooks/useKnifeFacasDefault';
import { facasDoSetor, type FacasDaRef } from '@/lib/modoCorte';
import type { KnifeBucket } from '@/lib/knifeFacas';
import { sortSizes, type TalaoOp } from '@/lib/taloes';

function isMissingTirasCol(message: string): boolean {
  return /corte_tiras_knife_ranges/i.test(message) && /does not exist|schema cache|column/i.test(message);
}

async function fetchFacas(refs: string[]): Promise<Record<string, FacasDaRef>> {
  const q = supabase as unknown as {
    from: (t: string) => {
      select: (c: string) => {
        in: (c: string, v: string[]) => PromiseLike<{ data: Record<string, unknown>[] | null; error: { message: string } | null }>;
      };
    };
  };
  const full = await q.from('technical_sheets').select('name, knife_size_ranges, corte_tiras_knife_ranges').in('name', refs);
  let rows = full.data ?? [];
  if (full.error) {
    if (!isMissingTirasCol(full.error.message)) throw new Error(full.error.message);
    const base = await q.from('technical_sheets').select('name, knife_size_ranges').in('name', refs);
    if (base.error) throw new Error(base.error.message);
    rows = base.data ?? [];
  }
  const out: Record<string, FacasDaRef> = {};
  for (const r of rows) {
    out[String(r.name ?? '')] = {
      cabedal: Array.isArray(r.knife_size_ranges) ? r.knife_size_ranges as KnifeBucket[] : null,
      tiras: Array.isArray(r.corte_tiras_knife_ranges) ? r.corte_tiras_knife_ranges as KnifeBucket[] : null,
    };
  }
  return out;
}

/** Anexa as navalhas de Cabedal e de Tiras (separadas) às OPs, para o talão impresso. */
export function useTaloesNavalhas(ops: TalaoOp[] | undefined, enabled = true): TalaoOp[] {
  const refs = useMemo(
    () => [...new Set((ops ?? []).map((o) => o.ref).filter(Boolean) as string[])].sort(),
    [ops],
  );
  const { data: padrao } = useKnifeFacasDefault();
  const { data: cadastro } = useQuery({
    queryKey: ['taloes-navalhas-ref', refs],
    enabled: enabled && refs.length > 0,
    staleTime: 5 * 60 * 1000,
    queryFn: () => fetchFacas(refs),
  });
  return (ops ?? []).map((op) => {
    if (op.facasCabedal != null || op.facasTiras != null) return op;
    const numeros = sortSizes([
      ...Object.keys(op.grade ?? {}),
      ...op.lots.flatMap((l) => Object.keys(l.grade ?? {})),
    ]);
    const cad = op.ref ? cadastro?.[op.ref] : undefined;
    return {
      ...op,
      facasCabedal: facasDoSetor('Corte Cabedal', numeros, cad, padrao),
      facasTiras: facasDoSetor('Corte de Tiras', numeros, cad, padrao),
    };
  });
}
