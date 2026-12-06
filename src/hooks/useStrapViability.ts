import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { A_FAZER_QUERY_KEY } from '@/hooks/useAFazer';
import {
  enableStrapVariantBuyReady,
  fetchStrapViabilityIssues,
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
