import { sortSizes } from '@/lib/taloes';
import { rotuloCorrugado } from '@/lib/talaoCorrugados';
import type { EtiquetaTalaoCorrugado } from '@/lib/etiquetaTalaoElgin';

/**
 * Prévia em tela de UMA etiqueta 50×30 mm (escala `px` por mm) — espelha o PDF
 * gerado por `gerarPdfEtiquetasTalao` (arte preta e branca, como sai na térmica).
 */
export function EtiquetaTalaoPreview({ label, px = 4 }: { label: EtiquetaTalaoCorrugado | null; px?: number }) {
  const w = 50 * px;
  const h = 30 * px;
  if (!label) {
    return <div style={{ width: w, height: h }} className="rounded-sm border border-dashed border-neutral-400 bg-white" aria-hidden />;
  }
  const sizes = sortSizes(Object.keys(label.grade));
  const f = px / 4;
  return (
    <div
      data-etiqueta-talao={`${label.talao}#${label.n}`}
      style={{ width: w, height: h, fontFamily: 'Arial, sans-serif', color: '#000' }}
      className="flex flex-col overflow-hidden rounded-sm border border-black bg-white"
      aria-label={`Etiqueta ${label.talao}, corrugado ${rotuloCorrugado(label.n, label.total)}`}
    >
      <div className="flex items-center justify-between bg-black px-1 text-white" style={{ fontSize: 10 * f, height: 15 * f, fontWeight: 700 }}>
        <span>PALMILHA</span>
        <span>CORRUGADO {rotuloCorrugado(label.n, label.total)}{label.sobra ? ' SOBRA' : ''}</span>
      </div>
      <div className="text-center font-black leading-none" style={{ fontSize: 33 * f, marginTop: 3 * f }}>{label.talao}</div>
      <div className="truncate text-center font-semibold" style={{ fontSize: 10 * f, marginTop: 3 * f }}>{[label.ref, label.cor].filter(Boolean).join(' · ')}</div>
      <div className="text-center" style={{ fontSize: 9 * f }}>{[label.pv, label.op].filter(Boolean).join(' · ')}</div>
      <div className="flex px-1" style={{ marginTop: 2 * f }}>
        {[...sizes, 'T'].map((s) => (
          <div key={s} className={`flex-1 border border-black text-center ${s === 'T' ? 'bg-black text-white' : ''}`} style={{ fontSize: 8 * f, lineHeight: 1.15 }}>
            <div>{s}</div>
            <div className="font-bold" style={{ fontSize: 13 * f }}>{s === 'T' ? label.pares : label.grade[s]}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Uma linha da mídia 106×30: corrugado k à esquerda, k+1 à direita. */
export function AvancoEtiquetas({ par, px = 4 }: { par: [EtiquetaTalaoCorrugado, EtiquetaTalaoCorrugado | null]; px?: number }) {
  return (
    <div className="flex" style={{ gap: 6 * px }}>
      <EtiquetaTalaoPreview label={par[0]} px={px} />
      <EtiquetaTalaoPreview label={par[1]} px={px} />
    </div>
  );
}
