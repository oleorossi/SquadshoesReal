import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { normalizeOsBoard, type OsBoardPayload } from '@/lib/osBoard';

/** E3 · Quadro único de OS (list_os_board, só leitura). */
export function useOsBoard(enabled = true) {
  return useQuery<OsBoardPayload>({
    queryKey: ['os-board'],
    enabled,
    staleTime: 30 * 1000,
    queryFn: async () => {
      const { data, error } = await (supabase as unknown as {
        rpc: (fn: string) => Promise<{ data: unknown; error: unknown }>;
      }).rpc('list_os_board');
      if (error) throw error;
      return normalizeOsBoard(data);
    },
  });
}
