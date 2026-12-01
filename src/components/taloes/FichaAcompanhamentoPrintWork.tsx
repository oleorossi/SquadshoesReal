import type { CSSProperties } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { fotoTalao, pedidoCliente } from '@/lib/taloes';
import {
  ALTURA,
  FOLHA_ACOMP_H_MM,
  FOLHA_ACOMP_W_MM,
  dataBR,
  type CelulaSetor,
  type FichaAcompanhamento,
  type FolhaFicha,
  type PedacoBloco,
} from '@/lib/fichaAcompanhamento';

/**
 * Ficha de acompanhamento do pedido — A4 paisagem, preto e branco.
 * Papel do encarregado: visão geral do PV com os talões × setores para marcar à caneta.
 * Só leitura (nada é gravado).
 */
const INK = '#000';
const CINZA = '#d9d9d9';
const FONT = 'Inter, Arial, sans-serif';
const exato = { printColorAdjust: 'exact', WebkitPrintColorAdjust: 'exact' } as CSSProperties;

const th: CSSProperties = {
  border: `1px solid ${INK}`, background: INK, color: '#fff', padding: '0 2px', fontWeight: 700,
  textAlign: 'center', lineHeight: 1.05, ...exato,
};
const td: CSSProperties = { border: `1px solid ${INK}`, padding: 0, textAlign: 'center', verticalAlign: 'middle' };

export const CSS_FICHA_ACOMPANHAMENTO = `
@page { size: A4 landscape; margin: 7mm; }
@media screen {
  .ficha-acomp-folhas { zoom: var(--escala-folha, 1); background: #d4d4d4; display: flex; flex-direction: column; align-items: center; gap: 16px; padding: 16px 8px 48px; overflow-x: auto; }
  .ficha-acomp-folhas .folha-acomp { padding: 7mm; box-shadow: 0 1px 8px rgba(0,0,0,.3); flex-shrink: 0; }
}
@media print {
  html, body { background: #fff !important; margin: 0 !important; }
  .impressao-barra { display: none !important; }
  .ficha-acomp-folhas { display: block !important; padding: 0 !important; zoom: 1 !important; }
  .ficha-acomp-folhas .folha-acomp { padding: 0 !important; box-shadow: none !important; width: ${FOLHA_ACOMP_W_MM}mm !important; height: ${FOLHA_ACOMP_H_MM}mm !important; }
  .ficha-acomp-folhas .folha-acomp + .folha-acomp { break-before: page; page-break-before: always; }
}
`;

