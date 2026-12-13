import { describe, expect, it } from 'vitest';
import {
  andIlikeFilters,
  matchesAllTerms,
  normalize,
  parseSearchTerms,
  semicolonSegments,
} from '@/lib/search';
import { searchMatchesAllTerms } from '@/lib/searchUtils';

describe('parseSearchTerms / matchesAllTerms', () => {
  const item = ['I701', 'CHAMPAGNE', 'LNG 10 CONFECCOES', 'PV-00250', 'OP-2026-06227'];

  it('divide por ";" e ignora vazios', () => {
    expect(parseSearchTerms('champagne;lng')).toEqual(['champagne', 'lng']);
    expect(parseSearchTerms(' champagne ; ; lng ')).toEqual(['champagne', 'lng']);
    expect(parseSearchTerms('')).toEqual([]);
    expect(parseSearchTerms(null)).toEqual([]);
  });

  it('sem ";" o recorte continua o de hoje (espaço, barra, vírgula)', () => {
    expect(parseSearchTerms('napa tamara')).toEqual(['napa', 'tamara']);
    expect(parseSearchTerms('stx / alcineu')).toEqual(['stx', 'alcineu']);
    expect(parseSearchTerms('op1,op2')).toEqual(['op1', 'op2']);
    expect(parseSearchTerms('champagne')).toEqual(['champagne']);
  });

  it('cada termo casa em qualquer campo e todos são obrigatórios', () => {
    expect(matchesAllTerms(item, 'champagne;lng')).toBe(true);
    expect(matchesAllTerms(item, 'lng;champagne')).toBe(true);
    expect(matchesAllTerms(item, 'champagne;dakotoon')).toBe(false);
    expect(matchesAllTerms('CHAMPAGNÉ', 'champagne')).toBe(true);
    expect(matchesAllTerms(item, '')).toBe(true);
    expect(matchesAllTerms(item, '   ;  ')).toBe(true);
  });

  it('normalização igual à do helper antigo', () => {
    expect(normalize('NAPA SOFT TÂMARA')).toBe('napasofttamara');
    expect(matchesAllTerms(item, 'champagne;lng')).toBe(
      searchMatchesAllTerms('champagne;lng', ...item),
    );
  });
});

describe('andIlikeFilters', () => {
  it('sem ";" é um filtro só, com a frase inteira', () => {
    expect(andIlikeFilters('napa tamara', ['name', 'sku'])).toEqual([
      'name.ilike.%napa tamara%,sku.ilike.%napa tamara%',
    ]);
  });

  it('";" encadeia um .or por termo e acrescenta search_norm normalizado', () => {
    expect(andIlikeFilters('champagne;lng', ['name', 'color'], 'search_norm')).toEqual([
      'name.ilike.%champagne%,color.ilike.%champagne%,search_norm.ilike.%champagne%',
      'name.ilike.%lng%,color.ilike.%lng%,search_norm.ilike.%lng%',
    ]);
  });

  it('semicolonSegments não parte frase sem ";"', () => {
    expect(semicolonSegments('napa tamara')).toEqual(['napa tamara']);
    expect(semicolonSegments(' a ; b ')).toEqual(['a', 'b']);
  });
});
