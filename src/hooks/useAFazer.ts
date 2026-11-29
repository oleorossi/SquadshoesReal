import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { actOnAFazerItem, fetchAFazerItems } from '@/lib/aFazerApi';
import type { AFazerAction, AFazerItem } from '@/lib/aFazer';

export const A_FAZER_QUERY_KEY = ['a-fazer'] as const;

export function useAFazer() {
  return useQuery({
    queryKey: A_FAZER_QUERY_KEY,
    queryFn: fetchAFazerItems,
    staleTime: 5 * 60 * 1000,
  });
}

export function useAFazerCount(): number {
  const { data } = useAFazer();
  return data?.length ?? 0;
}

export function useActOnAFazer() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ itemKey, action }: { itemKey: string; action: AFazerAction }) =>
      actOnAFazerItem(itemKey, action),
    onMutate: async ({ itemKey }) => {
      await queryClient.cancelQueries({ queryKey: A_FAZER_QUERY_KEY });
      const previous = queryClient.getQueryData<AFazerItem[]>(A_FAZER_QUERY_KEY);
      queryClient.setQueryData<AFazerItem[]>(A_FAZER_QUERY_KEY, (current) =>
        (current ?? []).filter((item) => item.item_key !== itemKey),
      );
      return { previous };
    },
    onError: (error, variables, context) => {
      if (context?.previous) {
        queryClient.setQueryData(A_FAZER_QUERY_KEY, context.previous);
      }
      toast.error(error instanceof Error ? error.message : 'Não foi possível atualizar o item.');
    },
    onSuccess: (_data, variables) => {
      toast.success(
        variables.action === 'feito'
          ? 'Marcado como feito. Se continuar pendente, volta amanhã de manhã.'
          : 'Adiado. Se continuar pendente, volta amanhã de manhã.',
      );
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: A_FAZER_QUERY_KEY });
    },
  });
}
