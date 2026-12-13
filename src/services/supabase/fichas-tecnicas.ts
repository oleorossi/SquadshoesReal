import { supabase } from '@/integrations/supabase/client';
import { andIlikeFilters } from '@/lib/searchUtils';

/**
 * Serviço de fichas técnicas — mapeia para `technical_sheets` + `sheet_materials`.
 */
export interface FichaTecnicaComMateriais {
  id: string;
  name: string;
  code: string | null;
  description: string | null;
  cost_price: number | null;
  sale_price: number | null;
  status: string | null;
  status_ficha: string | null;
  created_at: string;
  materiais_necessarios: {
    id: string;
    sheet_id: string;
    product_id: string;
    quantity_per_unit: number;
    color: string | null;
    notes: string | null;
    products: {
      id: string;
      name: string;
      sku: string | null;
      quantity: number;
      unit: string | null;
      unit_price: number;
      color: string | null;
    } | null;
  }[];
  [key: string]: any;
}

export const fichaTecnicaService = {
  async obterCompleta(fichaId: string): Promise<FichaTecnicaComMateriais | null> {
    const { data, error } = await supabase
      .from('technical_sheets')
      .select(`
        *,
        materiais_necessarios:sheet_materials(
          *,
          products(id, name, sku, quantity, unit, unit_price, color)
        )
      `)
      .eq('id', fichaId)
      .maybeSingle();

    if (error) {
      console.error('Erro ao obter ficha técnica:', error);
      return null;
    }
    return data as unknown as FichaTecnicaComMateriais;
  },

  async obterPorCodigo(codigo: string): Promise<FichaTecnicaComMateriais | null> {
    const { data, error } = await supabase
      .from('technical_sheets')
      .select(`
        *,
        materiais_necessarios:sheet_materials(
          *,
          products(id, name, sku, quantity, unit, unit_price, color)
        )
      `)
      .eq('code', codigo)
      .maybeSingle();

    if (error) {
      console.error('Erro ao obter ficha técnica por código:', error);
      throw error;
    }
    return data as unknown as FichaTecnicaComMateriais;
  },

  async listarAtivas() {
    const { data, error } = await supabase
      .from('technical_sheets')
      .select('*')
      .eq('status', 'Ativo')
      .order('name', { ascending: true });
    if (error) {
      console.error('Erro ao listar fichas técnicas ativas:', error);
      throw error;
    }
    return data || [];
  },

  async buscar(termo: string) {
    // ";" vira um .or() por termo (AND). Sem ";", um filtro só — code ou name,
    // mais search_norm pra acento. andIlikeFilters tira %,() do texto.
    const filters = andIlikeFilters(termo, ['code', 'name'], 'search_norm');
    if (!filters.length) return [];

    let q = supabase.from('technical_sheets').select('*').eq('status', 'Ativo');
    for (const filter of filters) q = q.or(filter);
    const { data, error } = await q;
    if (error) {
      console.error('Erro ao buscar fichas técnicas:', error);
      throw error;
    }
    return data || [];
  },
};
