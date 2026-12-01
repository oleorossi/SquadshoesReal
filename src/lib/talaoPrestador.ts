/**
 * E4 · Envio e retorno no celular pelo QR do talão.
 *
 * Tipos dos RPCs (talao_prestador_buscar / _sugestao / _painel,
 * enviar_taloes_prestador, conferir_talao_prestador) e as contas que a tela
 * faz antes de chamar o banco. A regra de verdade mora no banco; aqui só o
 * que evita uma ida e volta inútil (talão repetido, soma que não fecha).
 */
import { codigoTalao } from '@/lib/taloes';

/**
 * livre: tudo (ou o resto) na fábrica, nada na rua · parcial: parte na rua E
 * parte na fábrica · na_rua: tudo o que falta está com prestador(es).
 */
export type TalaoState = 'livre' | 'parcial' | 'na_rua' | 'retornado' | 'bloqueado';

/** Uma remessa do talão (uma OS): o que foi, o que voltou e o que falta. */
export interface TalaoRemessa extends TalaoOsRef {
  itemId: string;
  open: boolean;
  qtySent: number;
  grade: Record<string, number>;
  partial: boolean;
  returned: { good: number; defect: number; loss: number };
  pending: number;
  rework: number;
}

export interface TalaoOsRef {
  id: string;
  osNumber: string;
  contractorId: string | null;
  contractorName: string | null;
  sentAt: string | null;
  dueBackOn: string | null;
  /** OS antiga, aberta antes do envio pelo QR (sem preço). */
  legacy: boolean;
  /** Só admin/gerente recebem. */
  unitPrice: number | null;
}

export interface TalaoCard {
  lotId: string;
  codigo: string;
  op: string;
  n: number;
  quantity: number;
  grade: Record<string, number>;
  pv: string | null;
  pvStatus: string | null;
  client: string | null;
  pedidoCliente: string | null;
  ref: string | null;
  sheetId: string | null;
  color: string | null;
  state: TalaoState;
  message: string | null;
  os: TalaoOsRef | null;
  returned: { good: number; defect: number; loss: number };
  /** Pares que ainda estão com o prestador (inclui retrabalho). */
  pending: number;
  /** Desses, quantos são defeito que voltou para corrigir. */
  rework: number;
  /** Envio parcial: pares que já saíram (todas as remessas). */
  sent: number;
  /** Pares ainda na fábrica para enviar, e a grade deles. */
  saldo: number;
  saldoGrade: Record<string, number>;
  /** Pares com prestador(es) agora, somando as remessas abertas. */
  naRua: number;
  /** Pares que já voltaram (bons + perda), todas as remessas. */
  voltou: number;
  remessas: TalaoRemessa[];
  /** No painel "Na rua": a remessa desta OS. */
  remessa?: TalaoRemessa | null;
}

export interface TalaoSugestao {
  unitPrice: number | null;
  source: 'referencia' | 'setor' | 'ficha' | null;
  mixed: boolean;
  prices: number[];
  leadDays: number;
  dueBackOn: string;
  canEditPrice: boolean;
  contractorOk: boolean;
}

export interface TalaoEnvioResult {
  success: boolean;
  replay?: boolean;
  os_id: string;
  os: string;
  service_order_id: string;
  contractorName?: string;
  taloes: number;
  pares?: number;
  unitPrice?: number;
  dueBackOn?: string;
  /** E5: materiais do kit registrados junto. */
  kitItens?: number;
  /** Talões que foram em parte e pares que ficaram na fábrica. */
  parciais?: number;
  saldoFabrica?: number;
}

export interface TalaoConferenciaResult {
  success: boolean;
  replay?: boolean;
  return_id: string;
  os?: string;
  codigo?: string;
  good: number;
  defect: number;
  loss: number;
  pendingTalao?: number;
  faltaTaloes?: number;
  saldoFabrica?: number;
  amount?: number | null;
}

export interface TalaoPainelOs extends TalaoOsRef {
  taloes: TalaoCard[];
}

