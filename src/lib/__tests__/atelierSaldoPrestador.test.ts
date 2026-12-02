import { describe, expect, it } from 'vitest';
import {
  agruparPorPrestador,
  AJUSTES,
  diasComPrestador,
  diasDeAtraso,
  efeitosDoAjuste,
  filtrarPartes,
  FILTRO_VAZIO,
  montarAjusteRpc,
  osTravadaMensagem,
  paresEmAberto,
  parsePrevia,
  parseSaldoPartes,
  resumoDaPrevia,
  saldoPorNumeracao,
  validarAjuste,
  type SaldoParte,
} from '@/lib/atelierSaldoPrestador';
import { bucketsFor } from '@/hooks/useAtelierTamanho';
import { gradeToTamanho, tamanhoToGrade } from '@/lib/atelierTamanho';

const NOW = new Date('2026-12-02T12:00:00-03:00');

function parte(over: Partial<SaldoParte> = {}): SaldoParte {
  return {
    partId: 'p1', jobId: 'j1', contractorId: 'c1', contractorName: 'Claudio',
    serviceOrderId: 'so1', orderNumber: 'OS-00395', osStatus: 'Em Andamento',
    saleOrderNumber: 'PV-00255', referenceCode: 'SP143', color: 'NATURAL', sector: 'aviamento', sheetId: 's1',
    sentAt: '2026-11-24T09:00:00-03:00', returnOn: '2026-11-30',
    pairs: 960, receivedPairs: 640,
    grade: { '34': 80, '35': 80, '36': 160, '37': 240, '38': 160, '39': 160, '40': 80 },
    unitPrice: 1.2, receipts: { good: 640, defect: 0, loss: 0 },
    adjustedClosedGrade: {}, adjustedClosedPairs: 0, history: [],
    osQuantity: 960, osTotalValue: 1152, osRevision: 0, recibos: [],
    ...over,
  };
}

describe('parseSaldoPartes', () => {
  it('lê o payload da RPC e descarta linha sem id', () => {
    const rows = parseSaldoPartes([
      { part_id: 'a', job_id: 'j', contractor_name: 'Silvio', sector: 'costura_cabedal', pairs: '420', received_pairs: 0, grade: { '25': 35, '26': '35', x: 0 } },
      { job_id: 'sem-parte' },
      null,
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ partId: 'a', pairs: 420, contractorName: 'Silvio', grade: { '25': 35, '26': 35 } });
    expect(parseSaldoPartes('erro')).toEqual([]);
  });
});

describe('saldo por numeração e por tamanho', () => {
  it('sem tamanho gravado, reparte o que voltou proporcional e marca estimado', () => {
    const p = parte();
    const saldo = saldoPorNumeracao(p);
    expect(Object.values(saldo.grade).reduce((a, b) => a + b, 0)).toBe(320);
    expect(saldo.estimado).toBe(true);
    const buckets = bucketsFor(undefined, null, Object.keys(p.grade));
    expect(buckets.map((b) => b.label)).toEqual(['Pares']);
  });

  it('com a faixa da ficha mostra P/M/G e o total fecha', () => {
    const p = parte();
    const buckets = [
      { label: 'P', sizes: ['34', '35'] },
      { label: 'M', sizes: ['36', '37'] },
      { label: 'G', sizes: ['38', '39', '40'] },
    ];
    expect(gradeToTamanho(p.grade, buckets)).toEqual({ P: 160, M: 400, G: 400 });
    const aberto = gradeToTamanho(saldoPorNumeracao(p).grade, buckets);
    expect(aberto.P + aberto.M + aberto.G).toBe(320);
  });

  it('tamanho gravado no ajuste não é estimado', () => {
    const p = parte({ pairs: 100, receivedPairs: 40, grade: { '36': 60, '38': 40 }, adjustedClosedGrade: { '36': 40 }, adjustedClosedPairs: 40 });
    const saldo = saldoPorNumeracao(p);
    expect(saldo.grade).toEqual({ '36': 20, '38': 40 });
    expect(saldo.estimado).toBe(false);
  });

  it('tamanho digitado vira numeração sem passar do saldo', () => {
    const p = parte();
    const buckets = [
      { label: 'P', sizes: ['34', '35'] },
      { label: 'M', sizes: ['36', '37'] },
      { label: 'G', sizes: ['38', '39', '40'] },
    ];
    const grade = tamanhoToGrade({ M: 100 }, saldoPorNumeracao(p).grade, buckets);
    expect(Object.values(grade).reduce((a, b) => a + b, 0)).toBe(100);
    expect(Object.keys(grade).every((k) => ['36', '37'].includes(k))).toBe(true);
  });
});

