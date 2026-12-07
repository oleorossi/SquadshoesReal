import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { buildCompraPorTipo, type CompraGrupo, type CompraPorTipoRow } from '@/lib/compraPorTipo';

export const compraPorTipoKey = ['compra-por-tipo'] as const;

async function fetchCompraPorTipo(): Promise<CompraPorTipoRow[]> {
  const { data, error } = await supabase.rpc('list_compra_por_tipo' as never);
  if (error) throw error;
  return (data ?? []) as unknown as CompraPorTipoRow[];
}

export function useCompraPorTipo() {
  return useQuery({
    queryKey: compraPorTipoKey,
    queryFn: fetchCompraPorTipo,
    staleTime: 30_000,
  });
}

export function gruposCompraPorTipo(
  rows: CompraPorTipoRow[] | undefined,
  query: string,
): CompraGrupo[] {
  return buildCompraPorTipo(rows ?? [], query);
}