export const PRICE_SOURCE_LABEL: Record<string, string> = {
  referencia: 'tarifa da referência',
  setor: 'tarifa de costura',
  ficha: 'valor da ficha',
};

export const DEFECT_REASONS = ['Costura torta', 'Linha solta', 'Mancha', 'Pesponto falhado', 'Peça trocada'] as const;

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const numOrNull = (v: unknown) => (v === null || v === undefined || v === '' ? null : num(v));
const gradeOf = (raw: unknown): Record<string, number> => {
  const g: Record<string, number> = {};
  for (const [k, v] of Object.entries((raw ?? {}) as Record<string, unknown>)) g[k] = num(v);
  return g;
};

function normalizeOsRef(os: Record<string, unknown>): TalaoOsRef {
  return {
    id: String(os.id ?? ''),
    osNumber: String(os.osNumber ?? ''),
    contractorId: (os.contractorId as string) ?? null,
    contractorName: (os.contractorName as string) ?? null,
    sentAt: (os.sentAt as string) ?? null,
    dueBackOn: (os.dueBackOn as string) ?? null,
    legacy: Boolean(os.legacy),
    unitPrice: numOrNull(os.unitPrice),
  };
}

export function normalizeRemessa(raw: unknown): TalaoRemessa {
  const r = (raw ?? {}) as Record<string, unknown>;
  const ret = (r.returned ?? {}) as Record<string, unknown>;
  return {
    ...normalizeOsRef(r),
    itemId: String(r.itemId ?? ''),
    open: Boolean(r.open),
    qtySent: num(r.qtySent),
    grade: gradeOf(r.grade),
    partial: Boolean(r.partial),
    returned: { good: num(ret.good), defect: num(ret.defect), loss: num(ret.loss) },
    pending: num(r.pending),
    rework: num(r.rework),
  };
}

export function normalizeTalaoCard(raw: unknown): TalaoCard {
  const r = (raw ?? {}) as Record<string, unknown>;
  const os = r.os as Record<string, unknown> | null | undefined;
  const ret = (r.returned ?? {}) as Record<string, unknown>;
  const grade = gradeOf(r.grade);
  const op = String(r.op ?? '');
  const quantity = num(r.quantity);
  const state = (['livre', 'parcial', 'na_rua', 'retornado', 'bloqueado'].includes(String(r.state)) ? r.state : 'bloqueado') as TalaoState;
  const remessas = Array.isArray(r.remessas) ? r.remessas.map(normalizeRemessa) : [];
  const n = num(r.n);
  return {
    lotId: String(r.lotId ?? ''),
    codigo: String(r.codigo ?? (op ? codigoTalao(op, n) : '')),
    op,
    n,
    quantity,
    grade,
    pv: (r.pv as string) ?? null,
    pvStatus: (r.pvStatus as string) ?? null,
    client: (r.client as string) ?? null,
    pedidoCliente: (r.pedidoCliente as string) ?? null,
    ref: (r.ref as string) ?? null,
    sheetId: (r.sheetId as string) ?? null,
    color: (r.color as string) ?? null,
    state,
    message: (r.message as string) ?? null,
    os: os ? normalizeOsRef(os) : null,
    returned: { good: num(ret.good), defect: num(ret.defect), loss: num(ret.loss) },
    pending: num(r.pending),
    rework: num(r.rework),
    // Banco antes do envio parcial: sem estes campos → talão inteiro.
    sent: r.sent === undefined ? (state === 'livre' ? 0 : quantity) : num(r.sent),
    saldo: r.saldo === undefined ? (state === 'livre' ? quantity : 0) : num(r.saldo),
    saldoGrade: r.saldoGrade === undefined ? (state === 'livre' ? grade : {}) : gradeOf(r.saldoGrade),
    naRua: r.naRua === undefined ? num(r.pending) : num(r.naRua),
    voltou: num(r.voltou),
    remessas,
    remessa: r.remessa ? normalizeRemessa(r.remessa) : null,
  };
}

