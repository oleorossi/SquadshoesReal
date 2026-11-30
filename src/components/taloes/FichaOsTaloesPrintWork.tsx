import { QRCodeSVG } from 'qrcode.react';
import type { CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { CSS_IMPRESSAO_TALOES } from '@/lib/taloesImpressao';
import { codigoTalao, pedidoCliente, qrTalao, sortSizes } from '@/lib/taloes';
import { itensDestaque } from '@/components/taloes/itensDestaque';
import { DestaqueCodigosPrint } from '@/components/taloes/DestaqueCodigosPrintWork';
import { qrOs, totaisOs, type OsTaloes } from '@/lib/taloesOs';

const INK = '#000';
const page: CSSProperties = { width: '194mm', boxSizing: 'border-box', color: INK, background: '#fff', fontFamily: 'Inter, Arial, sans-serif' };
const cell: CSSProperties = { border: `1px solid ${INK}`, padding: '4px 6px', fontSize: 11 };

/** Ficha impressa da OS: lista dos talões, QR de cada um e nº de pedido do cliente. */
export function FichaOsTaloesPrint({ os }: { os: OsTaloes }) {
  const t = totaisOs(os);
  return (
    <section style={page} data-ficha-os>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div>
          <div style={{ fontSize: 11, letterSpacing: 2 }}>SQUADSHOES · ORDEM DE SERVIÇO · REMESSA DE CABEDAL</div>
          <div style={{ fontFamily: 'monospace', fontSize: 44, fontWeight: 800, lineHeight: 1 }}>{os.os}</div>
          <div style={{ fontSize: 16, marginTop: 4 }}><b>Prestador:</b> {os.prestador}</div>
          <div style={{ fontSize: 12 }}>Enviada {os.enviadaEm ?? '—'} · Volta {os.prazoVolta ?? '—'} · {t.taloes} talões · {t.pares} pares</div>
          <div style={{ fontSize: 12 }}>Conferência: enviados {t.enviados} · voltaram {t.voltaram} · falta {t.falta}</div>
        </div>
        <div style={{ textAlign: 'center' }}>
          <QRCodeSVG value={qrOs(os.os)} size={110} />
          <div style={{ fontFamily: 'monospace', fontSize: 9 }}>{qrOs(os.os)}</div>
        </div>
      </div>
      <p style={{ fontSize: 11, marginTop: 8 }}>Cada talão volta com o mesmo código/QR para casar palmilha + solado + cabedal na Montagem.</p>
      <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 8 }}>
        <thead>
          <tr>
            <th style={{ ...cell, background: INK, color: '#fff', width: 72 }}>QR</th>
            <th style={{ ...cell, background: INK, color: '#fff', textAlign: 'left' }}>Talão · OP · PV · Ped. cliente</th>
            <th style={{ ...cell, background: INK, color: '#fff' }}>Grade</th>
            <th style={{ ...cell, background: INK, color: '#fff' }}>Pares</th>
            <th style={{ ...cell, background: INK, color: '#fff' }}>Status</th>
          </tr>
        </thead>
        <tbody>
          {os.itens.map((i) => {
            const sizes = sortSizes(Object.keys(i.grade));
            const oc = pedidoCliente(i);
            return (
              <tr key={i.lotId}>
                <td style={{ ...cell, textAlign: 'center' }}>
                  <QRCodeSVG value={qrTalao(i.op, i.n)} size={64} />
                </td>
                <td style={cell}>
                  <DestaqueCodigosPrint size="sm" items={itensDestaque({ ...i, pedido_cliente: oc }, codigoTalao(i.op, i.n))} />
                  <div style={{ marginTop: 4 }}>{i.client ?? ''}</div>
                </td>
                <td style={cell}>{sizes.map((s) => `${s}:${i.grade[s]}`).join('  ')}</td>
                <td style={{ ...cell, textAlign: 'center', fontWeight: 700 }}>{i.quantity}</td>
                <td style={{ ...cell, textAlign: 'center' }}>{i.status === 'retornado' ? 'VOLTOU' : i.status === 'enviado' ? 'NA RUA' : 'A ENVIAR'}</td>
              </tr>
            );
          })}
          <tr style={{ background: INK, color: '#fff' }}>
            <td style={cell} colSpan={3}><b>TOTAL</b></td>
            <td style={{ ...cell, textAlign: 'center' }}><b>{t.pares}</b></td>
            <td style={cell}><b>falta {t.falta}</b></td>
          </tr>
        </tbody>
      </table>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24, marginTop: 28, fontSize: 12 }}>
        <div>Recebido pelo prestador<br />Nome ______  Ass. ______  Data __/__</div>
        <div>Conferido na volta (fábrica)<br />Nome ______  Ass. ______  Data __/__</div>
      </div>
    </section>
  );
}

/** Impressão da OS isolada da UI do app (portal no body; o resto da página some no papel). */
export function ImpressaoOsPrint({ os, onVoltar }: { os: OsTaloes; onVoltar: () => void }) {
  return createPortal(
    <div id="impressao-os" className="fixed inset-0 z-[200] overflow-auto bg-white text-black">
      <style>{`${CSS_IMPRESSAO_TALOES}
@media print {
  body > *:not(#impressao-os) { display: none !important; }
  #impressao-os { position: static !important; overflow: visible !important; }
}`}</style>
      <div className="impressao-barra sticky top-0 z-10 flex gap-2 border-b border-neutral-300 bg-white p-2" style={{ paddingTop: 'max(0.5rem, env(safe-area-inset-top))' }}>
        <button type="button" className="min-h-11 rounded-md border border-neutral-400 px-3 text-sm font-medium" onClick={onVoltar}>← Voltar</button>
        <button type="button" className="min-h-11 rounded-md bg-black px-4 text-sm font-semibold text-white" onClick={() => window.print()}>Imprimir</button>
      </div>
      <div className="impressao-folhas">
        <div className="folha-impressao"><FichaOsTaloesPrint os={os} /></div>
      </div>
    </div>,
    document.body,
  );
}
