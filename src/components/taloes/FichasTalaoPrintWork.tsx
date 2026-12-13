import { QRCodeSVG } from 'qrcode.react';
import type { CSSProperties } from 'react';
import { urlFotoImpressao } from '@/lib/fotoImpressao';
import {
  canonicalStage, codigoTalao, codigoTicket, fotoTalao, gradeTotal, nomeSetorCanonico, pedidoCliente, qrTalao, qrTicket, sortSizes,
  type Grade, type Talao, type TalaoOp,
} from '@/lib/taloes';
import { itensDestaque } from '@/components/taloes/itensDestaque';
import { DestaqueCodigosPrint } from '@/components/taloes/DestaqueCodigosPrintWork';
import { formatPartConsumption, isCorteDeTiras, type CorteTirasPart } from '@/lib/corteTiras';
import { isSetorPreparacao } from '@/lib/sectors';
import {
  CABECALHO_PAISAGEM_MM, FOLHA_PAISAGEM_H_MM, FOLHA_PAISAGEM_W_MM, LINHA_TICKET_PAISAGEM_MM, QR_TICKET_GRANDE_MM, QR_TICKET_MM,
  paginarTicketsPaisagem, type PaginaTickets,
} from '@/lib/taloesLayout';
import { resumoFichasDoTalao, rotuloFichas, textoGradeFicha } from '@/lib/talaoCorrugados';

/** Print: cores fixas em estilo inline (A4 precisa de tom garantido, não tema). */
const INK = '#000';
const page: CSSProperties = { width: '194mm', boxSizing: 'border-box', color: INK, background: '#fff', fontFamily: 'Inter, Arial, sans-serif' };
const cell: CSSProperties = { border: `1px solid ${INK}`, padding: '4px 6px', textAlign: 'center' };
/** Célula compacta da grade do cabeçalho paisagem. */
const cellP: CSSProperties = { border: `1px solid ${INK}`, padding: '1.5px 3px', textAlign: 'center' };
/**
 * P&B do laser: a ficha é a linha clara e o total do talão é a faixa preta.
 * Azul e vermelho impressos viram o mesmo cinza.
 */
export const AZUL_FICHA = '#fff';
export const VERMELHO_TOTAL = '#000';
const LINHA_FICHA = { background: '#fff', color: INK, fontWeight: 800 } as CSSProperties;
const LINHA_TOTAL = { background: INK, color: '#fff', fontWeight: 800, printColorAdjust: 'exact', WebkitPrintColorAdjust: 'exact' } as CSSProperties;

