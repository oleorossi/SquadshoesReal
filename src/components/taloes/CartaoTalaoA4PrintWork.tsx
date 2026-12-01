import type { CSSProperties } from 'react';
import { fotoTalao, gradeTotal, pedidoCliente, sortSizes } from '@/lib/taloes';
import { CARTOES_A4_POR_FOLHA, resumoFichasDoTalao, rotuloFichas, textoGradeFicha, type CartaoA4Talao } from '@/lib/talaoCorrugados';
import { FOLHA_TALAO_H_MM, FOLHA_TALAO_W_MM } from '@/lib/taloesLayout';

/**
 * Cartão A4 do talão (Costura Cabedal e Aviamento): vai dentro da caixa do
 * talão. 6 por folha (2 × 3). Só o código do talão; sem código próprio e sem bipe.
 */
const INK = '#000';
const GAP_MM = 3;
const CARD_W_MM = (FOLHA_TALAO_W_MM - GAP_MM) / 2;
const CARD_H_MM = (FOLHA_TALAO_H_MM - GAP_MM * 2) / 3;
const cell: CSSProperties = { border: `1px solid ${INK}`, padding: '3px 3px', textAlign: 'center', fontSize: 13 };
/** Mesmas cores da folha do talão: ficha azul, total vermelho. */
const FICHA = { background: '#0B4F9C', color: '#fff', fontWeight: 700, printColorAdjust: 'exact', WebkitPrintColorAdjust: 'exact' } as CSSProperties;
const TOTAL = { background: '#C00000', color: '#fff', fontWeight: 800, printColorAdjust: 'exact', WebkitPrintColorAdjust: 'exact' } as CSSProperties;

export function CartaoTalaoA4({ cartao }: { cartao: CartaoA4Talao }) {
  const { op, talao, codigo, setor, destino } = cartao;
  const sizes = sortSizes(Object.keys(talao.grade ?? {}));
  const foto = fotoTalao(op);
  const pedido = pedidoCliente(op);
  const fichas = resumoFichasDoTalao(op, talao);
  return (
    <div
      data-cartao-a4={codigo}
      style={{
        width: `${CARD_W_MM}mm`, height: `${CARD_H_MM}mm`, boxSizing: 'border-box', overflow: 'hidden',
        border: `2px dashed ${INK}`, padding: '3mm', display: 'flex', flexDirection: 'column', gap: '1.5mm',
        color: INK, background: '#fff', fontFamily: 'Inter, Arial, sans-serif',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: INK, color: '#fff', padding: '1.5mm 2.5mm', printColorAdjust: 'exact' } as CSSProperties}>
        <span style={{ fontWeight: 800, fontSize: 14, letterSpacing: 0.5 }}>{setor.toUpperCase()}</span>
        <span style={{ fontSize: 11, fontWeight: 600 }}>DESTINO → {destino.toUpperCase()}</span>
      </div>
      <div style={{ display: 'flex', gap: '3mm', alignItems: 'center' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 10, fontWeight: 600, letterSpacing: 0.6 }}>TALÃO</div>
          <div style={{ fontSize: 34, fontWeight: 900, lineHeight: 1, fontVariantNumeric: 'tabular-nums' }}>{codigo}</div>
          <div style={{ fontSize: 14, fontWeight: 700, marginTop: '1.5mm', lineHeight: 1.2 }}>
            {[op.ref, op.color].filter(Boolean).join(' · ') || '—'}
          </div>
          <div style={{ fontSize: 11, marginTop: '1mm', lineHeight: 1.3 }}>
            {op.op} · {op.pv}{pedido ? ` · ped. ${pedido}` : ''}
          </div>
          {op.client && <div style={{ fontSize: 10, lineHeight: 1.3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{op.client}</div>}
        </div>
        <div style={{ width: '24mm', height: '24mm', border: `1px solid ${INK}`, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
          {foto.url && foto.match !== 'missing'
            ? <img src={foto.url} crossOrigin="anonymous" alt="" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
            : <span style={{ fontSize: 9, fontWeight: 700 }}>SEM FOTO</span>}
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: '2mm', marginTop: '1mm' }}>
        <span style={{ fontSize: 30, fontWeight: 900, lineHeight: 1 }}>{gradeTotal(talao.grade)}</span>
        <span style={{ fontSize: 13, fontWeight: 700 }}>PARES NESTA CAIXA</span>
        {fichas.fichas > 0 && <span style={{ fontSize: 12, fontWeight: 800, marginLeft: 'auto' }} data-fichas-talao={fichas.fichas}>{rotuloFichas(fichas.fichas, fichas.corrugado)}</span>}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '2mm', fontSize: 10, marginTop: '1mm' }}>
        {['Recebido em', 'Conferido por'].map((rotulo) => (
          <div key={rotulo} style={{ borderBottom: `1px solid ${INK}`, paddingTop: '6mm' }}>{rotulo}</div>
        ))}
      </div>
      <table style={{ borderCollapse: 'collapse', width: '100%', marginTop: 'auto' }}>
        <tbody>
          <tr>{sizes.map((s) => <td key={s} style={{ ...cell, fontWeight: 700 }}>{s}</td>)}<td style={{ ...cell, fontWeight: 800 }}>TOTAL</td></tr>
          {fichas.grupos.map((g, i) => (
            <tr key={i} data-grade-ficha={textoGradeFicha(g.grade, sizes)} data-linha="ficha">
              {sizes.map((s) => <td key={s} style={{ ...cell, ...FICHA, fontSize: 12 }}>{g.grade[s] ?? 0}</td>)}
              <td style={{ ...cell, ...FICHA, fontSize: 10, whiteSpace: 'nowrap' }}>{g.pares} ×{g.qtd}</td>
            </tr>
          ))}
          <tr data-linha="total">{sizes.map((s) => <td key={s} style={{ ...cell, ...TOTAL, fontSize: 17 }}>{talao.grade[s]}</td>)}<td style={{ ...cell, ...TOTAL, fontSize: 18, fontWeight: 900 }}>{gradeTotal(talao.grade)}</td></tr>
        </tbody>
      </table>
    </div>
  );
}

/** Folha A4 com até 6 cartões (2 colunas × 3 linhas). */
export function FolhaCartoesA4({ cartoes }: { cartoes: CartaoA4Talao[] }) {
  return (
    <div
      className="folha-talao"
      data-folha-cartoes-a4={cartoes.length}
      style={{
        width: `${FOLHA_TALAO_W_MM}mm`, height: `${FOLHA_TALAO_H_MM}mm`, boxSizing: 'border-box', overflow: 'hidden',
        display: 'grid', gridTemplateColumns: `repeat(2, ${CARD_W_MM}mm)`, gridAutoRows: `${CARD_H_MM}mm`,
        gap: `${GAP_MM}mm`, alignContent: 'start', background: '#fff',
      }}
    >
      {cartoes.slice(0, CARTOES_A4_POR_FOLHA).map((c) => <CartaoTalaoA4 key={`${c.codigo}-${c.setor}`} cartao={c} />)}
    </div>
  );
}
