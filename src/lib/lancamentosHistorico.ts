/**
 * Histórico de lançamentos (só administrador) e perfil Operador de corte.
 * Regras puras — o banco é quem trava de verdade (migration 20270101071500).
 */
import type { Grade } from '@/lib/taloes';

/** Como o lançamento foi feito (coluna production_pointings.launch_origin). */
export type OrigemLancamento = 'fichas' | 'numero' | 'navalha' | 'setor' | 'desfazer' | 'estorno_admin';

export const ROTULO_ORIGEM: Record<OrigemLancamento | 'antigo', string> = {
  fichas: 'Fichas',
  numero: 'Número a número',
  navalha: 'Navalha',
  setor: 'Outros setores',
  desfazer: 'Desfazer',
  estorno_admin: 'Estorno (admin)',
  antigo: 'Antes do histórico',
};

/** Fechamento de talão sem somar pares (origem 'legado': setor já tinha os pares, ex. Ateliê/Finalizar). */
export const ROTULO_FECHAMENTO = 'Fechou talão (sem somar)';

export function rotuloOrigem(o: string | null | undefined): string {
  if (!o) return ROTULO_ORIGEM.antigo;
  if (o === 'legado') return ROTULO_FECHAMENTO;
  return ROTULO_ORIGEM[o as OrigemLancamento] ?? o;
}

/** Uma linha do RPC get_historico_lancamentos. */
export interface LinhaHistorico {
  id: string;
  batch_key: string;
  launch_batch_id: string | null;
  origin: OrigemLancamento | null;
  reverses_batch_id: string | null;
  created_at: string;
  user_id: string | null;
  user_name: string | null;
  user_roles: string[];
  operator_sectors: string[] | null;
  stage: string;
  quantity: number;
  sizes: Grade | null;
  note: string | null;
  order_id: string | null;
  op: string | null;
  pv: string | null;
  ref: string | null;
  color: string | null;
  lot_id: string | null;
  lot_n: number | null;
  reversed: boolean;
}

export interface HistoricoResposta {
  rows: LinhaHistorico[];
  users: { id: string; name: string }[];
  limit: number;
}

/** Um lançamento = um "Confirmar e lançar" (pode ter vários talões e setores). */
export interface LancamentoAgrupado {
  key: string;
  created_at: string;
  user_id: string | null;
  user_name: string;
  papel: string;
  origin: OrigemLancamento | null;
  estorno: boolean;
  reverses_batch_id: string | null;
  reversed: boolean;
  setores: string[];
  refs: string[];
  ops: string[];
  pvs: string[];
  pares: number;
  /** Pares de talão fechados sem somar no setor (linhas 'legado', quantity 0). */
  fechados: number;
  linhas: LinhaHistorico[];
  /** Admin pode estornar: positivo, ainda não estornado e todo por talão. */
  estornavel: boolean;
}

/** Papel para o histórico: quem lançou era operador, encarregado ou admin? */
export function papelDoUsuario(roles: readonly string[] | null | undefined, operatorSectors?: readonly string[] | null): string {
  const r = roles ?? [];
  if (r.includes('admin')) return 'Administrador';
  if (operatorSectors && operatorSectors.length) return 'Operador de corte';
  if (r.includes('gerente')) return 'Gerente / encarregado';
  if (r.includes('producao')) return 'Produção';
  if (r.length) return r[0];
  return 'Sem papel';
}

export function codigoOpTalao(op: string | null, n: number | null): string {
  if (!op) return '—';
  const num = op.replace(/^OP-\d{4}-/, '');
  return n ? `${num}-T${String(n).padStart(2, '0')}` : num;
}

export function agruparLancamentos(rows: readonly LinhaHistorico[]): LancamentoAgrupado[] {
  const map = new Map<string, LancamentoAgrupado>();
  const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))];
  for (const r of rows) {
    let g = map.get(r.batch_key);
    if (!g) {
      g = {
        key: r.batch_key,
        created_at: r.created_at,
        user_id: r.user_id,
        user_name: r.user_name ?? 'Usuário removido',
        papel: papelDoUsuario(r.user_roles, r.operator_sectors),
        origin: r.origin,
        estorno: r.quantity < 0,
        reverses_batch_id: r.reverses_batch_id,
        reversed: false,
        setores: [], refs: [], ops: [], pvs: [],
        pares: 0,
        fechados: 0,
        linhas: [],
        estornavel: false,
      };
      map.set(r.batch_key, g);
    }
    g.linhas.push(r);
    g.pares += r.quantity;
    if (String(r.origin) === 'legado' && r.quantity === 0) {
      g.fechados += Object.values(r.sizes ?? {}).reduce((s, v) => s + (v > 0 ? v : 0), 0);
    }
    g.reversed = g.reversed || r.reversed;
    if (r.created_at < g.created_at) g.created_at = r.created_at;
    g.setores = uniq([...g.setores, r.stage]);
    g.refs = uniq([...g.refs, [r.ref, r.color].filter(Boolean).join(' · ')]);
    g.ops = uniq([...g.ops, r.op ?? '']);
    g.pvs = uniq([...g.pvs, r.pv ?? '']);
  }
  const out = [...map.values()];
  for (const g of out) {
    g.estornavel = !g.estorno && g.pares > 0 && !g.reversed && g.linhas.every((l) => !!l.lot_id);
  }
  return out.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
}

/** Data/hora em Brasília, sempre (o celular pode estar em outro fuso). */
export function dataHoraBrt(iso: string): string {
  return new Date(iso).toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  });
}

/** Início do dia (00:00 de Brasília) em ISO, para o filtro de data. */
export function inicioDiaBrtIso(yyyyMmDd: string): string {
  return new Date(`${yyyyMmDd}T00:00:00-03:00`).toISOString();
}

/** Data de hoje em Brasília (YYYY-MM-DD). */
export function hojeBrt(d = new Date()): string {
  return d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
}

export function somarDiasIso(yyyyMmDd: string, dias: number): string {
  const d = new Date(`${yyyyMmDd}T12:00:00-03:00`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
}

// ── Operador de corte ─────────────────────────────────────────────────────

/** Rotas que o Operador de corte abre. Todo o resto (inclusive o Painel) é negado. */
export const ROTA_OPERADOR = '/producao/gestao';

export function rotaLiberadaParaOperador(path: string): boolean {
  const pathname = path.split('?')[0].replace(/\/+$/, '');
  return pathname === ROTA_OPERADOR;
}

export interface OperadorCorteScope {
  sectors: string[];
  active: boolean;
}

/** Linha de get_operadores_corte (tela do admin). */
export interface UsuarioOperador {
  user_id: string;
  name: string;
  email: string | null;
  approved: boolean;
  roles: string[];
  is_admin: boolean;
  sectors: string[] | null;
  active: boolean;
  updated_at: string | null;
}
