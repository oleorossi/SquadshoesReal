import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';

/**
 * Uma linha por PESSOA: funcionário (employees) e/ou usuário do sistema
 * (profiles), já casados. Vem da RPC pessoas_diretorio() — que devolve SÓ
 * indicadores (tem CPF? tem PIX?), nunca o salário/CPF/PIX em si.
 *
 * PRÉVIA: a RPC nasce na migration 20270106010000 (não aplicada). Sem ela a
 * tela mostra o aviso de prévia, sem cair em select('*') de employees.
 */
export interface PersonRow {
  employee_id: string | null;
  user_id: string | null;
  nome: string;
  ativo: boolean;
  setor: string | null;
  setor_valido: boolean;
  cargo: string | null;
  tipo_pagto: string | null;
  admissao: string | null;
  demissao: string | null;
  tem_cpf: boolean;
  tem_fone: boolean;
  tem_pix: boolean;
  tem_jornada: boolean;
  tem_id_relogio: boolean;
  ponto_60d: number;
  email_mascarado: string | null;
  ultimo_acesso: string | null;
  papeis: string[];
  perfil: string | null;
  setores: string[];
  vinculo: 'confirmado' | 'sugerido' | null;
}

export function usePeopleDirectory() {
  return useQuery({
    queryKey: ['pessoas_diretorio'],
    staleTime: 60_000,
    retry: false,
    queryFn: async (): Promise<PersonRow[]> => {
      const rpc = supabase.rpc as unknown as (fn: string) => Promise<{ data: PersonRow[] | null; error: { message: string } | null }>;
      const { data, error } = await rpc('pessoas_diretorio');
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });
}

export function useSectorNames() {
  return useQuery({
    queryKey: ['sector_settings', 'nomes'],
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<string[]> => {
      const { data, error } = await supabase.from('sector_settings').select('sector, flow_order').order('flow_order');
      if (error) throw error;
      return (data ?? []).map((r) => r.sector as string);
    },
  });
}
