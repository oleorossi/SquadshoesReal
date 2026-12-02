/**
 * Processos de cabedal complexo da referência: Costura e/ou Aviamento.
 * Quem decide é o cadastro do cabedal complexo (atelier_complex_references,
 * um por processo, ligado ou não) — é só dele que o Ateliê cria e mostra jobs.
 * A rota da ficha (production_sectors) serve de conferência na hora do cadastro.
 */
import { canonicalStage } from '@/lib/taloes';

export type ProcessoAtelie = 'costura_cabedal' | 'aviamento';

const ROTA: Record<ProcessoAtelie, string> = {
  costura_cabedal: 'Costura Cabedal',
  aviamento: 'Aviamento',
};

export const PROCESSO_LABEL: Record<ProcessoAtelie, string> = {
  costura_cabedal: 'Costura',
  aviamento: 'Aviamento',
};

export function processosDaRota(rota: readonly string[] | null | undefined): Set<ProcessoAtelie> {
  const etapas = new Set((rota ?? []).map((etapa) => canonicalStage(etapa)));
  const out = new Set<ProcessoAtelie>();
  for (const processo of Object.keys(ROTA) as ProcessoAtelie[]) {
    if (etapas.has(canonicalStage(ROTA[processo]))) out.add(processo);
  }
  return out;
}

export interface ConferenciaProcessos {
  ligados: ProcessoAtelie[];
  naRota: ProcessoAtelie[];
  /** Ligado no Ateliê, mas a rota da ficha não tem a etapa. */
  semRota: ProcessoAtelie[];
  /** Na rota, mas não ligado no Ateliê (fica na fábrica ou falta ligar). */
  soNaRota: ProcessoAtelie[];
  resumo: string;
}

export function conferirProcessos(
  rota: readonly string[] | null | undefined,
  ligados: Iterable<string>,
): ConferenciaProcessos {
  const ordem: ProcessoAtelie[] = ['costura_cabedal', 'aviamento'];
  const set = new Set(ligados);
  const naRotaSet = processosDaRota(rota);
  const on = ordem.filter((p) => set.has(p));
  const naRota = ordem.filter((p) => naRotaSet.has(p));
  const semRota = on.filter((p) => !naRotaSet.has(p));
  const soNaRota = naRota.filter((p) => !set.has(p));
  const nomes = (lista: ProcessoAtelie[]) => lista.map((p) => PROCESSO_LABEL[p]).join(' e ');
  const resumo = on.length === 0
    ? 'Nenhum processo de cabedal ligado no Ateliê: o pedido desta referência não abre Costura nem Aviamento.'
    : on.length === 2
      ? 'Esta referência tem os dois processos no Ateliê: Costura e Aviamento.'
      : `Esta referência tem só ${nomes(on)} no Ateliê. O pedido abre apenas esse processo.`;
  return { ligados: on, naRota, semRota, soNaRota, resumo };
}
