import { describe, expect, it } from 'vitest';
import { montarFichaAcompanhamento, paginarFicha, rotuloSetor, urlFichaAcompanhamento, type EntradaFicha } from '@/lib/fichaAcompanhamento';
import type { TalaoOp } from '@/lib/taloes';

const stages = ['Palmilha · Fibra', 'Costura Cabedal', 'Aviamento', 'Montagem', 'Expedição'];

function op(opNum: string, color: string, lots: number, over: Partial<TalaoOp> = {}): TalaoOp {
  return {
    order_id: opNum, op: opNum, pv: 'PV-00255', pedido_cliente: '306187', client: 'LNG 10', ref: 'SP143', color,
    quantity: lots * 120, grade: { '34': lots * 20, '35': lots * 100 }, status: 'Em Produção', billing_week: '2026-11-S5',
    deadline: '2026-11-23', motor_position: 1, wait_reason: 'aguardando_prestador',
    stages: stages.map((name, i) => ({ name, order: i + 1, status: name === 'Aviamento' ? 'concluido' : 'pendente', processed: 0, total: lots * 120 })),
    lots: Array.from({ length: lots }, (_, i) => ({
      id: `${opNum}-${i}`, n: i + 1, quantity: 120, grade: { '34': 20, '35': 100 }, status: 'pending', sector: null,
      done: i === 0 ? { 'Palmilha · Fibra': { '34': 20, '35': 100 } } : i === 1 ? { 'Palmilha · Fibra': { '34': 20 } } : {},
    })),
    photo: { url: null, match: 'missing', source: null },
    ...over,
  };
}

const base = (ops: TalaoOp[]): EntradaFicha => ({
  pedido: { id: 'so', order_number: 'PV-00255', status: 'Aprovado', client_name: 'LNG 10', client_order_number: '306187', delivery_deadline: '2026-11-23', billing_week: '2026-11-S5', notes: null, min_billing_date: '2026-12-10' },
  ops,
  jobs: [
    { sector: 'aviamento', pipeline_status: 'received_at_factory', pairs: 960, received_pairs: 960, color: 'NATURAL', reference_code: 'SP143', execution_mode: 'contractor', prestador: 'Claudio', os: 'OS-00395', target_end: '2026-11-16' },
    { sector: 'costura_cabedal', pipeline_status: 'cut', pairs: 1200, received_pairs: 0, color: 'OFF WHITE', reference_code: 'SP143', execution_mode: null, prestador: null, os: null, target_end: '2026-11-16' },
  ],
  kitPendente: [{ lote: 'LOTE-00007', color: 'OFF WHITE', produto: 'NAPA SOFT', unidade: 'm', falta: 60 }],
  agora: '2026-12-01T12:00:00Z',
});

describe('ficha de acompanhamento do pedido', () => {
  it('usa a rota real da OP e marca OK / parcial / aberto por talão', () => {
    const f = montarFichaAcompanhamento(base([op('OP-2026-06202', 'NATURAL', 8)]));
    const b = f.blocos[0];
    expect(b.setores.map((s) => s.nome)).toEqual(stages);
    expect(b.linhas[0].codigo).toBe('06202-T01');
    expect(b.linhas[0].celulas[0].estado).toBe('ok');
    expect(b.linhas[1].celulas[0]).toMatchObject({ estado: 'parcial', feito: 20, total: 120 });
    expect(b.linhas[2].celulas[0].estado).toBe('aberto');
    // Etapa concluída na OP conta como feita em todos os talões.
    expect(b.linhas.every((l) => l.celulas[2].estado === 'ok')).toBe(true);
    expect(b.setores[2]).toMatchObject({ atelie: true, prestador: 'Claudio' });
    expect(b.setores[1]).toMatchObject({ atelie: false, prestador: null });
    expect(b.atelie[0]).toContain('Claudio · OS-00395 · Recebido e conferido 960/960');
    // Cabedal já voltou: não repete "aguardando prestador".
    expect(b.alertas.some((a) => a.includes('Aguardando o cabedal'))).toBe(false);
  });

  it('imprime o kit pendente e o prazo vencido como aviso', () => {
    const f = montarFichaAcompanhamento(base([op('OP-2026-06203', 'OFF WHITE', 10)]));
    expect(f.blocos[0].alertas).toContain('Kit incompleto (LOTE-00007): faltam 60 m de NAPA SOFT');
    expect(f.blocos[0].alertas).toContain('Aguardando o cabedal do prestador');
    expect(f.alertasPedido[0]).toBe('Prazo de entrega vencido em 23/11/2026');
    expect(f.totalPares).toBe(1200);
    expect(f.totalTaloes).toBe(10);
  });

  it('ignora OPs de outro PV e cabe 18 talões em 2 folhas sem perder nenhum', () => {
    const outros = op('OP-2026-09999', 'PRETO', 4, { pv: 'PV-00250' });
    const f = montarFichaAcompanhamento(base([op('OP-2026-06202', 'NATURAL', 8), op('OP-2026-06203', 'OFF WHITE', 10), outros]));
    expect(f.blocos).toHaveLength(2);
    const folhas = paginarFicha(f);
    expect(folhas.length).toBeLessThanOrEqual(2);
    expect(folhas[0].cabecalhoPedido).toBe(true);
    const impressos = folhas.flatMap((fl) => fl.pedacos.flatMap((p) => p.linhas.map((l) => l.codigo)));
    expect(impressos).toHaveLength(18);
    expect(new Set(impressos).size).toBe(18);
  });

  it('OP grande quebra por talão com continuação e não repete linha', () => {
    const f = montarFichaAcompanhamento(base([op('OP-2026-07000', 'PRETO', 40)]));
    const folhas = paginarFicha(f);
    expect(folhas.length).toBeGreaterThan(1);
    const pedacos = folhas.flatMap((fl) => fl.pedacos);
    expect(pedacos[0].inicio).toBe(true);
    expect(pedacos.slice(1).every((p) => !p.inicio)).toBe(true);
    expect(pedacos[pedacos.length - 1].fim).toBe(true);
    expect(pedacos.flatMap((p) => p.linhas).length).toBe(40);
  });

  it('pedido sem OP sai só com o cabeçalho e um aviso', () => {
    const f = montarFichaAcompanhamento(base([]));
    expect(f.blocos).toHaveLength(0);
    expect(f.alertasPedido.some((a) => a.includes('ainda não tem OP'))).toBe(true);
    expect(paginarFicha(f)).toHaveLength(1);
  });

  it('rótulos curtos e URL da janela', () => {
    expect(rotuloSetor('Palmilha · Forração')).toEqual(['Palmilha', 'Forração']);
    expect(urlFichaAcompanhamento('PV-00255')).toBe('/producao/taloes/acompanhamento?pv=PV-00255');
  });
});

describe('altura da linha', () => {
  it('cresce para ocupar a sobra sem aumentar o nº de folhas, igual em todas as folhas', () => {
    const f = montarFichaAcompanhamento(base([op('OP-2026-06202', 'NATURAL', 8), op('OP-2026-06203', 'OFF WHITE', 10)]));
    const piso = paginarFicha(f, 10.5);
    const ajustada = paginarFicha(f);
    expect(ajustada.length).toBe(piso.length);
    expect(ajustada[0].linhaMm).toBeGreaterThan(10.5);
    expect(new Set(ajustada.map((x) => x.linhaMm)).size).toBe(1);
  });
});
