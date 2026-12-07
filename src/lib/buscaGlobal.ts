/**
 * Busca global (⌘K / menu): camada de dados.
 *
 * UM round-trip para `public.busca_global` (migration 20261205015656 + correções) em vez das
 * 13 consultas paralelas (+ cascata na OS) do desenho anterior. A função roda como o próprio
 * usuário (SECURITY INVOKER): a RLS de cada tabela continua sendo a barreira real; aqui só
 * pedimos os tipos que o perfil pode abrir (menos trabalho no banco e nada que o operador não
 * possa ver na tela de destino).
 */
import { supabase } from '@/integrations/supabase/client';
import { termoEfetivoBusca } from '@/lib/taloesSelecao';
import { normalizeForSearch } from '@/lib/searchUtils';
import { withAbortSignal } from '@/lib/withAbortSignal';
import type { BuscaRapidaRow, BuscaTipo } from '@/lib/globalSearchQuery';

/** Tipos que o RPC devolve (sem 'tela'/'acao', que são locais). */
export type BuscaTipoRemoto = Exclude<BuscaTipo, 'tela' | 'acao'>;

/** Rota cuja permissão (canAccessRoute) libera cada tipo de resultado. */
export const BUSCA_TIPO_ROTA: Record<BuscaTipoRemoto, string> = {
  pv: '/sales',
  op: '/orders',
  talao: '/producao/taloes',
  cliente: '/clients',
  referencia: '/fichas-tecnicas',
  oc: '/purchase-orders',
  os: '/terceirizados',
  os_tira: '/tiras-artesanais',
  produto: '/estoque',
  fornecedor: '/suppliers',
  nfe: '/nfe',
  pessoa: '/rh',
  grupo: '/grupos',
  grupo_economico: '/clients',
};

/** Ordem de desempate entre grupos de resultado (o grupo com o melhor rank vem primeiro). */
export const BUSCA_TIPO_ORDEM: BuscaTipoRemoto[] = [
  'op', 'pv', 'talao', 'cliente', 'referencia', 'oc', 'produto', 'fornecedor', 'os', 'os_tira',
  'nfe', 'pessoa', 'grupo', 'grupo_economico',
];

/** Filtros (chips) → tipos do RPC. */
export type BuscaEscopo =
  | 'all' | 'orders' | 'sales' | 'clients' | 'products' | 'references' | 'suppliers'
  | 'purchases' | 'os' | 'nfe' | 'employees' | 'groups';

export const BUSCA_ESCOPO_TIPOS: Record<Exclude<BuscaEscopo, 'all'>, BuscaTipoRemoto[]> = {
  orders: ['op', 'talao'],
  sales: ['pv'],
  clients: ['cliente', 'grupo_economico'],
  products: ['produto'],
  references: ['referencia'],
  suppliers: ['fornecedor'],
  purchases: ['oc'],
  os: ['os', 'os_tira'],
  nfe: ['nfe'],
  employees: ['pessoa'],
  groups: ['grupo'],
};

/**
 * Termo que vai para o banco: tira o "/" do começo (atalho antigo de grupo econômico, agora
 * coberto pelo tipo `grupo_economico`), converte QR de talão ("SQ:TALAO:OP-2026-06199:T01" →
 * "06199-T01") e colapsa espaços.
 */
export function termoParaBusca(raw: string | null | undefined): string {
  const sem = (raw ?? '').replace(/^\s*\/+/, '');
  return termoEfetivoBusca(sem).replace(/\s+/g, ' ').trim();
}

/** Só consulta com ≥ 2 caracteres e pelo menos 1 alfanumérico (".." não vai ao banco). */
export function termoConsultavel(termo: string): boolean {
  return termo.length >= 2 && normalizeForSearch(termo).length >= 1;
}

/** Tipos que o perfil pode abrir, opcionalmente restritos ao chip de escopo. */
export function tiposPermitidos(
  canAccessRoute: (path: string) => boolean,
  escopo: BuscaEscopo = 'all',
): BuscaTipoRemoto[] {
  const base = escopo === 'all' ? BUSCA_TIPO_ORDEM : BUSCA_ESCOPO_TIPOS[escopo];
  return base.filter((t) => canAccessRoute(BUSCA_TIPO_ROTA[t]));
}