function CabecalhoPedido({ f }: { f: FichaAcompanhamento }) {
  const p = f.pedido;
  const campo = (rotulo: string, valor: string, destaque = false) => (
    <div style={{ minWidth: 0 }}>
      <div style={{ fontSize: 8, letterSpacing: 0.8, fontWeight: 700 }}>{rotulo}</div>
      <div style={{ fontSize: destaque ? 15 : 12, fontWeight: destaque ? 800 : 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{valor}</div>
    </div>
  );
  return (
    <div style={{ height: `${ALTURA.cabecalhoPedido - 2}mm`, marginBottom: '2mm', display: 'flex', gap: '4mm', border: `2px solid ${INK}`, padding: '2mm 3mm', boxSizing: 'border-box' }}>
      <div style={{ flexShrink: 0, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
        <div style={{ fontSize: 8, letterSpacing: 1.4, fontWeight: 700 }}>FICHA DE ACOMPANHAMENTO</div>
        <div style={{ fontSize: 30, fontWeight: 900, lineHeight: 1 }}>{p.order_number}</div>
        <div style={{ fontSize: 9, marginTop: '1mm' }}>Situação em {f.situacaoEm}</div>
      </div>
      <div style={{ flex: 1, minWidth: 0, display: 'grid', gridTemplateColumns: '2.2fr 1fr 1fr 1fr 1fr', columnGap: '3mm', rowGap: '1.5mm', alignContent: 'center' }}>
        {campo('CLIENTE', p.client_name?.trim() || '—', true)}
        {campo('ENTREGA', dataBR(p.delivery_deadline), true)}
        {campo('DATA MÍNIMA', dataBR(p.min_billing_date))}
        {campo('SEMANA FAT.', p.billing_week ?? '—')}
        {campo('STATUS', p.status ?? '—')}
        {campo('PEDIDO DO CLIENTE', p.client_order_number?.trim() || '—')}
        {campo('OPs', String(f.blocos.length))}
        {campo('TALÕES', String(f.totalTaloes))}
        {campo('PARES', f.totalPares.toLocaleString('pt-BR'), true)}
        <div />
        <div style={{ gridColumn: '1 / -1', fontSize: 10, lineHeight: 1.25, maxHeight: '8.5mm', overflow: 'hidden' }}>
          <b>OBS.:</b> {p.notes?.trim() || '—'}
        </div>
      </div>
      <div style={{ flexShrink: 0, textAlign: 'center', alignSelf: 'center' }}>
        <QRCodeSVG value={p.order_number} size={64} />
        <div style={{ fontSize: 7, fontFamily: 'monospace' }}>{p.order_number}</div>
      </div>
    </div>
  );
}

function Celula({ c, alto }: { c: CelulaSetor; alto: boolean }) {
  if (c.estado === 'ok') {
    return (
      <div style={{ height: '100%', background: CINZA, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 900, fontSize: 11, ...exato }}>
        ✓ OK
      </div>
    );
  }
  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: '0.8mm 1mm', boxSizing: 'border-box' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 2 }}>
        <span style={{ display: 'inline-block', width: alto ? '4.5mm' : '3.6mm', height: alto ? '4.5mm' : '3.6mm', border: `1.3px solid ${INK}`, flexShrink: 0 }} />
        {c.estado === 'parcial' && <span style={{ fontSize: 8, fontWeight: 800 }}>{c.feito}/{c.total}</span>}
        <span style={{ fontSize: alto ? 9 : 7.5, letterSpacing: 0.3 }}>__/__</span>
      </div>
      <div style={{ fontSize: alto ? 7.5 : 6.5, textAlign: 'left', borderBottom: `0.6px solid ${INK}`, lineHeight: 1 }}>visto</div>
    </div>
  );
}

function Bloco({ pedaco, linhaMm }: { pedaco: PedacoBloco; linhaMm: number }) {
  const { bloco: b, linhas, inicio, fim } = pedaco;
  const op = b.op;
  const foto = fotoTalao(op);
  const pedido = pedidoCliente(op);
  const nSet = b.setores.length;
  const nSizes = b.sizes.length;
  const wTalao = 20;
  const wPares = 10;
  const wSize = nSizes > 8 ? 6.2 : 7;
  const wSetor = (FOLHA_ACOMP_W_MM - wTalao - wPares - wSize * nSizes) / Math.max(1, nSet);
  const sizeFont = nSizes > 8 ? 9 : 10;
  return (
    <div style={{ fontFamily: FONT }} data-ficha-op={op.op}>
      {inicio ? (
        <div style={{ display: 'flex', gap: '3mm', border: `1.5px solid ${INK}`, borderBottom: 'none', padding: '1.5mm 2mm', boxSizing: 'border-box', minHeight: `${ALTURA.cabecalhoOp - 1}mm` }}>
          <div style={{ width: '26mm', height: '26mm', border: `1px solid ${INK}`, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
            {foto.url && foto.match !== 'missing'
              ? <img src={foto.url} crossOrigin="anonymous" alt="" style={{ width: '100%', height: '100%', objectFit: 'contain', filter: 'grayscale(1)' }} />
              : <span style={{ fontSize: 9, fontWeight: 700 }}>SEM FOTO</span>}
          </div>
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '1mm' }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: '4mm', flexWrap: 'nowrap' }}>
              <span style={{ fontSize: 22, fontWeight: 900, lineHeight: 1 }}>{[op.ref, op.color].filter(Boolean).join(' · ')}</span>
              <span style={{ fontSize: 13, fontWeight: 800 }}>{op.op}</span>
              <span style={{ fontSize: 11 }}>{op.lots.length} talões · {op.status}{pedido ? ` · ped. ${pedido}` : ''}</span>
              <span style={{ marginLeft: 'auto', fontSize: 20, fontWeight: 900, whiteSpace: 'nowrap' }}>{op.quantity.toLocaleString('pt-BR')} <span style={{ fontSize: 11, fontWeight: 700 }}>PARES</span></span>
            </div>
            <table style={{ borderCollapse: 'collapse', fontSize: 11, tableLayout: 'fixed' }}>
              <tbody>
                <tr>
                  <td style={{ ...td, ...th, width: '16mm', fontSize: 9 }}>Nº</td>
                  {b.sizes.map((s) => <td key={s} style={{ ...td, ...th, width: '11mm' }}>{s}</td>)}
                  <td style={{ ...td, ...th, width: '14mm', fontSize: 9 }}>TOTAL</td>
                </tr>
                <tr>
                  <td style={{ ...td, fontSize: 9, fontWeight: 700, height: '5.5mm' }}>Pares</td>
                  {b.sizes.map((s) => <td key={s} style={{ ...td, fontWeight: 800 }}>{op.grade?.[s] ?? 0}</td>)}
                  <td style={{ ...td, fontWeight: 900 }}>{op.quantity}</td>
                </tr>
              </tbody>
            </table>
            {b.atelie.map((t) => (
              <div key={t} style={{ fontSize: 10, lineHeight: `${ALTURA.linhaInfo - 1}mm`, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                <b>ATELIÊ ›</b> {t}
              </div>
            ))}
            {b.alertas.map((t) => (
              <div key={t} style={{ fontSize: 10, fontWeight: 800, lineHeight: `${ALTURA.linhaInfo - 1}mm`, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                ⚠ ATENÇÃO: {t}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div style={{ height: `${ALTURA.continua}mm`, display: 'flex', alignItems: 'center', fontSize: 11, fontWeight: 800, border: `1.5px solid ${INK}`, borderBottom: 'none', padding: '0 2mm', boxSizing: 'border-box' }}>
          {[op.ref, op.color].filter(Boolean).join(' · ')} · {op.op} (continuação)
        </div>
      )}
      <table style={{ width: `${FOLHA_ACOMP_W_MM}mm`, borderCollapse: 'collapse', tableLayout: 'fixed', border: `1.5px solid ${INK}` }}>
        <colgroup>
          <col style={{ width: `${wTalao}mm` }} />
          {b.sizes.map((s) => <col key={s} style={{ width: `${wSize}mm` }} />)}
          <col style={{ width: `${wPares}mm` }} />
          {b.setores.map((s) => <col key={s.nome} style={{ width: `${wSetor}mm` }} />)}
        </colgroup>
        <thead>
          <tr style={{ height: `${ALTURA.cabecalhoTabela}mm` }}>
            <th style={{ ...th, fontSize: 9 }}>TALÃO</th>
            {b.sizes.map((s) => <th key={s} style={{ ...th, fontSize: sizeFont }}>{s}</th>)}
            <th style={{ ...th, fontSize: 8 }}>PARES</th>
            {b.setores.map((s) => (
              <th key={s.nome} style={{ ...th, fontSize: 9 }}>
                {s.rotulo[0]}{s.rotulo[1] ? <><br />{s.rotulo[1]}</> : null}
                {s.atelie ? (
                  <div style={{ fontSize: 7, fontWeight: 600, letterSpacing: 0.3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {s.prestador ? s.prestador.toUpperCase() : 'ATELIÊ'}
                  </div>
                ) : null}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {linhas.map((l) => (
            <tr key={l.codigo} style={{ height: `${linhaMm}mm` }}>
              <td style={{ ...td, fontWeight: 900, fontSize: 12, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', letterSpacing: -0.2 }}>{l.codigo}</td>
              {b.sizes.map((s) => <td key={s} style={{ ...td, fontSize: sizeFont, fontWeight: 600 }}>{l.grade[s] || ''}</td>)}
              <td style={{ ...td, fontSize: 11, fontWeight: 800 }}>{l.pares}</td>
              {l.celulas.map((c, i) => <td key={b.setores[i].nome} style={td}><Celula c={c} alto={linhaMm >= 12.5} /></td>)}
            </tr>
          ))}
          {fim && (
            <tr style={{ height: `${ALTURA.rodapeTabela}mm` }}>
              <td colSpan={nSizes + 2} style={{ ...td, fontSize: 9, fontWeight: 800, textAlign: 'right', paddingRight: '2mm' }}>
                FEITO NA OP (na impressão) ›
              </td>
              {b.feitosPorSetor.map((n, i) => (
                <td key={b.setores[i].nome} style={{ ...td, fontSize: 10, fontWeight: 800 }}>{n}/{op.quantity}</td>
              ))}
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export function FolhaFichaAcompanhamento({ ficha, folha, totalFolhas }: { ficha: FichaAcompanhamento; folha: FolhaFicha; totalFolhas: number }) {
  return (
    <section
      className="folha-acomp"
      data-folha-acomp={folha.numero}
      style={{
        width: `${FOLHA_ACOMP_W_MM}mm`, height: `${FOLHA_ACOMP_H_MM}mm`, boxSizing: 'content-box', background: '#fff', color: INK,
        fontFamily: FONT, display: 'flex', flexDirection: 'column', overflow: 'hidden', position: 'relative',
      }}
    >
      {folha.cabecalhoPedido && <CabecalhoPedido f={ficha} />}
      {folha.cabecalhoPedido && ficha.alertasPedido.map((a) => (
        <div key={a} style={{ height: `${ALTURA.alertaPedido - 1}mm`, marginBottom: '1mm', border: `1.5px solid ${INK}`, display: 'flex', alignItems: 'center', padding: '0 2mm', fontSize: 11, fontWeight: 800 }}>
          ⚠ {a}
        </div>
      ))}
      <div style={{ display: 'flex', flexDirection: 'column', gap: `${ALTURA.vao}mm` }}>
        {folha.pedacos.map((p) => <Bloco key={`${p.bloco.op.op}-${p.linhas[0]?.n ?? 0}`} pedaco={p} linhaMm={folha.linhaMm} />)}
      </div>
      <div style={{ marginTop: 'auto', height: `${ALTURA.rodapeFolha - 2}mm`, display: 'flex', alignItems: 'flex-end', gap: '6mm', fontSize: 9 }}>
        <span>Marque □ quando o talão sair do setor e anote o dia e o seu visto. ✓ OK = já estava feito quando a ficha foi impressa.</span>
        <span style={{ marginLeft: 'auto', whiteSpace: 'nowrap' }}>Encarregado: ____________________</span>
        <span style={{ whiteSpace: 'nowrap', fontWeight: 700 }}>{ficha.pedido.order_number} · folha {folha.numero}/{totalFolhas}</span>
      </div>
    </section>
  );
}
