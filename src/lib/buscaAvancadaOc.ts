/**
 * Busca avançada das Ordens de compra.
 *
 * Os filtros se somam (AND) e valem em todas as abas. A lista filtra no
 * cliente, em cima das OCs já carregadas. Nada aqui grava no banco.
 *
 * Dentro de um filtro com várias opções (fornecedores, usos, status) basta
 * uma delas. "Canceladas/antigas" segue o recorte da aba Por pedido: OC
 * cancelada, ou OC por pedido cujo PV sumiu, foi excluído ou está cancelado.
 */

import { COMPRA_USOS, type CompraUso } from '@/lib/compraUso';
import { NO_SUPPLIER_LABEL } from '@/lib/purchaseItemLines';
import { isCancelledOcStatus, isInactiveSaleOrder } from '@/lib/perPvPurchaseOrderList';
import { STATUS_OPTIONS } from '@/components/sale-orders/saleOrderListConstants';
import { searchMatchesAllTerms } from '@/lib/searchUtils';

export const FORNECEDOR_A_DEFINIR = NO_SUPPLIER_LABEL;

/** Usos da aba Por tipo. A busca não inventa outro vocabulário. */
export const USOS_BUSCA: readonly CompraUso[] = COMPRA_USOS;

export const STATUS_OC_OPCOES = [
  { value: 'draft', label: 'Rascunho' },
  { value: 'suggested', label: 'Sugerida' },
  { value: 'pending', label: 'Pendente' },
  { value: 'approved', label: 'Aprovada' },
  { value: 'sent', label: 'Enviada' },
  { value: 'parcial', label: 'Recebida parcial' },
  { value: 'received', label: 'Recebida' },
  { value: 'cancelled', label: 'Cancelada' },
] as const;

export type StatusOcBusca = (typeof STATUS_OC_OPCOES)[number]['value'];

export const STATUS_PV_OPCOES = STATUS_OPTIONS;

const STATUS_OC_VALIDOS = new Set<string>(STATUS_OC_OPCOES.map((o) => o.value));
const STATUS_PV_VALIDOS = new Set<string>(STATUS_PV_OPCOES);

const STATUS_OC_ALIAS: Record<string, StatusOcBusca> = {
  draft: 'draft',
  rascunho: 'draft',
  suggested: 'suggested',
  sugerida: 'suggested',
  pending: 'pending',
  pendente: 'pending',
  approved: 'approved',
  aprovada: 'approved',
  sent: 'sent',
  enviada: 'sent',
  parcial: 'parcial',
  partial: 'parcial',
  received: 'received',
  recebida: 'received',
  cancelled: 'cancelled',
  canceled: 'cancelled',
  cancelada: 'cancelled',
};

export const BUSCA_PARAM = {
  texto: 'ba_q',
  pedido: 'ba_pv',
  material: 'ba_mat',
  fornecedor: 'ba_forn',
  uso: 'ba_uso',
  statusOc: 'ba_st',
  statusPv: 'ba_pvst',
  emissaoDe: 'ba_emi0',
  emissaoAte: 'ba_emi1',
  entregaDe: 'ba_ent0',
  entregaAte: 'ba_ent1',
  valorMin: 'ba_min',
  valorMax: 'ba_max',
  antigas: 'ba_old',
} as const;

export const BUSCA_PARAM_KEYS = Object.values(BUSCA_PARAM);

export interface BuscaFiltros {
  texto: string;
  pedido: string;
  material: string;
  fornecedores: string[];
  usos: CompraUso[];
  statusOc: StatusOcBusca[];
  statusPv: string[];
  emissaoDe: string | null;
  emissaoAte: string | null;
  entregaDe: string | null;
  entregaAte: string | null;
  valorMin: number | null;
  valorMax: number | null;
  incluirAntigas: boolean;
}

export const FILTROS_VAZIOS: BuscaFiltros = {
  texto: '',
  pedido: '',
  material: '',
  fornecedores: [],
  usos: [],
  statusOc: [],
  statusPv: [],
  emissaoDe: null,
  emissaoAte: null,
  entregaDe: null,
  entregaAte: null,
  valorMin: null,
  valorMax: null,
  incluirAntigas: false,
};

export interface PvBusca {
  numero: string;
  cliente: string;
  status: string;
  inativo: boolean;
}

