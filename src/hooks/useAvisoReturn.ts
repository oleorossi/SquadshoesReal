import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { labelForReturnPath, parseReturnTo } from '@/lib/avisoHref';

export function useAvisoReturn() {
  const [params] = useSearchParams();
  return useMemo(() => {
    const href = parseReturnTo(params.get('returnTo'));
    if (!href) return null;
    return { href, label: labelForReturnPath(href) };
  }, [params]);
}
