import { supabase } from '@/integrations/supabase/client';

/**
 * Fichas para o Modo corte sem passar pela tabela technical_sheets.
 *
 * O perfil "Operador de corte" não lê tabelas pela API (RLS restritiva). As
 * facas, as tiras e o padrão global chegam por get_modo_corte_fichas(), que
 * devolve só colunas de produção — nunca preço ou custo.
 *
 * Retorna null se a RPC ainda não existe no banco (deploy antes da migration)
 * ou se o usuário não tem acesso: quem chama mantém o comportamento antigo.
 */
export interface ModoCorteFichasResposta {
  facas_padrao: unknown;
  fichas: Record<string, unknown>[];
}

type RpcFn = (fn: string, args: Record<string, unknown>) => PromiseLike<{
  data: unknown;
  error: { message: string } | null;
}>;

export async function buscarFichasModoCorte(refs: string[] | null): Promise<ModoCorteFichasResposta | null> {
  const rpc = supabase.rpc as unknown as RpcFn;
  const { data, error } = await rpc('get_modo_corte_fichas', { p_refs: refs });
  if (error || !data || typeof data !== 'object') return null;
  const d = data as Partial<ModoCorteFichasResposta>;
  return {
    facas_padrao: d.facas_padrao ?? null,
    fichas: Array.isArray(d.fichas) ? d.fichas : [],
  };
}
