/**
 * Histórico de lançamentos (só administrador) e perfil Operador de corte.
 * Regras puras — o banco é quem trava de verdade (migration 20270101071500).
 */
import { FLUXO_SETORES, nomeSetorCanonico, type Grade } from '@/lib/taloes';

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
  /** Saldo deste setor neste lote depois dos estornos. O lote inteiro não herda o estorno de um setor. */
  reversed: boolean;
  reversed_at?: string | null;
  reversed_by_name?: string | null;
  quantity_net?: number | null;
  fichas?: number | null;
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
  /** Setores deste lote que ainda têm saldo (o estorno é por setor, não pelo lote inteiro). */
  setoresAbertos: string[];
  setoresEstornados: string[];
  /** Ainda dá para estornar ao menos um setor, por talão. */
  estornavel: boolean;
}

/** Atalho do motivo na confirmação. */
export const MOTIVO_SETOR_ENGANO = 'setor marcado por engano';

/** Ordem da rota (espelha canonical_stage_order). Setores no mesmo número são paralelos, não "seguintes". */
export const ORDEM_ROTA_SETOR: Record<string, number> = {
  'Palmilha · Fibra': 1,
  'Palmilha · Forração': 2,
  'Corte Cabedal': 2,
  'Corte de Tiras': 2,
  'Acabamento Palmilha': 3,
  'Costura Cabedal': 4,
  'Aviamento': 5,
  'Silk': 6,
  'Colagem': 7,
  'Montagem': 8,
  'Solagem': 9,
  'Acabamento': 10,
  'Expedição': 11,
};

export function ordemDoSetor(setor: string): number {
  return ORDEM_ROTA_SETOR[nomeSetorCanonico(setor)] ?? 99;
}

/** Posição na ordem que o chão lê: Fibra, Forração, Acabamento Palmilha, …, Expedição. */
export function ordemFluxoSetor(setor: string): number {
  const nome = nomeSetorCanonico(setor);
  const i = (FLUXO_SETORES as readonly string[]).indexOf(nome);
  return i < 0 ? 99 : i;
}

/**
 * Mais novo primeiro. No mesmo horário, segue o fluxo (Fibra antes de Forração
 * antes de Solagem) e, no mesmo setor, o talão de menor número.
 */
export function ordenarLancamentos<T extends { created_at: string; stage: string; taloes?: readonly { n: number | null }[] | null }>(linhas: readonly T[]): T[] {
  const talao = (l: T) => {
    const ns = (l.taloes ?? []).map((t) => t.n).filter((n): n is number => n != null);
    return ns.length ? Math.min(...ns) : 9999;
  };
  return [...linhas].sort((a, b) => {
    if (a.created_at !== b.created_at) return a.created_at < b.created_at ? 1 : -1;
    const fluxo = ordemFluxoSetor(a.stage) - ordemFluxoSetor(b.stage);
    if (fluxo !== 0) return fluxo;
    return talao(a) - talao(b);
  });
}

/**
 * Baixa de um lançamento de Solagem. Só o apontamento debita, a quantidade exata.
 * O gatilho do estágio não entra: ele disparava antes, sem teto, e o apontamento
 * baixava de novo (24 pares viravam duas fatias de 24).
 * Depois do estorno o que já estava pendente sai da conta, e o relançamento de X
 * gera de novo exatamente X.
 */
/**
 * Pulo da Solagem no command: o teto é a quantidade do apontamento que pulou.
 * A segunda chamada na mesma transação não baixa de novo.
 */
export function baixaDoPuloSolagem(pares: number, jaNestaTransacao = 0, alvoAcumulado?: number): number {
  const apontado = Math.max(0, pares);
  return paresABaixarNaSolagem({
    apontado,
    jaConvertido: 0,
    jaPendente: 0,
    jaReservadoForaDaGrade: 0,
    alvoAcumulado: alvoAcumulado ?? apontado,
    jaNestaTransacao,
  });
}

/** Baixa física ligada ao apontamento (não ao correlation_id compartilhado da reserva) e estorno que devolve o saldo. */
export function cicloBaixaEstornoSolado(saldo: number, pares: number, pointingId: string): {
  saldoAposBaixa: number;
  saldoAposEstorno: number;
  pointingId: string;
} {
  const q = Math.max(0, pares);
  const movimento = { pointingId, quantity: q };
  const saldoAposBaixa = saldo - movimento.quantity;
  const devolve = movimento.pointingId === pointingId ? movimento.quantity : 0;
  return { saldoAposBaixa, saldoAposEstorno: saldoAposBaixa + devolve, pointingId: movimento.pointingId };
}

export function baixasDoLancamentoSolagem(pares: number): { stage: number; pointing: number; total: number } {
  const stage = 0;
  const pointing = Math.max(0, pares);
  return { stage, pointing, total: stage + pointing };
}

