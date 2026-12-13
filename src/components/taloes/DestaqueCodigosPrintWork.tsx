import type { CSSProperties } from 'react';

/**
 * Print em preto e branco: borda preta e tinta preta. O vermelho da tela vira
 * cinza no laser da fábrica e deixa de ser o sinal da identidade.
 */
const INK = '#000';

export function DestaqueCodigosPrint({
  items,
  size = 'md',
}: {
  items: { label: string; value: string | null | undefined }[];
  size?: 'sm' | 'md' | 'lg';
}) {
  const visible = items.filter((i) => (i.value ?? '').trim());
  if (!visible.length) return null;
  const big = size === 'lg';
  const sm = size === 'sm';
  const box: CSSProperties = {
    background: '#fff',
    color: INK,
    border: `2.5px solid ${INK}`,
    padding: sm ? '2px 5px' : big ? '4px 8px' : '3px 6px',
    minWidth: sm ? 64 : 0,
    printColorAdjust: 'exact',
    WebkitPrintColorAdjust: 'exact',
  } as CSSProperties;
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: sm ? 4 : 5 }} data-destaque-codigos>
      {visible.map((i) => (
        <div key={i.label} style={box} data-destaque={i.label}>
          <div style={{ fontSize: sm ? 7 : 8, fontWeight: 800, letterSpacing: 0.6, textTransform: 'uppercase', lineHeight: 1 }}>{i.label}</div>
          <div style={{ fontFamily: sm ? 'ui-monospace, monospace' : "'Anton', Impact, sans-serif", fontSize: sm ? 13 : big ? 26 : 22, fontWeight: 800, lineHeight: 1.05, marginTop: 2 }}>{i.value}</div>
        </div>
      ))}
    </div>
  );
}
