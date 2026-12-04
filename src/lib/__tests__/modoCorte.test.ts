import { describe, expect, it } from 'vitest';
import { opsPrevia } from '@/lib/taloesPrevia';
import { distribuirFaca, estornarLocal, facasComuns, facasDaLinha, facasDoSetor, planejarLote, setorPorFaca } from '@/lib/modoCorte';
import { aplicarLancamentoLocal } from '@/lib/taloesPrevia';
import { doneFor } from '@/lib/taloes';

const PADRAO = [{ label: 'P', upTo: '35' }, { label: 'M', upTo: '37' }, { label: 'G', upTo: null }];

describe('Modo corte', () => {
  it('Corte Cabedal e Corte de Tiras lançam por faca; Fibra e Forração por número', () => {
    expect(setorPorFaca('Corte Cabedal')).toBe(true);
    expect(setorPorFaca('Corte de Tiras')).toBe(true);
    expect(setorPorFaca('Palmilha · Fibra')).toBe(false);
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
});
