import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import {
  buildCompraPorTipo,
  type CompraComponentePeso,
  type CompraGrupo,
  type CompraPorTipoRow,
} from '@/lib/compraPorTipo';

export const compraPorTipoKey = ['compra-por-tipo'] as const;

async function fetchCompraPorTipo(): Promise<CompraPorTipoRow[]> {
  const { data, error } = await supabase.rpc('list_compra_por_tipo' as never);
  if (error) throw error;
  return (data ?? []) as unknown as CompraPorTipoRow[];
}

async function fetchCompraPesos(): Promise<CompraComponentePeso[]> {
  const { data, error } = await supabase.rpc('list_compra_componentes_peso' as never);
  if (error) return [];
  return ((data ?? []) as Array<{
    sale_order_id: string;
    product_id: string;
    component: string | null;
    peso: number | string;
  }>).map((row) => ({
    saleOrderId: row.sale_order_id,
    productId: row.product_id,
    component: row.component,
    peso: Number(row.peso) || 0,
  }));
}

export function useCompraPorTipo() {
  const linhas = useQuery({
    queryKey: compraPorTipoKey,
    queryFn: fetchCompraPorTipo,
    staleTime: 30_000,
  });
  const pesos = useQuery({
    queryKey: [...compraPorTipoKey, 'usos'],
    queryFn: fetchCompraPesos,
    staleTime: 30_000,
  });
  return { ...linhas, pesos: pesos.data ?? [], pesosProntos: pesos.isFetched, refetchPesos: pesos.refetch };
}

export function gruposCompraPorTipo(
  rows: CompraPorTipoRow[] | undefined,
  query: string,
  pesos: CompraComponentePeso[] = [],
): CompraGrupo[] {
  return buildCompraPorTipo(rows ?? [], query, pesos);
}
