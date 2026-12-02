import { ESPERA_OP, type StatusTone } from '@/lib/statusTone';

export interface StatusOpEntrada {
  wait_reason?: string | null;
  deadline?: string | null;
}

const DIA = 86_400_000;

/** Dias de atraso do prazo (yyyy-mm-dd) em relação a `hoje`; 0 se não atrasou. */
export function diasAtraso(deadline: string | null | undefined, hoje: Date = new Date()): number {
  if (!deadline) return 0;
  const [y, m, d] = deadline.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return 0;
  const prazo = Date.UTC(y, m - 1, d);
  const h = Date.UTC(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
  return Math.max(0, Math.round((h - prazo) / DIA));
}

/** Pílulas de status da OP no painel de talões: motivo de espera + atraso. */
export function statusOp(op: StatusOpEntrada, hoje: Date = new Date()): { label: string; tone: StatusTone }[] {
  const out: { label: string; tone: StatusTone }[] = [];
  const atraso = diasAtraso(op.deadline, hoje);
  if (atraso > 0) out.push({ label: `Atrasada ${atraso} d`, tone: 'late' });
  const espera = op.wait_reason ? ESPERA_OP[op.wait_reason] : null;
  if (espera) out.push(espera);
  return out;
}
