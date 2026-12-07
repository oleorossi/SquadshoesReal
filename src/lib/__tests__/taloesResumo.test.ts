import { describe, expect, it } from 'vitest';
import type { TalaoOp } from '@/lib/taloes';
import { cssImpressaoTaloes, resolverSelecao, urlImpressao } from '@/lib/taloesImpressao';
import {
  RESUMO_MM, folhasPorFormato, gruposResumo, lerFormato, lerOrdem, ordenarItens, paginarResumo, rotuloCurtoSetor,
} from '@/lib/taloesResumo';

const STAGES = ['Palmilha · Fibra', 'Corte Cabedal', 'Montagem', 'Expedição'].map((name, i) => ({ name, order: i + 1, total: 0, processed: 0 }));
const op = (num: string, ref: string, color: string, nLots: number, done: (n: number) => Record<string, Record<string, number>> = () => ({})): TalaoOp => ({
  order_id: num, op: `OP-2026-${num}`, pv: 'PV-00268', pedido_cliente: '308275', client: 'LNG 10', ref, color,
  quantity: nLots * 120, grade: { '35': nLots * 60, '36': nLots * 60 }, status: 'em_producao', billing_week: null, deadline: '2026-12-07',
  motor_position: null, wait_reason: null, stages: STAGES as never,
  lots: Array.from({ length: nLots }, (_, i) => ({
    id: `${num}-${i + 1}`, n: i + 1, quantity: 120, grade: { '35': 60, '36': 60 }, status: 'open', sector: null, done: done(i + 1),
  })),
});

describe('resumo do lote de talões', () => {
  const a = op('06288', 'NL01', 'CHAMPAGNE', 10, (n) => (n <= 2 ? { 'Palmilha · Fibra': { '35': 60, '36': 60 } } : {}));
  const b = op('06287', 'NL01', 'OFF WHITE', 10);
  const c = op('06289', 'NL03', 'CHAMPAGNE', 9, () => ({ 'Palmilha · Fibra': { '35': 60, '36': 60 }, 'Corte Cabedal': { '35': 60 } }));
  const itens = resolverSelecao([a, b, c], { pvs: ['PV-00268'] });

  it('agrupa por OP e marca o estado de cada setor do talão', () => {
    const g = gruposResumo(itens);
    expect(g.map((x) => x.op.op)).toEqual(['OP-2026-06288', 'OP-2026-06287', 'OP-2026-06289']);
    expect(g[0].sizes).toEqual(['35', '36']);
    expect(g[0].linhas[0].estados).toEqual(['feito', 'agora', 'falta', 'falta']);
    expect(g[0].linhas[5].estados).toEqual(['agora', 'falta', 'falta', 'falta']);
    expect(g[2].linhas[0].estados).toEqual(['feito', 'parcial', 'falta', 'falta']);
    expect(g[0].total).toEqual({ '35': 600, '36': 600 });
    expect(g[0].linhas[0].qr).toBe('SQ:TALAO:OP-2026-06288:T01');
  });

  it('pagina sem estourar a folha e sem perder talão (29 talões → poucas folhas)', () => {
    const paginas = paginarResumo(gruposResumo(itens));
    const linhas = paginas.flat().reduce((s, p) => s + p.linhas.length, 0);
    expect(linhas).toBe(29);
    expect(paginas.length).toBeLessThanOrEqual(3);
    for (const pg of paginas) {
      const altura = pg.reduce((s, p, i) => s + (i ? RESUMO_MM.espacoGrupo : 0) + RESUMO_MM.grupoTitulo + RESUMO_MM.tabelaCabecalho
        + p.linhas.length * RESUMO_MM.linha + (p.fim ? RESUMO_MM.totalGrupo : 0), 0);
      expect(altura).toBeLessThanOrEqual(RESUMO_MM.folha - RESUMO_MM.cabecalho - RESUMO_MM.rodape);
    }
  });

  it('OP grande continua na folha seguinte com o cabeçalho repetido', () => {
    const grande = op('06300', 'NL02', 'PRATA', 25);
    const paginas = paginarResumo(gruposResumo(resolverSelecao([grande], { ops: ['OP-2026-06300'] })));
    expect(paginas.length).toBe(2);
    expect(paginas[0][0].inicio).toBe(true);
    expect(paginas[0][0].fim).toBe(false);
    expect(paginas[1][0].inicio).toBe(false);
    expect(paginas[1][0].fim).toBe(true);
    expect(paginas[0][0].linhas.length + paginas[1][0].linhas.length).toBe(25);
  });

  it('resumo gasta menos folhas que uma folha por talão', () => {
    const f = folhasPorFormato(itens);
    expect(f.folhas).toBe(29);
    expect(f.resumo).toBeLessThan(5);
    expect(f.ambos).toBe(f.folhas + f.resumo);
  });

  it('ordena por referência/cor e por setor atual sem perder talão', () => {
    const porRef = ordenarItens(itens, 'ref').map((i) => i.op.color);
    expect(porRef[0]).toBe('CHAMPAGNE');
    expect(porRef[porRef.length - 1]).toBe('CHAMPAGNE'); // NL03 vem depois de NL01 OFF WHITE
    expect(ordenarItens(itens, 'ref').map((i) => i.op.ref).indexOf('NL03')).toBe(20);
    const porSetor = ordenarItens(itens, 'setor');
    expect(porSetor).toHaveLength(29);
    expect(porSetor[porSetor.length - 1].op.op).toBe('OP-2026-06289'); // já está no Corte Cabedal
    expect(ordenarItens(itens, 'fila')).toBe(itens);
  });

  it('rótulo curto do setor e leitura dos parâmetros', () => {
    expect(rotuloCurtoSetor('Palmilha · Forração')).toBe('Forração');
    expect(rotuloCurtoSetor('costura palmilha')).toBe('Acab. palmilha');
    expect(lerFormato('resumo')).toBe('resumo');
    expect(lerFormato('xx')).toBe('folhas');
    expect(lerOrdem('setor')).toBe('setor');
    expect(urlImpressao({ ops: ['OP-2026-06288'], formato: 'ambos', ordem: 'ref' })).toContain('formato=ambos');
    expect(urlImpressao({ ops: ['OP-2026-06288'], formato: 'folhas', ordem: 'fila' })).not.toMatch(/formato|ordem/);
  });
});

describe('CSS da impressão sem folha em branco na frente', () => {
  it('só talões: página padrão já em paisagem, sem página nomeada', () => {
    const css = cssImpressaoTaloes('paisagem');
    expect(css).toContain('@page { size: A4 landscape');
    expect(css).not.toContain('page: talao');
    expect(cssImpressaoTaloes(true)).toBe(css);
  });
  it('pacote começa em paisagem e só os cartões usam a página retrato', () => {
    const css = cssImpressaoTaloes('misto-paisagem');
    expect(css).toContain('@page { size: A4 landscape');
    expect(css).toContain('@page retrato { size: A4 portrait');
    expect(css).not.toContain('page: talao');
  });
  it('retrato (corte, cartões, OS) continua igual', () => {
    expect(cssImpressaoTaloes(false)).toContain('.folha-paisagem { page: talao; }');
  });
});