export function normalizeSugestao(raw: unknown): TalaoSugestao {
  const r = (raw ?? {}) as Record<string, unknown>;
  return {
    unitPrice: numOrNull(r.unitPrice),
    source: (['referencia', 'setor', 'ficha'].includes(String(r.source)) ? r.source : null) as TalaoSugestao['source'],
    mixed: Boolean(r.mixed),
    prices: Array.isArray(r.prices) ? r.prices.map(num) : [],
    leadDays: num(r.leadDays) || 5,
    dueBackOn: String(r.dueBackOn ?? ''),
    canEditPrice: Boolean(r.canEditPrice),
    contractorOk: r.contractorOk === undefined ? true : Boolean(r.contractorOk),
  };
}

export function normalizePainel(raw: unknown): TalaoPainelOs[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((o) => {
    const r = (o ?? {}) as Record<string, unknown>;
    return {
      id: String(r.id ?? ''),
      osNumber: String(r.osNumber ?? ''),
      contractorId: (r.contractorId as string) ?? null,
      contractorName: (r.contractorName as string) ?? null,
      sentAt: (r.sentAt as string) ?? null,
      dueBackOn: (r.dueBackOn as string) ?? null,
      legacy: Boolean(r.legacy),
      unitPrice: numOrNull(r.unitPrice),
      taloes: Array.isArray(r.taloes) ? r.taloes.map(normalizeTalaoCard) : [],
    };
  });
}

/** Talão como saiu numa remessa (romaneio): pares e grade que foram agora. */
export type TalaoEnviado = TalaoCard & { envioQty?: number; envioGrade?: Record<string, number> };

/**
 * O que foi digitado é um TALÃO (06277-T01, 6277-T1, 6277 t1, QR
 * SQ:TALAO:…)? Se não, é OP ou PV sozinho → lista os talões para escolher.
 */
export function pareceTalaoDigitado(raw: string): boolean {
  const t = raw.trim().toUpperCase();
  if (t.startsWith('SQ:TALAO:')) return true;
  return /(\d{1,6})\s*[-:./ ]?\s*T\s*(\d{1,3})\s*$/.test(t);
}

/** Pode sair (inteiro ou o resto que ficou na fábrica)? */
export function podeEnviar(card: TalaoCard): boolean {
  return (card.state === 'livre' || card.state === 'parcial') && card.saldo > 0;
}

/** Lista de envio: o mesmo talão bipado duas vezes entra uma vez só. */
export function addToEnvio(list: TalaoCard[], card: TalaoCard): { list: TalaoCard[]; error: string | null } {
  if (list.some((c) => c.lotId === card.lotId)) {
    return { list, error: `Talão ${card.codigo} já está na lista.` };
  }
  if (!podeEnviar(card)) {
    return { list, error: card.message || `Talão ${card.codigo} não pode ser enviado.` };
  }
  return { list: [...list, card], error: null };
}

/** Grade escolhida para um talão no envio (sem escolha = o saldo inteiro). */
export type EnvioGrades = Record<string, Record<string, number>>;

export function gradeTotal(g: Record<string, number> | null | undefined): number {
  return Object.values(g ?? {}).reduce((s, q) => s + (Number.isFinite(q) && q > 0 ? Math.trunc(q) : 0), 0);
}

export function envioGrade(card: TalaoCard, grades?: EnvioGrades | null): Record<string, number> {
  return grades?.[card.lotId] ?? card.saldoGrade;
}

export function envioQty(card: TalaoCard, grades?: EnvioGrades | null): number {
  const g = grades?.[card.lotId];
  return g ? gradeTotal(g) : card.saldo;
}

/** O que vai para o banco: só os talões que vão em parte (o resto = saldo). */
export function envioPayload(list: TalaoCard[], grades?: EnvioGrades | null): { lotId: string; grade: Record<string, number> }[] | null {
  const out = list
    .filter((c) => grades?.[c.lotId] && envioQty(c, grades) !== c.saldo)
    .map((c) => ({
      lotId: c.lotId,
      grade: Object.fromEntries(Object.entries(grades![c.lotId]).filter(([, q]) => q > 0)),
    }));
  return out.length ? out : null;
}

