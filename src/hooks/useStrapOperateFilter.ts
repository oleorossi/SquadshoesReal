import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  readStrapOperateParams,
  writeStrapOperateParams,
  type StrapOperateParams,
} from '@/lib/strapContextFilter';

/** Filtro de tiras na URL (`cor`, `tipo`, `napa`, `pv`, `cliente`, `semana`). */
export function useStrapOperateFilter() {
  const [params, setParams] = useSearchParams();
  const filter = useMemo(() => readStrapOperateParams(params), [params]);
  const setFilter = (next: StrapOperateParams) => {
    setParams((prev) => writeStrapOperateParams(prev, next), { replace: true });
  };
  const setField = (field: keyof StrapOperateParams, value: string | null) => {
    setFilter({ ...filter, [field]: value });
  };
  const clear = () => {
    setFilter({
      color: null,
      typeMeasure: null,
      napa: null,
      order: null,
      client: null,
      billingWeek: null,
    });
  };
  return { filter, setFilter, setField, clear };
}
