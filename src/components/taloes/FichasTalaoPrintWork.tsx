import { QRCodeSVG } from 'qrcode.react';
import type { CSSProperties } from 'react';
import {
  codigoTalao, codigoTicket, fotoTalao, gradeTotal, pedidoCliente, qrTalao, qrTicket, sortSizes,
  type Grade, type Talao, type TalaoOp,
} from '@/lib/taloes';
import { itensDestaque } from '@/components/taloes/itensDestaque';
import { DestaqueCodigosPrint } from '@/components/taloes/DestaqueCodigosPrintWork';
import { formatPartConsumption, isCorteDeTiras, type CorteTirasPart } from '@/lib/corteTiras';
import { isSetorPreparacao } from '@/lib/sectors';
import { FOLHA_TALAO_H_MM, FOLHA_TALAO_W_MM, layoutFolhaTalao } from '@/lib/taloesLayout';
import { resumoFichasDoTalao, rotuloFichas, textoGradeFicha } from '@/lib/talaoCorrugados';

/** Print: cores fixas em estilo inline (A4 precisa de tom garantido, não tema). */
const INK = '#000';
const page: CSSProperties = { width: '194mm', boxSizing: 'border-box', color: INK, background: '#fff', fontFamily: 'Inter, Arial, sans-serif' };
const cell: CSSProperties = { border: `1px solid ${INK}`, padding: '4px 6px', textAlign: 'center' };
/** Grade de UMA ficha: fundo azul. Grade total do talão: fundo vermelho (mesmo dos códigos). */
export const AZUL_FICHA = '#0B4F9C';
export const VERMELHO_TOTAL = '#C00000';
const LINHA_FICHA = { background: AZUL_FICHA, color: '#fff', fontWeight: 700, printColorAdjust: 'exact', WebkitPrintColorAdjust: 'exact' } as CSSProperties;
const LINHA_TOTAL = { background: VERMELHO_TOTAL, color: '#fff', fontWeight: 800, printColorAdjust: 'exact', WebkitPrintColorAdjust: 'exact' } as CSSProperties;