/** Erros do envio parcial: numeração a mais que o saldo, talão com 0 par. */
export function validateEnvioParcial(list: TalaoCard[], grades?: EnvioGrades | null): string[] {
  const e: string[] = [];
  for (const c of list) {
    const g = grades?.[c.lotId];
    if (!g) continue;
    for (const [t, q] of Object.entries(g)) {
      if (!Number.isInteger(q) || q < 0) e.push(`${c.codigo}: use pares inteiros na numeração ${t}.`);
      else if (q > (c.saldoGrade[t] ?? 0)) e.push(`${c.codigo}: na ${t} só há ${c.saldoGrade[t] ?? 0} na fábrica.`);
    }
    if (gradeTotal(g) === 0) e.push(`${c.codigo}: escolha ao menos 1 par (ou tire o talão da lista).`);
  }
  return e;
}

export function envioTotals(list: TalaoCard[], unitPrice: number | null, grades?: EnvioGrades | null) {
  const pares = list.reduce((s, c) => s + envioQty(c, grades), 0);
  return {
    taloes: list.length,
    pares,
    total: unitPrice != null && unitPrice > 0 ? Math.round(pares * unitPrice * 100) / 100 : null,
  };
}

export interface EnvioDraft {
  contractorId: string | null;
  list: TalaoCard[];
  unitPrice: number | null;
  suggestedPrice: number | null;
  canEditPrice: boolean;
  mixed: boolean;
  dueBackOn: string;
  today: string;
}

export function validateEnvio(d: EnvioDraft): string[] {
  const e: string[] = [];
  if (!d.contractorId) e.push('Escolha o prestador.');
  if (!d.list.length) e.push('Bipe ao menos 1 talão.');
  if (d.mixed) e.push('As referências têm R$/par diferentes para este prestador: envie em OS separadas.');
  if (d.unitPrice == null || !(d.unitPrice > 0)) {
    e.push(d.canEditPrice ? 'Informe o R$/par.' : 'Sem tarifa de costura para este prestador: peça à gestão.');
  } else if (!d.canEditPrice && d.suggestedPrice != null && Math.abs(d.unitPrice - d.suggestedPrice) > 0.004) {
    e.push('Só admin ou gerência altera o R$/par.');
  }
  if (!d.dueBackOn) e.push('Informe a data de volta.');
  else if (d.dueBackOn < d.today) e.push('A volta não pode ser antes de hoje.');
  return e;
}

export interface ConferenciaDraft {
  pending: number;
  good: number;
  defect: number;
  loss: number;
  notes: string;
}

/**
 * Recebimento parcial: posso conferir só o que voltou agora. A soma tem de
 * ser > 0 e não pode passar do que está com o prestador nesta remessa.
 */
export function validateConferencia(d: ConferenciaDraft): string[] {
  const e: string[] = [];
  const vals = [d.good, d.defect, d.loss];
  if (vals.some((v) => !Number.isInteger(v) || v < 0)) e.push('Use pares inteiros, sem negativo.');
  const soma = d.good + d.defect + d.loss;
  if (soma === 0) e.push('Informe quantos pares voltaram agora.');
  else if (soma > d.pending) e.push(`Bons + defeito + perda não pode passar de ${d.pending} (está ${soma}).`);
  if (d.defect > 0 && !d.notes.trim()) e.push('Diga qual é o defeito.');
  return e;
}

/** Ao mexer em defeito ou perda, os bons acompanham para a soma fechar. */
export function rebalanceGood(pending: number, defect: number, loss: number): number {
  return Math.max(0, pending - Math.max(0, defect) - Math.max(0, loss));
}

/**
 * Recebimento parcial: se estava "voltou tudo" (soma = pendente), os bons
 * acompanham; se já é parcial, os bons só baixam quando não cabem.
 */