export function FotoSandalia({ op, widthMm = 46, heightMm = 56 }: { op: TalaoOp; widthMm?: number; heightMm?: number }) {
  const photo = fotoTalao(op);
  const box: CSSProperties = {
    width: `${widthMm}mm`, height: `${heightMm}mm`, flexShrink: 0, border: `2px solid ${INK}`,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    position: 'relative', background: '#fff', overflow: 'hidden',
  };
  if (photo.match === 'missing' || !photo.url) {
    // Sem foto cadastrada: quadro discreto (o aviso para cadastrar fica no cabeçalho da ficha).
    return (
      <div style={{ ...box, border: `1px dashed #888` }} data-foto-talao="missing">
        <div style={{ textAlign: 'center', padding: 4, color: '#666' }}>
          <div style={{ fontWeight: 700, fontSize: 9, letterSpacing: 0.4 }}>sem foto</div>
          <div style={{ fontSize: 7, marginTop: 2, lineHeight: 1.2 }}>{[op.ref, op.color].filter(Boolean).join(' · ')}</div>
        </div>
      </div>
    );
  }
  return (
    <div style={box} data-foto-talao={photo.match}>
      <img
        src={urlFotoImpressao(photo.url) ?? photo.url}
        data-foto-original={photo.url}
        onError={(e) => {
          // Versão reduzida indisponível: volta para a foto original (uma única tentativa).
          const img = e.currentTarget;
          if (img.dataset.foto === 'original') return;
          img.dataset.foto = 'original';
          img.src = photo.url ?? '';
        }}
        loading="eager"
        decoding="async"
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
 * Uma folha A4 PAISAGEM por talão (281 × 194 mm úteis, margem de 7 mm no @page).
 * Altura fixa + overflow escondido: o talão nunca vaza para uma 2ª página.
 * A quebra de página fica na classe `.folha-talao` (CSS da tela de impressão).
 */
export const FOLHA_A4: CSSProperties = {
  width: `${FOLHA_PAISAGEM_W_MM}mm`, height: `${FOLHA_PAISAGEM_H_MM}mm`, boxSizing: 'border-box', overflow: 'hidden',
  display: 'flex', flexDirection: 'column', color: INK, background: '#fff',
  fontFamily: 'Inter, Arial, sans-serif',
};

/**
 * Quantidade no ticket de setor (só Palmilha e Cabedal):
 *  - Palmilha (Fibra, Forração, Acabamento Palmilha): grade do talão por numeração
 *    (linha azul = 1 ficha, linha vermelha = talão).
 *  - Cabedal (Corte Cabedal, Corte de Tiras, Costura Cabedal, Aviamento, Silk):
 *    pares por faixa P/M/G das navalhas da ficha técnica (as mesmas do lançamento
 *    por faca). Uma faixa só (ou sem cadastro) → só o total para conferência.
 * Os demais setores (Colagem, Montagem, Solagem, Acabamento, Expedição) não mudam.
 */
export type TipoTicketQtd = 'palmilha' | 'cabedal' | null;

const SETORES_CABEDAL_TICKET = new Set(
  ['Corte Cabedal', 'Corte de Tiras', 'Costura Cabedal', 'Aviamento', 'Silk'].map((x) => canonicalStage(x)),
);

export function tipoTicketQtd(setor: string): TipoTicketQtd {
  const nome = nomeSetorCanonico(setor);
  const canon = canonicalStage(nome);
  if (nome.startsWith('Palmilha') || canon === canonicalStage('Acabamento Palmilha') || canon.includes('palmilha')) return 'palmilha';
  if (SETORES_CABEDAL_TICKET.has(canon)) return 'cabedal';
  return null;
}

export interface FaixaTicket { label: string; sizes: string[]; pares: number }

/** Pares do talão por faixa P/M/G (Corte de Tiras usa as navalhas próprias; os outros, as do Cabedal). */
export function faixasDoTicket(op: TalaoOp, setor: string, grade: Grade): FaixaTicket[] {
  const buckets = canonicalStage(nomeSetorCanonico(setor)) === canonicalStage('Corte de Tiras') ? op.facasTiras : op.facasCabedal;
  const out: FaixaTicket[] = [];
  for (const b of buckets ?? []) {
    const sizes = sortSizes(b.sizes.filter((k) => (grade[k] ?? 0) > 0));
    const pares = sizes.reduce((sum, k) => sum + (grade[k] ?? 0), 0);
    if (pares > 0) out.push({ label: b.label, sizes, pares });
  }
  return out;
}

const TQ_AZUL = { background: '#fff', color: INK, fontWeight: 800 } as CSSProperties;
const TQ_VERM = { background: INK, color: '#fff', fontWeight: 800, printColorAdjust: 'exact', WebkitPrintColorAdjust: 'exact' } as CSSProperties;
const tqCell: CSSProperties = { border: `1px solid ${INK}`, padding: '1px 2px', textAlign: 'center', fontSize: 11, lineHeight: 1.15 };

function QtdPalmilha({ grade, fichaGrade, fichaQtd }: { grade: Grade; fichaGrade: Grade | null; fichaQtd: number }) {
  const sizes = sortSizes(Object.keys(grade));
  return (
    <table style={{ borderCollapse: 'collapse', width: '100%', marginTop: 2, tableLayout: 'fixed' }} data-qtd-ticket="palmilha">
      <tbody>
        <tr>{sizes.map((k) => <td key={k} style={{ ...tqCell, fontWeight: 700 }}>{k}</td>)}<td style={{ ...tqCell, fontWeight: 800, width: '13%' }}>TOT</td></tr>
        {fichaGrade && (
          <tr>{sizes.map((k) => <td key={k} style={{ ...tqCell, ...TQ_AZUL }}>{fichaGrade[k] ?? 0}</td>)}<td style={{ ...tqCell, ...TQ_AZUL, fontSize: 9 }}>×{fichaQtd}</td></tr>
        )}
        <tr>{sizes.map((k) => <td key={k} style={{ ...tqCell, ...TQ_VERM, fontSize: 12 }}>{grade[k]}</td>)}<td style={{ ...tqCell, ...TQ_VERM, fontSize: 12 }}>{gradeTotal(grade)}</td></tr>
      </tbody>
    </table>
  );
}

function QtdCabedal({ setor, faixas, total }: { setor: string; faixas: FaixaTicket[]; total: number }) {
  if (faixas.length <= 1) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 3 }} data-qtd-ticket="cabedal-total" data-navalha={setor} data-navalha-vazia={faixas.length === 0 ? '1' : undefined}>
        <span style={{ ...TQ_VERM, padding: '2px 8px', fontSize: 15, whiteSpace: 'nowrap', flexShrink: 0 }}>{total} pares</span>
        <span style={{ fontSize: 10, lineHeight: 1.15 }}>
          total do talão · conferência
          {faixas.length === 0 && <><br />sem faixa cadastrada · número a número</>}
        </span>
      </div>
    );
  }
  return (
    <table style={{ borderCollapse: 'collapse', width: '100%', marginTop: 2, tableLayout: 'fixed' }} data-qtd-ticket="cabedal-faixas" data-navalha={setor}>
      <tbody>
        <tr>
          {faixas.map((f) => (
            <td key={f.label} style={{ ...tqCell, fontWeight: 800 }}>
              {f.label} <span style={{ fontWeight: 400, fontSize: 9 }}>({f.sizes.length > 1 ? `${f.sizes[0]}–${f.sizes[f.sizes.length - 1]}` : f.sizes[0]})</span>
            </td>
          ))}
          <td style={{ ...tqCell, fontWeight: 800 }}>TOTAL</td>
        </tr>
        <tr>
          {faixas.map((f) => <td key={f.label} style={{ ...tqCell, ...TQ_VERM, fontSize: 14 }}>{f.pares}</td>)}
          <td style={{ ...tqCell, ...TQ_VERM, fontSize: 14 }}>{total}</td>
        </tr>
      </tbody>
    </table>
  );
}

