/**
 * E3 · Quadro único de OS — regras puras sobre o retorno de list_os_board().
 * Só leitura: nada aqui grava.
 */

export type OsBoardStage = 'a_enviar' | 'na_rua';
export type OsDeadlineState = 'atrasado' | 'vence' | 'no_prazo' | 'sem_prazo';

export interface OsBoardItem {
  id: string;
  osNumber: string;
  contractorId: string | null;
  contractorName: string;
  internal: boolean;
  kind: 'servico' | 'tira';
  sector: string | null;
  description: string;
  saleOrderNumber: string | null;
  saleOrderStatus: string | null;
  saleOrderDeadline: string | null;
  planned: number;
  sent: number;
  street: number;
  toSend: number;
  received: number;
  defect: number;
  loss: number;
  deadline: string | null;
  serviceDate: string | null;
  lastReturnAt: string | null;
  stage: OsBoardStage;
  deadlineState: OsDeadlineState | null;
  daysLate: number;
  valueOnStreet: number | null;
}

export interface OsBoardSettlementDue {
  contractorId: string;
  contractorName: string;
  paymentPeriod: 'semanal' | 'quinzenal' | 'mensal';
  period: { start: string; end: string };
  lines: number;
  goodPairs: number;
  lostPairs: number;
  previousPeriod: boolean;
  netAmount: number | null;
}

export interface OsBoardPayload {
  generatedAt: string;
  today: string;
  canSeeMoney: boolean;
  os: OsBoardItem[];
  fechar: OsBoardSettlementDue[];
}

export interface OsBoardDemand {
  awaitingCutLots: number;
  readyToLaunchJobs: number;
  /** Tiras artesanais em falta (DES-44) — null quando a tela de tiras não respondeu. */
  strapMissingMeters: number | null;
  strapMissingOrders: number | null;
}

export const DEADLINE_LABEL: Record<OsDeadlineState, string> = {
  atrasado: 'Atrasado',
  vence: 'Vence hoje/amanhã',
  no_prazo: 'No prazo',
  sem_prazo: 'Sem prazo',
};

const DEADLINE_ORDER: Record<OsDeadlineState, number> = { atrasado: 0, vence: 1, sem_prazo: 2, no_prazo: 3 };

/** Mesmo semáforo do banco (para a prévia e para filtros locais). */
export function classifyDeadline(deadline: string | null | undefined, today: string): OsDeadlineState {
  if (!deadline) return 'sem_prazo';
  if (deadline < today) return 'atrasado';
  const t = new Date(`${today}T12:00:00`);
  t.setDate(t.getDate() + 1);
  const tomorrow = t.toLocaleDateString('sv-SE');
  if (deadline <= tomorrow) return 'vence';
  return 'no_prazo';
}

export function deadlineLabel(item: Pick<OsBoardItem, 'deadlineState' | 'daysLate' | 'deadline'>, today: string): string {
  const state = item.deadlineState ?? classifyDeadline(item.deadline, today);
  if (state === 'atrasado') return `Atrasado ${item.daysLate || 1}d`;
  if (state === 'vence') return item.deadline === today ? 'Vence hoje' : 'Vence amanhã';
  return DEADLINE_LABEL[state];
}

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** Normaliza o JSON do RPC (números vindos como string, campos ausentes). */
export function normalizeOsBoard(raw: unknown): OsBoardPayload {
  const r = (raw ?? {}) as Partial<OsBoardPayload> & Record<string, unknown>;
  const os = (Array.isArray(r.os) ? r.os : []).map((o) => ({
    ...o,
    planned: num(o.planned), sent: num(o.sent), street: num(o.street), toSend: num(o.toSend),
    received: num(o.received), defect: num(o.defect), loss: num(o.loss), daysLate: num(o.daysLate),
    valueOnStreet: o.valueOnStreet == null ? null : num(o.valueOnStreet),
    kind: o.kind === 'tira' ? 'tira' : 'servico',
  })) as OsBoardItem[];
  const fechar = (Array.isArray(r.fechar) ? r.fechar : []).map((f) => ({
    ...f,
    lines: num(f.lines), goodPairs: num(f.goodPairs), lostPairs: num(f.lostPairs),
    netAmount: f.netAmount == null ? null : num(f.netAmount),
    previousPeriod: !!f.previousPeriod,
  })) as OsBoardSettlementDue[];
  return {
    generatedAt: String(r.generatedAt ?? ''),
    today: String(r.today ?? new Date().toLocaleDateString('sv-SE')),
    canSeeMoney: !!r.canSeeMoney,
    os,
    fechar,
  };
}

export interface OsBoardColumns {
  aEnviar: OsBoardItem[];
  naRua: OsBoardItem[];
  fechar: OsBoardSettlementDue[];
}

export function splitOsBoard(board: OsBoardPayload): OsBoardColumns {
  const aEnviar = board.os.filter((o) => o.stage === 'a_enviar' || (o.stage !== 'na_rua' && o.toSend > 0));
  const naRua = board.os
    .filter((o) => o.stage === 'na_rua')
    .sort((a, b) =>
      DEADLINE_ORDER[a.deadlineState ?? 'sem_prazo'] - DEADLINE_ORDER[b.deadlineState ?? 'sem_prazo']
      || b.daysLate - a.daysLate
      || String(a.deadline ?? '9999').localeCompare(String(b.deadline ?? '9999'))
      || a.osNumber.localeCompare(b.osNumber));
  const fechar = [...board.fechar].sort((a, b) => (b.netAmount ?? 0) - (a.netAmount ?? 0) || a.contractorName.localeCompare(b.contractorName));
  return { aEnviar, naRua, fechar };
}