describe('prazos', () => {
  it('conta dias com o prestador e atraso', () => {
    expect(diasComPrestador('2026-11-24T09:00:00-03:00', NOW)).toBe(8);
    expect(diasDeAtraso('2026-11-30', NOW)).toBe(2);
    expect(diasDeAtraso('2026-12-04', NOW)).toBe(-2);
    expect(diasDeAtraso(null, NOW)).toBeNull();
  });
});

describe('filtros, grupos e totais', () => {
  const partes = [
    parte(),
    parte({ partId: 'p2', contractorId: 'c2', contractorName: 'Silvio', orderNumber: 'OS-00392', saleOrderNumber: 'PV-00250', referenceCode: 'I90', color: 'OFF WHITE', sector: 'costura_cabedal', pairs: 588, receivedPairs: 0, returnOn: '2026-12-04' }),
    parte({ partId: 'p3', contractorId: 'c2', contractorName: 'Silvio', orderNumber: 'OS-00393', saleOrderNumber: 'PV-00250', referenceCode: 'I701', color: 'CHAMPAGNE', sector: 'costura_cabedal', pairs: 420, receivedPairs: 0, returnOn: '2026-12-04' }),
  ];
  it('filtra por prestador, serviço, pedido e busca digitada', () => {
    expect(filtrarPartes(partes, { ...FILTRO_VAZIO, contractorId: 'c2' })).toHaveLength(2);
    expect(filtrarPartes(partes, { ...FILTRO_VAZIO, servico: 'aviamento' })).toHaveLength(1);
    expect(filtrarPartes(partes, { ...FILTRO_VAZIO, pedido: 'PV-00250' })).toHaveLength(2);
    expect(filtrarPartes(partes, { ...FILTRO_VAZIO, busca: 'i90 silvio' }).map((p) => p.partId)).toEqual(['p2']);
    expect(filtrarPartes(partes, { ...FILTRO_VAZIO, busca: 'champagne' }).map((p) => p.partId)).toEqual(['p3']);
  });
  it('agrupa por prestador com totais e atrasados', () => {
    const grupos = agruparPorPrestador(partes, NOW);
    expect(grupos.map((g) => g.contractorName)).toEqual(['Claudio', 'Silvio']);
    expect(grupos[0].totais).toMatchObject({ envios: 1, enviados: 960, voltaram: 640, emAberto: 320, atrasados: 1 });
    expect(grupos[1].totais).toMatchObject({ envios: 2, enviados: 1008, emAberto: 1008, atrasados: 0 });
  });
});

describe('validarAjuste', () => {
  const base = { kind: 'receber_parcial' as const, pairs: 100, reason: 'Prestador devolveu parte' };
  it('exige quantidade, motivo e respeita o saldo em aberto', () => {
    const p = parte();
    expect(validarAjuste(p, base)).toBeNull();
    expect(validarAjuste(p, { ...base, pairs: 0 })?.campo).toBe('pairs');
    expect(validarAjuste(p, { ...base, pairs: 321 })?.campo).toBe('pairs');
    expect(validarAjuste(p, { ...base, pairs: 320, defect: 1 })?.campo).toBe('pairs');
    expect(validarAjuste(p, { ...base, reason: ' ab ' })?.campo).toBe('reason');
  });
  it('transferência pede destino diferente', () => {
    const p = parte();
    const t = { kind: 'transferir' as const, pairs: 50, reason: 'Atraso do prestador' };
    expect(validarAjuste(p, t)?.campo).toBe('destino');
    expect(validarAjuste(p, { ...t, targetContractorId: 'c1' })?.campo).toBe('destino');
    expect(validarAjuste(p, { ...t, targetContractorId: 'c9' })).toBeNull();
  });
  it('OS concluída não aceita ajuste', () => {
    expect(validarAjuste(parte({ osStatus: 'Concluído' }), base)?.campo).toBe('os');
  });
});

