import { describe, expect, it } from 'vitest';
import { opsPrevia } from '@/lib/taloesPrevia';
import { distribuirFaca, estornarLocal, facasComuns, facasDaLinha, facasDoSetor, faixasDaGrade, ajustarAoSaldoDoBanco, planejarLote, rotuloQuantidadeLancamento, setorPorFaca } from '@/lib/modoCorte';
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
    const ok = planejarLote({ ops, refKey: 'INL01|ROSADO|PV-00252', setores: ['Palmilha · Fibra', 'Palmilha · Forração'], modo: 'fichas', fichas: 10, porNumero: {} });
    expect(ok.every((p) => !p.erro && p.pares === 120)).toBe(true);
    // Fibra já cortada inteira → passa na Forração, erro na Fibra
    const fibra = planejarLote({ ops, refKey: 'INL01|ROSADO|PV-00252', setores: ['Palmilha · Fibra'], modo: 'fichas', fichas: 75, porNumero: {} })[0];
    ops = fibra.partes.reduce((acc, p) => aplicarLancamentoLocal(acc, p.talao.id, 'Palmilha · Fibra', p.sizes), ops);
    const dois = planejarLote({ ops, refKey: 'INL01|ROSADO|PV-00252', setores: ['Palmilha · Fibra', 'Palmilha · Forração'], modo: 'numeros', fichas: 0, porNumero: { '34': 5 } });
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
      ops, refKey: 'INL01|ROSADO|PV-00252',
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
      ops, refKey: 'SP143|OFF WHITE|PV-00255',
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
    const planoG = planejarLote({ ops, refKey: 'SP143|OFF WHITE|PV-00255', setores: ['Costura Cabedal'], modo: 'numeros', fichas: 0, porNumero: porG });
    expect(planoG).toHaveLength(1);
    expect(planoG[0].erro).toBeNull();
    expect(planoG[0].pares).toBe(200);
    expect(planoG[0].partes.every((p) => Object.keys(p.sizes).every((k) => grande.sizes.includes(k)))).toBe(true);
    const porP = distribuirFaca({ '34': 100, '35': 100, '36': 200, '37': 300, '38': 200, '39': 200, '40': 100 }, pequeno.sizes, 50);
    const planoP = planejarLote({ ops, refKey: 'SP143|OFF WHITE|PV-00255', setores: ['Costura Cabedal'], modo: 'numeros', fichas: 0, porNumero: porP });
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

  const comLegado = (processedPlus: number | 'zerar') => opsPrevia().map((op) => (op.ref === 'INL01' && op.color === 'ROSADO'
    ? {
        ...op,
        stages: op.stages.map((st) => {
          if (st.name !== 'Palmilha · Fibra') return st;
          return { ...st, processed: processedPlus === 'zerar' ? st.total : st.processed + processedPlus };
        }),
      }
    : op));

  it('saldo da etapa menor que os talões: lança só o saldo (inteiros que couberem, o último parcial) e avisa', () => {
    const ops = comLegado(100); // 100 pares de Fibra foram lançados antes dos talões
    const [fibra, forracao] = planejarLote({ ops, refKey: 'INL01|ROSADO|PV-00252', setores: ['Palmilha · Fibra', 'Palmilha · Forração'], modo: 'fichas', fichas: 75, porNumero: {} });
    expect(forracao.erro).toBeNull();
    expect(forracao.limitado).toBeUndefined();
    expect(fibra.erro).toBeNull();
    expect(fibra.limitado).toBeDefined();
    expect(fibra.limitado!.antigos).toBe(100);
    expect(fibra.limitado!.lanca).toBe(fibra.limitado!.pedido - 100);
    // O banco recebe o pedido inteiro (o que cabe entra, o excedente fecha o talão).
    expect(fibra.pares).toBe(fibra.limitado!.pedido);
    expect(fibra.limitado!.fecha).toBe(100);
    expect(fibra.aviso).toMatch(/Palmilha · Fibra: lança \d+ pares e fecha 100 pares \(100 pares já lançados antes dos talões/);
    // Ordem dos talões: inteiros primeiro; só o último pode ser parcial; nunca passa do pedido.
    const soma = (ps: typeof fibra.partes) => ps.map((p) => Object.values(p.sizes).reduce((a, b) => a + b, 0));
    const pedidos = soma(forracao.partes);
    const lancados = soma(fibra.limitado!.partesLanca);
    lancados.slice(0, -1).forEach((n, i) => expect(n).toBe(pedidos[i]));
    expect(lancados.at(-1)!).toBeLessThanOrEqual(pedidos[lancados.length - 1]);
    expect(lancados.reduce((a, b) => a + b, 0)).toBe(fibra.limitado!.lanca);
    // O que não entra no setor é exatamente o que fecha os talões: lança + fecha = pedido.
    expect(soma(fibra.limitado!.partesFecha).reduce((a, b) => a + b, 0)).toBe(100);
    expect(fibra.limitado!.lanca + fibra.limitado!.fecha).toBe(fibra.limitado!.pedido);
    expect(soma(fibra.partes).reduce((a, b) => a + b, 0)).toBe(fibra.limitado!.pedido);
  });

  it('saldo 0 no banco: o setor não é pulado, só fecha os talões (já lançados antes dos talões)', () => {
    const ops = comLegado('zerar');
    const [fibra, forracao] = planejarLote({ ops, refKey: 'INL01|ROSADO|PV-00252', setores: ['Palmilha · Fibra', 'Palmilha · Forração'], modo: 'fichas', fichas: 10, porNumero: {}, paresPorFicha: 12 });
    expect(fibra.pulado).toBeUndefined();
    expect(fibra.erro).toBeNull();
    expect(fibra.pares).toBe(120);
    expect(fibra.limitado).toMatchObject({ pedido: 120, lanca: 0, fecha: 120 });
    expect(fibra.limitado!.partesLanca).toHaveLength(0);
    expect(fibra.aviso).toBe('Palmilha · Fibra: 10 fichas fechadas — pares já lançados antes dos talões. Nenhum par é somado ao setor.');
    expect(forracao.pulado).toBeUndefined();
    expect(forracao.limitado).toBeUndefined();
    expect(forracao.pares).toBeGreaterThan(0);
  });

  it('sem paresPorFicha ou fora do múltiplo, o resumo fala em pares', () => {
    const ops = comLegado('zerar');
    const [fibra] = planejarLote({ ops, refKey: 'INL01|ROSADO|PV-00252', setores: ['Palmilha · Fibra'], modo: 'fichas', fichas: 10, porNumero: {} });
    expect(fibra.aviso).toBe('Palmilha · Fibra: 120 pares fechados — pares já lançados antes dos talões. Nenhum par é somado ao setor.');
  });

  it('setor por faixa no banco (Corte Cabedal / Costura Cabedal) não é cortado pelo cliente', () => {
    expect(ajustarAoSaldoDoBanco([], 'Costura Cabedal')).toBeNull();
    expect(ajustarAoSaldoDoBanco([], 'Corte Cabedal')).toBeNull();
  });
});
