import { useQuery } from '@tanstack/react-query';
import { fetchPedidosProntosSaida } from '@/lib/saidaPedidos';

export const SAIDA_PEDIDOS_KEY = ['orders_ready_to_ship'] as const;

export function useSaidaPedidos() {
  return useQuery({
    queryKey: SAIDA_PEDIDOS_KEY,
    queryFn: fetchPedidosProntosSaida,
    staleTime: 60_000,
  });
}