/** Os 10 setores do cenário real (Fibra e Forração ficam; os outros 8 voltam). */
export const SETORES_LOTE_DEZ = [
  'Palmilha · Fibra',
  'Palmilha · Forração',
  'Acabamento Palmilha',
  'Costura Cabedal',
  'Aviamento',
  'Silk',
  'Colagem',
  'Montagem',
  'Solagem',
  'Acabamento',
] as const;

export interface MovimentoSetor {
  id: string;
  batch: string;
  setor: string;
  lotId: string;
  pares: number;
  fichas: number;
  reversed?: boolean;
  /** Fatias pending_reconciliation ligadas a este lançamento de Solagem. */
  soladoPendente?: number;
  /** Pares que saíram em stock_movements e voltam no ledger. */
  soladoBaixado?: number;
}

export interface PlanoEstornoSetor {
  intactos: string[];
  estornados: string[];
  setorDoTalao: string | null;
  seguintes: string[];
  pares: number;
  fichas: number;
  soladoPendenteCancelado: number;
  soladoCreditado: number;
}

/**
 * Quanto a Solagem pode baixar agora.
 * O alvo acumulado (quantity_processed da OP) não vira a baixa: o teto é a
 * quantidade do apontamento, menos o que esta transação já baixou, e menos o
 * que já está convertido, pendente ou reservado fora da grade.
 * Sem isso, 240 pares com alvo 720 geravam fatia pendente de 720.
 */
export function paresABaixarNaSolagem(p: {
  apontado: number;
  jaConvertido: number;
  jaPendente: number;
  jaReservadoForaDaGrade: number;
  alvoAcumulado: number;
  jaNestaTransacao?: number;
}): number {
  const already = p.jaConvertido + p.jaPendente + p.jaReservadoForaDaGrade;
  const uncovered = Math.max(0, p.alvoAcumulado - already);
  const cap = Math.max(0, p.apontado - (p.jaNestaTransacao ?? 0));
  return Math.min(uncovered, cap);
}

/** Prévia do estorno: o que volta, para onde o talão volta, e quais setores seguintes estouram. */
export function planejarEstornoSetores(linhas: readonly MovimentoSetor[], estornarIds: readonly string[]): PlanoEstornoSetor {
  const ids = new Set(estornarIds);
  const ativos = linhas.filter((l) => !l.reversed && l.pares > 0);
  const escolhidos = ativos.filter((l) => ids.has(l.id));
  const chave = (lot: string, setor: string) => `${lot}|${nomeSetorCanonico(setor)}`;
  const saldo = new Map<string, number>();
  for (const l of ativos) saldo.set(chave(l.lotId, l.setor), (saldo.get(chave(l.lotId, l.setor)) ?? 0) + l.pares);
  for (const l of escolhidos) saldo.set(chave(l.lotId, l.setor), (saldo.get(chave(l.lotId, l.setor)) ?? 0) - l.pares);

  const estornados = [...new Set(escolhidos.map((l) => nomeSetorCanonico(l.setor)))];
  const lots = [...new Set(escolhidos.map((l) => l.lotId))];
  const seguintes = new Set<string>();
  for (const lot of lots) {
    for (const s of estornados) {
      const novo = saldo.get(chave(lot, s)) ?? 0;
      const ordem = ordemDoSetor(s);
      for (const [k, q] of saldo) {
        if (!k.startsWith(`${lot}|`) || q <= novo) continue;
        const setor = k.slice(lot.length + 1);
        if (ordemDoSetor(setor) > ordem) seguintes.add(setor);
      }
    }
  }

  let setorDoTalao: string | null = null;
  let melhor = -1;
  const lotsAlvo = lots.length ? lots : [...new Set(ativos.map((l) => l.lotId))];
  for (const lot of lotsAlvo) {
    for (const [k, q] of saldo) {
      if (!k.startsWith(`${lot}|`) || q <= 0) continue;
      const setor = k.slice(lot.length + 1);
      const ordem = ordemDoSetor(setor);
      if (ordem > melhor) {
        melhor = ordem;
        setorDoTalao = setor;
      }
    }
  }

  const presentes = [...new Set(ativos.map((l) => nomeSetorCanonico(l.setor)))];
  const solagem = escolhidos.filter((l) => nomeSetorCanonico(l.setor) === 'Solagem');
  return {
    intactos: presentes.filter((s) => !estornados.includes(s)),
    estornados,
    setorDoTalao,
    seguintes: [...seguintes],
    pares: escolhidos.reduce((s, l) => s + l.pares, 0),
    fichas: escolhidos.reduce((s, l) => s + l.fichas, 0),
    soladoPendenteCancelado: solagem.reduce((s, l) => s + (l.soladoPendente ?? 0), 0),
    soladoCreditado: solagem.reduce((s, l) => s + (l.soladoBaixado ?? 0), 0),
  };
}