describe('efeitos e RPC', () => {
  it('cada ajuste descreve OS/recibo, kit, contas e saldo', () => {
    for (const kind of Object.keys(AJUSTES) as Array<keyof typeof AJUSTES>) {
      const linhas = efeitosDoAjuste(parte(), { kind, pairs: 80, reason: 'x', targetContractorId: 'c9' }, 'MARCO');
      expect(linhas.map((l) => l.area)).toEqual(['OS e recibo', 'Kit do prestador', 'Contas a pagar', 'Saldo e produção', 'Histórico']);
    }
  });
  it('devolução calcula o título dos pares bons; perda não gera título', () => {
    const dev = efeitosDoAjuste(parte(), { kind: 'receber_parcial', pairs: 100, reason: 'x' });
    expect(dev.find((l) => l.area === 'Contas a pagar')?.texto).toContain('120,00');
    const perda = efeitosDoAjuste(parte(), { kind: 'cancelar_saldo', pairs: 320, reason: 'x' });
    expect(perda.find((l) => l.area === 'Saldo e produção')?.texto).toMatch(/voltam para "a enviar"/);
    expect(perda.find((l) => l.area === 'Contas a pagar')?.texto).toMatch(/descontado no próximo fechamento/);
  });
  it('monta os argumentos da RPC sem destino fora da transferência', () => {
    const p = parte();
    expect(montarAjusteRpc(p, { kind: 'cancelar_saldo', pairs: 10, reason: ' perda ', targetContractorId: 'c9' }, { '36': 10 })).toEqual({
      p_part_id: 'p1', p_action: 'cancelar_saldo', p_reason: 'perda', p_receipt_id: null, p_grade: { '36': 10 }, p_target_contractor: null, p_defect: 0, p_target_price: null, p_debit_per_pair: null,
    });
    expect(montarAjusteRpc(p, { kind: 'transferir', pairs: 10, reason: 'x', targetContractorId: 'c9' }, { '36': 10 }).p_target_contractor).toBe('c9');
    expect(paresEmAberto(p)).toBe(320);
  });
});


describe('desfazer devolução e prévia do ajuste', () => {
  const recibo = { id: 'r1', pairs: 40, defect: 0, loss: 0, createdAt: '2026-11-30T10:00:00-03:00', finMode: 'cancela_titulo', finAmount: 48, finSettlement: null };
  const base = { kind: 'estornar_devolucao' as const, pairs: 0, reason: 'Lancei errado', receiptId: 'r1' };

  it('exige escolher a devolução e bloqueia fechamento ainda não pago', () => {
    const p = parte({ recibos: [recibo] });
    expect(validarAjuste(p, { ...base, receiptId: null })).not.toBeNull();
    expect(validarAjuste(p, base)).toBeNull();
    const fechada = parte({ recibos: [{ ...recibo, finMode: 'bloqueia_fechamento', finSettlement: 'FE-001' }] });
    expect(validarAjuste(fechada, base)?.mensagem).toMatch(/Cancele o fechamento/);
  });

  it('manda o id do recibo só no desfazer', () => {
    expect(montarAjusteRpc(parte({ recibos: [recibo] }), base, {}).p_receipt_id).toBe('r1');
    expect(montarAjusteRpc(parte(), { kind: 'reduzir_envio', pairs: 10, reason: 'x y z', receiptId: 'r1' }, { '37': 10 }).p_receipt_id).toBeNull();
  });

  it('lê a prévia e monta antes → depois de OS, financeiro e saldo', () => {
    const prev = parsePrevia({
      ok: true, pairs: 200,
      os: { order_number: 'OS-00391', qty_before: 360, qty_after: 160, value_before: 432, value_after: 192, unit_price: 1.2, revision_after: 2, closes: false, reprint: true },
      financeiro: { a_pagar_before: 432, a_pagar_after: 192, titulos_abertos_before: 144, titulos_abertos_after: 144, pago_ou_fechado: 0, fechamentos: 0, credito_proximo_fechamento: -48, nota: null },
      saldo: { em_aberto_before: 240, em_aberto_after: 40, a_enviar_before: 0, a_enviar_after: 200, liberada_before: 0, liberada_after: 0 },
    });
    expect(prev?.ok).toBe(true);
    const grupos = resumoDaPrevia(prev!, 'PATRÍCIA');
    expect(grupos.map((g) => g.titulo)).toEqual(['OS OS-00391 · PATRÍCIA', 'Financeiro de PATRÍCIA', 'Saldo e estoque']);
    const os = grupos[0].linhas;
    expect(os[0].antes).toContain('360');
    expect(os[0].depois).toContain('160');
    expect(grupos[1].linhas.some((l) => /Débito/.test(l.depois))).toBe(true);
    expect(grupos[0].nota).toMatch(/reimpressa/);
  });

  it('prévia com erro volta ok=false com a mensagem', () => {
    const prev = parsePrevia({ ok: false, erro: 'OS concluída' });
    expect(prev).toMatchObject({ ok: false, erro: 'OS concluída' });
    expect(resumoDaPrevia(prev!, 'X')).toEqual([]);
    expect(parsePrevia(null)).toBeNull();
  });
});


