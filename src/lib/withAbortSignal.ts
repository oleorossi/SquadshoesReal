/**
 * Liga um AbortSignal a um builder do PostgREST quando o método existe.
 *
 * `PostgrestFilterBuilder.abortSignal` (postgrest-js) existe no builder cru.
 * Não existe em Promise, nem depois de `.then`/await, nem quando `supabase.rpc`
 * foi embrulhado numa função `async` (o interceptor de
 * `convert_reservation_to_out` em `integrations/supabase/client.ts`).
 *
 * Chamar direto estoura, no Safari:
 * `c.abortSignal is not a function. (In 'c.abortSignal(r)', 'c.abortSignal' is undefined)`.
 * A guarda devolve a própria consulta quando o método não é função.
 */
export function withAbortSignal<T>(query: T, signal?: AbortSignal | null): T {
  if (!signal || query == null || typeof query !== 'object') return query;
  const abort = (query as { abortSignal?: unknown }).abortSignal;
  if (typeof abort !== 'function') return query;
  const next = abort.call(query, signal);
  return (next === undefined ? query : next) as T;
}
