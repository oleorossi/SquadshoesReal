import { type ReactNode } from 'react';
import { splitSearchTerms } from '@/lib/searchUtils';

/** Letra → classe com as variantes acentuadas ("tamara" destaca "TÂMARA"). */
const ACCENT_CLASSES: Record<string, string> = {
  a: '[aàáâãäåÀÁÂÃÄÅ]', e: '[eèéêëÈÉÊË]', i: '[iìíîïÌÍÎÏ]', o: '[oòóôõöÒÓÔÕÖ]',
  u: '[uùúûüÙÚÛÜ]', c: '[cçÇ]', n: '[nñÑ]',
};

function tokenToPattern(token: string): string {
  const base = token.normalize('NFD').replace(/[̀-ͯ]/g, '');
  return Array.from(base)
    .map((ch) => ACCENT_CLASSES[ch.toLowerCase()] ?? ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('');
}

/**
 * Destaca os tokens da busca dentro de um texto de resultado, ignorando acento e caixa.
 * Extraído da busca global (⌘K) pra SmartSearch, tabelas e pickers usarem o mesmo <mark>.
 */
export function HighlightMatch({
  text,
  term,
}: {
  text: string | null | undefined;
  term: string;
}): ReactNode {
  if (!text) return null;
  const tokens = splitSearchTerms((term || '').replace(/^\//, ''))
    .filter((t) => t.length >= 2)
    .map(tokenToPattern);
  if (tokens.length === 0) return text;
  const re = new RegExp(`(${tokens.join('|')})`, 'ig');
  const parts = text.split(re);
  return parts.map((p, i) =>
    i % 2 === 1
      ? <mark key={i} className="bg-primary/20 text-foreground rounded-[2px]">{p}</mark>
      : <span key={i}>{p}</span>,
  );
}