describe('decisões do Leonardo: tarifa do destino, perda com débito e OS travada', () => {
  it('OS concluída trava qualquer ajuste com mensagem clara', () => {
    const p = parte({ osStatus: 'Concluído' });
    expect(validarAjuste(p, { kind: 'receber_parcial', pairs: 10, reason: 'voltou parte' })?.mensagem).toMatch(/concluída: ajustes travados/);
    expect(osTravadaMensagem(p)).toMatch(/OS-00395 está concluída/);
  });

  it('manda o preço do destino só na transferência e o débito só no cancelar', () => {
    const t = montarAjusteRpc(parte(), { kind: 'transferir', pairs: 10, reason: 'atraso', targetContractorId: 'c9', targetPrice: 2.5 }, { '36': 10 });
    expect(t.p_target_price).toBe(2.5);
    expect(t.p_debit_per_pair).toBeNull();
    const c = montarAjusteRpc(parte(), { kind: 'cancelar_saldo', pairs: 10, reason: 'perda', debitPerPair: 3.5 }, { '36': 10 });
    expect(c.p_debit_per_pair).toBe(3.5);
    expect(c.p_target_price).toBeNull();
  });

  it('prévia da transferência mostra o valor da OS de destino pela tarifa dele, e pede o preço se faltar', () => {
    const ok = parsePrevia({
      ok: true, pairs: 10,
      os: { order_number: 'OS-00391', qty_before: 360, qty_after: 350, value_before: 432, value_after: 420, unit_price: 1.2, revision_after: 2, closes: false, reprint: true },
      destino: { contractor_name: 'MARCO', nova_os: true, qty_before: 0, qty_after: 10, value_before: 0, value_after: 25, unit_price: 2.5, price_source: 'manual', precisa_preco: false },
      financeiro: { a_pagar_before: 288, a_pagar_after: 276, titulos_abertos_before: 144, titulos_abertos_after: 144, pago_ou_fechado: 0, fechamentos: 0, credito_proximo_fechamento: 0, nota: null },
      saldo: { em_aberto_before: 240, em_aberto_after: 230, a_enviar_before: 0, a_enviar_after: 0, producao_liberada_before: 120, producao_liberada_after: 120 },
    });
    const g = resumoDaPrevia(ok!, 'PATRÍCIA');
    const dest = g.find((x) => /MARCO/.test(x.titulo));
    expect(dest?.linhas.some((l) => l.label === 'Valor da OS' && /25/.test(l.depois))).toBe(true);
    expect(dest?.linhas.some((l) => /Tarifa/.test(l.label) && /2,50/.test(l.depois))).toBe(true);

    const falta = parsePrevia({
      ok: true, pairs: 10, os: ok!.os, financeiro: ok!.financeiro, saldo: ok!.saldo,
      destino: { contractor_name: 'MARCO', nova_os: true, qty_before: 0, qty_after: 10, value_before: 0, value_after: null, unit_price: null, price_source: null, precisa_preco: true },
    });
    const f = resumoDaPrevia(falta!, 'PATRÍCIA').find((x) => /MARCO/.test(x.titulo));
    expect(f?.linhas.some((l) => /falta o R\$\/par/.test(l.depois))).toBe(true);
    expect(f?.nota).toMatch(/não tem tarifa/);
  });

  it('prévia do cancelar mostra débito no fechamento e pares voltando a enviar', () => {
    const prev = parsePrevia({
      ok: true, pairs: 10,
      os: { order_number: 'OS-00391', qty_before: 360, qty_after: 350, value_before: 432, value_after: 420, unit_price: 1.2, revision_after: 2, closes: false, reprint: true },
      financeiro: { a_pagar_before: 288, a_pagar_after: 276, titulos_abertos_before: 144, titulos_abertos_after: 144, pago_ou_fechado: 0, fechamentos: 0, credito_proximo_fechamento: -35, nota: null },
      perda: { enabled: true, base: 'custo_kit', pairs: 10, per_pair: 3.5, service_per_pair: 0, kit_per_pair: 3.5, amount: 35, source: 'manual', precisa_valor: false, nota: null },
      saldo: { em_aberto_before: 240, em_aberto_after: 230, a_enviar_before: 0, a_enviar_after: 10, producao_liberada_before: 120, producao_liberada_after: 120 },
    });
    const g = resumoDaPrevia(prev!, 'PATRÍCIA');
    expect(g.find((x) => /Débito de perda/.test(x.titulo))?.linhas.some((l) => /35/.test(l.depois))).toBe(true);
    expect(g.find((x) => x.titulo === 'Saldo e estoque')?.linhas.find((l) => /A enviar/.test(l.label))).toMatchObject({ depois: expect.stringContaining('10') });
    expect(efeitosDoAjuste(parte(), { kind: 'cancelar_saldo', pairs: 10, reason: 'perda' }).some((e) => /voltam para "a enviar"/.test(e.texto))).toBe(true);
  });
});
