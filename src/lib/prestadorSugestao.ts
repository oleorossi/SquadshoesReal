/**
 * E6 · Sugestão de prestador e desempenho (plano DES-45, mockup 05).
 *
 * O banco calcula a nota (prestador_sugestao) e o desempenho
 * (prestador_desempenho). Aqui só normalizamos, damos o tom das pílulas e
 * deixamos o porquê em palavras. A sugestão nunca escolhe sozinha.
 */

export interface PrestadorSugerido {
  contractorId: string;
  name: string;
  score: number;
  rank: number;
  streetPairs: number;
  capacityDay: number | null;
  capacitySource: 'modelo' | 'setor' | null;
  queueDays: number | null;
  onTime: number;
  late: number;
  overdueOpen: number;
  punctualityPct: number | null;
  returnedPairs: number;
  defectPct: number | null;
  avgTurnaroundDays: number | null;
  hasRate: boolean;
  reasons: string[];
  warnings: string[];
}

export interface PrestadorSugestao {
  pares: number;
  regra: string;
  items: PrestadorSugerido[];
}

export interface PrestadorDesempenho {
  contractorId: string;
  name: string;
  serviceType: string | null;
  costura: boolean;
  streetPairs: number;
  openOs: number;
  capacityDay: number | null;
  onTime: number;
  late: number;
  overdueOpen: number;
  punctualityPct: number | null;
  returnedPairs: number;
  defectPct: number | null;
  avgTurnaroundDays: number | null;
  avgPrice: number | null;
  lastReturnAt: string | null;
}

export interface PrestadorDesempenhoPayload {
  days: number;
  canSeeMoney: boolean;
  items: PrestadorDesempenho[];
}

export type Tone = 'success' | 'warning' | 'destructive' | 'muted';

type Raw = Record<string, unknown>;
const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const int0 = (v: unknown) => Math.max(0, Math.round(num(v) ?? 0));
const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '') : []);
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

export function normalizeSugestao(data: unknown): PrestadorSugestao {
  const d = (data && typeof data === 'object' ? data : {}) as Raw;
  const items = (Array.isArray(d.items) ? d.items : [])
    .map((x) => (x ?? {}) as Raw)
    .filter((x) => typeof x.contractorId === 'string' && x.contractorId)
    .map((x, i): PrestadorSugerido => ({
      contractorId: String(x.contractorId),
      name: str(x.name) ?? 'Prestador',
      score: Math.min(100, int0(x.score)),
      rank: int0(x.rank) || i + 1,
      streetPairs: int0(x.streetPairs),
      capacityDay: num(x.capacityDay),
      capacitySource: x.capacitySource === 'modelo' || x.capacitySource === 'setor' ? x.capacitySource : null,
      queueDays: num(x.queueDays),
      onTime: int0(x.onTime),
      late: int0(x.late),
      overdueOpen: int0(x.overdueOpen),
      punctualityPct: num(x.punctualityPct),
      returnedPairs: int0(x.returnedPairs),
      defectPct: num(x.defectPct),
      avgTurnaroundDays: num(x.avgTurnaroundDays),
      hasRate: x.hasRate === true,
      reasons: strs(x.reasons),
      warnings: strs(x.warnings),
    }))
    .sort((a, b) => a.rank - b.rank);
  return { pares: int0(d.pares), regra: str(d.regra) ?? '', items };
}

export function normalizeDesempenho(data: unknown): PrestadorDesempenhoPayload {
  const d = (data && typeof data === 'object' ? data : {}) as Raw;
  const canSeeMoney = d.canSeeMoney === true;
  const items = (Array.isArray(d.items) ? d.items : [])
    .map((x) => (x ?? {}) as Raw)
    .filter((x) => typeof x.contractorId === 'string' && x.contractorId)
    .map((x): PrestadorDesempenho => ({
      contractorId: String(x.contractorId),
      name: str(x.name) ?? 'Prestador',
      serviceType: str(x.serviceType),
      costura: x.costura === true,
      streetPairs: int0(x.streetPairs),
      openOs: int0(x.openOs),
      capacityDay: num(x.capacityDay),
      onTime: int0(x.onTime),
      late: int0(x.late),
      overdueOpen: int0(x.overdueOpen),
      punctualityPct: num(x.punctualityPct),
      returnedPairs: int0(x.returnedPairs),
      defectPct: num(x.defectPct),
      avgTurnaroundDays: num(x.avgTurnaroundDays),
      // Defesa em profundidade: sem permissão de R$, o preço some mesmo que venha.
      avgPrice: canSeeMoney ? num(x.avgPrice) : null,
      lastReturnAt: str(x.lastReturnAt),
    }));
  return { days: int0(d.days) || 90, canSeeMoney, items };
}

