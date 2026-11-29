import { QRCodeSVG } from 'qrcode.react';
import type { CSSProperties } from 'react';
import { codigoTalao, gradeTotal, pedidoCliente, qrTalao, sortSizes, type Grade, type TalaoOp } from '@/lib/taloes';

/** Print: cores fixas em estilo inline (A4 precisa de tom garantido, não tema). */
const INK = '#000';
const page: CSSProperties = { width: '190mm', minHeight: '270mm', padding: '6mm', color: INK, background: '#fff', pageBreakAfter: 'always', fontFamily: 'Inter, Arial, sans-serif' };
const cell: CSSProperties = { border: `1px solid ${INK}`, padding: '4px 6px', textAlign: 'center' };

export function FichasTalaoPrint({ op }: { op: TalaoOp }) {
  const stages = op.stages.length ? op.stages.slice().sort((a, b) => a.order - b.order).map((s) => s.name) : [];
  return (
    <>
      {op.lots.map((l) => {
        const sizes = sortSizes(Object.keys(l.grade));
        return (
          <section key={l.id} style={page} data-ficha-talao>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div>
                <div style={{ fontSize: 11, letterSpacing: 2 }}>SQUADSHOES · FICHA DO TALÃO</div>
                <div style={{ fontFamily: 'monospace', fontSize: 44, fontWeight: 800, lineHeight: 1 }}>{codigoTalao(op.op, l.n)}</div>
                <div style={{ fontSize: 15, marginTop: 4 }}>Talão <b>{l.n} de {op.lots.length}</b> · {op.op} · {op.pv}{pedidoCliente(op) ? ` · Ped. cliente ${pedidoCliente(op)}` : ''}</div>
                <div style={{ fontSize: 12 }}>{op.client ?? ''}{op.client ? ' · ' : ''}Semana fat. {op.billing_week ?? '—'} · prazo {op.deadline ? new Date(op.deadline + 'T12:00').toLocaleDateString('pt-BR') : '—'}</div>
              </div>
              <div style={{ textAlign: 'center' }}>
                <QRCodeSVG value={qrTalao(op.op, l.n)} size={120} />
                <div style={{ fontFamily: 'monospace', fontSize: 9 }}>{qrTalao(op.op, l.n)}</div>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 18, marginTop: 10, fontSize: 17, border: `2px solid ${INK}`, padding: 8 }}>
              <span><b>REF</b> {op.ref}</span><span><b>COR</b> {op.color}</span><span><b>PARES</b> {l.quantity}</span>
            </div>
            <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 10, fontSize: 18 }}>
              <thead><tr><th style={{ ...cell, background: INK, color: '#fff' }}>Nº</th>{sizes.map((s) => <th key={s} style={{ ...cell, background: INK, color: '#fff' }}>{s}</th>)}<th style={{ ...cell, background: INK, color: '#fff' }}>TOTAL</th></tr></thead>
              <tbody><tr><td style={cell}>Pares</td>{sizes.map((s) => <td key={s} style={cell}><b>{l.grade[s]}</b></td>)}<td style={cell}><b>{l.quantity}</b></td></tr></tbody>
            </table>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', borderTop: '2px dashed #555', marginTop: 14 }}>
              {stages.map((s, i) => (
                <div key={s} style={{ borderRight: '1px dashed #888', borderBottom: '1px dashed #888', padding: '6px 8px', minHeight: 86 }}>
                  <div style={{ fontWeight: 700, fontSize: 11, background: '#eee', padding: '2px 4px' }}>{String(i + 1).padStart(2, '0')} · {s}</div>
                  <div style={{ fontFamily: 'monospace', fontWeight: 700, fontSize: 13 }}>{codigoTalao(op.op, l.n)}</div>
                  <div style={{ fontSize: 10 }}>{op.pv}{pedidoCliente(op) ? ` · Ped. ${pedidoCliente(op)}` : ''} · {op.ref} {op.color} · {l.quantity} p</div>
                  <div style={{ fontSize: 10, marginTop: 6 }}>Qtd ____ Op. ______ Data __/__</div>
                </div>
              ))}
            </div>
          </section>
        );
      })}
    </>
  );
}

/** Ficha de corte agrupada da semana: soma por molde (ref) e numeração, separada por talão. */
export function FichaCorteSemanaPrint({ ops, titulo }: { ops: TalaoOp[]; titulo: string }) {
  const grupos = new Map<string, TalaoOp[]>();
  for (const o of ops) {
    const k = o.ref ?? '—';
    grupos.set(k, [...(grupos.get(k) ?? []), o]);
  }
  return (
    <section style={page}>
      <div style={{ fontSize: 11, letterSpacing: 2 }}>SQUADSHOES · FICHA DE CORTE AGRUPADA DA SEMANA</div>
      <div style={{ fontSize: 26, fontWeight: 800 }}>{titulo}</div>
      {[...grupos.entries()].map(([ref, list]) => {
        const sizes = sortSizes([...new Set(list.flatMap((o) => Object.keys(o.grade ?? {})))]);
        const tot: Grade = {};
        list.forEach((o) => sizes.forEach((s) => { tot[s] = (tot[s] ?? 0) + (o.grade?.[s] ?? 0); }));
        return (
          <div key={ref} style={{ marginTop: 12 }}>
            <div style={{ fontWeight: 700, fontSize: 16 }}>{ref} · {gradeTotal(tot)} pares · {list.reduce((s, o) => s + o.lots.length, 0)} talões</div>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead><tr><th style={{ ...cell, textAlign: 'left' }}>OP · talões</th>{sizes.map((s) => <th key={s} style={cell}>{s}</th>)}<th style={cell}>Total</th></tr></thead>
              <tbody>
                {list.map((o) => (
                  <tr key={o.order_id}><td style={{ ...cell, textAlign: 'left' }}>{o.op} {o.color}<div style={{ fontSize: 11 }}>{o.pv}{pedidoCliente(o) ? ` · Ped. cliente ${pedidoCliente(o)}` : ''} · {o.lots.length} t</div></td>{sizes.map((s) => <td key={s} style={cell}>{o.grade?.[s] ?? ''}</td>)}<td style={cell}><b>{o.quantity}</b></td></tr>
                ))}
                <tr style={{ background: INK, color: '#fff' }}><td style={{ ...cell, textAlign: 'left' }}><b>CORTAR</b></td>{sizes.map((s) => <td key={s} style={cell}><b>{tot[s] || ''}</b></td>)}<td style={cell}><b>{gradeTotal(tot)}</b></td></tr>
              </tbody>
            </table>
          </div>
        );
      })}
    </section>
  );
}
