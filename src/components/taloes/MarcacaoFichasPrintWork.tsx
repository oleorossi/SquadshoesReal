/**
 * Papel A4 retrato: uma linha por ficha, grade por tamanho, quadradinho para
 * riscar à mão. Cores fixas — a fábrica imprime laser P&B.
 */
import type { CSSProperties } from 'react';
import { paginarMarcacao, type DocMarcacao, type LinhaFicha } from '@/lib/marcacaoFichas';

const INK = '#000';
const VERMELHO = '#C00000';
const PAPEL = '#fff';

const FONTE = "'Fira Sans', 'Segoe UI', sans-serif";
const DISPLAY = "'Anton', Impact, sans-serif";

const page: CSSProperties = {
  width: '194mm',
  boxSizing: 'border-box',
  color: INK,
  background: PAPEL,
  fontFamily: FONTE,
  display: 'flex',
  flexDirection: 'column',
};

const borda = `1px solid ${INK}`;
const celula: CSSProperties = {
  border: borda,
  padding: '1px 2px',
  textAlign: 'center',
  fontSize: 13,
  lineHeight: 1.15,
  fontVariantNumeric: 'tabular-nums',
  fontWeight: 700,
};
const cabeca: CSSProperties = {
  ...celula,
  fontSize: 12,
  fontWeight: 800,
  background: INK,
  color: PAPEL,
};

function quadrado(): CSSProperties {
  return {
    width: '5.2mm',
    height: '5.2mm',
    border: `1.5px solid ${INK}`,
    margin: '0 auto',
    boxSizing: 'border-box',
  };
}

function rotuloTalao(n: number): string {
  return `T${String(n).padStart(2, '0')}`;
}

function fmt(n: number): string {
  return n.toLocaleString('pt-BR');
}

function Cabecalho({ doc, pagina, paginas, aviso }: { doc: DocMarcacao; pagina: number; paginas: number; aviso: boolean }) {
  const opCurta = doc.op.op.replace(/^OP-\d{4}-/, '');
  const taloes = [...new Set(doc.linhas.map((l) => l.talaoN))].sort((a, b) => a - b);
  const contiguo = taloes.every((n, i) => i === 0 || n === taloes[i - 1] + 1);
  const faixa = taloes.length === 1
    ? rotuloTalao(taloes[0])
    : contiguo
      ? `${rotuloTalao(taloes[0])}–${rotuloTalao(taloes[taloes.length - 1])}`
      : taloes.map(rotuloTalao).join(', ');
  return (
    <header>
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ fontFamily: DISPLAY, fontSize: 22, lineHeight: 1, letterSpacing: 0.4, textTransform: 'uppercase' }}>
          Marcação por ficha
        </div>
        <div style={{ fontFamily: DISPLAY, fontSize: 22, lineHeight: 1, color: VERMELHO, textTransform: 'uppercase' }}>
          {doc.setor}
        </div>
        <div style={{ fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap' }}>
          {pagina}/{paginas}
        </div>
      </div>
      <div style={{ marginTop: 4, fontSize: 13, lineHeight: 1.25 }}>
        <b style={{ fontFamily: DISPLAY, fontSize: 18, letterSpacing: 0.3 }}>{opCurta}</b>
        {'  '}
        <b style={{ color: VERMELHO }}>{doc.op.ref ?? '—'}</b>
        {' · '}
        <b>{(doc.op.color ?? '—').toUpperCase()}</b>
        {' · '}
        {doc.op.pv}
        {doc.op.client ? ` · ${doc.op.client}` : ''}
      </div>
      <div style={{ marginTop: 2, fontSize: 12 }}>
        <b>{fmt(doc.linhas.length)} {doc.linhas.length === 1 ? 'ficha' : 'fichas'}</b>
        {` de ${doc.corrugado} pares`}
        {' · '}
        {doc.parcial ? `talões ${faixa}` : `OP inteira · ${faixa}`}
        {' · '}
        {fmt(doc.pares)} pares
      </div>
      {doc.tiras ? (
        <div style={{ marginTop: 2, fontSize: 12 }}>
          <b>Tiras:</b> {doc.tiras}
        </div>
      ) : null}
      {aviso ? (
        <p style={{ margin: '3px 0 4px', fontSize: 11, lineHeight: 1.3 }}>
          Risque o quadradinho de cada ficha quando terminar. O lançamento da produção continua com o encarregado, na Gestão. Este papel não lança nada.
        </p>
      ) : null}
    </header>
  );
}

