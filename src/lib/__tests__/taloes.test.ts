import { describe, expect, it } from 'vitest';
import {
  codigoTalao, codigoTicket, distribuirLancamento, faltaTalao, filtrarPendentesBusca,
  fotosFaltando, parseCodigoTalao, pedidoCliente,
  qrTicket, resolveTalaoPhoto, resumoPorSetor, rotuloOpPvPedido, rotuloRazaoSocial, tituloRazaoSocial, nomesRazaoSocial, setorLancaPorNumeracao, setoresPermitemNumeroANumero,
  simularTaloes, splitGradeIntoTaloes, taloesPendentesDoSetor, validarLancamento,
  type Talao, type TalaoOp,
} from '@/lib/taloes';

const SP143_OW = { '34': 100, '35': 100, '36': 200, '37': 300, '38': 200, '39': 200, '40': 100 };

describe('splitGradeIntoTaloes', () => {
  it('quebra a OP-06203 (1.200 p) em 10 talões de 120 com grade musical', () => {
    const t = splitGradeIntoTaloes(SP143_OW, 120);
    expect(t).toHaveLength(10);
    expect(t[0]).toEqual({ '34': 10, '35': 10, '36': 20, '37': 30, '38': 20, '39': 20, '40': 10 });
  });
  it('equilibra o último talão (588 p → 4×120 + 108)', () => {
    const g = { '25': 49, '26': 49, '27': 49, '28': 49, '29': 98, '30': 98, '31': 49, '32': 49, '33': 49, '34': 49 };
    const totals = splitGradeIntoTaloes(g, 120).map((x) => Object.values(x).reduce((a, b) => a + b, 0));
    expect(totals).toEqual([120, 120, 120, 120, 108]);
  });
  it('grade irregular fecha a quantidade', () => {
    const t = splitGradeIntoTaloes({ '34': 7, '35': 13, '36': 25 }, 12);
    expect(t.reduce((s, x) => s + Object.values(x).reduce((a, b) => a + b, 0), 0)).toBe(45);
  });
  it('OP pequena vira 1 talão', () => {
    expect(splitGradeIntoTaloes({ '34': 1, '35': 1 }, 120)).toHaveLength(1);
  });
});

describe('lançamento e contador do que falta', () => {
  const talao: Talao = {
    id: 'x', n: 1, quantity: 120, status: 'pending', sector: null,
    grade: { '34': 10, '35': 10, '36': 20, '37': 30, '38': 20, '39': 20, '40': 10 },
    done: { 'Palmilha · Fibra': { '34': 10, '37': 5 } },
  };
  it('falta por numeração desconta o feito', () => {
    expect(faltaTalao(talao, 'palmilha fibra')['37']).toBe(25);
    expect(faltaTalao(talao, 'Palmilha · Fibra')['34']).toBe(0);
  });
  it('trava acima do que falta', () => {
    const v = validarLancamento(talao, 'Palmilha · Fibra', { '34': 1 });
    expect(v.ok).toBe(false);
    expect(v.erros[0]).toContain('passa o que falta');
  });
  it('aceita dentro do saldo', () => {
    expect(validarLancamento(talao, 'Palmilha · Fibra', { '37': 25, '40': 10 })).toMatchObject({ ok: true, total: 35 });
  });
});