export interface BuscaGrupo {
  tipo: BuscaTipoRemoto;
  rows: BuscaRapidaRow[];
  melhorRank: number;
}

/**
 * Agrupa por tipo. Dentro do grupo, maior rank primeiro (estável: empate mantém a ordem do
 * servidor, que já vem por recência). Entre grupos: quem tem o melhor rank sobe — "6199" mostra
 * a OP antes dos pedidos; "rosado" mostra OPs/materiais na ordem de relevância.
 */
export function agruparResultados(rows: BuscaRapidaRow[]): BuscaGrupo[] {
  const porTipo = new Map<BuscaTipoRemoto, BuscaRapidaRow[]>();
  for (const r of rows) {
    const t = r.tipo as BuscaTipoRemoto;
    const lista = porTipo.get(t);
    if (lista) lista.push(r);
    else porTipo.set(t, [r]);
  }
  const grupos: BuscaGrupo[] = [];
  for (const [tipo, lista] of porTipo) {
    const ordenada = lista
      .map((r, i) => ({ r, i }))
      .sort((a, b) => (b.r.rank ?? 0) - (a.r.rank ?? 0) || a.i - b.i)
      .map((x) => x.r);
    grupos.push({ tipo, rows: ordenada, melhorRank: Math.max(...ordenada.map((r) => r.rank ?? 0)) });
  }
  const ordem = (t: BuscaTipoRemoto) => {
    const i = BUSCA_TIPO_ORDEM.indexOf(t);
    return i < 0 ? 99 : i;
  };
  return grupos.sort((a, b) => b.melhorRank - a.melhorRank || ordem(a.tipo) - ordem(b.tipo));
}

interface RpcResult {
  data: BuscaRapidaRow[] | null;
  error: { message: string; code?: string } | null;
}
type RpcBuilder = PromiseLike<RpcResult> & {
  abortSignal?: (signal: AbortSignal) => RpcBuilder;
};

export interface BuscarGlobalOpcoes {
  tipos: BuscaTipoRemoto[];
  limite?: number;
  signal?: AbortSignal;
}

/** Uma chamada RPC; cancelável (AbortSignal) — a consulta antiga morre quando o usuário digita. */
export async function buscarGlobal(termo: string, { tipos, limite = 5, signal }: BuscarGlobalOpcoes): Promise<BuscaRapidaRow[]> {
  if (!termoConsultavel(termo) || tipos.length === 0) return [];
  const rpc = supabase.rpc as unknown as (
    fn: 'busca_global',
    args: { p_query: string; p_limite: number; p_tipos: string[] },
  ) => RpcBuilder;
  const builder = withAbortSignal(
    rpc('busca_global', { p_query: termo, p_limite: limite, p_tipos: tipos }),
    signal,
  );
  const { data, error } = await builder;
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return data ?? [];
}

/** Teclas que abrem a busca: ⌘K / Ctrl+K em qualquer lugar; "/" fora de campos de texto. */
export function isBuscaHotkey(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'target'>): 'toggle' | 'open' | null {
  if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) return 'toggle';
  if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey) {
    const el = e.target as HTMLElement | null;
    const tag = el?.tagName;
    const editavel = !!el && (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable);
    if (!editavel) return 'open';
  }
  return null;
}

const STATUS_OC: Record<string, string> = {
  draft: 'Rascunho', pending: 'Pendente', approved: 'Aprovada', sent: 'Enviada',
  parcial: 'Parcial', received: 'Recebida', cancelled: 'Cancelada',
};

const STATUS_TALAO: Record<string, string> = { pending: 'Pendente', in_progress: 'Em andamento', completed: 'Concluído' };

/** Texto do badge: OC e talão guardam o status em inglês ('approved', 'pending'); os demais já vêm em português. */
export function rotuloMeta(tipo: string, meta: string | null | undefined): string | null {
  if (!meta) return null;
  if (tipo === 'oc') return STATUS_OC[meta] ?? meta;
  if (tipo === 'talao') return STATUS_TALAO[meta] ?? meta;
  return meta;
}
