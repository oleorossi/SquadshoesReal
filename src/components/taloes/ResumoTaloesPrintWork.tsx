import { QRCodeSVG } from 'qrcode.react';
import type { CSSProperties } from 'react';
import { fotoTalao, pedidoCliente, type TalaoOp } from '@/lib/taloes';
import { urlFotoImpressao } from '@/lib/fotoImpressao';
import type { TalaoParaImprimir } from '@/lib/taloesImpressao';
import {
  RESUMO_MM, gruposResumo, paginarResumo, rotuloCurtoSetor, totalPares,
  type EstadoSetorTalao, type PedacoGrupo,
} from '@/lib/taloesResumo';
import { FOLHA_PAISAGEM_H_MM, FOLHA_PAISAGEM_W_MM } from '@/lib/taloesLayout';

/** Print: cores fixas (A4 precisa de tom garantido, não tema). Vermelho = identidade, como no talão. */
const INK = '#000';
const RED = '#C00000';
const CINZA = '#d9d9d9';
const exato = { printColorAdjust: 'exact', WebkitPrintColorAdjust: 'exact' } as CSSProperties;

const FOLHA: CSSProperties = {
  width: `${FOLHA_PAISAGEM_W_MM}mm`, height: `${FOLHA_PAISAGEM_H_MM}mm`, boxSizing: 'border-box', overflow: 'hidden',
  display: 'flex', flexDirection: 'column', color: INK, background: '#fff', fontFamily: 'Inter, Arial, sans-serif',
};
const th: CSSProperties = {
  border: `1px solid ${INK}`, padding: '0 1.5px', fontSize: 9, fontWeight: 700, lineHeight: 1.05, textAlign: 'center',
  height: `${RESUMO_MM.tabelaCabecalho}mm`, verticalAlign: 'middle',
};
const td: CSSProperties = { border: `1px solid ${INK}`, padding: 0, textAlign: 'center', verticalAlign: 'middle', height: `${RESUMO_MM.linha}mm` };

function CelulaSetor({ estado }: { estado: EstadoSetorTalao }) {
  if (estado === 'feito') {
    return (
      <td style={{ ...td, background: CINZA, ...exato }} data-estado-setor="feito">
        <span style={{ fontSize: 13, fontWeight: 800 }}>✓</span>
      </td>
    );
  }
  // Campo de visto: vazio para o encarregado rubricar. Setor atual com moldura grossa.
  return (
    <td
      style={{ ...td, ...(estado === 'agora' || estado === 'parcial' ? { boxShadow: `inset 0 0 0 2px ${INK}` } : {}) }}
      data-estado-setor={estado}
    >
      {estado === 'parcial' && <span style={{ fontSize: 8, fontWeight: 700 }}>parcial</span>}
      {estado === 'agora' && <span style={{ fontSize: 8, fontWeight: 700 }}>agora</span>}
    </td>
  );
}

function Identidade({ rotulo, valor }: { rotulo: string; valor: string | null | undefined }) {
  if (!(valor ?? '').trim()) return null;
  return (
    <span style={{ background: RED, color: '#fff', border: `2px solid ${INK}`, padding: '1px 5px', display: 'inline-flex', alignItems: 'baseline', gap: 4, ...exato }}>
      <span style={{ fontSize: 7, fontWeight: 800, letterSpacing: 0.6, textTransform: 'uppercase' }}>{rotulo}</span>
      <span style={{ fontFamily: 'ui-monospace, monospace', fontSize: 14, fontWeight: 800, lineHeight: 1.1 }}>{valor}</span>
    </span>
  );
}

