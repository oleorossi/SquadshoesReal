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

type Linhas = { data: Record<string, unknown>[] | null; error: { message: string } | null };
type Consulta = {
  from: (t: string) => {
    select: (c: string) => {
      or: (f: string) => PromiseLike<Linhas>;
      not: (c: string, op: string, v: null) => PromiseLike<Linhas>;
    };
  };
};

/**
 * Só as referências que TÊM navalha cadastrada (poucas: a tela de talões não precisa do catálogo
 * inteiro). A consulta não depende das OPs do painel, então roda em paralelo com elas em vez de
 * esperar o painel terminar (antes: painel → navalhas, em fila).
 */
async function fetchFacas(): Promise<Record<string, FacasDaRef>> {
  const q = supabase as unknown as Consulta;
  const full = await q
    .from('technical_sheets')
    .select('name, knife_size_ranges, corte_tiras_knife_ranges')
    .or('knife_size_ranges.not.is.null,corte_tiras_knife_ranges.not.is.null');
  let rows = full.data ?? [];
  if (full.error) {
    if (!isMissingTirasCol(full.error.message)) throw new Error(full.error.message);
    const base = await q.from('technical_sheets').select('name, knife_size_ranges').not('knife_size_ranges', 'is', null);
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
  const { data: padrao } = useKnifeFacasDefault();
  const { data: cadastro } = useQuery({
    queryKey: ['taloes-navalhas-cadastro'],
    enabled,
    staleTime: 5 * 60 * 1000,
    queryFn: fetchFacas,
  });
  // useMemo: devolver o MESMO array enquanto nada mudou mantém estáveis as memoizações da tela.
  return useMemo(() => (ops ?? []).map((op) => {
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
  }), [ops, cadastro, padrao]);
}
