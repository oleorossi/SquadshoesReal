import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { COMPRA_USOS } from '@/lib/compraUso';
import {
  BUSCA_PARAM_KEYS,
  FILTROS_VAZIOS,
  USOS_BUSCA,
  alvoDeFalta,
  alvoMatches,
  buscaTemRecorte,
  chipsDaBusca,
  copyBuscaAvancadaParams,
  escreverBusca,
  fornecedorDaOc,
  grupoPassaNaBusca,
  lerBusca,
  montarAlvo,
  resumoBusca,
  usosDeItens,
  type BuscaFiltros,
  type EntradaOcBusca,
  type GrupoBusca,
} from '@/lib/buscaAvancadaOc';

function oc(partial: Partial<EntradaOcBusca> & Pick<EntradaOcBusca, 'id' | 'numero'>): EntradaOcBusca {
  return {
    supplierId: 'forn-1',
    supplierName: 'Curtume Sul',
    notes: '',
    status: 'approved',
    total: 1000,
    createdAt: '2026-12-01T10:00:00-03:00',
    promisedDate: '2026-12-20',
    sourceType: 'per_pv',
    pvs: [{ numero: 'PV-00268', cliente: 'Loja Centro', status: 'Em Produção', inativo: false }],
    itens: [{ name: 'Napa Soft', sku: 'NAP-1', category: 'Cabedal', color: 'PRETO' }],
    ...partial,
  };
}

function filtros(partial: Partial<BuscaFiltros> = {}): BuscaFiltros {
  return { ...FILTROS_VAZIOS, ...partial };
}