/** Lote lançado nos 10 setores, estorno dos 8 posteriores. Fibra e Forração ficam; o talão volta para Forração. */
export function cenarioEstornoOitoDeDez(): PlanoEstornoSetor {
  const linhas: MovimentoSetor[] = SETORES_LOTE_DEZ.map((setor, i) => ({
    id: `p${i}`,
    batch: 'lote-real',
    setor,
    lotId: 't1',
    pares: 240,
    fichas: 20,
    soladoPendente: setor === 'Solagem' ? 720 : 0,
    soladoBaixado: 0,
  }));
  const estornar = linhas.filter((l) => l.setor !== 'Palmilha · Fibra' && l.setor !== 'Palmilha · Forração').map((l) => l.id);
  return planejarEstornoSetores(linhas, estornar);
}

/**
 * Total de fichas vivas no setor nesta OP (todos os lançamentos, menos os já
 * estornados). `corrigir_fichas_setor` usa esse total, não o da linha clicada:
 * duas entradas de 10 fichas no mesmo setor são 20, não 10.
 */
export function fichasLiquidasDoSetor(
  linhas: Array<{ stage: string; quantity: number; reversed?: boolean }>,
  setor: string,
  paresPorUmaFicha: number,
): number {
  const alvo = nomeSetorCanonico(setor);
  const pares = linhas
    .filter((linha) => nomeSetorCanonico(linha.stage) === alvo && !linha.reversed)
    .reduce((soma, linha) => soma + Math.max(0, Number(linha.quantity) || 0), 0);
  const um = Math.max(0, Math.trunc(Number(paresPorUmaFicha) || 0));
  if (!um) return 0;
  return Math.round(pares / um);
}

export function previaCorrecaoFichas(atual: number, novo: number, paresPorUmaFicha: number): { antes: number; depois: number; fichas: number; pares: number; erro: string | null } {
  const n = Math.trunc(Number(novo));
  const a = Math.max(0, Math.trunc(Number(atual)));
  if (!Number.isFinite(n) || n < 0) return { antes: a, depois: n, fichas: 0, pares: 0, erro: 'Informe um número de fichas.' };
  if (n > a) return { antes: a, depois: n, fichas: 0, pares: 0, erro: 'Para aumentar, lance na Gestão. Aqui só reduz, com estorno do que sobra.' };
  const fichas = a - n;
  return { antes: a, depois: n, fichas, pares: fichas * Math.max(0, paresPorUmaFicha), erro: null };
}

/** Mensagem da função quando um setor seguinte ficou com mais pares do que o saldo novo. */
export function setoresDaMensagemCascata(msg: string): string[] | null {
  const m = msg.match(/SETORES_SEGUINTES:\s*([^\n]+)/);
  if (!m) return null;
  return m[1].split(',').map((s) => s.trim()).filter(Boolean);
}

export function dentroDe24h(iso: string, agora = new Date()): boolean {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return false;
  return agora.getTime() - t <= 24 * 60 * 60 * 1000;
}

/** Admin estorna qualquer um. Encarregado só o próprio, nas últimas 24 horas. */
export function podeEstornarLinha(
  linha: { user_id: string | null; created_at: string; reversed: boolean; quantity: number },
  quem: { admin: boolean; userId: string | null },
  agora = new Date(),
): boolean {
  if (linha.reversed || linha.quantity <= 0) return false;
  if (quem.admin) return true;
  if (!quem.userId || linha.user_id !== quem.userId) return false;
  return dentroDe24h(linha.created_at, agora);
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
        setoresAbertos: [],
        setoresEstornados: [],
        estornavel: false,
      };
      map.set(r.batch_key, g);
    }
    g.linhas.push(r);
    g.pares += r.quantity;
    if (String(r.origin) === 'legado' && r.quantity === 0) {
      g.fechados += Object.values(r.sizes ?? {}).reduce((s, v) => s + (v > 0 ? v : 0), 0);
    }
    if (r.created_at < g.created_at) g.created_at = r.created_at;
    g.setores = uniq([...g.setores, r.stage]);
    g.refs = uniq([...g.refs, [r.ref, r.color].filter(Boolean).join(' · ')]);
    g.ops = uniq([...g.ops, r.op ?? '']);
    g.pvs = uniq([...g.pvs, r.pv ?? '']);
  }
  const out = [...map.values()];
  for (const g of out) {
    const positivos = g.linhas.filter((l) => l.quantity > 0);
    g.setoresEstornados = uniq(positivos.filter((l) => l.reversed).map((l) => l.stage));
    g.setoresAbertos = uniq(positivos.filter((l) => !l.reversed).map((l) => l.stage));
    // O lote só fica "estornado" quando todos os setores positivos foram estornados.
    g.reversed = positivos.length > 0 && positivos.every((l) => l.reversed);
    g.estornavel = !g.estorno && g.setoresAbertos.length > 0 && positivos.some((l) => !l.reversed && !!l.lot_id);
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
