import { supabase } from '@/integrations/supabase/client';
import type { AFazerAction, AFazerItem } from '@/lib/aFazer';

type RpcClient = {
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message: string } | null }>;
};

const db = supabase as unknown as RpcClient;

export async function fetchAFazerItems(): Promise<AFazerItem[]> {
  const { data, error } = await db.rpc('list_a_fazer_items');
  if (error) throw new Error(error.message);
  return (data ?? []) as AFazerItem[];
}

export async function actOnAFazerItem(itemKey: string, action: AFazerAction): Promise<void> {
  const { error } = await db.rpc('act_on_a_fazer_item', {
    p_item_key: itemKey,
    p_action: action,
  });
  if (error) throw new Error(error.message);
}