describe('códigos e quadro', () => {
  it('código e leitura do QR', () => {
    expect(codigoTalao('OP-2026-06203', 1)).toBe('06203-T01');
    expect(parseCodigoTalao('SQ:TALAO:OP-2026-06203:T01')).toEqual({ opSuffix: '06203', n: 1 });
    expect(parseCodigoTalao('06203-t10')).toEqual({ opSuffix: '06203', n: 10 });
  });
  it('mostra o nº de pedido do cliente junto de PV e OP', () => {
    expect(rotuloOpPvPedido({ op: 'OP-2026-06203', pv: 'PV-00255', pedido_cliente: '306187' }))
      .toBe('OP-2026-06203 · PV-00255 · Ped. cliente 306187');
    expect(pedidoCliente({ pedido_cliente: '  ' })).toBeNull();
    expect(rotuloOpPvPedido({ op: 'OP-2026-06203', pv: 'PV-00255', pedido_cliente: '' }))
      .toBe('OP-2026-06203 · PV-00255');
  });
  it('quadro conta talões no primeiro setor com falta', () => {
    const op: TalaoOp = simularTaloes({
      order_id: 'o', op: 'OP-2026-06203', pv: 'PV-00255', pedido_cliente: '306187', client: null, ref: 'SP143', color: 'OFF WHITE',
      quantity: 1200, grade: SP143_OW, status: 'Em Produção', billing_week: null, deadline: null,
      motor_position: 1, wait_reason: null,
      stages: [{ name: 'Palmilha · Fibra', order: 1, status: 'pendente', processed: 0, total: 1200 }],
    });
    const r = resumoPorSetor([op]).find((x) => x.setor === 'Palmilha · Fibra');
    expect(r).toMatchObject({ taloes: 10, pares: 1200 });
  });
});

import { casamentoTalao, totaisOs, validarEnvioTaloes } from '@/lib/taloesOs';
import { previaCompleta } from '@/lib/taloesPrevia';

describe('OS de remessa e casamento na Montagem', () => {
  const { ops, osList } = previaCompleta();
  it('a prévia tem 3 OS (após OS-00393), sem usar lotes existentes do Ateliê', () => {
    expect(osList.map((o) => o.os)).toEqual(['OS-00394', 'OS-00395', 'OS-00396']);
    expect(osList.every((o) => !o.os.startsWith('LOTE-'))).toBe(true);
  });
  it('OS-00394 confere talão a talão: 5 enviados, 2 voltaram, 3 faltam', () => {
    const t = totaisOs(osList[0]);
    expect(t).toMatchObject({ enviados: 5, voltaram: 2, falta: 3 });
    expect(osList[0].itens.every((i) => i.pedido_cliente === '306187')).toBe(true);
  });
  it('06203-T01 está completo (palmilha+solado+cabedal do mesmo QR)', () => {
    const op = ops.find((o) => o.op === 'OP-2026-06203')!;
    const t = op.lots.find((l) => l.n === 1)!;
    const c = casamentoTalao(op, t, osList);
    expect(c.completo).toBe(true);
    expect(c.palmilha).toBe('pronto');
    expect(c.solado).toBe('pronto');
    expect(c.cabedal).toBe('pronto');
    expect(c.os).toBe('OS-00394');
  });
  it('06203-T03 aguarda o cabedal que está na rua na mesma OS', () => {
    const op = ops.find((o) => o.op === 'OP-2026-06203')!;
    const t = op.lots.find((l) => l.n === 3)!;
    const c = casamentoTalao(op, t, osList);
    expect(c.completo).toBe(false);
    expect(c.cabedal).toBe('na_rua');
    expect(c.aguardando.some((a) => a.componente === 'cabedal' && a.detalhe.includes('OS-00394'))).toBe(true);
  });
  it('não envia talão que já está em OS aberta', () => {
    const ja = new Set(osList[0].itens.map((i) => i.lotId));
    const v = validarEnvioTaloes([osList[0].itens[0].lotId], ja);
    expect(v.ok).toBe(false);
  });
});

