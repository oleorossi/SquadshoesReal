import type { CSSProperties } from 'react';

/** Print: vermelho fixo + borda preta grossa (legível também em P&B). */
const INK = '#000';
const RED = '#C00000';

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
    background: RED,
    color: '#fff',
    border: `2.5px solid ${INK}`,
    padding: sm ? '3px 6px' : big ? '6px 10px' : '5px 8px',
    minWidth: sm ? 72 : 88,
    printColorAdjust: 'exact',
    WebkitPrintColorAdjust: 'exact',
  } as CSSProperties;
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }} data-destaque-codigos>
      {visible.map((i) => (
        <div key={i.label} style={box} data-destaque={i.label}>
          <div style={{ fontSize: sm ? 7 : 8, fontWeight: 800, letterSpacing: 0.8, textTransform: 'uppercase', lineHeight: 1 }}>{i.label}</div>
          <div style={{ fontFamily: 'ui-monospace, monospace', fontSize: sm ? 13 : big ? 28 : 20, fontWeight: 800, lineHeight: 1.05, marginTop: 3 }}>{i.value}</div>
        </div>
      ))}
    </div>
  );
}
