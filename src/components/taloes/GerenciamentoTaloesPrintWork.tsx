import type { CSSProperties } from 'react';
import { DIAS_SEMANA, type RelatorioSemanalTaloes } from '@/lib/taloesRelatorio';
import { FASE_PRODUCAO_LABEL, faseProducao, type FaseProducao } from '@/lib/sectors';

const page: CSSProperties = { fontFamily: 'system-ui, sans-serif', color: '#111', padding: 12 };
const cell: CSSProperties = { border: '1px solid #111', padding: '4px 6px', textAlign: 'right' };

export function GerenciamentoTaloesPrint({ rel }: { rel: RelatorioSemanalTaloes }) {
  return (
    <section style={page}>
      <div style={{ fontSize: 11, letterSpacing: 2 }}>SQUADSHOES · RELATÓRIO SEMANAL DE TALÕES</div>
      <div style={{ fontSize: 22, fontWeight: 800 }}>Semana {rel.week_label}</div>
      <div style={{ margin: '8px 0 14px', fontSize: 13 }}>
        Lançados {rel.totais.lancados} · meta {rel.totais.meta} · talões abertos {rel.totais.taloes_abertos} · OPs atrasadas {rel.totais.atrasos}
      </div>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
        <thead>
          <tr>
            <th style={{ ...cell, textAlign: 'left' }}>Setor</th>
            {DIAS_SEMANA.map((d) => <th key={d} style={cell}>{d}</th>)}
            <th style={cell}>Total</th>
            <th style={cell}>Meta</th>
            <th style={cell}>Vs meta</th>
            <th style={cell}>Abertos</th>
            <th style={cell}>Concl.</th>
            <th style={cell}>Falta</th>
          </tr>
        </thead>
        <tbody>
          {(['preparacao', 'costura', 'montagem', 'finalizacao', 'expedicao'] as FaseProducao[]).flatMap((fase) => {
            const rows = rel.setores.filter((s) => faseProducao(s.setor) === fase);
            if (!rows.length) return [];
            return [
              <tr key={`fase-${fase}`}>
                <td colSpan={12} style={{ ...cell, textAlign: 'left', fontWeight: 800, background: '#eee' }}>
                  {FASE_PRODUCAO_LABEL[fase]}{fase === 'preparacao' ? ' · corte (palmilha, cabedal e tiras)' : ''}
                </td>
              </tr>,
              ...rows.map((s) => (
            <tr key={s.setor}>
              <td style={{ ...cell, textAlign: 'left' }}>{s.setor}</td>
              {DIAS_SEMANA.map((d) => <td key={d} style={cell}>{s.lancados[d] || ''}</td>)}
              <td style={cell}><b>{s.lancados.total}</b></td>
              <td style={cell}>{s.meta_semana}</td>
              <td style={cell}>{s.vs_meta}</td>
              <td style={cell}>{s.taloes_abertos}</td>
              <td style={cell}>{s.taloes_concluidos}</td>
              <td style={cell}>{s.pares_falta}</td>
            </tr>
              )),
            ];
          })}
        </tbody>
      </table>
      <div style={{ marginTop: 16, fontSize: 13, fontWeight: 700 }}>O que falta por OP / pedido</div>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11, marginTop: 6 }}>
        <thead>
          <tr>
            <th style={{ ...cell, textAlign: 'left' }}>OP</th>
            <th style={{ ...cell, textAlign: 'left' }}>Pedido</th>
            <th style={{ ...cell, textAlign: 'left' }}>Ped. cliente</th>
            <th style={{ ...cell, textAlign: 'left' }}>Ref / cor</th>
            <th style={{ ...cell, textAlign: 'left' }}>Setor</th>
            <th style={cell}>Falta</th>
            <th style={cell}>Prazo</th>
            <th style={cell}>Atraso</th>
          </tr>
        </thead>
        <tbody>
          {rel.falta_por_op.map((r) => (
            <tr key={`${r.op}-${r.setor}`}>
              <td style={{ ...cell, textAlign: 'left' }}>{r.op}</td>
              <td style={{ ...cell, textAlign: 'left' }}>{r.pv}</td>
              <td style={{ ...cell, textAlign: 'left' }}>{r.pedido_cliente ?? ''}</td>
              <td style={{ ...cell, textAlign: 'left' }}>{r.ref} {r.color}</td>
              <td style={{ ...cell, textAlign: 'left' }}>{r.setor}</td>
              <td style={cell}><b>{r.pares_falta}</b></td>
              <td style={cell}>{r.prazo ?? ''}</td>
              <td style={cell}>{r.atraso_dias ? `${r.atraso_dias} d` : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
