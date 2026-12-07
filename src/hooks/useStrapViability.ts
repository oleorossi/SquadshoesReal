import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { A_FAZER_QUERY_KEY } from '@/hooks/useAFazer';
import {
  enableStrapVariantBuyReady,
  fetchStrapSwitchPreview,
  fetchStrapViabilityIssues,
  switchStrapLineToPrestador,
  type EnableBuyReadyInput,
} from '@/lib/strapViability';

export const STRAP_VIABILITY_ISSUES_KEY = ['strap_viability_issues'] as const;

export function useStrapViabilityIssues(enabled = true) {
  return useQuery({
    queryKey: STRAP_VIABILITY_ISSUES_KEY,
    enabled,
    staleTime: 30_000,
    queryFn: fetchStrapViabilityIssues,
  });
}

export function useEnableStrapVariantBuyReady() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: EnableBuyReadyInput) => enableStrapVariantBuyReady(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: STRAP_VIABILITY_ISSUES_KEY });
      void queryClient.invalidateQueries({ queryKey: ['artisanal-strap-catalog'] });
      void queryClient.invalidateQueries({ queryKey: A_FAZER_QUERY_KEY });
    },
  });
}

export function useStrapSwitchPreview(saleOrderItemId: string | null | undefined, lineId: string | null | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ['strap_switch_preview', saleOrderItemId, lineId],
    enabled: enabled && !!saleOrderItemId && !!lineId,
    staleTime: 0,
    retry: false,
    queryFn: () => fetchStrapSwitchPreview(saleOrderItemId as string, lineId as string),
  });
}

export function useSwitchStrapLineToPrestador() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { saleOrderItemId: string; lineId: string; reason: string; expectedRevision?: number | null }) =>
      switchStrapLineToPrestador(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: STRAP_VIABILITY_ISSUES_KEY });
      void queryClient.invalidateQueries({ queryKey: ['strap_switch_preview'] });
      void queryClient.invalidateQueries({ queryKey: A_FAZER_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: ['sale_orders'] });
      void queryClient.invalidateQueries({ queryKey: ['sale_order_items_all'] });
    },
  });
}