describe('foto da sandália e ticket destacável', () => {
  it('resolve foto da cor, da ref e ausência', () => {
    expect(resolveTalaoPhoto({ colorUrl: 'https://cdn/cor.png', sheetImageUrl: 'https://cdn/ref.png' }))
      .toEqual({ url: 'https://cdn/cor.png', match: 'exact', source: 'color' });
    expect(resolveTalaoPhoto({ sheetImages: ['https://cdn/ref.png'] }))
      .toEqual({ url: 'https://cdn/ref.png', match: 'fallback', source: 'ref' });
    expect(resolveTalaoPhoto({})).toEqual({ url: null, match: 'missing', source: null });
  });
  it('código e QR do ticket por setor', () => {
    expect(codigoTicket('OP-2026-06203', 1, 9)).toBe('06203-T01-09');
    expect(qrTicket('OP-2026-06203', 1, 9)).toBe('SQ:TALAO:OP-2026-06203:T01:S09');
  });
  it('lista ref/cor sem foto específica e sem foto nenhuma', () => {
    const base = {
      order_id: 'o', op: 'OP-2026-06203', pv: 'PV-00255', pedido_cliente: '306187', client: null,
      quantity: 120, grade: { '34': 120 }, status: 'Em Produção', billing_week: null, deadline: null,
      motor_position: 1, wait_reason: null, stages: [], lots: [],
    };
    const falta = fotosFaltando([
      { ...base, ref: 'SP143', color: 'OFF WHITE', photo: { url: 'https://cdn/r.png', match: 'fallback', source: 'ref' } },
      { ...base, order_id: 'o2', op: 'OP-2026-06202', ref: 'SP143', color: 'NATURAL', photo: { url: 'https://cdn/r.png', match: 'fallback', source: 'ref' } },
      { ...base, order_id: 'o3', op: 'OP-X', pv: 'PV-X', ref: 'ZZ', color: 'PRETO', photo: { url: null, match: 'missing', source: null } },
      { ...base, order_id: 'o4', op: 'OP-Y', pv: 'PV-Y', ref: 'OK', color: 'PRETO', photo: { url: 'https://cdn/c.png', match: 'exact', source: 'color' } },
    ]);
    expect(falta).toEqual([
      { ref: 'SP143', color: 'OFF WHITE', pv: 'PV-00255', op: 'OP-2026-06203', motivo: 'sem_foto_da_cor' },
      { ref: 'SP143', color: 'NATURAL', pv: 'PV-00255', op: 'OP-2026-06202', motivo: 'sem_foto_da_cor' },
      { ref: 'ZZ', color: 'PRETO', pv: 'PV-X', op: 'OP-X', motivo: 'sem_foto' },
    ]);
  });
});