describe('busca avançada de OC', () => {
  it('sem recorte deixa a OC passar e o resumo ignora cancelada e PV morto', () => {
    const viva = montarAlvo(oc({ id: 'a', numero: 'OC-01399', total: 100 }));
    const cancelada = montarAlvo(oc({ id: 'b', numero: 'OC-0002', status: 'cancelled', total: 50 }));
    const pvMorto = montarAlvo(oc({
      id: 'c',
      numero: 'OC-0003',
      total: 25,
      pvs: [{ numero: 'PV-1', cliente: 'X', status: 'Cancelado', inativo: true }],
    }));
    expect(buscaTemRecorte(FILTROS_VAZIOS)).toBe(false);
    expect(buscaTemRecorte(filtros({ incluirAntigas: true }))).toBe(true);
    expect(chipsDaBusca(filtros({ incluirAntigas: true })).map((chip) => chip.id)).toContain('antigas');
    expect(alvoMatches(cancelada, filtros({ incluirAntigas: true }))).toBe(true);
    expect(alvoMatches(viva, FILTROS_VAZIOS)).toBe(true);
    expect(resumoBusca([viva, cancelada, pvMorto], FILTROS_VAZIOS)).toEqual({ quantidade: 1, total: 100 });
    expect(resumoBusca([viva, cancelada, pvMorto], filtros({ incluirAntigas: true })).quantidade).toBe(3);
  });

  it('soma os filtros e casa texto, fornecedor a definir, uso, status, período e valor', () => {
    const alvo = montarAlvo(oc({
      id: 'a',
      numero: 'OC-01400',
      supplierId: null,
      supplierName: '',
      notes: 'Pedido de tiras',
      status: 'parcial',
      total: 800,
      createdAt: '2026-11-15T08:00:00Z',
      promisedDate: '2026-12-10',
      itens: [{ name: 'Elástico 6mm', category: 'Componente', color: 'PRETO' }],
    }));
    expect(fornecedorDaOc(null, 'qualquer')).toBe('A definir');
    expect(alvo.fornecedor).toBe('A definir');
    expect(usosDeItens(alvo.materiais.length ? [{ name: 'Elástico', category: 'Componente' }] : [], 'Pedido de tiras', null))
      .toEqual(expect.arrayContaining(['Tiras', 'Outros']));
    expect(alvo.usos).toEqual(expect.arrayContaining(['Tiras', 'Outros']));

    const cheio = filtros({
      texto: 'pedido tiras',
      pedido: 'pv-00268 centro',
      material: 'elastico',
      fornecedores: ['A definir'],
      usos: ['Tiras'],
      statusOc: ['parcial'],
      statusPv: ['Em Produção'],
      emissaoDe: '2026-11-01',
      emissaoAte: '2026-11-30',
      entregaDe: '2026-12-01',
      entregaAte: '2026-12-31',
      valorMin: 100,
      valorMax: 800,
    });
    expect(alvoMatches(alvo, cheio)).toBe(true);
    expect(alvoMatches(alvo, { ...cheio, fornecedores: ['Curtume Sul'] })).toBe(false);
    expect(alvoMatches(alvo, { ...cheio, usos: ['Cabedal'] })).toBe(false);
    expect(alvoMatches(alvo, { ...cheio, valorMin: 801 })).toBe(false);
    expect(alvoMatches(alvo, { ...cheio, emissaoDe: '2026-12-01' })).toBe(false);
    expect(alvoMatches(alvo, { ...cheio, statusPv: ['Faturado'] })).toBe(false);
  });

  it('a busca por texto acha OC, PV, fornecedor, material e observação', () => {
    const alvo = montarAlvo(oc({ id: 'a', numero: 'OC-01396', notes: 'Pedido de tiras' }));
    expect(alvoMatches(alvo, filtros({ texto: 'OC-01396' }))).toBe(true);
    expect(alvoMatches(alvo, filtros({ texto: 'pv-00268' }))).toBe(true);
    expect(alvoMatches(alvo, filtros({ texto: 'curtume' }))).toBe(true);
    expect(alvoMatches(alvo, filtros({ texto: 'napa preto' }))).toBe(true);
    expect(alvoMatches(alvo, filtros({ texto: 'pedido de tiras' }))).toBe(true);
    expect(alvoMatches(alvo, filtros({ material: 'napa' }))).toBe(true);
    expect(alvoMatches(alvo, filtros({ material: 'loja centro' }))).toBe(false);
  });

  it('esconde cancelada no recorte, salvo o checkbox ou o status cancelada', () => {
    const cancelada = montarAlvo(oc({ id: 'b', numero: 'OC-9', status: 'canceled', total: 10 }));
    expect(alvoMatches(cancelada, filtros({ texto: 'OC-9' }))).toBe(false);
    expect(alvoMatches(cancelada, filtros({ texto: 'OC-9', incluirAntigas: true }))).toBe(true);
    expect(alvoMatches(cancelada, filtros({ statusOc: ['cancelled'] }))).toBe(true);
    expect(resumoBusca([cancelada], filtros({ texto: 'OC-9' })).quantidade).toBe(0);
    expect(resumoBusca([cancelada], filtros({ texto: 'OC-9', incluirAntigas: true })).total).toBe(10);
  });

  it('o resumo soma OC de qualquer origem e o checkbox sozinho é um recorte', () => {
    const porPedido = montarAlvo(oc({ id: 'pv', numero: 'OC-PV', sourceType: 'per_pv', total: 100 }));
    const manual = montarAlvo(oc({ id: 'man', numero: 'OC-MAN', sourceType: 'manual', total: 200, pvs: [] }));
    const tira = montarAlvo(oc({
      id: 'tira',
      numero: 'OC-TIRA',
      sourceType: 'strap_demand',
      total: 300,
      notes: 'Pedido de tiras',
      pvs: [],
    }));
    const prep = montarAlvo(oc({ id: 'prep', numero: 'OC-PREP', sourceType: 'cabedal_prep', total: 400, pvs: [] }));
    const tiraCancelada = montarAlvo(oc({
      id: 'tira-x',
      numero: 'OC-TIRA-X',
      sourceType: 'strap_demand',
      status: 'cancelled',
      total: 50,
      notes: 'Pedido de tiras',
      pvs: [],
    }));
    const todas = [porPedido, manual, tira, prep, tiraCancelada];

    expect(resumoBusca(todas, FILTROS_VAZIOS)).toEqual({ quantidade: 4, total: 1000 });
    expect(resumoBusca(todas, filtros({ texto: 'tiras' }))).toEqual({ quantidade: 1, total: 300 });
    expect(resumoBusca(todas, filtros({ incluirAntigas: true })).quantidade).toBe(5);
    expect(resumoBusca(todas, filtros({ incluirAntigas: true, texto: 'tiras' })).quantidade).toBe(2);
    expect(alvoMatches(tiraCancelada, filtros({ incluirAntigas: true }))).toBe(true);
    expect(buscaTemRecorte(filtros({ incluirAntigas: true }))).toBe(true);
  });

  it('OC manual sem PV não vira antiga; por pedido sem PV vira', () => {
    const manual = montarAlvo(oc({ id: 'm', numero: 'OC-M', sourceType: 'manual', pvs: [] }));
    const porPedido = montarAlvo(oc({ id: 'p', numero: 'OC-P', sourceType: 'per_pv', pvs: [] }));
    expect(manual.antiga).toBe(false);
    expect(porPedido.antiga).toBe(true);
    expect(alvoMatches(porPedido, filtros({ texto: 'OC-P' }))).toBe(false);
    expect(alvoMatches(manual, filtros({ texto: 'OC-M' }))).toBe(true);
  });

  it('uso da ficha vence a categoria do estoque', () => {
    const alvo = montarAlvo(oc({
      id: 'a',
      numero: 'OC-1',
      itens: [{ name: 'Napa Soft', category: 'Cabedal' }],
      usos: ['Forração'],
    }));
    expect(alvo.usos).toEqual(['Forração']);
    expect(alvoMatches(alvo, filtros({ usos: ['Forração'] }))).toBe(true);
    expect(alvoMatches(alvo, filtros({ usos: ['Cabedal'] }))).toBe(false);
  });

  it('categoria vira o uso da aba Por tipo', () => {
    expect(usosDeItens([{ name: 'Sola', category: 'Solado' }], '', null)).toEqual(['Outros']);
    expect(usosDeItens([{ name: 'Forro', category: 'Forração da Palmilha' }], '', null)).toEqual(['Forração']);
    expect(usosDeItens([{ name: 'Napa', category: 'Cabedal' }], '', 'strap_demand')).toEqual(['Cabedal', 'Tiras']);
    expect(USOS_BUSCA).toEqual(COMPRA_USOS);
  });

  it('grupo de Por tipo passa pelo uso, pelo PV ou pela OC', () => {
    const grupo: GrupoBusca = {
      groupName: 'NAPA SOFT',
      usos: [{ uso: 'Forração', detalhe: 'Forração Palmilha' }],
      colors: [{
        productName: 'Napa Soft Preto',
        color: 'PRETO',
        pvs: [{
          pvNumber: 'PV-00268',
          clientName: 'Loja Centro',
          pvStatus: 'Aprovado',
          deliveryDate: '2026-12-18',
          neededAt: null,
          uso: 'Forração',
        }],
      }],
      ocs: [{
        purchaseOrderId: 'oc-1',
        poNumber: 'OC-01400',
        status: 'approved',
        supplierName: 'Curtume Sul',
        needDate: '2026-12-10',
        productName: 'Napa Soft Preto',
        color: 'PRETO',
        uso: 'Forração',
      }],
    };
    expect(grupoPassaNaBusca(grupo, filtros({ usos: ['Forração'], pedido: 'loja centro' }), null)).toBe(true);
    expect(grupoPassaNaBusca(grupo, filtros({ usos: ['Tiras'] }), null)).toBe(false);
    expect(grupoPassaNaBusca(grupo, filtros({ fornecedores: ['Curtume Sul'], statusOc: ['approved'] }), null)).toBe(true);
    expect(grupoPassaNaBusca(grupo, filtros({ fornecedores: ['Outro'] }), null)).toBe(false);
    expect(grupoPassaNaBusca(grupo, FILTROS_VAZIOS, null)).toBe(true);
  });

  it('falta de material casa PV e cliente e não inventa uso', () => {
    const falta = alvoDeFalta({
      productName: 'Solado 01',
      color: 'PRETO',
      pvs: [{ orderNumber: 'PV-00151', clientName: 'Agito', deliveryDeadline: '2026-12-22' }],
    });
    expect(alvoMatches(falta, filtros({ material: 'solado', pedido: 'agito' }))).toBe(true);
    expect(alvoMatches(falta, filtros({ usos: ['Outros'] }))).toBe(false);
    expect(alvoMatches(falta, filtros({ entregaDe: '2026-12-20', entregaAte: '2026-12-31' }))).toBe(true);
    expect(alvoMatches(falta, filtros({ valorMin: 1 }))).toBe(false);
  });

  it('a URL guarda e devolve o recorte, e o chip tira só o seu filtro', () => {
    const params = new URLSearchParams('aba=por-pedido&q=ignora');
    escreverBusca(params, filtros({
      texto: 'tiras',
      fornecedores: ['A definir', 'Curtume Sul'],
      usos: ['Tiras', 'Cabedal'],
      statusOc: ['draft', 'approved'],
      statusPv: ['Em Produção', 'Faturado'],
      emissaoDe: '2026-01-01',
      valorMax: 1500.5,
      incluirAntigas: true,
    }));
    expect(params.get('aba')).toBe('por-pedido');
    expect(params.get('q')).toBe('ignora');
    const lido = lerBusca(params);
    expect(lido.texto).toBe('tiras');
    expect(lido.fornecedores).toEqual(['A definir', 'Curtume Sul']);
    expect(lido.usos).toEqual(['Cabedal', 'Tiras']);
    expect(lido.statusOc).toEqual(['draft', 'approved']);
    expect(lido.statusPv).toEqual(['Em Produção', 'Faturado']);
    expect(lido.emissaoDe).toBe('2026-01-01');
    expect(lido.valorMax).toBe(1500.5);
    expect(lido.incluirAntigas).toBe(true);
    expect(lerBusca(new URLSearchParams('ba_st=lixo&ba_min=-1&ba_emi0=ontem')).statusOc).toEqual([]);
    expect(lerBusca(new URLSearchParams('ba_min=-1')).valorMin).toBeNull();

    const semFornecedor = chipsDaBusca(lido).find((chip) => chip.id === 'forn:A definir');
    expect(semFornecedor?.sem.fornecedores).toEqual(['Curtume Sul']);
    expect(semFornecedor?.sem.texto).toBe('tiras');
    const limpo = new URLSearchParams(params);
    escreverBusca(limpo, FILTROS_VAZIOS);
    expect(limpo.get('aba')).toBe('por-pedido');
    expect([...limpo.keys()].some((chave) => chave.startsWith('ba_'))).toBe(false);
  });

  it('copiar a busca não leva o filtro da aba e a troca de aba não apaga a busca', () => {
    const origem = new URLSearchParams();
    escreverBusca(origem, filtros({ texto: 'OC-1', fornecedores: ['A definir'] }));
    origem.set('pv', 'PV-00268');
    const destino = new URLSearchParams('aba=itens');
    copyBuscaAvancadaParams(origem, destino);
    expect(destino.get('aba')).toBe('itens');
    expect(destino.get('pv')).toBeNull();
    expect(lerBusca(destino).texto).toBe('OC-1');
    expect(lerBusca(destino).fornecedores).toEqual(['A definir']);

    const pagina = readFileSync(resolve('src/pages/OrdensCompra.tsx'), 'utf8');
    const bloco = pagina.match(/clearOnChange:\s*\[([\s\S]*?)\]/)?.[1] ?? '';
    for (const chave of BUSCA_PARAM_KEYS) expect(bloco).not.toContain(`'${chave}'`);
  });
});