function Totais({ doc }: { doc: DocMarcacao }) {
  return (
    <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: 4 }} data-totais-ficha>
      <thead>
        <tr>
          <th style={{ ...cabeca, textAlign: 'left', width: '18%' }}>Tamanho</th>
          {doc.sizes.map((s) => <th key={s} style={cabeca}>{s}</th>)}
          <th style={cabeca}>Pares</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td style={{ ...celula, textAlign: 'left', fontWeight: 800 }}>Total</td>
          {doc.sizes.map((s) => <td key={s} style={celula}>{fmt(doc.totais[s] ?? 0)}</td>)}
          <td style={celula}>{fmt(doc.pares)}</td>
        </tr>
        <tr>
          <td style={{ ...celula, textAlign: 'left', fontWeight: 700 }}>Anotado</td>
          {doc.sizes.map((s) => <td key={s} style={{ ...celula, height: '7mm' }} />)}
          <td style={{ ...celula, height: '7mm' }} />
        </tr>
      </tbody>
    </table>
  );
}

function Linha({ linha, sizes }: { linha: LinhaFicha; sizes: string[] }) {
  return (
    <tr data-marcar-ficha={linha.n} data-sobra={linha.sobra ? '1' : undefined}>
      <td style={{ ...celula, width: '8mm' }}><div style={quadrado()} /></td>
      <td style={{ ...celula, fontFamily: DISPLAY, fontSize: 14, fontWeight: 400 }}>{fmt(linha.n)}</td>
      <td style={{ ...celula, fontSize: 11, fontWeight: 700 }}>
        {rotuloTalao(linha.talaoN)}
        <div style={{ fontWeight: 600, fontSize: 10 }}>{String(linha.noTalao).padStart(2, '0')}/{String(linha.noTalaoTotal).padStart(2, '0')}</div>
      </td>
      {sizes.map((s) => (
        <td key={s} style={celula}>{linha.grade[s] ? fmt(linha.grade[s]) : ''}</td>
      ))}
      <td style={celula}>{fmt(linha.pares)}</td>
    </tr>
  );
}

function Visto() {
  const campo: CSSProperties = { borderBottom: `1.5px solid ${INK}`, minWidth: '38mm', display: 'inline-block', height: '6mm' };
  return (
    <footer data-visto-marcacao style={{ marginTop: 'auto', paddingTop: 8 }}>
      <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 0.8fr 1fr', gap: 10, fontSize: 12 }}>
        <div>Operadora <span style={campo} /></div>
        <div>Data <span style={{ ...campo, minWidth: '22mm' }} /></div>
        <div>Assinatura <span style={campo} /></div>
      </div>
      <div style={{ marginTop: 8, fontSize: 12 }}>
        Visto do encarregado <span style={{ ...campo, minWidth: '70mm' }} />
      </div>
    </footer>
  );
}

export function FolhasMarcacaoFichas({ docs }: { docs: DocMarcacao[] }) {
  const folhas = docs.flatMap((doc) => paginarMarcacao(doc.linhas).map((pagina) => ({ doc, pagina })));
  const total = folhas.length;
  return (
    <>
      {folhas.map((folha, i) => (
        <section
          key={`${folha.doc.op.order_id}-${i}`}
          className="folha-impressao"
          style={page}
          data-marcacao-fichas={folha.doc.op.op}
          data-pagina={i + 1}
        >
          <Cabecalho
            doc={folha.doc}
            pagina={i + 1}
            paginas={total}
            aviso={i === 0 || folhas[i - 1]?.doc.op.order_id !== folha.doc.op.order_id}
          />
          <Totais doc={folha.doc} />
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                <th style={{ ...cabeca, width: '8mm' }} aria-label="Marcar" />
                <th style={cabeca}>Ficha</th>
                <th style={cabeca}>Talão</th>
                {folha.doc.sizes.map((s) => <th key={s} style={cabeca}>{s}</th>)}
                <th style={cabeca}>Pares</th>
              </tr>
            </thead>
            <tbody>
              {folha.pagina.linhas.map((linha) => (
                <Linha key={linha.n} linha={linha} sizes={folha.doc.sizes} />
              ))}
            </tbody>
          </table>
          {folha.pagina.visto ? <Visto /> : null}
        </section>
      ))}
    </>
  );
}