export function scoreTone(score: number): Tone {
  if (score >= 75) return 'success';
  if (score >= 55) return 'warning';
  return 'destructive';
}

export function punctualityTone(p: { punctualityPct: number | null; overdueOpen: number }): Tone {
  if (p.punctualityPct == null) return 'muted';
  if (p.overdueOpen > 0 || p.punctualityPct < 70) return 'destructive';
  if (p.punctualityPct < 90) return 'warning';
  return 'success';
}

export function defectTone(pct: number | null): Tone {
  if (pct == null) return 'muted';
  if (pct >= 2) return 'destructive';
  if (pct >= 1) return 'warning';
  return 'success';
}

export function formatPct(pct: number | null, decimals = 1): string {
  if (pct == null) return '—';
  return `${pct.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: decimals })}%`;
}

export function formatDays(d: number | null): string {
  if (d == null) return '—';
  return `${d.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} d`;
}

/** Um resumo curto para o cartão do Enviar. */
export function resumoSugerido(p: PrestadorSugerido): string {
  const parts = p.reasons.length ? p.reasons : ['sem histórico ainda'];
  return parts.join(' · ');
}

/** Aviso para quem escolheu outro prestador com OS atrasada agora. */
export function avisoEscolha(chosenId: string | null, sug: PrestadorSugestao | undefined): string | null {
  if (!chosenId || !sug?.items.length) return null;
  const chosen = sug.items.find((i) => i.contractorId === chosenId);
  if (!chosen) return null;
  const top = sug.items[0];
  if (chosen.overdueOpen > 0) {
    return `${chosen.name} tem ${chosen.overdueOpen} OS atrasada${chosen.overdueOpen > 1 ? 's' : ''} agora.`;
  }
  if (top.contractorId !== chosenId && top.score - chosen.score >= 15) {
    return `${top.name} tem nota melhor agora (${top.score} × ${chosen.score}).`;
  }
  return null;
}

export const REGRAS_ALERTA: readonly string[] = [
  'Vence hoje ou amanhã → aviso Hoje no A fazer',
  'Atrasou → Urgente no A fazer, com a melhor alternativa para redistribuir',
  'Material do kit com o prestador > 30 dias → Atenção (revisar)',
  'Remessa fiscal > 150 dias (limite 180) → fica para a E7 (fiscal)',
];

/** Dados de exemplo para ?previa=1 (nada é lido nem gravado). */
export function previewSampleDesempenho(): PrestadorDesempenhoPayload {
  return {
    days: 90,
    canSeeMoney: true,
    items: [
      { contractorId: 'c-pat', name: 'Ateliê Exemplo', serviceType: 'Pesponto', costura: true, streetPairs: 420, openOs: 3, capacityDay: 300, onTime: 11, late: 1, overdueOpen: 0, punctualityPct: 92, returnedPairs: 3840, defectPct: 0.8, avgTurnaroundDays: 3.1, avgPrice: 1.32, lastReturnAt: null },
      { contractorId: 'c-sil', name: 'Pesponto Teste', serviceType: 'Aviamento / palmilha', costura: false, streetPairs: 948, openOs: 2, capacityDay: 400, onTime: 6, late: 0, overdueOpen: 0, punctualityPct: 100, returnedPairs: 2600, defectPct: 0.2, avgTurnaroundDays: 5, avgPrice: 1.2, lastReturnAt: null },
      { contractorId: 'c-mar', name: 'Costura Modelo', serviceType: 'Pesponto', costura: true, streetPairs: 240, openOs: 2, capacityDay: 200, onTime: 3, late: 1, overdueOpen: 1, punctualityPct: 60, returnedPairs: 960, defectPct: 2.5, avgTurnaroundDays: 6.4, avgPrice: 1.5, lastReturnAt: null },
      { contractorId: 'c-seu', name: 'Tiras Exemplo', serviceType: 'Tira chata', costura: false, streetPairs: 300, openOs: 1, capacityDay: null, onTime: 0, late: 0, overdueOpen: 0, punctualityPct: null, returnedPairs: 0, defectPct: null, avgTurnaroundDays: null, avgPrice: null, lastReturnAt: null },
      { contractorId: 'c-cla', name: 'Palmilha Exemplo', serviceType: 'Palmilha', costura: false, streetPairs: 0, openOs: 0, capacityDay: null, onTime: 0, late: 0, overdueOpen: 0, punctualityPct: null, returnedPairs: 0, defectPct: null, avgTurnaroundDays: null, avgPrice: null, lastReturnAt: null },
    ],
  };
}
