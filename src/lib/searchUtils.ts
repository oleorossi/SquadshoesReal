/**
 * Normaliza string pra busca: remove espaços, acentos e case-folds.
 *
 * Permite que "SP 10", "sp10", "Sp-10" e "SP10" sejam todos equivalentes
 * — o user reportou (19/05/2026) que digitar "SP10" não achava referência
 * cadastrada como "SP 10" e vice-versa.
 *
 * Também remove caracteres não-alfanuméricos (-, /, ., etc) pra cobrir
 * variações tipo "PV-00111" vs "PV00111" / "PV 00111".
 */
export function normalizeForSearch(s: string | null | undefined): string {
  return (s ?? '')
    .toString()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // remove acentos
    .replace(/[^a-z0-9]/g, ''); // mantém só alfanumérico (remove espaços, hífens, etc)
}

/** Prefixos de documento que a pessoa digita colado ao número: pv250, op6199, oc1249, nf120. */
const DOC_TERM = /^(pv|op|oc|os|nfe|nf)(\d{1,12})$/;

/**
 * `term` e `hay` JÁ normalizados (normalizeForSearch). Além da substring simples, entende número
 * de documento sem zeros: "pv250" casa "pv00250", "oc1249" casa "oc01249", "op6199" casa
 * "op202606199" (OP-2026-06199). Só ACRESCENTA acertos: tudo que casava continua casando.
 */
export function normalizedTermMatches(term: string, hay: string): boolean {
  if (!term) return true;
  if (hay.includes(term)) return true;
  const doc = DOC_TERM.exec(term);
  if (!doc) return false;
  const digits = doc[2].replace(/^0+/, '') || '0';
  // prefixo + (ano de 4 dígitos, só em OP) + zeros + número, sem dígito depois
  return new RegExp(`${doc[1]}(?:\\d{4})?0*${digits}(?!\\d)`).test(hay);
}

/**
 * Retorna true se `query` está contida em `haystack` após normalização.
 * Use em filters: `array.filter(item => searchMatches(item.name, query))`.
 *
 * Query vazia/null → match true (não filtra).
 */
export function searchMatches(haystack: string | null | undefined, query: string | null | undefined): boolean {
  const q = normalizeForSearch(query);
  if (!q) return true;
  return normalizedTermMatches(q, normalizeForSearch(haystack));
}

/**
 * Igual a searchMatches mas testa contra vários campos. Retorna true se
 * QUALQUER campo contém a query.
 */
export function searchMatchesAny(query: string | null | undefined, ...haystacks: Array<string | null | undefined>): boolean {
  const q = normalizeForSearch(query);
  if (!q) return true;
  return haystacks.some(h => normalizedTermMatches(q, normalizeForSearch(h)));
}

/**
 * Separadores de refinamento AND. ";" é o refino explícito (cor;cliente).
 * Espaço, "/" e vírgula continuam como já estavam — busca sem ";" não muda.
 *
 * O split precisa acontecer ANTES de normalizar: normalizeForSearch remove
 * esses caracteres, então normalizar primeiro juntaria os termos.
 * O "/" no INÍCIO (ex.: "/lng" = atalho de grupo econômico) é tratado à parte
 * por quem chama, ANTES de usar este helper.
 */
const SEARCH_TERM_SPLIT = /[/,\s;]+/;

/**
 * Divide a query em termos de refinamento AND — separados por ";", "/", espaço
 * OU vírgula. "champagne;lng" → ["champagne", "lng"]; "stx / alcineu" →
 * ["stx", "alcineu"]; "napa tamara" → ["napa", "tamara"]. Faz trim e descarta
 * vazios. Cada termo casa em qualquer campo; o item precisa casar com TODOS.
 */
export function splitSearchTerms(query: string | null | undefined): string[] {
  return (query ?? '').split(SEARCH_TERM_SPLIT).map(t => t.trim()).filter(Boolean);
}

