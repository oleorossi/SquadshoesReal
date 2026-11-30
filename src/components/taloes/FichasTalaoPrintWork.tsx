import { QRCodeSVG } from 'qrcode.react';
import type { CSSProperties } from 'react';
import {
  codigoTalao, codigoTicket, fotoTalao, gradeTotal, pedidoCliente, qrTalao, qrTicket, sortSizes,
  type Grade, type TalaoOp,
} from '@/lib/taloes';
import { itensDestaque } from '@/components/taloes/itensDestaque';
import { DestaqueCodigosPrint } from '@/components/taloes/DestaqueCodigosPrintWork';
import { formatPartConsumption, isCorteDeTiras, type CorteTirasPart } from '@/lib/corteTiras';
import { isSetorPreparacao } from '@/lib/sectors';

/** Print: cores fixas em estilo inline (A4 precisa de tom garantido, não tema). */
const INK = '#000';
const page: CSSProperties = { width: '190mm', minHeight: '270mm', padding: '6mm', color: INK, background: '#fff', pageBreakAfter: 'always', fontFamily: 'Inter, Arial, sans-serif' };
const cell: CSSProperties = { border: `1px solid ${INK}`, padding: '4px 6px', textAlign: 'center' };

function FotoSandalia({ op }: { op: TalaoOp }) {
  const photo = fotoTalao(op);
  const box: CSSProperties = {
    width: 110, height: 146, flexShrink: 0, border: `2px solid ${INK}`,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    position: 'relative', background: '#fff', overflow: 'hidden',
  };
  if (photo.match === 'missing' || !photo.url) {
    return (
      <div style={box} data-foto-talao="missing">
        <div style={{ textAlign: 'center', padding: 6 }}>
          <div style={{ fontWeight: 800, fontSize: 11, letterSpacing: 0.4 }}>SEM FOTO</div>
          <div style={{ fontSize: 9, marginTop: 4, lineHeight: 1.3 }}>
            Cadastre a imagem da ref{op.ref ? ` ${op.ref}` : ''}{op.color ? ` / ${op.color}` : ''} na ficha técnica
          </div>
        </div>
      </div>
    );
  }
  return (
    <div style={box} data-foto-talao={photo.match}>
      <img
        src={photo.url}
        alt={`${op.ref ?? 'ref'} ${op.color ?? ''}`.trim()}
        style={{ width: '100%', height: '100%', objectFit: 'contain', printColorAdjust: 'exact' } as CSSProperties}
      />
      {photo.match === 'fallback' && (
        <div
          style={{
            position: 'absolute', top: 0, left: 0, background: INK, color: '#fff',
            fontSize: 8, fontWeight: 800, letterSpacing: 0.8, padding: '2px 5px',
          }}
        >
          FOTO DA REF.
        </div>
      )}
    </div>
  );
}

