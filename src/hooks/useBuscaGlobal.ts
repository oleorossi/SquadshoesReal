import { useMemo } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useDebounce } from 'use-debounce';
import { useAccessControl } from '@/hooks/useAccessControl';
import {
  agruparResultados,
  buscarGlobal,
  termoConsultavel,
  termoParaBusca,
  tiposPermitidos,
  type BuscaEscopo,
} from '@/lib/buscaGlobal';

/** Tempo entre a última tecla e a consulta. 150 ms: imperceptível ao digitar, corta rajada. */
export const BUSCA_DEBOUNCE_MS = 150;

/**
 * Busca global: debounce → 1 RPC → grupos por tipo.
 *  • consulta antiga é cancelada (TanStack passa o `signal` ao fetch; mudar a chave aborta);
 *  • `placeholderData` mantém a lista anterior enquanto a nova carrega (sem piscar);
 *  • só pede os tipos que o perfil pode abrir (canAccessRoute).
 */
export function useBuscaGlobal({ aberto, texto, escopo }: { aberto: boolean; texto: string; escopo: BuscaEscopo }) {
  const { canAccessRoute } = useAccessControl();
  const termoAtual = termoParaBusca(texto);
  const [termo] = useDebounce(termoAtual, BUSCA_DEBOUNCE_MS);
  const tipos = useMemo(() => tiposPermitidos(canAccessRoute, escopo), [canAccessRoute, escopo]);
  const consultavel = aberto && termoConsultavel(termo) && tipos.length > 0;

  const query = useQuery({
    queryKey: ['busca-global', termo, tipos.join(',')],
    enabled: consultavel,
    staleTime: 30_000,
    retry: false,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => buscarGlobal(termo, { tipos, limite: escopo === 'all' ? 5 : 10, signal }),
  });

  // Cinto e suspensório: mesmo que o servidor devolva um tipo a mais, só aparece o que o perfil pode abrir.
  const grupos = useMemo(() => {
    if (!consultavel) return [];
    const permitidos = new Set<string>(tipos);
    return agruparResultados((query.data ?? []).filter((r) => permitidos.has(r.tipo)));
  }, [consultavel, query.data, tipos]);
  return {
    termo,
    grupos,
    total: grupos.reduce((n, g) => n + g.rows.length, 0),
    /** Digitou algo novo e o debounce/consulta ainda não terminou. */
    buscando: consultavel && (termo !== termoAtual || query.isFetching),
    consultavel: termoConsultavel(termoAtual),
    erro: consultavel ? query.error : null,
  };
}