export interface ItemBusca {
  name: string;
  sku?: string | null;
  category?: string | null;
  color?: string | null;
}

export interface EntradaOcBusca {
  id: string;
  numero: string;
  supplierId?: string | null;
  supplierName?: string | null;
  notes?: string | null;
  status?: string | null;
  total?: number | null;
  createdAt?: string | null;
  promisedDate?: string | null;
  sourceType?: string | null;
  pvs?: PvBusca[];
  itens?: ItemBusca[];
  /** Quando a aba Por tipo já classificou a OC, esse uso vence a categoria. */
  usos?: CompraUso[];
  /** false = linha que não é uma OC (falta, grupo sem ordem). */
  eOc?: boolean;
}

export interface OcBuscaAlvo {
  id: string;
  numeros: string[];
  fornecedor: string | null;
  notas: string;
  status: StatusOcBusca | null;
  total: number | null;
  emitidaEm: string | null;
  previsoes: string[];
  pvs: { numero: string; cliente: string; status: string }[];
  materiais: string[];
  usos: CompraUso[];
  canalPorPedido: boolean;
  cancelada: boolean;
  antiga: boolean;
}

export interface BuscaChip {
  id: string;
  rotulo: string;
  sem: BuscaFiltros;
}

export interface GrupoBusca {
  groupName: string;
  usos: { uso: string; detalhe?: string | null }[];
  colors: {
    productName: string;
    color: string | null;
    pvs: {
      pvNumber: string | null;
      clientName: string | null;
      pvStatus: string;
      deliveryDate: string | null;
      neededAt: string | null;
      uso: string;
    }[];
  }[];
  ocs: {
    purchaseOrderId: string;
    poNumber: string | null;
    status: string;
    supplierName: string | null;
    needDate: string | null;
    productName: string;
    color: string | null;
    uso: string;
  }[];
}

const MOEDA = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

export function normalizarStatusOc(status: string | null | undefined): StatusOcBusca | null {
  const chave = (status || '').trim().toLowerCase();
  return STATUS_OC_ALIAS[chave] ?? null;
}

export function pvEstaInativo(pv: { status?: string | null; deleted_at?: string | null } | null | undefined): boolean {
  if (!pv) return true;
  return isInactiveSaleOrder({ id: '', status: pv.status ?? null, deleted_at: pv.deleted_at ?? null });
}

export function fornecedorDaOc(
  supplierId: string | null | undefined,
  supplierName: string | null | undefined,
): string {
  if (!supplierId) return FORNECEDOR_A_DEFINIR;
  const nome = (supplierName || '').trim();
  return nome || FORNECEDOR_A_DEFINIR;
}

