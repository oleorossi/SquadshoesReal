export type AFazerPrioridade = 'Urgente' | 'Hoje' | 'Atenção';

export const A_FAZER_PRIORIDADES: AFazerPrioridade[] = ['Urgente', 'Hoje', 'Atenção'];

export interface AFazerItem {
  snapshot_id: string;
  generated_at: string;
  generated_for_date: string;
  item_key: string;
  prioridade: AFazerPrioridade;
  categoria: string;
  descricao: string;
  ref_label: string | null;
  link: string | null;
  porque: string | null;
  sort_w: number;
  payload: Record<string, unknown>;
}

export type AFazerAction = 'feito' | 'adiar';

export function prioridadeRank(prioridade: AFazerPrioridade): number {
  if (prioridade === 'Urgente') return 0;
  if (prioridade === 'Hoje') return 1;
  return 2;
}

export function groupAFazerItems(items: readonly AFazerItem[]): Record<AFazerPrioridade, AFazerItem[]> {
  const groups: Record<AFazerPrioridade, AFazerItem[]> = {
    Urgente: [],
    Hoje: [],
    Atenção: [],
  };
  for (const item of items) {
    const bucket = groups[item.prioridade] ?? groups['Atenção'];
    bucket.push(item);
  }
  for (const key of A_FAZER_PRIORIDADES) {
    groups[key].sort((a, b) => a.sort_w - b.sort_w || a.item_key.localeCompare(b.item_key));
  }
  return groups;
}

export function countAFazerByPrioridade(items: readonly AFazerItem[]): Record<AFazerPrioridade, number> {
  return {
    Urgente: items.filter((item) => item.prioridade === 'Urgente').length,
    Hoje: items.filter((item) => item.prioridade === 'Hoje').length,
    Atenção: items.filter((item) => item.prioridade === 'Atenção').length,
  };
}

export function formatAFazerGeneratedAt(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}