/** Miniatura da referência no título da OP (cor exata, senão a foto da ref.; sem foto, quadro discreto). */
function MiniFoto({ op }: { op: TalaoOp }) {
  const foto = fotoTalao(op);
  const lado = `${RESUMO_MM.grupoTitulo - 1}mm`;
  const caixa: CSSProperties = { width: lado, height: lado, flexShrink: 0, border: `1px solid ${INK}`, background: '#fff', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' };
  if (!foto.url) return <div style={{ ...caixa, border: '1px dashed #888', fontSize: 6, color: '#666', textAlign: 'center', lineHeight: 1.1 }} data-foto-talao="missing">sem foto</div>;
  return (
    <div style={caixa} data-foto-talao={foto.match}>
      <img
        src={urlFotoImpressao(foto.url, 160) ?? foto.url}
        data-foto-original={foto.url}
        onError={(e) => {
          const img = e.currentTarget;
          if (img.dataset.foto === 'original') return;
          img.dataset.foto = 'original';
          img.src = foto.url ?? '';
        }}
        loading="eager"
        decoding="async"
        crossOrigin="anonymous"
        alt={`${op.ref ?? 'ref'} ${op.color ?? ''}`.trim()}
        style={{ width: '100%', height: '100%', objectFit: 'contain' }}
      />
    </div>
  );
}

function BlocoOp({ pedaco, primeiro }: { pedaco: PedacoGrupo; primeiro: boolean }) {
  const { grupo: g, linhas } = pedaco;
  const op = g.op;
  const ped = pedidoCliente(op);
  const larguraSize = g.sizes.length > 10 ? 6.5 : 8;
  const fixo = 40 + 13 + g.sizes.length * larguraSize;
  const larguraSetor = g.setores.length ? Math.max(9, (FOLHA_PAISAGEM_W_MM - fixo) / g.setores.length) : 0;
  return (
    <div style={{ marginTop: primeiro ? 0 : `${RESUMO_MM.espacoGrupo}mm`, flexShrink: 0 }} data-resumo-op={op.op}>
      <div style={{ height: `${RESUMO_MM.grupoTitulo}mm`, display: 'flex', alignItems: 'center', gap: '1.6mm', flexWrap: 'nowrap', overflow: 'hidden' }}>
        <MiniFoto op={op} />
        <Identidade rotulo="OP" valor={op.op.replace(/^OP-\d{4}-/, '')} />
        <Identidade rotulo="Pedido" valor={op.pv} />
        {ped && <Identidade rotulo="Ped. cliente" valor={ped} />}
        <Identidade rotulo="Ref" valor={op.ref} />
        <Identidade rotulo="Cor" valor={op.color} />
        <span style={{ fontSize: 10, lineHeight: 1.2, minWidth: 0, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>
          <b>{op.client ?? ''}</b>
          {` · OP com ${op.quantity} pares em ${op.lots.length} talões`}
          {op.deadline ? ` · prazo ${new Date(`${op.deadline}T12:00:00`).toLocaleDateString('pt-BR')}` : ''}
          {!pedaco.inicio ? ' · continuação' : ''}
        </span>
      </div>
      <table style={{ borderCollapse: 'collapse', tableLayout: 'fixed', width: '100%' }}>
        <colgroup>
          <col style={{ width: '40mm' }} />
          {g.sizes.map((s) => <col key={s} style={{ width: `${larguraSize}mm` }} />)}
          <col style={{ width: '13mm' }} />
          {g.setores.map((s) => <col key={s} style={{ width: `${larguraSetor}mm` }} />)}
        </colgroup>
        <thead>
          <tr>
            <th style={{ ...th, textAlign: 'left', paddingLeft: 3 }}>Talão · bipe para lançar</th>
            {g.sizes.map((s) => <th key={s} style={{ ...th, fontSize: 10 }}>{s}</th>)}
            <th style={th}>Pares</th>
            {g.setores.map((s) => <th key={s} style={{ ...th, fontSize: 8 }}>{rotuloCurtoSetor(s)}</th>)}
          </tr>
        </thead>
        <tbody>
          {linhas.map((l) => (
            <tr key={l.codigo} data-resumo-talao={l.codigo}>
              <td style={{ ...td, textAlign: 'left', padding: '0 2px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '2mm' }}>
                  <QRCodeSVG value={l.qr} size={256} style={{ width: '9.5mm', height: '9.5mm', flexShrink: 0, display: 'block' }} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontFamily: 'ui-monospace, monospace', fontSize: 13, fontWeight: 800, lineHeight: 1.05 }}>{l.codigo}</div>
                    <div style={{ fontSize: 8.5, lineHeight: 1.2 }}>talão {l.talao.n} de {op.lots.length}</div>
                  </div>
                </div>
              </td>
              {g.sizes.map((s) => (
                <td key={s} style={{ ...td, fontSize: 12, fontWeight: 700 }}>{l.talao.grade?.[s] || ''}</td>
              ))}
              <td style={{ ...td, fontSize: 14, fontWeight: 800 }}>{l.pares}</td>
              {l.estados.map((e, i) => <CelulaSetor key={g.setores[i]} estado={e} />)}
            </tr>
          ))}
          {pedaco.fim && (
            <tr style={{ height: `${RESUMO_MM.totalGrupo}mm` }}>
              <td style={{ ...td, height: `${RESUMO_MM.totalGrupo}mm`, textAlign: 'left', paddingLeft: 3, fontSize: 9, fontWeight: 800 }}>
                Total {g.linhas.length} {g.linhas.length === 1 ? 'talão' : 'talões'}
              </td>
              {g.sizes.map((s) => (
                <td key={s} style={{ ...td, height: `${RESUMO_MM.totalGrupo}mm`, fontSize: 10, fontWeight: 800 }}>{g.total[s] || ''}</td>
              ))}
              <td style={{ ...td, height: `${RESUMO_MM.totalGrupo}mm`, fontSize: 11, fontWeight: 800 }}>
                {g.linhas.reduce((a, l) => a + l.pares, 0)}
              </td>
              <td colSpan={Math.max(g.setores.length, 1)} style={{ ...td, height: `${RESUMO_MM.totalGrupo}mm`, fontSize: 8.5, textAlign: 'left', paddingLeft: 3 }}>
                Visto: rubrica do encarregado do setor quando o talão sair dele.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Resumo do lote (A4 paisagem): vários talões por folha, agrupados por OP, com a grade
 * por numeração, os pares, o QR para lançar e uma coluna de visto por setor do roteiro.
 * Setor já feito sai cinza com ✓; o setor em que o talão está sai com moldura grossa.
 * Só lê: nada é gravado ao imprimir.
 */
export function ResumoTaloesPrint({ itens, impressoEm = new Date() }: { itens: TalaoParaImprimir[]; impressoEm?: Date }) {
  const paginas = paginarResumo(gruposResumo(itens));
  const nOps = new Set(itens.map((i) => i.op.order_id)).size;
  const pares = totalPares(itens).toLocaleString('pt-BR');
  const quando = impressoEm.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  return (
    <>
      {paginas.map((pedacos, p) => (
        <section key={p} className="folha-talao folha-paisagem" style={FOLHA} data-resumo-folha={`${p + 1}/${paginas.length}`}>
          <header style={{ height: `${RESUMO_MM.cabecalho}mm`, flexShrink: 0, display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '4mm', borderBottom: `2px solid ${INK}`, marginBottom: '1.5mm', boxSizing: 'border-box' }}>
            <div>
              <div style={{ fontSize: 22, fontWeight: 800, lineHeight: 1.05 }}>Resumo do lote de talões</div>
              <div style={{ fontSize: 11, marginTop: 2 }}>
                <b>{itens.length} {itens.length === 1 ? 'talão' : 'talões'}</b> de {nOps} {nOps === 1 ? 'OP' : 'OPs'}, <b>{pares} pares</b>. Impresso em {quando}.
              </div>
            </div>
            <div style={{ display: 'flex', gap: '3mm', fontSize: 9, alignItems: 'center', paddingTop: 2 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                <span style={{ width: 12, height: 12, background: CINZA, border: `1px solid ${INK}`, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 9, fontWeight: 800, ...exato }}>✓</span>
                setor feito
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                <span style={{ width: 12, height: 12, border: `2.5px solid ${INK}`, boxSizing: 'border-box', display: 'inline-block' }} />
                onde o talão está
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                <span style={{ width: 12, height: 12, border: `1px solid ${INK}`, display: 'inline-block' }} />
                visto
              </span>
            </div>
          </header>
          <div style={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
            {pedacos.map((pd, i) => <BlocoOp key={`${pd.grupo.op.order_id}-${i}`} pedaco={pd} primeiro={i === 0} />)}
          </div>
          <footer style={{ height: `${RESUMO_MM.rodape}mm`, flexShrink: 0, display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', fontSize: 9 }}>
            <span>Squadshoes · bipe o QR do talão na Gestão para lançar. Os tickets de cada setor ficam na folha do talão.</span>
            <b>Folha {p + 1} de {paginas.length}</b>
          </footer>
        </section>
      ))}
    </>
  );
}