function FotoSandalia({ op, widthMm = 46, heightMm = 56 }: { op: TalaoOp; widthMm?: number; heightMm?: number }) {
  const photo = fotoTalao(op);
  const box: CSSProperties = {
    width: `${widthMm}mm`, height: `${heightMm}mm`, flexShrink: 0, border: `2px solid ${INK}`,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    position: 'relative', background: '#fff', overflow: 'hidden',
  };
  if (photo.match === 'missing' || !photo.url) {
    return (
      <div style={box} data-foto-talao="missing">
        <div style={{ textAlign: 'center', padding: 6 }}>
          <div style={{ fontWeight: 800, fontSize: 14, letterSpacing: 0.4 }}>SEM FOTO</div>
          <div style={{ fontSize: 10, marginTop: 4, lineHeight: 1.3 }}>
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
        crossOrigin="anonymous"
        alt={`${op.ref ?? 'ref'} ${op.color ?? ''}`.trim()}
        style={{ width: '100%', height: '100%', objectFit: 'contain', printColorAdjust: 'exact' } as CSSProperties}
      />
      {photo.match === 'fallback' && (
        <div
          style={{
            position: 'absolute', top: 0, left: 0, background: INK, color: '#fff',
            fontSize: 9, fontWeight: 800, letterSpacing: 0.8, padding: '2px 5px',
          }}
        >
          FOTO DA REF.
        </div>
      )}
    </div>
  );
}

/**
 * Uma folha A4 retrato por talão (194 × 281 mm úteis, margem de 8 mm).
 * Altura fixa + overflow escondido: o talão nunca vaza para uma 2ª página.
 * A quebra de página fica na classe `.folha-talao` (CSS da tela de impressão).
 */
export const FOLHA_A4: CSSProperties = {
  width: `${FOLHA_TALAO_W_MM}mm`, height: `${FOLHA_TALAO_H_MM}mm`, boxSizing: 'border-box', overflow: 'hidden',
  display: 'flex', flexDirection: 'column', color: INK, background: '#fff',
  fontFamily: 'Inter, Arial, sans-serif',
};


function isCorteCabedal(name: string): boolean {
  return name === 'Corte Cabedal';
}

/** Tamanhos de navalha do próprio setor no ticket (a grade do talão fica para conferência). */
function NavalhasTicket({
  setor, buckets, grade, extra,
}: {
  setor: string;
  buckets?: Array<{ label: string; sizes: string[]; code?: string }> | null;
  grade: Grade;
  /** Texto curto na mesma linha (ex.: partes/tiras da ficha). */
  extra?: string | null;
}) {
  if (!buckets?.length) {
    return (
      <div style={{ fontSize: 9, marginTop: 1, flexShrink: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} data-navalha={setor} data-navalha-vazia="1">
        <b>Navalha:</b> sem cadastro · lançar número a número{extra ? ` · ${extra}` : ''}
      </div>
    );
  }
  return (
    <div style={{ fontSize: 9, marginTop: 1, lineHeight: 1.15, flexShrink: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} data-navalha={setor}>
      <span style={{ fontWeight: 700 }}>Navalhas: </span>
      {buckets.map((b, i) => {
        const pares = b.sizes.reduce((sum, k) => sum + (grade[k] ?? 0), 0);
        const faixa = b.sizes.length > 1 ? `${b.sizes[0]}–${b.sizes[b.sizes.length - 1]}` : b.sizes[0];
        return (
          <span key={b.label}>{i ? ' · ' : ''}<b>{b.label}</b> {pares}p ({faixa})</span>
        );
      })}
      {extra ? <span> · {extra}</span> : null}
    </div>
  );
}

export function FolhaTalaoA4({ op, talao: l }: { op: TalaoOp; talao: Talao }) {
  const stages = op.stages.length ? op.stages.slice().sort((a, b) => a.order - b.order).map((s) => s.name) : [];
  const photo = fotoTalao(op);
  const sizes = sortSizes(Object.keys(l.grade));
  const codigo = codigoTalao(op.op, l.n);
  const layout = layoutFolhaTalao(stages.length);
  const rows = layout.rows;
  const qrTicketPx = layout.qrTicketPx;
  const fichas = resumoFichasDoTalao(op, l);
  return (
    <section className="folha-talao" style={FOLHA_A4} data-ficha-talao={codigo} data-tickets={stages.length}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '4mm' }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 10, letterSpacing: 1.6, textTransform: 'uppercase' }}>
            Squadshoes · ficha do talão (substitui a ficha de operador)
          </div>
          <div style={{ marginTop: '2mm' }}>
            <DestaqueCodigosPrint size="lg" items={itensDestaque(op, codigo)} />
          </div>
        </div>
        <div style={{ textAlign: 'center', flexShrink: 0 }}>
          <QRCodeSVG value={qrTalao(op.op, l.n)} size={layout.qrTalaoPx} />
          <div style={{ fontFamily: 'monospace', fontSize: 8, marginTop: 2, whiteSpace: 'nowrap' }}>{qrTalao(op.op, l.n)}</div>
        </div>
      </div>

      <div style={{ display: 'flex', gap: '4mm', marginTop: '3mm', border: `2px solid ${INK}`, padding: '2.5mm' }}>
        <FotoSandalia op={op} widthMm={layout.photoWmm} heightMm={layout.photoHmm} />
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '2mm' }}>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: '6mm' }}>
            <div>
              <div style={{ fontSize: 10, letterSpacing: 0.8, fontWeight: 700 }}>PARES DESTE TALÃO</div>
              <div style={{ fontSize: layout.paresFontPx, fontWeight: 800, lineHeight: 0.95 }}>{l.quantity}</div>
            </div>
            <div style={{ fontSize: 13, lineHeight: 1.35 }}>
              <div>Talão <b>{l.n} de {op.lots.length}</b> · <b data-fichas-talao={fichas.fichas}>{rotuloFichas(fichas.fichas, fichas.corrugado)}</b> · OP com {op.quantity} pares</div>
              {op.client && <div style={{ fontWeight: 700 }}>{op.client}</div>}
              <div>Semana fat. {op.billing_week ?? '—'} · prazo {op.deadline ? new Date(op.deadline + 'T12:00').toLocaleDateString('pt-BR') : '—'}</div>
            </div>
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: layout.gradeFontPx }}>
            <thead>
              <tr>
                <th style={{ ...cell, background: INK, color: '#fff', printColorAdjust: 'exact' } as CSSProperties}>Nº</th>
                {sizes.map((s) => <th key={s} style={{ ...cell, background: INK, color: '#fff', printColorAdjust: 'exact' } as CSSProperties}>{s}</th>)}
                <th style={{ ...cell, background: INK, color: '#fff', printColorAdjust: 'exact' } as CSSProperties}>TOTAL</th>
              </tr>
            </thead>
            <tbody>
              {fichas.grupos.map((g, i) => (
                <tr key={i} data-grade-ficha={textoGradeFicha(g.grade, sizes)} data-linha="ficha">
                  <td style={{ ...cell, ...LINHA_FICHA, fontSize: 11, lineHeight: 1.1 }}>
                    Ficha
                    <div style={{ fontSize: 10 }}>×{g.qtd}</div>
                  </td>
                  {sizes.map((s) => <td key={s} style={{ ...cell, ...LINHA_FICHA }}>{g.grade[s] ?? 0}</td>)}
                  <td style={{ ...cell, ...LINHA_FICHA }}>{g.pares}</td>
                </tr>
              ))}
              <tr data-linha="total">
                <td style={{ ...cell, ...LINHA_TOTAL, fontSize: 12 }}>Pares</td>
                {sizes.map((s) => <td key={s} style={{ ...cell, ...LINHA_TOTAL }}><b>{l.grade[s]}</b></td>)}
                <td style={{ ...cell, ...LINHA_TOTAL }}><b>{l.quantity}</b></td>
              </tr>
            </tbody>
          </table>
          {fichas.grupos.length > 0 && (
            <div style={{ fontSize: 12, fontWeight: 700 }}>
              <span style={{ display: 'inline-block', width: 10, height: 10, background: AZUL_FICHA, marginRight: 4, verticalAlign: -1, printColorAdjust: 'exact' } as CSSProperties} />
              {fichas.grupos.length === 1
                ? <>Grade da ficha: {textoGradeFicha(fichas.grupos[0].grade, sizes)} = {fichas.grupos[0].pares} pares · {rotuloFichas(fichas.fichas, fichas.corrugado)}</>
                : <>{rotuloFichas(fichas.fichas, fichas.corrugado)} · {fichas.grupos.length} grades de ficha diferentes (ver linhas “Ficha”)</>}
            </div>
          )}
          {photo.match === 'fallback' && (
            <div style={{ fontSize: 10, fontWeight: 700 }}>
              A cor {op.color} não tem foto específica no cadastro — exibindo a foto da referência {op.ref}.
            </div>
          )}
          {photo.match === 'missing' && (
            <div style={{ fontSize: 10, fontWeight: 700 }}>
              Sem foto da sandália para {op.ref} {op.color}. O operador precisa da imagem na ficha técnica.
            </div>
          )}
        </div>
      </div>

      <div style={{ fontSize: 10, margin: '2.5mm 0 1.5mm', lineHeight: 1.35, display: 'flex', gap: 6, alignItems: 'center' }}>
        <span style={{ fontSize: 14 }} aria-hidden>✂</span>
        <span>
          Destaque o ticket do seu setor na linha tracejada, preencha quantidade, operador e data e bipe o QR do ticket.
          O mesmo talão segue na ida e na volta do cabedal; palmilha, solado e cabedal casam na Montagem por <b>{codigo}</b>.
        </span>
      </div>

      <div
        style={{
          flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: '1fr 1fr',
          gridTemplateRows: `repeat(${rows}, 1fr)`, borderTop: `1.5px dashed ${INK}`, borderLeft: `1.5px dashed ${INK}`,
        }}
      >
        {stages.map((s, i) => (
          <div
            key={s}
            data-ticket={codigoTicket(op.op, l.n, i + 1)}
            data-setor={s}
            style={{
              borderRight: `1.5px dashed ${INK}`, borderBottom: `1.5px dashed ${INK}`,
              padding: `${layout.ticketPadMm}mm 2.5mm`, display: 'flex', gap: '2.5mm', minHeight: 0, overflow: 'hidden',
            }}
          >
            <div style={{ flexShrink: 0, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
              <QRCodeSVG value={qrTicket(op.op, l.n, i + 1)} size={qrTicketPx} />
            </div>
            <div style={{ minWidth: 0, flex: 1, display: 'flex', flexDirection: 'column' }}>
              <div style={{ flexShrink: 0, fontWeight: 800, fontSize: layout.ticketTitlePx, background: INK, color: '#fff', padding: '2px 6px', alignSelf: 'flex-start', maxWidth: '100%', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', printColorAdjust: 'exact' } as CSSProperties}>
                {String(i + 1).padStart(2, '0')} · {s}{isSetorPreparacao(s) ? ' · Preparação' : ''}
              </div>
              <div style={{ flexShrink: 0, fontFamily: 'ui-monospace, monospace', fontWeight: 800, fontSize: layout.ticketCodePx, marginTop: rows >= 7 ? 0 : 2, whiteSpace: 'nowrap', lineHeight: 1.1 }}>{codigoTicket(op.op, l.n, i + 1)}</div>
              <div style={{ flexShrink: 0, fontSize: layout.ticketMetaPx, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {op.ref} {op.color} · <b>{l.quantity} p</b>{pedidoCliente(op) ? ` · Ped. ${pedidoCliente(op)}` : ''} · {op.pv}
              </div>
              {isCorteCabedal(s) && (
                <NavalhasTicket setor="Corte Cabedal" buckets={op.facasCabedal} grade={l.grade} />
              )}
              {isCorteDeTiras(s) && (
                <NavalhasTicket
                  setor="Corte de Tiras"
                  buckets={op.facasTiras}
                  grade={l.grade}
                  extra={op.tirasCorte?.length
                    ? op.tirasCorte.map((p) => `${p.label}${p.group_name ? ` ${p.group_name}` : ''}${p.consumption != null ? ` ${p.consumption} cm/par` : ''}`).join(' · ')
                    : 'máquina de tiras'}
                />
              )}
              <div style={{ flexShrink: 0, fontSize: 12, marginTop: 'auto', whiteSpace: 'nowrap' }}>Qtd ______ Operador ____________ Data ___/___</div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/** Folhas de uma OP (ou só de um talão). 1 talão = 1 folha A4. */
export function FichasTalaoPrint({ op, somenteTalao }: { op: TalaoOp; somenteTalao?: number }) {
  const lots = somenteTalao ? op.lots.filter((l) => l.n === somenteTalao) : op.lots;
  return (
    <>
      {lots.map((l) => <FolhaTalaoA4 key={l.id} op={op} talao={l} />)}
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
