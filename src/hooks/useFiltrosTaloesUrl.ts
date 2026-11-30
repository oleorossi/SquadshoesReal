import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  filtrosVazios, lerFiltrosDaUrl, mesclarFiltrosNaUrl, type FiltrosTaloes,
} from '@/lib/taloesBusca';

/** Busca e filtros do Chão de fábrica, refletidos na URL (compartilhar / voltar). */
export function useFiltrosTaloesUrl() {
  const [params, setParams] = useSearchParams();
  const { busca, filtros } = useMemo(() => lerFiltrosDaUrl(params), [params]);

  const gravar = useCallback((q: string, f: FiltrosTaloes, replace: boolean) => {
    setParams((prev) => mesclarFiltrosNaUrl(prev, q, f), { replace });
  }, [setParams]);

  const setBusca = useCallback((q: string, replace = true) => {
    gravar(q, filtros, replace);
  }, [gravar, filtros]);

  const setFiltros = useCallback((f: FiltrosTaloes, replace = false) => {
    gravar(busca, f, replace);
  }, [gravar, busca]);

  const setEstado = useCallback((q: string, f: FiltrosTaloes, replace = false) => {
    gravar(q, f, replace);
  }, [gravar]);

  const limpar = useCallback(() => {
    gravar('', filtrosVazios(), false);
  }, [gravar]);

  return { busca, filtros, setBusca, setFiltros, setEstado, limpar };
}
