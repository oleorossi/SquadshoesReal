/**
 * Busca única do sistema.
 *
 * `parseSearchTerms` divide por ";", espaço, "/" ou vírgula (trim, vazios fora).
 * `matchesAllTerms` exige TODOS os termos: cada um pode casar em qualquer campo,
 * sem diferenciar maiúsculas nem acentos. Sem ";", o recorte é o de sempre
 * (a mesma normalização de `normalize`).
 */
import { searchMatchesAllTerms, splitSearchTerms } from '@/lib/searchUtils';

export {
  normalizeForSearch as normalize,
  searchNormOrFilter,
  semicolonSegments,
  andIlikeFilters,
} from '@/lib/searchUtils';

export function parseSearchTerms(query: string | null | undefined): string[] {
  return splitSearchTerms(query);
}

/**
 * O item casa quando cada termo da query aparece em algum campo.
 * `fieldsOrHaystack` pode ser um texto só ou a lista de campos pesquisáveis.
 * Query vazia não filtra.
 */
export function matchesAllTerms(
  fieldsOrHaystack: string | number | null | undefined | ReadonlyArray<string | number | null | undefined>,
  query: string | null | undefined,
): boolean {
  const fields = Array.isArray(fieldsOrHaystack) ? fieldsOrHaystack : [fieldsOrHaystack];
  return searchMatchesAllTerms(
    query,
    ...fields.map((v) => (v == null ? null : String(v))),
  );
}
