/** Dados de exemplo da prévia do histórico (?previa=1). Nada aqui vem do banco. */
import type { HistoricoResposta, LinhaHistorico, UsuarioOperador } from '@/lib/lancamentosHistorico';
import { hojeBrt, somarDiasIso } from '@/lib/lancamentosHistorico';

const ADMIN = { id: 'u-admin', name: 'Leonardo Monnerat', roles: ['admin', 'gerente'], sectors: null };
const OPER = { id: 'u-oper', name: 'Carlos (exemplo)', roles: [] as string[], sectors: ['Palmilha · Fibra', 'Palmilha · Forração'] };
const ENC = { id: 'u-enc', name: 'Marcos (exemplo)', roles: ['gerente', 'producao'], sectors: null };

function iso(dia: string, hhmm: string): string {
  return new Date(`${dia}T${hhmm}:00-03:00`).toISOString();
}

let seq = 0;
function linha(p: Partial<LinhaHistorico> & { u: typeof ADMIN; at: string; batch: string; stage: string; sizes: Record<string, number> }): LinhaHistorico {
  const q = Object.values(p.sizes).reduce((a, b) => a + b, 0);
  seq += 1;
  return {
    id: `pp-${seq}`,
    batch_key: p.batch,
    launch_batch_id: p.batch.startsWith('antigo') ? null : p.batch,
    origin: p.origin ?? null,
    reverses_batch_id: p.reverses_batch_id ?? null,
    created_at: p.at,
    user_id: p.u.id,
    user_name: p.u.name,
    user_roles: p.u.roles,
    operator_sectors: p.u.sectors,
    stage: p.stage,
    quantity: q,
    sizes: p.sizes,
    note: p.note ?? null,
    order_id: 'o',
    op: p.op ?? 'OP-2026-06227',
    pv: p.pv ?? 'PV-00250',
    ref: p.ref ?? 'I701',
    color: p.color ?? 'Champagne',
    lot_id: p.lot_id === undefined ? `lot-${p.lot_n ?? 1}` : p.lot_id,
    lot_n: p.lot_n ?? 1,
    reversed: p.reversed ?? false,
  };
}

const G = { '33': 12, '34': 24, '35': 36, '36': 24, '37': 12, '38': 12 };

export function historicoPrevia(): HistoricoResposta {
  seq = 0;
  const hoje = hojeBrt();
  const ontem = somarDiasIso(hoje, -1);
  const rows: LinhaHistorico[] = [
    linha({ u: OPER, at: iso(hoje, '16:42'), batch: 'b-5', origin: 'desfazer', reverses_batch_id: 'b-4', stage: 'Palmilha · Forração', lot_n: 3, sizes: { '34': -12, '35': -12 }, ref: 'INL01', color: 'Rosado', op: 'OP-2026-06199' }),
    linha({ u: OPER, at: iso(hoje, '16:40'), batch: 'b-4', origin: 'numero', stage: 'Palmilha · Forração', lot_n: 3, sizes: { '34': 12, '35': 12 }, ref: 'INL01', color: 'Rosado', op: 'OP-2026-06199', reversed: true }),
    linha({ u: OPER, at: iso(hoje, '15:10'), batch: 'b-3', origin: 'fichas', stage: 'Palmilha · Fibra', lot_n: 1, sizes: G, ref: 'INL01', color: 'Rosado', op: 'OP-2026-06199' }),
    linha({ u: OPER, at: iso(hoje, '15:10'), batch: 'b-3', origin: 'fichas', stage: 'Palmilha · Forração', lot_n: 1, sizes: G, ref: 'INL01', color: 'Rosado', op: 'OP-2026-06199' }),
    linha({ u: ENC, at: iso(hoje, '10:05'), batch: 'b-2', origin: 'navalha', stage: 'Corte Cabedal', lot_n: 2, sizes: { '33': 12, '34': 24, '35': 36 }, ref: 'I90', color: 'Off White', op: 'OP-2026-06231' }),
    linha({ u: ADMIN, at: iso(ontem, '20:18'), batch: 'b-1', origin: 'fichas', stage: 'Palmilha · Forração', lot_n: 1, sizes: { '33': 15, '34': 30, '35': 45, '36': 30, '37': 15, '38': 15 } }),
    linha({ u: ADMIN, at: iso(ontem, '20:18'), batch: 'b-1', origin: 'fichas', stage: 'Palmilha · Forração', lot_n: 2, sizes: { '33': 15, '34': 30, '35': 45, '36': 30, '37': 15, '38': 15 } }),
    linha({ u: ADMIN, at: iso(ontem, '20:17'), batch: 'b-0', origin: 'fichas', stage: 'Palmilha · Fibra', lot_n: 1, sizes: { '33': 15, '34': 30, '35': 45, '36': 30, '37': 15, '38': 15 } }),
    linha({ u: ADMIN, at: iso(ontem, '09:30'), batch: 'antigo-1', origin: null, stage: 'Palmilha · Fibra', lot_id: null, lot_n: null, sizes: { '34': 120, '35': 120 }, op: 'OP-2026-06199', ref: 'INL01', color: 'Rosado', note: 'Lançado direto na OP' }),
  ];
  return {
    rows,
    users: [ADMIN, ENC, OPER].map((u) => ({ id: u.id, name: u.name })),
    limit: 1000,
  };
}

export function operadoresPrevia(): UsuarioOperador[] {
  return [
    { user_id: 'u-oper', name: 'Carlos (exemplo)', email: 'carlos@exemplo.com', approved: true, roles: [], is_admin: false, sectors: ['Palmilha · Fibra', 'Palmilha · Forração'], active: true, updated_at: null },
    { user_id: 'u-admin', name: 'Leonardo Monnerat', email: 'lmonneratt@hotmail.com', approved: true, roles: ['admin', 'gerente'], is_admin: true, sectors: null, active: false, updated_at: null },
    { user_id: 'u-enc', name: 'Marcos (exemplo)', email: 'marcos@exemplo.com', approved: true, roles: ['gerente', 'producao'], is_admin: false, sectors: null, active: false, updated_at: null },
    { user_id: 'u-tiras', name: 'Paula (exemplo)', email: 'paula@exemplo.com', approved: false, roles: ['producao'], is_admin: false, sectors: ['Corte de Tiras', 'Corte Cabedal'], active: false, updated_at: null },
  ];
}
