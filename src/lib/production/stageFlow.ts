/**
 * Fluxo canônico dos setores de produção — ESPELHO do lado servidor.
 *
 * Fonte da verdade: fn_guard_manual_stage_transition (migration
 * 20260902120000). Se o DAG mudar lá, mudar aqui junto — a UI usa isto pra
 * bloquear/liberar "Iniciar" sem esperar o roundtrip do erro do banco.
 */

/** Grafia legada → canônica (rows antigas e caminhos de escrita antigos). */
const STAGE_ALIASES: Record<string, string> = {
  Mesa: 'Aviamento',
  // Spec ficha-palmilha-unificada: Corte Fibra/Forração → Palmilha · *
  'Corte Palmilha': 'Palmilha · Fibra',
  'Corte Fibra': 'Palmilha · Fibra',
  'Corte Forração': 'Palmilha · Forração',
  Forração: 'Palmilha · Forração',
  // A 'Costura' única virou dois setores (migration 20261001120000). O legado
  // resolve pra PALMILHA — era o que a etapa única representava em toda ficha.
  // Display rename: Costura Palmilha → Acabamento Palmilha.
  Costura: 'Acabamento Palmilha',
  'Costura Palmilha': 'Acabamento Palmilha',
};

const CUTTING_STAGES = new Set([
  'Palmilha · Fibra', 'Palmilha · Forração', 'Corte Cabedal', 'Corte de Tiras',
  'Corte Fibra', 'Corte Forração', 'Corte Palmilha',
]);

export function canonicalStageName(name: string): string {
  const trimmed = (name || '').trim();
  return STAGE_ALIASES[trimmed] ?? trimmed;
}

/** Grafias que apontam pro mesmo setor (lookup de RPC / snapshot). */
export function stageNameAliases(name: string): string[] {
  const trimmed = (name || '').trim();
  const canon = canonicalStageName(trimmed);
  const fromMap = Object.entries(STAGE_ALIASES)
    .filter(([, value]) => value === canon)
    .map(([key]) => key);
  return [...new Set([trimmed, canon, ...fromMap].filter(Boolean))];
}

/** Compara nomes de setor tolerando grafia legada (Mesa ⇄ Aviamento). */
export function sameStage(a: string, b: string): boolean {
  const canonicalA = canonicalStageName(a);
  const canonicalB = canonicalStageName(b);
  return canonicalA === canonicalB ||
    (canonicalA === 'Corte' && CUTTING_STAGES.has(canonicalB)) ||
    (canonicalB === 'Corte' && CUTTING_STAGES.has(canonicalA));
}

/**
 * Pré-requisitos por setor (DAG). Setores sem pré-requisito são paralelos
 * (array vazio); setor desconhecido (legacy não mapeado) = sem bloqueio,
 * igual ao guard.
 *
 * ⚠ A ordem "cortes primeiro, depois costura ‖ aviamento" (dono, 2026-10-01)
 * vive no PLANEJAMENTO (sector_settings.parallel_group + cascata de datas),
 * NÃO como bloqueio aqui: o chão de fábrica sempre pôde apontar costura sem
 * o corte fechado, e quem avisa sobre isso é o aviso confirmável
 * `limite_setor_anterior`. Endurecer viraria mudança de comportamento.
 * As duas costuras são independentes entre si — nenhuma bloqueia a outra.
 */
export const STAGE_DAG: Record<string, string[]> = {
  'Palmilha · Fibra': [],
  'Palmilha · Forração': [],
  // Grafias legadas (ainda podem chegar antes do backfill)
  'Corte Fibra': [],
  'Corte Forração': [],
  'Corte Cabedal': [],
  'Corte de Tiras': [],
  // Regra operacional decidida: não existe acabamento de palmilha sem a fibra
  // já cortada. Basta haver pares entregues; não exige fechamento total.
  'Acabamento Palmilha': ['Palmilha · Fibra', 'Corte Fibra'],
  // A etapa só é criada para modelo sem corte a fio. Quando existe, o corte
  // de cabedal precisa ter entregue pares antes da costura começar.
  'Costura Cabedal': ['Corte Cabedal'],
  'Aviamento': [],
  'Silk': [],
  'Colagem': ['Palmilha · Fibra', 'Corte Fibra', 'Acabamento Palmilha', 'Costura Cabedal'],
  'Montagem': ['Colagem'],
  'Solagem': ['Montagem'],
  'Acabamento': ['Solagem'],
  'Expedição': ['Acabamento'],
};

type StageLike = {
  stage_name: string;
  status: string;
  quantity_processed: number;
  quantity_total: number;
};

/**
 * Retorna o setor pré-requisito que impede este de INICIAR, ou null.
 * Regra do guard (fluxo parcial): pré-requisito satisfeito se concluído
 * OU se já apontou produção (>0 pares).
 */
export function findBlockingStage<T extends StageLike>(stageName: string, allStages: T[]): T | null {
  const required = STAGE_DAG[canonicalStageName(stageName)];
  if (!required || required.length === 0) return null;
  return (
    allStages.find(
      (s) =>
        required.some((r) => sameStage(r, s.stage_name)) &&
        s.status !== 'concluido' &&
        (s.quantity_processed ?? 0) === 0
    ) ?? null
  );
}

export function isStageSkipped(s: Pick<StageLike, 'status' | 'quantity_processed'>): boolean {
  return s.status === 'concluido' && (s.quantity_processed ?? 0) === 0;
}

export function isStageFullyProduced(s: Pick<StageLike, 'quantity_processed' | 'quantity_total'>): boolean {
  const total = s.quantity_total ?? 0;
  return total > 0 && (s.quantity_processed ?? 0) >= total;
}

/**
 * Pares que este setor realmente entrega adiante. Pulo (concluído com 0)
 * NÃO conta como entrega total — passa adiante o inbound dos predecessores.
 * Sem isso, pular Colagem liberava Montagem a apontar 288 pares que nunca
 * foram colados.
 */
export function stageEffectiveOutput(s: StageLike, allStages: StageLike[]): number {
  const processed = s.quantity_processed ?? 0;
  if (!isStageSkipped(s)) return processed;
  const thru = inboundAvailability(s.stage_name, allStages);
  return thru ?? 0;
}

/**
 * Pares disponíveis vindos dos setores pré-requisito (fluxo parcial):
 * min(output efetivo) entre eles. null = setor sem pré-requisito
 * (prep) ou pré-requisito não encontrado na OP.
 */
export function inboundAvailability(stageName: string, allStages: StageLike[]): number | null {
  const required = STAGE_DAG[canonicalStageName(stageName)];
  if (!required || required.length === 0) return null;
  const preds = required
    .map((r) => allStages.find((s) => sameStage(r, s.stage_name)))
    .filter((s): s is StageLike => !!s);
  if (preds.length === 0) return null;
  return Math.min(...preds.map((s) => stageEffectiveOutput(s, allStages)));
}
