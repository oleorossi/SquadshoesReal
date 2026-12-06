import { describe, expect, it } from 'vitest';
import { opsPrevia } from '@/lib/taloesPrevia';
import { distribuirFaca, estornarLocal, facasComuns, facasDaLinha, facasDoSetor, faixasDaGrade, planejarLote, rotuloQuantidadeLancamento, setorPorFaca } from '@/lib/modoCorte';
import { aplicarLancamentoLocal } from '@/lib/taloesPrevia';
import { doneFor } from '@/lib/taloes';

const PADRAO = [{ label: 'P', upTo: '35' }, { label: 'M', upTo: '37' }, { label: 'G', upTo: null }];

describe('Modo corte', () => {
  it('Corte Cabedal e Corte de Tiras lançam por faca; Fibra e Forração por número', () => {
    expect(setorPorFaca('Corte Cabedal')).toBe(true);
    expect(setorPorFaca('Corte de Tiras')).toBe(true);
    expect(setorPorFaca('Costura Cabedal')).toBe(true);
    expect(setorPorFaca('Palmilha · Fibra')).toBe(false);
    expect(setorPorFaca('Aviamento')).toBe(false);
  });

  it('padrão P≤35, M≤37, G resto: infantil 25..34 vira só P; SP143 34..40 vira P/M/G', () => {
    expect(facasDaLinha(['25', '26', '34'], null, PADRAO)?.map((f) => f.label)).toEqual(['P']);
    expect(facasDaLinha(['34', '35', '36', '37', '38', '39', '40'], null, PADRAO)?.map((f) => f.label)).toEqual(['P', 'M', 'G']);
    expect(facasDaLinha(['34', '35'], [], PADRAO)).toBeNull();
  });

  it('faca reparte pelos números proporcional ao que falta, sem passar', () => {
    const g = distribuirFaca({ '36': 160, '37': 240 }, ['36', '37'], 100);
    expect(g['36'] + g['37']).toBe(100);
    expect(g['37']).toBe(60);
  });

  it('mesmas fichas em Fibra e Forração: valida o saldo de cada setor', () => {
    let ops = opsPrevia();
    const ok = planejarLote({ ops, refKey: 'INL01|ROSADO', setores: ['Palmilha · Fibra', 'Palmilha · Forração'], modo: 'fichas', fichas: 10, porNumero: {} });
    expect(ok.every((p) => !p.erro && p.pares === 120)).toBe(true);
    // Fibra já cortada inteira → passa na Forração, erro na Fibra
    const fibra = planejarLote({ ops, refKey: 'INL01|ROSADO', setores: ['Palmilha · Fibra'], modo: 'fichas', fichas: 75, porNumero: {} })[0];
    ops = fibra.partes.reduce((acc, p) => aplicarLancamentoLocal(acc, p.talao.id, 'Palmilha · Fibra', p.sizes), ops);
    const dois = planejarLote({ ops, refKey: 'INL01|ROSADO', setores: ['Palmilha · Fibra', 'Palmilha · Forração'], modo: 'numeros', fichas: 0, porNumero: { '34': 5 } });
    expect(dois[0].erro).toBeTruthy();
    expect(dois[1].erro).toBeNull();
  });

  it('Corte de Tiras não herda o padrão P/M/G do Cabedal', () => {
    const nums = ['34', '35', '36', '37', '38', '39', '40'];
    expect(facasDoSetor('Corte de Tiras', nums, { tiras: null }, PADRAO)).toBeNull();
    expect(facasDoSetor('Corte de Tiras', nums, undefined, PADRAO)).toBeNull();
    expect(facasDoSetor('Corte Cabedal', nums, { cabedal: null }, PADRAO)?.map((f) => f.label)).toEqual(['P', 'M', 'G']);
    const pg = facasDoSetor('Corte de Tiras', nums, { tiras: [{ label: 'P', sizes: ['34', '35', '36'] }, { label: 'G', sizes: ['37', '38', '39', '40'] }] }, PADRAO);
    expect(pg?.map((f) => f.label)).toEqual(['P', 'G']);
  });

  it('facas comuns só quando todos os setores de faca compartilham o mesmo mapeamento', () => {
    const nums = ['34', '35', '36', '37', '38', '39', '40'];
    const cad = { cabedal: null, tiras: [{ label: 'P', sizes: ['34', '35', '36'] }, { label: 'G', sizes: ['37', '38', '39', '40'] }] };
    expect(facasComuns(['Corte Cabedal'], nums, cad, PADRAO)?.map((f) => f.label)).toEqual(['P', 'M', 'G']);
    expect(facasComuns(['Corte de Tiras'], nums, cad, PADRAO)?.map((f) => f.label)).toEqual(['P', 'G']);
    expect(facasComuns(['Corte Cabedal', 'Corte de Tiras'], nums, cad, PADRAO)).toBeNull();
  });

  it('desfazer (estorno) volta o feito do talão', () => {
    let ops = opsPrevia();
    const lot = ops[0].lots[0];
    ops = aplicarLancamentoLocal(ops, lot.id, 'Palmilha · Fibra', { '34': 10 });
    ops = estornarLocal(ops, lot.id, 'Palmilha · Fibra', { '34': 10 });
    expect(doneFor(ops[0].lots[0], 'Palmilha · Fibra')['34'] ?? 0).toBe(0);
  });

  it('setor fora do roteiro desta ref é pulado, sem bloquear os outros', () => {
    const ops = opsPrevia();
    // INL01 não tem Corte Cabedal nem Costura Cabedal no roteiro.
    const plano = planejarLote({
      ops, refKey: 'INL01|ROSADO',
      setores: ['Palmilha · Fibra', 'Corte Cabedal', 'Costura Cabedal', 'Aviamento'],
      modo: 'fichas', fichas: 10, porNumero: {},
    });
    const by = Object.fromEntries(plano.map((p) => [p.setor, p]));
    expect(by['Palmilha · Fibra'].erro).toBeNull();
    expect(by['Palmilha · Fibra'].pulado).toBeFalsy();
    expect(by['Palmilha · Fibra'].pares).toBe(120);
    expect(by['Corte Cabedal'].pulado).toBe(true);
    expect(by['Corte Cabedal'].erro).toBeNull();
    expect(by['Costura Cabedal'].pulado).toBe(true);
    expect(by['Aviamento'].erro).toBeNull();
    expect(by['Aviamento'].pares).toBe(120);
  });

  it('Costura + Aviamento + Silk na mesma ref (SP143) entram no lote', () => {
    const ops = opsPrevia();
    const plano = planejarLote({
      ops, refKey: 'SP143|OFF WHITE',
      setores: ['Costura Cabedal', 'Aviamento', 'Silk'],
      modo: 'fichas', fichas: 10, porNumero: {},
    });
    expect(plano).toHaveLength(3);
    expect(plano.every((p) => !p.erro && !p.pulado && p.pares > 0)).toBe(true);
  });

  it('Costura Cabedal usa as navalhas da ficha; sem cadastro, propõe Pequeno/Médio/Grande pela grade', () => {
    const nums = ['34', '35', '36', '37', '38', '39', '40'];
    expect(facasDoSetor('Costura Cabedal', nums, { cabedal: null }, PADRAO)?.map((f) => f.label)).toEqual(['P', 'M', 'G']);
    const proprio = facasDoSetor('Costura Cabedal', nums, { cabedal: [{ label: 'P', sizes: ['34', '35', '36'] }, { label: 'G', sizes: ['37', '38', '39', '40'] }] }, PADRAO);
    expect(proprio?.map((f) => f.label)).toEqual(['P', 'G']);
    expect(facasDoSetor('Costura Cabedal', nums, { cabedal: null }, null)?.map((f) => f.label)).toEqual(['Pequeno', 'Médio', 'Grande']);
    const prop = faixasDaGrade(nums)!;
    expect(prop.find((f) => f.label === 'Pequeno')?.sizes).toEqual(['34', '35', '36']);
    expect(prop.find((f) => f.label === 'Médio')?.sizes).toEqual(['37', '38']);
    expect(prop.find((f) => f.label === 'Grande')?.sizes).toEqual(['39', '40']);
  });

  it('na Costura Cabedal dá para lançar só a faixa Grande, depois a Pequena', () => {
    const ops = opsPrevia();
    const nums = ['34', '35', '36', '37', '38', '39', '40'];
    const facas = facasDoSetor('Costura Cabedal', nums, { cabedal: null }, PADRAO)!;
    const grande = facas.find((f) => f.label === 'G')!;
    const pequeno = facas.find((f) => f.label === 'P')!;
    // Saldo SP143 OFF WHITE: 34:100 35:100 36:200 37:300 38:200 39:200 40:100
    const porG = distribuirFaca({ '34': 100, '35': 100, '36': 200, '37': 300, '38': 200, '39': 200, '40': 100 }, grande.sizes, 200);
    expect(Object.keys(porG).every((k) => grande.sizes.includes(k))).toBe(true);
    expect(Object.values(porG).reduce((s, n) => s + n, 0)).toBe(200);
    const planoG = planejarLote({ ops, refKey: 'SP143|OFF WHITE', setores: ['Costura Cabedal'], modo: 'numeros', fichas: 0, porNumero: porG });
    expect(planoG).toHaveLength(1);
    expect(planoG[0].erro).toBeNull();
    expect(planoG[0].pares).toBe(200);
    expect(planoG[0].partes.every((p) => Object.keys(p.sizes).every((k) => grande.sizes.includes(k)))).toBe(true);
    const porP = distribuirFaca({ '34': 100, '35': 100, '36': 200, '37': 300, '38': 200, '39': 200, '40': 100 }, pequeno.sizes, 50);
    const planoP = planejarLote({ ops, refKey: 'SP143|OFF WHITE', setores: ['Costura Cabedal'], modo: 'numeros', fichas: 0, porNumero: porP });
    expect(planoP[0].erro).toBeNull();
    expect(planoP[0].pares).toBe(50);
    expect(planoP[0].partes.every((p) => Object.keys(p.sizes).every((k) => pequeno.sizes.includes(k)))).toBe(true);
  });

  it('rótulo da quantidade: Cortei no corte, Costurei na Costura Cabedal, Lancei no restante ou na mistura', () => {
    expect(rotuloQuantidadeLancamento(['Palmilha · Fibra', 'Corte Cabedal'])).toBe('Cortei');
    expect(rotuloQuantidadeLancamento(['Costura Cabedal'])).toBe('Costurei');
    expect(rotuloQuantidadeLancamento(['Acabamento Palmilha'])).toBe('Lancei');
    expect(rotuloQuantidadeLancamento(['Corte Cabedal', 'Costura Cabedal'])).toBe('Lancei');
  });

  it('saldo da etapa menor que a soma dos talões (lançado antes dos talões): avisa antes, não deixa o banco recusar', () => {
    const base = opsPrevia();
    // 100 pares do setor foram lançados sem talão: a etapa tem 100 a menos que os talões somam.
    const ops = base.map((op) => (op.ref === 'INL01' && op.color === 'ROSADO'
      ? { ...op, stages: op.stages.map((st) => (st.name === 'Palmilha · Fibra' ? { ...st, processed: st.processed + 100 } : st)) }
      : op));
    const [fibra, forracao] = planejarLote({ ops, refKey: 'INL01|ROSADO', setores: ['Palmilha · Fibra', 'Palmilha · Forração'], modo: 'fichas', fichas: 75, porNumero: {} });
    expect(fibra.erro).toMatch(/o sistema só tem/);
    expect(fibra.erro).toMatch(/100 pares deste setor foram lançados antes dos talões/);
    expect(forracao.erro).toBeNull();
  });
});
