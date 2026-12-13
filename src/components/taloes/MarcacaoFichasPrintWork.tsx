/**
 * Papel A4 retrato. Um documento junta as OPs (como a ficha de operador
 * antiga). Dentro, um bloco por talão: cabeçalho e as fichas, com quadradinho.
 * Cores fixas — a fábrica imprime laser P&B.
 */
import type { CSSProperties } from 'react';
import { paginarBlocos, type BlocoTalao, type DocMarcacao, type LinhaFicha } from '@/lib/marcacaoFichas';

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

function fmt(n: number): string {
  return n.toLocaleString('pt-BR');
}

function opCurta(op: string): string {
  return op.replace(/^OP-\d{4}-/, '');
}

function rotuloTalao(n: number): string {
  return `T${String(n).padStart(2, '0')}`;
}

function Cabecalho({ doc, pagina, paginas, aviso }: { doc: DocMarcacao; pagina: number; paginas: number; aviso: boolean }) {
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
      <div style={{ marginTop: 3, fontSize: 12 }}>
        <b>{fmt(doc.fichas)} {doc.fichas === 1 ? 'ficha' : 'fichas'}</b>
        {' · '}
        {fmt(doc.ops)} {doc.ops === 1 ? 'OP' : 'OPs'}
        {' · '}
        {doc.refs.join(' · ') || '—'}
        {' · '}
        {fmt(doc.pares)} pares
        {' · '}
        {fmt(doc.blocos.length)} {doc.blocos.length === 1 ? 'talão' : 'talões'}
      </div>
      {aviso ? (
        <p style={{ margin: '3px 0 4px', fontSize: 11, lineHeight: 1.3 }}>
          Várias referências e cores no mesmo papel. Cada talão é um bloco. Risque o quadradinho da ficha. O lançamento continua com o encarregado. Este papel não lança nada.
        </p>
      ) : null}
    </header>
  );
}

function Totais({ doc }: { doc: DocMarcacao }) {
  return (
    <table style={{ width: '100%', borderCollapse: 'collapse', margin: '4px 0' }} data-totais-ficha>
      <thead>
        <tr>
          <th style={{ ...cabeca, textAlign: 'left', width: '22%' }}>Documento</th>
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
    <tr data-marcar-ficha={`${linha.talaoN}-${linha.noTalao}`}>
      <td style={{ ...celula, width: '8mm' }}><div style={quadrado()} /></td>
      <td style={{ ...celula, fontFamily: DISPLAY, fontSize: 14, fontWeight: 400 }}>{fmt(linha.noTalao)}</td>
      {sizes.map((s) => (
        <td key={s} style={celula}>{linha.grade[s] ? fmt(linha.grade[s]) : ''}</td>
      ))}
      <td style={celula}>{fmt(linha.pares)}</td>
    </tr>
  );
}

function Bloco({ bloco, sizes, abreRef }: { bloco: BlocoTalao; sizes: string[]; abreRef: boolean }) {
  const ref = (bloco.op.ref ?? '—').trim() || '—';
  return (
    <section data-bloco-talao={`${bloco.op.op}-T${bloco.talaoN}`} style={{ marginTop: abreRef ? 8 : 5 }}>
      {abreRef ? (
        <div style={{ fontFamily: DISPLAY, fontSize: 16, letterSpacing: 0.3, color: VERMELHO, textTransform: 'uppercase' }}>
          {ref}
        </div>
      ) : null}
      <div style={{ marginTop: 2, marginBottom: 2, fontSize: 12, fontWeight: 700 }}>
        OP {opCurta(bloco.op.op)}
        {' · '}
        {ref}
        {' · '}
        {(bloco.op.color ?? '—').toUpperCase()}
        {' · '}
        Talão {rotuloTalao(bloco.talaoN)}
        {bloco.continuacao ? ' · continua' : ''}
        {' · '}
        {fmt(bloco.linhas.length)} {bloco.linhas.length === 1 ? 'ficha' : 'fichas'}
        {bloco.op.pv ? ` · ${bloco.op.pv}` : ''}
      </div>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr>
            <th style={{ ...cabeca, width: '8mm' }} aria-label="Marcar" />
            <th style={cabeca}>Ficha</th>
            {sizes.map((s) => <th key={s} style={cabeca}>{s}</th>)}
            <th style={cabeca}>Pares</th>
          </tr>
        </thead>
        <tbody>
          {bloco.linhas.map((linha) => (
            <Linha key={`${bloco.talaoN}-${linha.noTalao}-${linha.n}`} linha={linha} sizes={sizes} />
          ))}
        </tbody>
      </table>
    </section>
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

export function FolhasMarcacaoFichas({ doc }: { doc: DocMarcacao }) {
  const folhas = paginarBlocos(doc.blocos);
  const total = folhas.length;
  return (
    <>
      {folhas.map((folha, i) => (
        <section
          key={`folha-${i}`}
          className="folha-impressao"
          style={page}
          data-marcacao-fichas="documento"
          data-pagina={i + 1}
        >
          <Cabecalho doc={doc} pagina={i + 1} paginas={total} aviso={i === 0} />
          {i === 0 ? <Totais doc={doc} /> : null}
          {folha.blocos.map((bloco, j) => {
            const anterior = j > 0 ? folha.blocos[j - 1] : folhas[i - 1]?.blocos.at(-1);
            const mesmaRef = !!anterior && (anterior.op.ref ?? '') === (bloco.op.ref ?? '');
            return (
              <Bloco
                key={`${bloco.op.order_id}-${bloco.talaoN}-${j}`}
                bloco={bloco}
                sizes={doc.sizes}
                abreRef={!mesmaRef}
              />
            );
          })}
          {folha.visto ? <Visto /> : null}
        </section>
      ))}
    </>
  );
}