/**
 * Refinamento AND por espaço ou "/": cada termo precisa casar com ALGUM dos
 * campos. AND entre termos, OR entre campos. Ex.: "stx alcineu" (ou
 * "stx / alcineu") exige um campo contendo "stx" E um campo contendo "alcineu"
 * (referência + cliente, em qualquer ordem).
 *
 * Com 1 termo só, comporta-se EXATAMENTE como searchMatchesAny. Mesma semântica
 * do lado server (searchNormOrFilter). Query vazia → true (não filtra).
 */
export function searchMatchesAllTerms(query: string | null | undefined, ...haystacks: Array<string | null | undefined>): boolean {
  const terms = splitSearchTerms(query);
  if (terms.length === 0) return true;
  const normHaystacks = haystacks.map(normalizeForSearch);
  return terms.every(term => {
    const t = normalizeForSearch(term);
    return t === '' || normHaystacks.some(h => normalizedTermMatches(t, h));
  });
}

/**
 * Remove a coluna gerada `search_norm` de um payload de INSERT/UPDATE.
 *
 * `search_norm` é GENERATED ALWAYS — o Postgres rejeita qualquer write que a
 * inclua. Payloads construídos por spread de uma row SELECTada (clone/edição)
 * carregam a coluna sem querer. Use este strip em toda camada de mutation que
 * recebe objeto opaco (`insert(form)`, `update(payload)`), pra qualquer tabela
 * com search_norm (ver migrations 20260613120000 e 20260911180000).
 */
export function stripSearchNorm<T>(payload: T): T {
  if (payload && typeof payload === 'object' && 'search_norm' in (payload as Record<string, unknown>)) {
    const { search_norm: _sn, ...rest } = payload as Record<string, unknown>;
    return rest as T;
  }
  return payload;
}

/**
 * Monta o fragmento de filtro `.or()` do PostgREST para casar contra uma coluna
 * `search_norm` gerada no banco (mesma transformação do normalizeForSearch:
 * lower + sem acento + só alfanumérico — ver migration
 * 20260613120000_accent-insensitive-search).
 *
 * Tokeniza por ";", "/", espaço e vírgula, normaliza cada token e exige AND
 * entre eles (`and(col.ilike.%a%,col.ilike.%b%)`); 1 token → `col.ilike.%a%`.
 * Assim "champagne;lng", "napa tamara" e "tamara / napa" casam um registro que
 * contém TODOS os termos, e acento/caixa/espaço/pontuação são ignorados
 * ("tamara" casa "TÂMARA", "sp10"
 * casa "SP 10"). Como normalizeForSearch só deixa [a-z0-9], os tokens não contêm
 * caractere especial do PostgREST (`,%()\\`) — seguro interpolar.
 *
 * Retorna '' quando a query normaliza pra vazio — o caller deve pular/tratar
 * (filtrar com `.filter(Boolean)` antes de `.or(parts.join(','))`).
 */
export function searchNormOrFilter(query: string | null | undefined, column = 'search_norm'): string {
  const tokens = splitSearchTerms(query)
    .map(normalizeForSearch)
    .filter(Boolean);
  if (tokens.length === 0) return '';
  // "pv250" também precisa achar "pv00250" (search_norm guarda o nº com zeros): vira %pv%250%.
  const pattern = (t: string) => {
    const doc = DOC_TERM.exec(t);
    const digits = doc ? doc[2].replace(/^0+/, '') : '';
    // ≥ 3 dígitos: "op1"/"op2" (listas separadas por vírgula) continuam literais.
    return doc && digits.length >= 3 ? `${doc[1]}%${digits}` : t;
  };
  if (tokens.length === 1) return `${column}.ilike.%${pattern(tokens[0])}%`;
  return `and(${tokens.map(t => `${column}.ilike.%${pattern(t)}%`).join(',')})`;
}

/**
 * Pedaços separados só por ";". Sem ";", devolve o texto inteiro — o ilike
 * de uma frase ("napa tamara") continua uma frase, não vira dois termos.
 */
export function semicolonSegments(query: string | null | undefined): string[] {
  const raw = String(query ?? '').trim();
  if (!raw) return [];
  if (!raw.includes(';')) return [raw];
  return raw.split(';').map((t) => t.trim()).filter(Boolean);
}