describe('setor de lançamento e pendentes', () => {
  it('Preparação lança por numeração; a partir da Costura, só o total', () => {
    expect(setorLancaPorNumeracao('Palmilha · Fibra')).toBe(true);
    expect(setorLancaPorNumeracao('Palmilha · Forração')).toBe(true);
    expect(setorLancaPorNumeracao('Corte Cabedal')).toBe(true);
    expect(setorLancaPorNumeracao('Corte de Tiras')).toBe(true);
    expect(setorLancaPorNumeracao('Acabamento Palmilha')).toBe(true);
    expect(setorLancaPorNumeracao('Costura Cabedal')).toBe(false);
    expect(setorLancaPorNumeracao('Aviamento')).toBe(false);
    expect(setorLancaPorNumeracao('Montagem')).toBe(false);
  });

  it('Costura Cabedal entra no alternador; setores de total (Aviamento, Montagem) ficam só em fichas', () => {
    expect(setoresPermitemNumeroANumero(['Palmilha · Fibra', 'Corte de Tiras'])).toBe(true);
    expect(setoresPermitemNumeroANumero(['Acabamento Palmilha'])).toBe(true);
    expect(setoresPermitemNumeroANumero(['Costura Cabedal'])).toBe(true);
    expect(setoresPermitemNumeroANumero(['Corte Cabedal', 'Costura Cabedal'])).toBe(true);
    expect(setoresPermitemNumeroANumero(['Costura Cabedal', 'Aviamento'])).toBe(false);
    expect(setoresPermitemNumeroANumero(['Aviamento', 'Montagem'])).toBe(false);
    expect(setoresPermitemNumeroANumero([])).toBe(false);
  });

  it('reparte o total do que falta da menor numeração para a maior', () => {
    expect(distribuirLancamento({ '34': 2, '35': 3, '36': 5 }, 4)).toEqual({ '34': 2, '35': 2 });
    expect(distribuirLancamento({ '34': 2, '35': 3 }, 20)).toEqual({ '34': 2, '35': 3 });
    expect(distribuirLancamento({ '34': 2 }, 0)).toEqual({});
  });

  it('lista só os talões que estão no setor agora e filtra pela busca', () => {
    const grade = { '34': 10, '35': 10 };
    const talao = (id: string, n: number, done: Talao['done']): Talao => ({
      id, n, quantity: 20, status: 'pending', sector: null, grade, done,
    });
    const stages = [
      { name: 'Palmilha · Fibra', order: 1, status: null, total: 20, processed: 0 },
      { name: 'Corte Cabedal', order: 2, status: null, total: 20, processed: 0 },
    ];
    const base: Omit<TalaoOp, 'lots' | 'order_id' | 'op' | 'ref' | 'color'> = {
      pv: 'PV-00250', pedido_cliente: '999', client: 'Cliente X', quantity: 20,
      grade, status: 'Em Produção', billing_week: null, deadline: null,
      motor_position: 1, wait_reason: null, stages, photo: { url: null, match: 'missing', source: null },
    };
    const opA: TalaoOp = {
      ...base, order_id: 'a', op: 'OP-2026-06227', ref: 'I701', color: 'CHAMPAGNE',
      lots: [talao('t1', 1, {})],
    };
    const opB: TalaoOp = {
      ...base, order_id: 'b', op: 'OP-2026-06203', pv: 'PV-00255', ref: 'SP143', color: 'OFF WHITE',
      lots: [talao('t2', 1, { 'Palmilha · Fibra': { '34': 10, '35': 10 } })],
    };
    const fibra = taloesPendentesDoSetor([opA, opB], 'Palmilha · Fibra');
    expect(fibra.map((x) => x.op.op)).toEqual(['OP-2026-06227']);
    const cabedal = taloesPendentesDoSetor([opA, opB], 'Corte Cabedal');
    expect(cabedal.map((x) => x.op.op)).toEqual(['OP-2026-06203']);
    expect(filtrarPendentesBusca(fibra, 'champagne').map((x) => x.op.ref)).toEqual(['I701']);
    expect(filtrarPendentesBusca(fibra, '250').map((x) => x.op.pv)).toEqual(['PV-00250']);
    expect(filtrarPendentesBusca(fibra, '06227-T01')).toHaveLength(1);
    expect(filtrarPendentesBusca(fibra, 'SP143')).toHaveLength(0);
  });
});


describe('rotuloRazaoSocial', () => {
  it('omite quando não há cliente', () => {
    expect(rotuloRazaoSocial([])).toBeNull();
    expect(rotuloRazaoSocial([{ client: '  ' }, { client: null }])).toBeNull();
    expect(tituloRazaoSocial([{ client: '' }])).toBeUndefined();
  });

  it('mostra a razão social de um cliente, aparando espaço', () => {
    expect(rotuloRazaoSocial([{ client: 'LNG 10 CONFECCOES LTDA' }, { client: ' LNG 10 CONFECCOES LTDA ' }]))
      .toBe('LNG 10 CONFECCOES LTDA');
  });

  it('junta dois clientes diferentes e resume três ou mais', () => {
    const dois = [
      { client: 'LNG 10 CONFECCOES LTDA' },
      { client: 'DAKOTOON CD ' },
    ];
    expect(rotuloRazaoSocial(dois)).toBe('2 clientes');
    expect(rotuloRazaoSocial(dois, { resumir: false })).toBe('LNG 10 CONFECCOES LTDA · DAKOTOON CD');
    expect(tituloRazaoSocial(dois)).toBe('LNG 10 CONFECCOES LTDA · DAKOTOON CD');
    const tres = [...dois, { client: 'LOJAS NALIN' }];
    expect(rotuloRazaoSocial(tres)).toBe('3 clientes');
    expect(tituloRazaoSocial(tres)).toBe('LNG 10 CONFECCOES LTDA · DAKOTOON CD · LOJAS NALIN');
    expect(nomesRazaoSocial(tres)).toHaveLength(3);
  });
});