export interface OsBoardKpis {
  demandItems: number;
  toSendPairs: number;
  toSendOs: number;
  streetPairs: number;
  streetContractors: number;
  streetValue: number | null;
  latePairs: number;
  lateOs: number;
  dueSoonOs: number;
  toCloseAmount: number | null;
  toCloseContractors: number;
}

export function summarizeOsBoard(board: OsBoardPayload, demand?: OsBoardDemand | null): OsBoardKpis {
  const { aEnviar, naRua, fechar } = splitOsBoard(board);
  const late = naRua.filter((o) => o.deadlineState === 'atrasado');
  return {
    demandItems: (demand?.awaitingCutLots ?? 0) + (demand?.readyToLaunchJobs ?? 0) + ((demand?.strapMissingOrders ?? 0) > 0 ? 1 : 0),
    toSendPairs: aEnviar.reduce((s, o) => s + o.toSend, 0),
    toSendOs: aEnviar.length,
    streetPairs: naRua.reduce((s, o) => s + o.street, 0),
    streetContractors: new Set(naRua.map((o) => o.contractorId ?? o.contractorName)).size,
    streetValue: board.canSeeMoney ? Math.round(naRua.reduce((s, o) => s + (o.valueOnStreet ?? 0), 0) * 100) / 100 : null,
    latePairs: late.reduce((s, o) => s + o.street, 0),
    lateOs: late.length,
    dueSoonOs: naRua.filter((o) => o.deadlineState === 'vence').length,
    toCloseAmount: board.canSeeMoney ? Math.round(fechar.reduce((s, f) => s + (f.netAmount ?? 0), 0) * 100) / 100 : null,
    toCloseContractors: fechar.length,
  };
}

/** Exemplo para ?previa=1 (dados fictícios — nada é lido nem gravado). */
export function previewSampleOsBoard(today = new Date().toLocaleDateString('sv-SE')): { board: OsBoardPayload; demand: OsBoardDemand } {
  const d = (offset: number) => {
    const t = new Date(`${today}T12:00:00`);
    t.setDate(t.getDate() + offset);
    return t.toLocaleDateString('sv-SE');
  };
  const base = {
    internal: false, sector: 'costura', saleOrderStatus: 'Aprovado', saleOrderDeadline: d(12),
    defect: 0, loss: 0, serviceDate: d(-5), lastReturnAt: null,
  };
  const os: OsBoardItem[] = [
    { ...base, id: 'ex-1', osNumber: 'OS-EX01', contractorId: 'c1', contractorName: 'Ateliê Exemplo', kind: 'servico',
      description: 'Ref. 1001 · Preto', saleOrderNumber: 'PV-EX01', planned: 360, sent: 0, street: 0, toSend: 360, received: 0,
      deadline: d(8), stage: 'a_enviar', deadlineState: null, daysLate: 0, valueOnStreet: 0 },
    { ...base, id: 'ex-2', osNumber: 'OS-EX02', contractorId: 'c2', contractorName: 'Costura Modelo', kind: 'servico',
      description: 'Ref. 2002 · Caramelo', saleOrderNumber: 'PV-EX02', planned: 240, sent: 120, street: 120, toSend: 120, received: 0,
      deadline: d(6), stage: 'na_rua', deadlineState: 'no_prazo', daysLate: 0, valueOnStreet: 144 },
    { ...base, id: 'ex-3', osNumber: 'OS-EX03', contractorId: 'c1', contractorName: 'Ateliê Exemplo', kind: 'servico',
      description: 'Ref. 1001 · Off', saleOrderNumber: 'PV-EX01', planned: 420, sent: 420, street: 300, toSend: 0, received: 120,
      deadline: d(1), stage: 'na_rua', deadlineState: 'vence', daysLate: 0, valueOnStreet: 360 },
    { ...base, id: 'ex-4', osNumber: 'OS-EX04', contractorId: 'c3', contractorName: 'Pesponto Teste', kind: 'servico',
      description: 'Ref. 3003 · Preto', saleOrderNumber: 'PV-EX03', planned: 240, sent: 240, street: 240, toSend: 0, received: 0,
      deadline: d(-2), stage: 'na_rua', deadlineState: 'atrasado', daysLate: 2, valueOnStreet: 288 },
    { ...base, id: 'ex-5', osNumber: 'OS-EX05', contractorId: 'c4', contractorName: 'Tiras Exemplo', kind: 'tira', sector: 'tiras',
      description: 'Tira trançada · Nude', saleOrderNumber: 'PV-EX02', planned: 300, sent: 300, street: 300, toSend: 0, received: 0,
      deadline: null, stage: 'na_rua', deadlineState: 'sem_prazo', daysLate: 0, valueOnStreet: 90 },
  ];
  return {
    board: {
      generatedAt: `${today}T12:00:00-03:00`, today, canSeeMoney: true, os,
      fechar: [
        { contractorId: 'c1', contractorName: 'Ateliê Exemplo', paymentPeriod: 'semanal', period: { start: d(-3), end: d(3) },
          lines: 5, goodPairs: 640, lostPairs: 2, previousPeriod: true, netAmount: 765.6 },
        { contractorId: 'c2', contractorName: 'Costura Modelo', paymentPeriod: 'mensal', period: { start: d(-20), end: d(10) },
          lines: 1, goodPairs: 96, lostPairs: 0, previousPeriod: false, netAmount: 115.2 },
      ],
    },
    demand: { awaitingCutLots: 2, readyToLaunchJobs: 3, strapMissingMeters: 480, strapMissingOrders: 2 },
  };
}