/** Ticket (cartão destacável) de um setor, no tamanho de uma célula da grade 4 × 3. */
function TicketSetor({ op, l, setor: s, idx: i }: { op: TalaoOp; l: Talao; setor: string; idx: number }) {
  const tipo = tipoTicketQtd(s);
  const fichas = resumoFichasDoTalao(op, l);
  const fichaUnica = fichas.grupos.length === 1 ? fichas.grupos[0] : null;
  const qrMm = tipo ? QR_TICKET_MM : QR_TICKET_GRANDE_MM;
  return (
    <div
      data-ticket={codigoTicket(op.op, l.n, i + 1)}
      data-setor={s}
      data-qtd={tipo ?? undefined}
      style={{
        borderRight: `1.5px dashed ${INK}`, borderBottom: `1.5px dashed ${INK}`,
        padding: '1.4mm 2mm 1.2mm', display: 'flex', flexDirection: 'column', gap: '0.8mm', minWidth: 0, minHeight: 0, overflow: 'hidden',
      }}
    >
      <div style={{ flexShrink: 0, fontWeight: 800, fontSize: 12, lineHeight: 1.15, background: INK, color: '#fff', padding: '1px 4px', maxWidth: '100%', printColorAdjust: 'exact', WebkitPrintColorAdjust: 'exact' } as CSSProperties}>
        {String(i + 1).padStart(2, '0')} · {s}{isSetorPreparacao(s) ? ' · Preparação' : ''}
      </div>
      <div style={{ display: 'flex', gap: '1.5mm', minWidth: 0, flexShrink: 0 }}>
        <div style={{ flexShrink: 0, width: `${qrMm}mm`, height: `${qrMm}mm` }}>
          <QRCodeSVG value={qrTicket(op.op, l.n, i + 1)} size={256} style={{ width: '100%', height: '100%', display: 'block' }} />
        </div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontFamily: "'Anton', Impact, sans-serif", fontSize: 14, lineHeight: 1, whiteSpace: 'nowrap', overflow: 'hidden' }}>{codigoTicket(op.op, l.n, i + 1)}</div>
          <div style={{ fontSize: 9.5, lineHeight: 1.15, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' } as CSSProperties}>
            {op.ref} {op.color} · <b>{l.quantity} p</b>{pedidoCliente(op) ? ` · Ped. ${pedidoCliente(op)}` : ''} · {op.pv}
          </div>
          {tipo && (
            <div style={{ fontSize: 10.5, lineHeight: 1.25, marginTop: 1 }}>
              <div>Qtd _______ Data ___/___</div>
              <div>Operador _______________</div>
            </div>
          )}
        </div>
      </div>
      {!tipo && (
        <div style={{ fontSize: 12, lineHeight: 1 }}>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 4 }}>
            <span>Qtd</span>
            <span style={{ flex: 1, borderBottom: `1.5px solid ${INK}`, height: 16 }} />
            <span>Data</span>
            <span style={{ width: '22mm', borderBottom: `1.5px solid ${INK}`, height: 16 }} />
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 4, marginTop: 3 }}>
            <span>Operador</span>
            <span style={{ flex: 1, borderBottom: `1.5px solid ${INK}`, height: 16 }} />
          </div>
        </div>
      )}
      {tipo === 'palmilha' && <QtdPalmilha grade={l.grade} fichaGrade={fichaUnica?.grade ?? null} fichaQtd={fichaUnica?.qtd ?? 0} />}
      {tipo === 'cabedal' && <QtdCabedal setor={nomeSetorCanonico(s)} faixas={faixasDoTicket(op, s, l.grade)} total={l.quantity} />}
      {isCorteDeTiras(s) && op.tirasCorte?.length ? (
        <div style={{ fontSize: 8.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          <b>Tiras:</b> {op.tirasCorte.map((p) => `${p.label}${p.group_name ? ` ${p.group_name}` : ''}${p.consumption != null ? ` ${p.consumption} cm/par` : ''}`).join(' · ')}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Ficha do talão em A4 PAISAGEM (281 × 194 mm úteis): cabeçalho baixo com foto,
 * grade e QR do talão e, embaixo, os tickets de todos os setores em 4 colunas × 3
 * linhas. O roteiro inteiro cabe numa folha; só roteiros acima de 15 setores
 * seguem em folha de continuação (ver `paginarTicketsPaisagem`).
 */
export function FolhaTalaoA4({ op, talao: l }: { op: TalaoOp; talao: Talao }) {
  const stages = op.stages.length ? op.stages.slice().sort((a, b) => a.order - b.order).map((s) => s.name) : [];
  const photo = fotoTalao(op);
  const sizes = sortSizes(Object.keys(l.grade));
  const codigo = codigoTalao(op.op, l.n);
  const fichas = resumoFichasDoTalao(op, l);
  const paginas = paginarTicketsPaisagem(stages.length);
  const gradeTickets = (pag: PaginaTickets) => (
    <div
      style={{
        display: 'grid', gridTemplateColumns: `repeat(${pag.cols}, 1fr)`,
        gridAutoRows: `${LINHA_TICKET_PAISAGEM_MM}mm`,
        borderTop: `1.5px dashed ${INK}`, borderLeft: `1.5px dashed ${INK}`, alignContent: 'start',
        width: 'fit-content', minWidth: '100%',
      }}
      data-grade-tickets={pag.cols}
    >
      {pag.idx.map((i) => <TicketSetor key={stages[i] + i} op={op} l={l} setor={stages[i]} idx={i} />)}
    </div>
  );
  return (
    <>
    <section className="folha-talao folha-paisagem" style={FOLHA_A4} data-ficha-talao={codigo} data-tickets={stages.length} data-folha={`1/${paginas.length}`}>
      <div style={{ height: `${CABECALHO_PAISAGEM_MM}mm`, flexShrink: 0, display: 'flex', flexDirection: 'column', gap: '1.6mm', paddingBottom: '1.5mm' }}>
        <div style={{ fontSize: 10, fontWeight: 700, flexShrink: 0 }}>
          Ficha do talão
          {paginas.length > 1 && ` · folha 1 de ${paginas.length}`}
        </div>
        <div style={{ flexShrink: 0 }}>
          <DestaqueCodigosPrint size="md" items={itensDestaque(op, codigo)} />
        </div>
        <div style={{ display: 'flex', gap: '3mm', border: `2px solid ${INK}`, padding: '1.8mm 2.5mm', flex: 1, minHeight: 0, overflow: 'hidden' }}>
          <FotoSandalia op={op} widthMm={36} heightMm={36} />
          <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: '1mm', flexShrink: 0, minWidth: '62mm' }}>
            <div style={{ display: 'flex', alignItems: 'flex-end', gap: '3mm' }}>
              <div>
                <div style={{ fontSize: 9, letterSpacing: 0.8, fontWeight: 700 }}>PARES DESTE TALÃO</div>
                <div style={{ fontSize: 40, fontWeight: 800, lineHeight: 0.9, fontFamily: "'Anton', Impact, sans-serif" }}>{l.quantity}</div>
              </div>
              <div style={{ fontSize: 11, lineHeight: 1.3 }}>
                <div>Talão <b>{l.n} de {op.lots.length}</b></div>
                <div><b data-fichas-talao={fichas.fichas}>{rotuloFichas(fichas.fichas, fichas.corrugado)}</b></div>
              </div>
            </div>
            <div style={{ fontSize: 11, lineHeight: 1.3 }}>
              <div>OP com {op.quantity} pares</div>
              {op.client && <div style={{ fontWeight: 700 }}>{op.client}</div>}
              <div>Semana fat. {op.billing_week ?? '—'} · prazo {op.deadline ? new Date(op.deadline + 'T12:00').toLocaleDateString('pt-BR') : '—'}</div>
            </div>
          </div>
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: '1mm' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 15, fontFamily: "'Anton', Impact, sans-serif" }}>
              <thead>
                <tr>
                  <th style={{ ...cellP, background: INK, color: '#fff', printColorAdjust: 'exact' } as CSSProperties}>Nº</th>
                  {sizes.map((s) => <th key={s} style={{ ...cellP, background: INK, color: '#fff', printColorAdjust: 'exact' } as CSSProperties}>{s}</th>)}
                  <th style={{ ...cellP, background: INK, color: '#fff', printColorAdjust: 'exact' } as CSSProperties}>TOTAL</th>
                </tr>
              </thead>
              <tbody>
                {fichas.grupos.map((g, i) => (
                  <tr key={i} data-grade-ficha={textoGradeFicha(g.grade, sizes)} data-linha="ficha">
                    <td style={{ ...cellP, ...LINHA_FICHA, fontSize: 10, lineHeight: 1.1, whiteSpace: 'nowrap' }}>Ficha ×{g.qtd}</td>
                    {sizes.map((s) => <td key={s} style={{ ...cellP, ...LINHA_FICHA }}>{g.grade[s] ?? 0}</td>)}
                    <td style={{ ...cellP, ...LINHA_FICHA }}>{g.pares}</td>
                  </tr>
                ))}
                <tr data-linha="total">
                  <td style={{ ...cellP, ...LINHA_TOTAL, fontSize: 11 }}>Pares</td>
                  {sizes.map((s) => <td key={s} style={{ ...cellP, ...LINHA_TOTAL }}><b>{l.grade[s]}</b></td>)}
                  <td style={{ ...cellP, ...LINHA_TOTAL }}><b>{l.quantity}</b></td>
                </tr>
              </tbody>
            </table>
            {fichas.grupos.length > 0 && (
              <div style={{ fontSize: 10, fontWeight: 700, lineHeight: 1.25 }}>
                Linha clara = 1 ficha. Faixa preta = total do talão.
                {fichas.grupos.length === 1
                  ? <> Grade da ficha: {textoGradeFicha(fichas.grupos[0].grade, sizes)} = {fichas.grupos[0].pares} pares · {rotuloFichas(fichas.fichas, fichas.corrugado)}</>
                  : <> {rotuloFichas(fichas.fichas, fichas.corrugado)} · {fichas.grupos.length} grades de ficha diferentes (ver linhas “Ficha”)</>}
              </div>
            )}
            {photo.match === 'fallback' && (
              <div style={{ fontSize: 9, fontWeight: 700 }}>A cor {op.color} não tem foto específica no cadastro — exibindo a foto da referência {op.ref}.</div>
            )}
            {photo.match === 'missing' && (
              <div style={{ fontSize: 9, fontWeight: 700 }}>Sem foto da sandália para {op.ref} {op.color}. O operador precisa da imagem na ficha técnica.</div>
            )}
          </div>
          <div style={{ textAlign: 'center', flexShrink: 0, alignSelf: 'center' }}>
            <QRCodeSVG value={qrTalao(op.op, l.n)} size={256} style={{ width: '28mm', height: '28mm', display: 'block' }} />
            <div style={{ fontFamily: 'ui-monospace, monospace', fontSize: 9, fontWeight: 700, marginTop: 1, whiteSpace: 'nowrap' }}>{codigo}</div>
          </div>
        </div>
        <div style={{ fontSize: 9, lineHeight: 1.25, display: 'flex', gap: 5, alignItems: 'center', flexShrink: 0 }}>
          <span style={{ fontSize: 12 }} aria-hidden>✂</span>
          <span>
            Destaque o ticket do seu setor na linha tracejada, preencha quantidade, operador e data e bipe o QR do ticket.
            Palmilha, solado e cabedal casam na Montagem por <b>{codigo}</b>.
          </span>
        </div>
      </div>
      {gradeTickets(paginas[0])}
    </section>
    {paginas.slice(1).map((pag, p) => (
      <section key={p} className="folha-talao folha-paisagem" style={FOLHA_A4} data-ficha-talao={codigo} data-folha={`${p + 2}/${paginas.length}`}>
        <div style={{ height: '12mm', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: `2px solid ${INK}`, marginBottom: '2mm' }}>
          <span style={{ fontFamily: 'ui-monospace, monospace', fontWeight: 900, fontSize: 26 }}>{codigo}</span>
          <span style={{ fontSize: 13 }}>{op.ref} {op.color} · {l.quantity} pares · {op.op} · {op.pv}</span>
          <span style={{ fontSize: 13, fontWeight: 700 }}>tickets · folha {p + 2} de {paginas.length}</span>
        </div>
        {gradeTickets(pag)}
      </section>
    ))}
    </>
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