export function rebalanceParcial(
  pending: number, good: number, prev: { defect: number; loss: number }, next: { defect: number; loss: number },
): number {
  const room = Math.max(0, pending - Math.max(0, next.defect) - Math.max(0, next.loss));
  if (good + prev.defect + prev.loss === pending) return room;
  return Math.min(good, room);
}

/** Resumo da conferência: o que entra agora e o que fica com o prestador. */
export function conferenciaResumo(pending: number, good: number, defect: number, loss: number) {
  const agora = good + defect + loss;
  // Defeito volta para corrigir: continua com o prestador.
  const ficam = Math.max(0, pending - good - loss);
  return { agora, ficam, fecha: ficam === 0, parcial: agora > 0 && agora < pending };
}

/** Remessa aberta a conferir: a escolhida, a do painel ou a mais antiga. */
export function remessaParaConferir(card: TalaoCard, osId?: string | null): TalaoRemessa | null {
  const abertas = card.remessas.filter((r) => r.open && !r.legacy && r.pending > 0);
  if (osId) return abertas.find((r) => r.id === osId) ?? null;
  if (card.remessa && card.remessa.open) return card.remessa;
  if (abertas.length) return abertas[0];
  // Banco antigo (sem remessas): a OS do cartão.
  if (card.os && !card.os.legacy && card.pending > 0 && card.remessas.length === 0) {
    return {
      ...card.os, itemId: '', open: true, qtySent: card.quantity, grade: card.grade, partial: false,
      returned: card.returned, pending: card.pending, rework: card.rework,
    };
  }
  return null;
}

export function conferenciaAmount(good: number, unitPrice: number | null): number | null {
  if (unitPrice == null) return null;
  return Math.round(good * unitPrice * 100) / 100;
}

export function gradeLabel(grade: Record<string, number>): string {
  return Object.entries(grade)
    .filter(([, q]) => q > 0)
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([t, q]) => `${t}·${q}`)
    .join('  ');
}

export function stateLabel(c: TalaoCard): string {
  switch (c.state) {
    case 'livre': return c.sent > 0 ? `Saldo na fábrica · ${c.saldo} pares` : 'Pronto para enviar';
    case 'parcial': return `Parcial · ${c.naRua} na rua · ${c.saldo} na fábrica`;
    case 'na_rua': return c.rework > 0 ? `Na rua · ${c.rework} em retrabalho` : 'Na rua';
    case 'retornado': return 'Já voltou';
    default: return 'Não vai';
  }
}

/** Exemplo para ?previa=1 e para os testes (dados fictícios). */
export function sampleTalaoCard(over: Partial<TalaoCard> = {}): TalaoCard {
  const base: TalaoCard = {
    lotId: 'lot-ex-1', codigo: '0412-T01', op: 'OP-2026-0412', n: 1, quantity: 60,
    grade: { 34: 6, 35: 10, 36: 14, 37: 14, 38: 10, 39: 6 },
    pv: 'PV-EX01', pvStatus: 'Aprovado', client: 'Loja Exemplo', pedidoCliente: null,
    ref: 'I90', sheetId: 'sheet-ex', color: 'PRETO', state: 'livre', message: null, os: null,
    returned: { good: 0, defect: 0, loss: 0 }, pending: 0, rework: 0,
    sent: 0, saldo: 60, saldoGrade: { 34: 6, 35: 10, 36: 14, 37: 14, 38: 10, 39: 6 },
    naRua: 0, voltou: 0, remessas: [], remessa: null,
  };
  const c = { ...base, ...over };
  // Exemplo livre com outra quantidade: o saldo acompanha.
  if (over.quantity != null && over.saldo == null && c.sent === 0) {
    c.saldo = c.quantity;
    if (over.saldoGrade == null) c.saldoGrade = over.grade ?? { 36: Math.ceil(c.quantity / 2), 37: Math.floor(c.quantity / 2) };
  }
  return c;
}