export function FichasTalaoPrint({ op, somenteTalao }: { op: TalaoOp; somenteTalao?: number }) {
  const stages = op.stages.length ? op.stages.slice().sort((a, b) => a.order - b.order).map((s) => s.name) : [];
  const photo = fotoTalao(op);
  const lots = somenteTalao ? op.lots.filter((l) => l.n === somenteTalao) : op.lots;
  return (
    <>
      {lots.map((l) => {
        const sizes = sortSizes(Object.keys(l.grade));
        return (
          <section key={l.id} style={page} data-ficha-talao={codigoTalao(op.op, l.n)}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: 10, letterSpacing: 1.6, textTransform: 'uppercase' }}>
                  Squadshoes · ficha do talão (substitui a ficha de operador)
                </div>
                <div style={{ marginTop: 6 }}>
                  <DestaqueCodigosPrint size="lg" items={itensDestaque(op, codigoTalao(op.op, l.n))} />
                </div>
                <div style={{ fontSize: 12, marginTop: 6 }}>
                  Talão <b>{l.n} de {op.lots.length}</b>
                  {op.client ? ` · ${op.client}` : ''} · Semana fat. {op.billing_week ?? '—'} · prazo {op.deadline ? new Date(op.deadline + 'T12:00').toLocaleDateString('pt-BR') : '—'}
                </div>
              </div>
              <div style={{ textAlign: 'center', flexShrink: 0 }}>
                <QRCodeSVG value={qrTalao(op.op, l.n)} size={108} />
                <div style={{ fontFamily: 'monospace', fontSize: 8, marginTop: 2, whiteSpace: 'nowrap' }}>{qrTalao(op.op, l.n)}</div>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 10, marginTop: 8, alignItems: 'center', border: `2px solid ${INK}`, padding: 7 }}>
              <FotoSandalia op={op} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div>
                  <div style={{ fontSize: 10, letterSpacing: 0.8 }}>PARES DESTE TALÃO</div>
                  <div style={{ fontSize: 36, fontWeight: 800, lineHeight: 0.95 }}>{l.quantity}</div>
                </div>
                {photo.match === 'fallback' && (
                  <div style={{ fontSize: 10, marginTop: 8, fontWeight: 700 }}>
                    A cor {op.color} não tem foto específica no cadastro — exibindo a foto da referência {op.ref}.
                  </div>
                )}
                {photo.match === 'missing' && (
                  <div style={{ fontSize: 10, marginTop: 8, fontWeight: 700 }}>
                    Sem foto da sandália para {op.ref} {op.color}. O operador precisa da imagem na ficha técnica.
                  </div>
                )}
              </div>
            </div>
            <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 8, fontSize: 16 }}>
              <thead>
                <tr>
                  <th style={{ ...cell, background: INK, color: '#fff' }}>Nº</th>
                  {sizes.map((s) => <th key={s} style={{ ...cell, background: INK, color: '#fff' }}>{s}</th>)}
                  <th style={{ ...cell, background: INK, color: '#fff' }}>TOTAL</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td style={cell}>Pares</td>
                  {sizes.map((s) => <td key={s} style={cell}><b>{l.grade[s]}</b></td>)}
                  <td style={cell}><b>{l.quantity}</b></td>
                </tr>
              </tbody>
            </table>
            <div style={{ fontSize: 10, margin: '7px 0 5px', lineHeight: 1.35 }}>
              Cada setor destaca o ticket, preenche operador/data e bipa o QR do ticket. O mesmo talão segue na ida e na volta do cabedal. Palmilha, solado e cabedal casam na Montagem por {codigoTalao(op.op, l.n)}.
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)' }}>
              {stages.map((s, i) => (
                <div key={s} style={{ border: '1px dashed #444', padding: '6px 7px', minHeight: 86, display: 'flex', gap: 6 }}>
                  <QRCodeSVG value={qrTicket(op.op, l.n, i + 1)} size={52} />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontWeight: 800, fontSize: 10, background: INK, color: '#fff', padding: '1px 5px', display: 'inline-block' }}>
                      {String(i + 1).padStart(2, '0')} · {s}{isSetorPreparacao(s) ? ' · Preparação' : ''}
                    </div>
                    <div style={{ fontFamily: 'monospace', fontWeight: 800, fontSize: 13, marginTop: 3, whiteSpace: 'nowrap' }}>{codigoTicket(op.op, l.n, i + 1)}</div>
                    <div style={{ fontSize: 9, whiteSpace: 'nowrap' }}>{op.ref} {op.color} · {l.quantity} p{pedidoCliente(op) ? ` · ${pedidoCliente(op)}` : ''}</div>
                    {isCorteDeTiras(s) && (op.tirasCorte?.length ? (
                      <div style={{ fontSize: 8, marginTop: 3, lineHeight: 1.25 }}>
                        {op.tirasCorte.map((p) => (
                          <div key={p.label}>{p.label}{p.group_name ? ` · ${p.group_name}` : ''}{p.consumption != null ? ` · ${p.consumption} cm/par` : ''}</div>
                        ))}
                      </div>
                    ) : (
                      <div style={{ fontSize: 8, marginTop: 3 }}>Máquina de tiras · partes na ficha técnica</div>
                    ))}
                    <div style={{ fontSize: 10, marginTop: 5, whiteSpace: 'nowrap' }}>Qtd ____ Op. ______ Data __/__</div>
                  </div>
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
      <div style={{ fontSize: 11, marginTop: 4, fontWeight: 700 }}>PREPARAÇÃO · corte de palmilha, cabedal (balancinho) e tiras (máquina), no mesmo grupo.</div>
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
            {list.some((o) => o.stages.some((st) => isCorteDeTiras(st.name)) || (o.tirasCorte?.length ?? 0) > 0) && (
              <div style={{ marginTop: 6, border: `1px solid ${INK}`, padding: 6 }}>
                <div style={{ fontWeight: 800, fontSize: 12 }}>PREPARAÇÃO · CORTE DE TIRAS · máquina de tiras (junto com o Corte Cabedal / balancinho)</div>
                {list.map((o) => {
                  const parts = (o.tirasCorte ?? []) as CorteTirasPart[];
                  if (!o.stages.some((st) => isCorteDeTiras(st.name)) && !parts.length) return null;
                  return (
                    <div key={o.order_id} style={{ fontSize: 11, marginTop: 3 }}>
                      <b>{o.op}</b> {o.color} · {o.lots.length} talões
                      {parts.length
                        ? parts.map((p) => ` · ${p.label}${p.group_name ? ` (${p.group_name})` : ''} — ${formatPartConsumption(p)}`).join('')
                        : ' · marcar as partes na ficha técnica'}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}
