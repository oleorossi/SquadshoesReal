import { QRCodeSVG } from 'qrcode.react';
import { sortSizes } from '@/lib/taloes';
import {
  LAYOUT_RESUMO_ELGIN as L, colunasGrade, moduloQrMm, type EtiquetaResumoElgin,
} from '@/lib/etiquetaResumoTalaoElgin';

/** Arte segura da etiqueta (48 × 28 mm) dentro da etiqueta de 50 × 30 mm. */
const MARGEM_MM = 1;

/**
 * Prévia em tela de UMA etiqueta 50 × 30 mm do resumo para a Elgin (escala `px` por mm).
 * Espelha o PDF de `gerarPdfResumoElgin`: preto e branco, como sai na térmica.
 */
export function EtiquetaResumoElginPreview({ label, px = 5 }: { label: EtiquetaResumoElgin | null; px?: number }) {
  const w = 50 * px;
  const h = 30 * px;
  if (!label) return <div style={{ width: w, height: h }} className="rounded-sm border border-dashed border-neutral-400 bg-white" aria-hidden />;
  const mm = (v: number) => v * px;
  const sizes = sortSizes(Object.keys(label.grade));
  const { total: colTotal, cada: cw } = colunasGrade(sizes.length);
  const larguraSizes = L.colW - colTotal;
  // Fonte que cabe na célula (aprox. como o PDF encolhe o texto): largura do dígito ≈ 0,56 em.
  const ptCabe = (chars: number, largura: number, max: number, min: number) => Math.max(min, Math.min(max, (largura * 0.92) / (chars * 0.56 * 0.3528)));
  const modulos = 25;
  const lado = moduloQrMm(modulos) * modulos;
  const caixa = (x: number, y: number, ww: number, hh: number, fundo: string, cor: string, conteudo: React.ReactNode, tam: number, peso = 700) => (
    <div style={{ position: 'absolute', left: mm(x), top: mm(y), width: mm(ww), height: mm(hh), background: fundo, color: cor, fontSize: tam * px * 0.3528, fontWeight: peso, lineHeight: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', whiteSpace: 'nowrap' }}>
      {conteudo}
    </div>
  );
  return (
    <div
      data-etiqueta-resumo={label.talao}
      aria-label={`Etiqueta do talão ${label.talao}`}
      className="relative overflow-hidden rounded-sm border border-black bg-white"
      style={{ width: w, height: h, fontFamily: 'Arial, Helvetica, sans-serif', color: '#000' }}
    >
      <div style={{ position: 'absolute', left: mm(MARGEM_MM), top: mm(MARGEM_MM), width: mm(48), height: mm(28) }}>
        <div style={{ position: 'absolute', left: 0, top: 0, width: mm(48), height: mm(L.faixa), background: '#000', color: '#fff', fontSize: 8 * px * 0.3528, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: `0 ${mm(0.8)}px`, lineHeight: 1 }}>
          <span>OP {label.op}</span>
          <span>TALÃO {label.n}/{label.total}</span>
        </div>
        <QRCodeSVG value={label.qr} level="M" marginSize={0} size={mm(lado)} style={{ position: 'absolute', left: mm(L.qrX), top: mm(L.qrY), display: 'block' }} />
        <div style={{ position: 'absolute', left: mm(L.colX), top: mm(L.codigoY), width: mm(L.colW), fontSize: 14.5 * px * 0.3528, fontWeight: 700, lineHeight: 1, whiteSpace: 'nowrap' }}>{label.talao}</div>
        <div style={{ position: 'absolute', left: mm(L.colX), top: mm(L.refCorY), width: mm(L.colW), fontSize: 8.5 * px * 0.3528, fontWeight: 700, lineHeight: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {[label.ref, label.cor].filter(Boolean).join(' · ')}
        </div>
        {sizes.map((s, i) => (
          <div key={s}>
            {caixa(L.colX + i * cw, L.tabelaY, cw, L.tabelaH1, '#fff', '#000', s, ptCabe(s.length, cw, 6, 4), 400)}
            {caixa(L.colX + i * cw, L.tabelaY + L.tabelaH1, cw, L.tabelaH2, '#fff', '#000', label.grade[s] ?? 0, ptCabe(String(label.grade[s] ?? 0).length, cw, 9, 4.5))}
            <div style={{ position: 'absolute', left: mm(L.colX + i * cw), top: mm(L.tabelaY), width: mm(cw), height: mm(L.tabelaH1 + L.tabelaH2), border: '0.5px solid #000', boxSizing: 'border-box' }} />
          </div>
        ))}
        {caixa(L.colX + larguraSizes, L.tabelaY, colTotal, L.tabelaH1, '#000', '#fff', 'T', 6)}
        {caixa(L.colX + larguraSizes, L.tabelaY + L.tabelaH1, colTotal, L.tabelaH2, '#000', '#fff', label.pares, ptCabe(String(label.pares).length, colTotal, 9, 5))}
        <div style={{ position: 'absolute', left: mm(L.colX), top: mm(L.rodapeY), width: mm(L.colW), fontSize: 7 * px * 0.3528, lineHeight: 1, whiteSpace: 'nowrap', overflow: 'hidden' }}>
          {label.pares} pares · {label.pv}
        </div>
      </div>
    </div>
  );
}

/** Uma linha da mídia 106 × 30 mm: talão k à esquerda, k+1 à direita. */
export function AvancoResumoElgin({ par, px = 5 }: { par: [EtiquetaResumoElgin, EtiquetaResumoElgin | null]; px?: number }) {
  return (
    <div className="flex" style={{ gap: 6 * px }}>
      <EtiquetaResumoElginPreview label={par[0]} px={px} />
      <EtiquetaResumoElginPreview label={par[1]} px={px} />
    </div>
  );
}