/**
 * Um filtro `.or()` do PostgREST por segmento de ";". O caller encadeia
 * (AND entre segmentos). Dentro do segmento o texto vai cru no ilike das
 * colunas — igual à busca que não tinha ";". `normColumn` (em geral
 * `search_norm`) acrescenta o token normalizado, então acento também casa,
 * sem tirar o acerto que o ilike cru já dava.
 */
export function andIlikeFilters(
  query: string | null | undefined,
  columns: string[],
  normColumn?: string,
): string[] {
  return semicolonSegments(query)
    .map((term) => {
      const safe = term.replace(/[%,()\\]/g, '').trim();
      const parts: string[] = [];
      if (safe) parts.push(...columns.map((c) => `${c}.ilike.%${safe}%`));
      const norm = normalizeForSearch(term);
      if (normColumn && norm) parts.push(`${normColumn}.ilike.%${norm}%`);
      return parts.join(',');
    })
    .filter(Boolean);
}

/**
 * Teto padrão de renderização pra pickers/dialogs de busca.
 * Com catálogos grandes, montar tudo no DOM trava a abertura — o refino
 * vem da digitação, não do scroll. Espelhado no SearchableSelect.
 */
export const SEARCH_RENDER_CAP = 100;

/**
 * Corta a lista filtrada no teto de renderização dos localizadores.
 * `totalMatched` = tamanho real do filtro (pro contador / hint);
 * `visible` = o que entra no DOM; `capped` = se houve corte.
 */
export function capSearchResults<T>(
  filtered: T[],
  cap: number = SEARCH_RENDER_CAP,
): { visible: T[]; capped: boolean; totalMatched: number; cap: number } {
  const totalMatched = filtered.length;
  const safeCap = Number.isFinite(cap) && cap > 0 ? Math.floor(cap) : SEARCH_RENDER_CAP;
  if (totalMatched <= safeCap) {
    return { visible: filtered, capped: false, totalMatched, cap: safeCap };
  }
  return {
    visible: filtered.slice(0, safeCap),
    capped: true,
    totalMatched,
    cap: safeCap,
  };
}

/** Texto do rodapé quando a lista filtrada ultrapassa o teto. */
export function searchRefineHint(totalMatched: number, cap: number = SEARCH_RENDER_CAP): string {
  return `Mostrando ${cap} de ${totalMatched} — digite pra refinar`;
}

/**
 * Pontuação de relevância pra ordenar sugestões/opções.
 *
 * 400 igual · 300 prefixo da string normalizada (`eva` → `EVA 3MM`, `EVA01`)
 * · 200 começo de palavra (`Suede EVA`) · 100 contém (`CACHARREL/EVA`) · 0 sem match.
 * Query vazia → 0 (não ranqueia).
 */
export function scoreSearchMatch(term: string | null | undefined, text: string | null | undefined): number {
  const q = normalizeForSearch(term);
  if (!q) return 0;
  const n = normalizeForSearch(text);
  if (!n) return 0;
  if (n === q) return 400;
  if (n.startsWith(q)) return 300;
  const words = String(text ?? '')
    .split(/[\s/+\-_,.;:()]+/)
    .map(normalizeForSearch)
    .filter(Boolean);
  if (words.some((w) => w.startsWith(q))) return 200;
  if (n.includes(q)) return 100;
  return 0;
}

/** Maior score entre vários campos. */
export function scoreSearchMatchAny(
  term: string | null | undefined,
  ...texts: Array<string | null | undefined>
): number {
  let best = 0;
  for (const t of texts) {
    const s = scoreSearchMatch(term, t);
    if (s > best) best = s;
  }
  return best;
}

/**
 * Ordena uma lista já filtrada: mais relevante primeiro, estável no empate.
 * Query vazia devolve a lista intacta.
 */
export function rankBySearchScore<T>(
  items: T[],
  term: string | null | undefined,
  ...getters: Array<(item: T) => string | null | undefined>
): T[] {
  if (!String(term ?? '').trim() || items.length < 2 || getters.length === 0) return items;
  return [...items].sort((a, b) => {
    const diff = scoreSearchMatchAny(term, ...getters.map((g) => g(b)))
      - scoreSearchMatchAny(term, ...getters.map((g) => g(a)));
    return diff;
  });
}
