/**
 * E4 · Envio e retorno no celular pelo QR do talão.
 *
 * Tipos dos RPCs (talao_prestador_buscar / _sugestao / _painel,
 * enviar_taloes_prestador, conferir_talao_prestador) e as contas que a tela
 * faz antes de chamar o banco. A regra de verdade mora no banco; aqui só o
 * que evita uma ida e volta inútil (talão repetido, soma que não fecha).
 */
import { codigoTalao } from '@/lib/taloes';

export type TalaoState = 'livre' | 'na_rua' | 'retornado' | 'bloqueado';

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

export function normalizeTalaoCard(raw: unknown): TalaoCard {
  const r = (raw ?? {}) as Record<string, unknown>;
  const os = r.os as Record<string, unknown> | null | undefined;
  const ret = (r.returned ?? {}) as Record<string, unknown>;
  const grade: Record<string, number> = {};
  for (const [k, v] of Object.entries((r.grade ?? {}) as Record<string, unknown>)) grade[k] = num(v);
  const op = String(r.op ?? '');
  const n = num(r.n);
  return {
    lotId: String(r.lotId ?? ''),
    codigo: String(r.codigo ?? (op ? codigoTalao(op, n) : '')),
    op,
    n,
    quantity: num(r.quantity),
    grade,
    pv: (r.pv as string) ?? null,
    pvStatus: (r.pvStatus as string) ?? null,
    client: (r.client as string) ?? null,
    pedidoCliente: (r.pedidoCliente as string) ?? null,
    ref: (r.ref as string) ?? null,
    sheetId: (r.sheetId as string) ?? null,
    color: (r.color as string) ?? null,
    state: (['livre', 'na_rua', 'retornado', 'bloqueado'].includes(String(r.state)) ? r.state : 'bloqueado') as TalaoState,
    message: (r.message as string) ?? null,
    os: os ? {
      id: String(os.id ?? ''),
      osNumber: String(os.osNumber ?? ''),
      contractorId: (os.contractorId as string) ?? null,
      contractorName: (os.contractorName as string) ?? null,
      sentAt: (os.sentAt as string) ?? null,
      dueBackOn: (os.dueBackOn as string) ?? null,
      legacy: Boolean(os.legacy),
      unitPrice: numOrNull(os.unitPrice),
    } : null,
    returned: { good: num(ret.good), defect: num(ret.defect), loss: num(ret.loss) },
    pending: num(r.pending),
    rework: num(r.rework),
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

/** Lista de envio: o mesmo talão bipado duas vezes entra uma vez só. */
export function addToEnvio(list: TalaoCard[], card: TalaoCard): { list: TalaoCard[]; error: string | null } {
  if (list.some((c) => c.lotId === card.lotId)) {
    return { list, error: `Talão ${card.codigo} já está na lista.` };
  }
  if (card.state !== 'livre') {
    return { list, error: card.message || `Talão ${card.codigo} não pode ser enviado.` };
  }
  return { list: [...list, card], error: null };
}

export function envioTotals(list: TalaoCard[], unitPrice: number | null) {
  const pares = list.reduce((s, c) => s + c.quantity, 0);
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

export function validateConferencia(d: ConferenciaDraft): string[] {
  const e: string[] = [];
  const vals = [d.good, d.defect, d.loss];
  if (vals.some((v) => !Number.isInteger(v) || v < 0)) e.push('Use pares inteiros, sem negativo.');
  const soma = d.good + d.defect + d.loss;
  if (soma !== d.pending) e.push(`Bons + defeito + perda tem que dar ${d.pending} (está ${soma}).`);
  if (d.defect > 0 && !d.notes.trim()) e.push('Diga qual é o defeito.');
  return e;
}

/** Ao mexer em defeito ou perda, os bons acompanham para a soma fechar. */
export function rebalanceGood(pending: number, defect: number, loss: number): number {
  return Math.max(0, pending - Math.max(0, defect) - Math.max(0, loss));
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
    case 'livre': return 'Pronto para enviar';
    case 'na_rua': return c.rework > 0 ? `Na rua · ${c.rework} em retrabalho` : 'Na rua';
    case 'retornado': return 'Já voltou';
    default: return 'Não vai';
  }
}

/** Exemplo para ?previa=1 e para os testes (dados fictícios). */
export function sampleTalaoCard(over: Partial<TalaoCard> = {}): TalaoCard {
  return {
    lotId: 'lot-ex-1', codigo: '0412-T01', op: 'OP-2026-0412', n: 1, quantity: 60,
    grade: { 34: 6, 35: 10, 36: 14, 37: 14, 38: 10, 39: 6 },
    pv: 'PV-EX01', pvStatus: 'Aprovado', client: 'Loja Exemplo', pedidoCliente: null,
    ref: 'I90', sheetId: 'sheet-ex', color: 'PRETO', state: 'livre', message: null, os: null,
    returned: { good: 0, defect: 0, loss: 0 }, pending: 0, rework: 0,
    ...over,
  };
}