export function diaIso(valor: string | null | undefined): string | null {
  if (!valor) return null;
  const m = String(valor).match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

function usosDeCategoria(category: string | null | undefined): CompraUso[] {
  const cat = (category || '').trim().toLowerCase();
  if (!cat) return [];
  if (cat.includes('forr') || cat.includes('forro')) return ['Forração'];
  if (cat.includes('cabedal')) return ['Cabedal'];
  if (cat.includes('tira')) return ['Tiras'];
  if (
    cat.includes('solado')
    || cat.includes('palmilha')
    || cat.includes('embalag')
    || cat.includes('componente')
    || cat.includes('fachete')
    || cat.includes('aviamento')
  ) return ['Outros'];
  return ['Sem classificação'];
}

export function usosDeItens(
  itens: readonly ItemBusca[],
  notes: string | null | undefined,
  sourceType: string | null | undefined,
): CompraUso[] {
  const set = new Set<CompraUso>();
  if (sourceType === 'strap_demand' || /pedido de tiras/i.test(notes || '')) set.add('Tiras');
  for (const item of itens) {
    for (const uso of usosDeCategoria(item.category)) set.add(uso);
  }
  if (set.size === 0) set.add('Sem classificação');
  return COMPRA_USOS.filter((uso) => set.has(uso));
}

function usoConhecido(valor: string | null | undefined): CompraUso | null {
  const texto = (valor || '').trim();
  return (COMPRA_USOS as readonly string[]).includes(texto) ? texto as CompraUso : null;
}

function uniq<T>(valores: readonly T[]): T[] {
  return [...new Set(valores)];
}

export function montarAlvo(entrada: EntradaOcBusca): OcBuscaAlvo {
  const eOc = entrada.eOc !== false;
  const status = eOc ? normalizarStatusOc(entrada.status) : null;
  const cancelada = eOc && isCancelledOcStatus(entrada.status);
  const canalPorPedido = entrada.sourceType === 'per_pv';
  const pvs = (entrada.pvs ?? []).map((pv) => ({
    numero: (pv.numero || '').trim(),
    cliente: (pv.cliente || '').trim(),
    status: (pv.status || '').trim(),
  }));
  const semPvAtivo = canalPorPedido && (
    pvs.length === 0 || (entrada.pvs ?? []).every((pv) => pv.inativo)
  );
  const itens = entrada.itens ?? [];
  const usosInformados = (entrada.usos ?? []).filter((uso) => usoConhecido(uso));
  const usos = usosInformados.length
    ? COMPRA_USOS.filter((uso) => usosInformados.includes(uso))
    : (eOc ? usosDeItens(itens, entrada.notes, entrada.sourceType) : []);
  const prevista = diaIso(entrada.promisedDate);
  return {
    id: entrada.id,
    numeros: (entrada.numero || '').trim() ? [(entrada.numero || '').trim()] : [],
    fornecedor: eOc ? fornecedorDaOc(entrada.supplierId, entrada.supplierName) : null,
    notas: (entrada.notes || '').trim(),
    status,
    total: eOc && entrada.total != null && Number.isFinite(Number(entrada.total)) ? Number(entrada.total) : null,
    emitidaEm: eOc ? diaIso(entrada.createdAt) : null,
    previsoes: prevista ? [prevista] : [],
    pvs,
    materiais: uniq(itens.flatMap((item) => [item.name, item.sku, item.color, item.category].filter(Boolean) as string[])),
    usos,
    canalPorPedido,
    cancelada,
    antiga: cancelada || semPvAtivo,
  };
}

export function unirAlvos(base: OcBuscaAlvo, extra: OcBuscaAlvo): OcBuscaAlvo {
  const usos = COMPRA_USOS.filter((uso) => base.usos.includes(uso) || extra.usos.includes(uso));
  return {
    ...base,
    numeros: uniq([...base.numeros, ...extra.numeros].filter(Boolean)),
    fornecedor: base.fornecedor ?? extra.fornecedor,
    notas: base.notas || extra.notas,
    status: base.status ?? extra.status,
    total: base.total ?? extra.total,
    emitidaEm: base.emitidaEm ?? extra.emitidaEm,
    previsoes: uniq([...base.previsoes, ...extra.previsoes]),
    pvs: base.pvs.length ? base.pvs : extra.pvs,
    materiais: uniq([...base.materiais, ...extra.materiais]),
    usos: usos.length ? usos : base.usos,
    cancelada: base.cancelada || extra.cancelada,
    antiga: base.antiga || extra.antiga,
  };
}

function noPeriodo(dia: string | null, de: string | null, ate: string | null): boolean {
  if (!de && !ate) return true;
  if (!dia) return false;
  if (de && dia < de) return false;
  if (ate && dia > ate) return false;
  return true;
}

function statusPvIgual(a: string, b: string): boolean {
  return a.trim().toLocaleLowerCase('pt-BR') === b.trim().toLocaleLowerCase('pt-BR');
}

function excluidaPorAntiga(alvo: OcBuscaAlvo, filtros: BuscaFiltros, pularAntigas: boolean): boolean {
  if (pularAntigas || filtros.incluirAntigas || !alvo.antiga) return false;
  if (alvo.cancelada && filtros.statusOc.includes('cancelled')) return false;
  const querCancelado = filtros.statusPv.some((status) => status.toLowerCase().includes('cancel'));
  if (querCancelado && alvo.pvs.some((pv) => pv.status.toLowerCase().includes('cancel'))) return false;
  return true;
}

export interface AlvoMatchOptions {
  /** O toggle da aba Por pedido já decidiu mostrar o que estava oculto. */
  pularAntigas?: boolean;
}

export function alvoMatches(alvo: OcBuscaAlvo, filtros: BuscaFiltros, opcoes?: AlvoMatchOptions): boolean {
  if (excluidaPorAntiga(alvo, filtros, !!opcoes?.pularAntigas)) return false;
  const textos = [
    ...alvo.numeros,
    alvo.fornecedor,
    alvo.notas,
    ...alvo.materiais,
    ...alvo.usos,
    ...alvo.pvs.flatMap((pv) => [pv.numero, pv.cliente]),
  ];
  if (!searchMatchesAllTerms(filtros.texto, ...textos)) return false;
  if (!searchMatchesAllTerms(filtros.pedido, ...alvo.pvs.flatMap((pv) => [pv.numero, pv.cliente]))) return false;
  if (!searchMatchesAllTerms(filtros.material, ...alvo.materiais)) return false;
  if (filtros.fornecedores.length && (!alvo.fornecedor || !filtros.fornecedores.includes(alvo.fornecedor))) return false;
  if (filtros.usos.length && !alvo.usos.some((uso) => filtros.usos.includes(uso))) return false;
  if (filtros.statusOc.length && (!alvo.status || !filtros.statusOc.includes(alvo.status))) return false;
  if (filtros.statusPv.length && !alvo.pvs.some((pv) => filtros.statusPv.some((status) => statusPvIgual(pv.status, status)))) return false;
  if (!noPeriodo(alvo.emitidaEm, filtros.emissaoDe, filtros.emissaoAte)) return false;
  if ((filtros.entregaDe || filtros.entregaAte) && !alvo.previsoes.some((dia) => noPeriodo(dia, filtros.entregaDe, filtros.entregaAte))) return false;
  if (filtros.valorMin != null || filtros.valorMax != null) {
    if (alvo.total == null) return false;
    if (filtros.valorMin != null && alvo.total < filtros.valorMin) return false;
    if (filtros.valorMax != null && alvo.total > filtros.valorMax) return false;
  }
  return true;
}

export function buscaTemRecorte(filtros: BuscaFiltros): boolean {
  return !!(
    filtros.texto.trim()
    || filtros.pedido.trim()
    || filtros.material.trim()
    || filtros.fornecedores.length
    || filtros.usos.length
    || filtros.statusOc.length
    || filtros.statusPv.length
    || filtros.emissaoDe
    || filtros.emissaoAte
    || filtros.entregaDe
    || filtros.entregaAte
    || filtros.valorMin != null
    || filtros.valorMax != null
    || filtros.incluirAntigas
  );
}

/**
 * Conta toda OC que a busca deixa passar, de qualquer origem
 * (por pedido, tira, cabedal, manual…). Sem recorte, ficam de fora só as
 * canceladas e as por pedido cujo PV sumiu ou foi cancelado.
 */
export function resumoBusca(alvos: readonly OcBuscaAlvo[], filtros: BuscaFiltros): { quantidade: number; total: number } {
  const vistos = new Set<string>();
  let total = 0;
  for (const alvo of alvos) {
    if (vistos.has(alvo.id)) continue;
    const entra = buscaTemRecorte(filtros) ? alvoMatches(alvo, filtros) : !alvo.antiga;
    if (!entra) continue;
    vistos.add(alvo.id);
    total += alvo.total ?? 0;
  }
  return { quantidade: vistos.size, total };
}

function alvoSinteticoDoGrupo(grupo: GrupoBusca): OcBuscaAlvo {
  const usos = new Set<CompraUso>();
  const materiais = [grupo.groupName];
  const pvs: OcBuscaAlvo['pvs'] = [];
  const previsoes: string[] = [];
  for (const fatia of grupo.usos) {
    const uso = usoConhecido(fatia.uso);
    if (uso) usos.add(uso);
    if (fatia.detalhe) materiais.push(fatia.detalhe);
  }
  for (const cor of grupo.colors) {
    materiais.push(cor.productName);
    if (cor.color) materiais.push(cor.color);
    for (const pv of cor.pvs) {
      const uso = usoConhecido(pv.uso);
      if (uso) usos.add(uso);
      pvs.push({
        numero: (pv.pvNumber || '').trim(),
        cliente: (pv.clientName || '').trim(),
        status: (pv.pvStatus || '').trim(),
      });
      const entrega = diaIso(pv.deliveryDate) || diaIso(pv.neededAt);
      if (entrega) previsoes.push(entrega);
    }
  }
  for (const oc of grupo.ocs) {
    const uso = usoConhecido(oc.uso);
    if (uso) usos.add(uso);
    materiais.push(oc.productName);
    if (oc.color) materiais.push(oc.color);
    const necessidade = diaIso(oc.needDate);
    if (necessidade) previsoes.push(necessidade);
  }
  return {
    id: `grupo:${grupo.groupName}`,
    numeros: grupo.ocs.map((oc) => (oc.poNumber || '').trim()).filter(Boolean),
    fornecedor: null,
    notas: '',
    status: null,
    total: null,
    emitidaEm: null,
    previsoes: uniq(previsoes),
    pvs,
    materiais: uniq(materiais.filter(Boolean)),
    usos: COMPRA_USOS.filter((uso) => usos.has(uso)),
    canalPorPedido: false,
    cancelada: false,
    antiga: false,
  };
}

function alvoDeOcDoGrupo(oc: GrupoBusca['ocs'][number], grupo: GrupoBusca): OcBuscaAlvo {
  const uso = usoConhecido(oc.uso);
  const sint = alvoSinteticoDoGrupo(grupo);
  const prevista = diaIso(oc.needDate);
  return {
    ...sint,
    id: oc.purchaseOrderId,
    numeros: uniq([oc.poNumber, ...sint.numeros].filter(Boolean) as string[]),
    fornecedor: (oc.supplierName || '').trim() || FORNECEDOR_A_DEFINIR,
    status: normalizarStatusOc(oc.status),
    previsoes: prevista ? uniq([prevista, ...sint.previsoes]) : sint.previsoes,
    materiais: uniq([oc.productName, oc.color, grupo.groupName, ...sint.materiais].filter(Boolean) as string[]),
    usos: uso ? COMPRA_USOS.filter((item) => item === uso || sint.usos.includes(item)) : sint.usos,
    cancelada: isCancelledOcStatus(oc.status),
    antiga: isCancelledOcStatus(oc.status),
  };
}

export function grupoPassaNaBusca(
  grupo: GrupoBusca,
  filtros: BuscaFiltros,
  porId: ReadonlyMap<string, OcBuscaAlvo> | null,
): boolean {
  if (!buscaTemRecorte(filtros)) return true;
  if (alvoMatches(alvoSinteticoDoGrupo(grupo), filtros)) return true;
  return grupo.ocs.some((oc) => {
    const local = alvoDeOcDoGrupo(oc, grupo);
    const indice = porId?.get(oc.purchaseOrderId);
    return alvoMatches(indice ? unirAlvos(indice, local) : local, filtros);
  });
}

export function alvoDeFalta(row: {
  productName: string;
  color?: string | null;
  pvs: { orderNumber?: string | null; clientName?: string | null; deliveryDeadline?: string | null }[];
}): OcBuscaAlvo {
  return {
    id: `falta:${row.productName}:${row.color || ''}`,
    numeros: [],
    fornecedor: null,
    notas: '',
    status: null,
    total: null,
    emitidaEm: null,
    previsoes: uniq(row.pvs.map((pv) => diaIso(pv.deliveryDeadline)).filter(Boolean) as string[]),
    pvs: row.pvs.map((pv) => ({
      numero: (pv.orderNumber || '').trim(),
      cliente: (pv.clientName || '').trim(),
      status: '',
    })),
    materiais: [row.productName, row.color].filter(Boolean) as string[],
    usos: [],
    canalPorPedido: false,
    cancelada: false,
    antiga: false,
  };
}

export function alvoDeEnvio(row: {
  id: string;
  orderNumber: string;
  status: string;
  supplierId?: string | null;
  supplierName?: string | null;
  total?: number | null;
  createdAt?: string | null;
  promisedDate?: string | null;
  purchaseByDate?: string | null;
  sourceType?: string | null;
  notes?: string | null;
  pvs?: { numero?: string | null; cliente?: string | null }[];
  itens?: { name?: string | null; color?: string | null }[];
}): OcBuscaAlvo {
  const base = montarAlvo({
    id: row.id,
    numero: row.orderNumber,
    supplierId: row.supplierId,
    supplierName: row.supplierName,
    notes: row.notes,
    status: row.status,
    total: row.total,
    createdAt: row.createdAt,
    promisedDate: row.promisedDate || row.purchaseByDate,
    sourceType: row.sourceType,
    pvs: (row.pvs ?? []).map((pv) => ({
      numero: pv.numero || '',
      cliente: pv.cliente || '',
      status: '',
      inativo: false,
    })),
    itens: (row.itens ?? []).map((item) => ({ name: item.name || '', color: item.color })),
  });
  return base;
}

function lerRepetidos(params: URLSearchParams, chave: string): string[] {
  const vistos = new Set<string>();
  const saida: string[] = [];
  for (const bruto of params.getAll(chave)) {
    const valor = bruto.trim();
    if (!valor || vistos.has(valor)) continue;
    vistos.add(valor);
    saida.push(valor);
  }
  return saida;
}

function lerDia(params: URLSearchParams, chave: string): string | null {
  const valor = (params.get(chave) || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(valor) ? valor : null;
}

function lerValor(params: URLSearchParams, chave: string): number | null {
  const bruto = (params.get(chave) || '').trim();
  if (!bruto) return null;
  const n = Number(bruto);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function lerBusca(params: URLSearchParams): BuscaFiltros {
  const statusOc = lerRepetidos(params, BUSCA_PARAM.statusOc)
    .map((status) => normalizarStatusOc(status))
    .filter((status): status is StatusOcBusca => !!status && STATUS_OC_VALIDOS.has(status));
  const statusPv = lerRepetidos(params, BUSCA_PARAM.statusPv)
    .filter((status) => STATUS_PV_VALIDOS.has(status));
  const usos = lerRepetidos(params, BUSCA_PARAM.uso)
    .map((uso) => usoConhecido(uso))
    .filter((uso): uso is CompraUso => !!uso);
  return {
    texto: params.get(BUSCA_PARAM.texto) ?? '',
    pedido: params.get(BUSCA_PARAM.pedido) ?? '',
    material: params.get(BUSCA_PARAM.material) ?? '',
    fornecedores: lerRepetidos(params, BUSCA_PARAM.fornecedor),
    usos: COMPRA_USOS.filter((uso) => usos.includes(uso)),
    statusOc: STATUS_OC_OPCOES.map((opcao) => opcao.value).filter((status) => statusOc.includes(status)),
    statusPv: STATUS_PV_OPCOES.filter((status) => statusPv.includes(status)),
    emissaoDe: lerDia(params, BUSCA_PARAM.emissaoDe),
    emissaoAte: lerDia(params, BUSCA_PARAM.emissaoAte),
    entregaDe: lerDia(params, BUSCA_PARAM.entregaDe),
    entregaAte: lerDia(params, BUSCA_PARAM.entregaAte),
    valorMin: lerValor(params, BUSCA_PARAM.valorMin),
    valorMax: lerValor(params, BUSCA_PARAM.valorMax),
    incluirAntigas: params.get(BUSCA_PARAM.antigas) === '1',
  };
}

export function escreverBusca(params: URLSearchParams, filtros: BuscaFiltros): void {
  for (const chave of BUSCA_PARAM_KEYS) params.delete(chave);
  const texto = filtros.texto.trim();
  const pedido = filtros.pedido.trim();
  const material = filtros.material.trim();
  if (texto) params.set(BUSCA_PARAM.texto, texto);
  if (pedido) params.set(BUSCA_PARAM.pedido, pedido);
  if (material) params.set(BUSCA_PARAM.material, material);
  for (const fornecedor of uniq(filtros.fornecedores.map((nome) => nome.trim()).filter(Boolean))) {
    params.append(BUSCA_PARAM.fornecedor, fornecedor);
  }
  for (const uso of COMPRA_USOS) if (filtros.usos.includes(uso)) params.append(BUSCA_PARAM.uso, uso);
  for (const status of STATUS_OC_OPCOES) {
    if (filtros.statusOc.includes(status.value)) params.append(BUSCA_PARAM.statusOc, status.value);
  }
  for (const status of STATUS_PV_OPCOES) {
    if (filtros.statusPv.includes(status)) params.append(BUSCA_PARAM.statusPv, status);
  }
  if (filtros.emissaoDe) params.set(BUSCA_PARAM.emissaoDe, filtros.emissaoDe);
  if (filtros.emissaoAte) params.set(BUSCA_PARAM.emissaoAte, filtros.emissaoAte);
  if (filtros.entregaDe) params.set(BUSCA_PARAM.entregaDe, filtros.entregaDe);
  if (filtros.entregaAte) params.set(BUSCA_PARAM.entregaAte, filtros.entregaAte);
  if (filtros.valorMin != null) params.set(BUSCA_PARAM.valorMin, String(filtros.valorMin));
  if (filtros.valorMax != null) params.set(BUSCA_PARAM.valorMax, String(filtros.valorMax));
  if (filtros.incluirAntigas) params.set(BUSCA_PARAM.antigas, '1');
}

export function copyBuscaAvancadaParams(de: URLSearchParams, para: URLSearchParams): void {
  for (const chave of BUSCA_PARAM_KEYS) {
    para.delete(chave);
    for (const valor of de.getAll(chave)) para.append(chave, valor);
  }
}

function fmtDia(iso: string): string {
  const [ano, mes, dia] = iso.split('-');
  return `${dia}/${mes}/${ano}`;
}

function rotuloPeriodo(de: string | null, ate: string | null): string {
  if (de && ate) return `${fmtDia(de)} – ${fmtDia(ate)}`;
  if (de) return `de ${fmtDia(de)}`;
  return `até ${fmtDia(ate)}`;
}

function rotuloValor(min: number | null, max: number | null): string {
  if (min != null && max != null) return `${MOEDA.format(min)} – ${MOEDA.format(max)}`;
  if (min != null) return `a partir de ${MOEDA.format(min)}`;
  return `até ${MOEDA.format(max ?? 0)}`;
}

export function chipsDaBusca(filtros: BuscaFiltros): BuscaChip[] {
  const chips: BuscaChip[] = [];
  if (filtros.texto.trim()) {
    chips.push({ id: 'texto', rotulo: `Texto: ${filtros.texto.trim()}`, sem: { ...filtros, texto: '' } });
  }
  if (filtros.pedido.trim()) {
    chips.push({ id: 'pedido', rotulo: `Pedido: ${filtros.pedido.trim()}`, sem: { ...filtros, pedido: '' } });
  }
  if (filtros.material.trim()) {
    chips.push({ id: 'material', rotulo: `Material: ${filtros.material.trim()}`, sem: { ...filtros, material: '' } });
  }
  for (const fornecedor of filtros.fornecedores) {
    chips.push({
      id: `forn:${fornecedor}`,
      rotulo: fornecedor,
      sem: { ...filtros, fornecedores: filtros.fornecedores.filter((nome) => nome !== fornecedor) },
    });
  }
  for (const uso of filtros.usos) {
    chips.push({
      id: `uso:${uso}`,
      rotulo: uso,
      sem: { ...filtros, usos: filtros.usos.filter((item) => item !== uso) },
    });
  }
  for (const status of filtros.statusOc) {
    const rotulo = STATUS_OC_OPCOES.find((opcao) => opcao.value === status)?.label ?? status;
    chips.push({
      id: `st:${status}`,
      rotulo: rotulo,
      sem: { ...filtros, statusOc: filtros.statusOc.filter((item) => item !== status) },
    });
  }
  for (const status of filtros.statusPv) {
    chips.push({
      id: `pvst:${status}`,
      rotulo: `PV ${status}`,
      sem: { ...filtros, statusPv: filtros.statusPv.filter((item) => item !== status) },
    });
  }
  if (filtros.emissaoDe || filtros.emissaoAte) {
    chips.push({
      id: 'emissao',
      rotulo: `Emissão ${rotuloPeriodo(filtros.emissaoDe, filtros.emissaoAte)}`,
      sem: { ...filtros, emissaoDe: null, emissaoAte: null },
    });
  }
  if (filtros.entregaDe || filtros.entregaAte) {
    chips.push({
      id: 'entrega',
      rotulo: `Entrega ${rotuloPeriodo(filtros.entregaDe, filtros.entregaAte)}`,
      sem: { ...filtros, entregaDe: null, entregaAte: null },
    });
  }
  if (filtros.valorMin != null || filtros.valorMax != null) {
    chips.push({
      id: 'valor',
      rotulo: rotuloValor(filtros.valorMin, filtros.valorMax),
      sem: { ...filtros, valorMin: null, valorMax: null },
    });
  }
  if (filtros.incluirAntigas) {
    chips.push({
      id: 'antigas',
      rotulo: 'Inclui canceladas e antigas',
      sem: { ...filtros, incluirAntigas: false },
    });
  }
  return chips;
}
