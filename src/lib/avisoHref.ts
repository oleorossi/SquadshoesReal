/**
 * Padrão único de avisos clicáveis: cada pendência aponta para a tela
 * que resolve o problema, já filtrada no item, e volta para a origem.
 *
 * Só paths relativos da aplicação entram em `returnTo`.
 */

export const RETURN_TO_PARAM = 'returnTo';

const RETURN_LABELS: Array<{ prefix: string; label: string }> = [
  { prefix: '/a-fazer', label: 'A fazer' },
  { prefix: '/sales', label: 'Pedidos' },
  { prefix: '/producao/taloes', label: 'Talões' },
  { prefix: '/producao/apontamento', label: 'Apontamento' },
  { prefix: '/producao/gestao', label: 'Gestão' },
  { prefix: '/producao/kanban', label: 'Quadro da Gestão' },
  { prefix: '/terceirizados', label: 'Ateliê' },
  { prefix: '/atelie', label: 'Ateliê' },
  { prefix: '/fichas-tecnicas', label: 'Fichas técnicas' },
  { prefix: '/engenharia/fichas-rascunho', label: 'Fichas em rascunho' },
  { prefix: '/purchase-orders', label: 'Ordens de compra' },
  { prefix: '/compras', label: 'Compras' },
  { prefix: '/estoque', label: 'Estoque' },
  { prefix: '/financeiro', label: 'Financeiro' },
  { prefix: '/finance', label: 'Financeiro' },
  { prefix: '/orders', label: 'Ordens de produção' },
  { prefix: '/motor', label: 'Motor' },
  { prefix: '/tiras-artesanais', label: 'Tiras' },
  { prefix: '/crm', label: 'CRM' },
  { prefix: '/rh', label: 'RH' },
];

/** Aceita só caminho interno da app (`/pedidos?...`). Recusa protocolo e `//`. */
export function parseReturnTo(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let value = raw.trim();
  if (!value) return null;
  try {
    value = decodeURIComponent(value);
  } catch {
    /* já decodificado ou inválido — segue a validação abaixo */
  }
  if (!value.startsWith('/')) return null;
  if (value.startsWith('//') || value.includes('://') || value.includes('\\')) return null;
  if (/[\s<>"]/.test(value)) return null;
  return value;
}

/**
 * Fecha um modal aberto pelo parâmetro `open=` vindo de um aviso.
 * Se houver `returnTo` válido, volta para a origem (ex.: A fazer).
 * Senão, só tira o `open` da URL para o overlay não reabrir.
 */
export type CloseLinkedModalResult =
  | { type: 'return'; href: string }
  | { type: 'clear-open' }
  | { type: 'close' };

export function destinationAfterClosingLinkedModal(
  openId: string | null | undefined,
  returnTo: string | null | undefined,
): CloseLinkedModalResult {
  if (!openId) return { type: 'close' };
  const href = parseReturnTo(returnTo);
  if (href) return { type: 'return', href };
  return { type: 'clear-open' };
}

export function currentLocationPath(pathname: string, search = ''): string {
  const path = pathname.startsWith('/') ? pathname : `/${pathname}`;
  const qs = search && search !== '?' ? (search.startsWith('?') ? search : `?${search}`) : '';
  return `${path}${qs}`;
}

/** Tira um `returnTo` já existente para não aninhar o parâmetro. */
export function stripReturnTo(pathAndSearch: string): string {
  const cut = pathAndSearch.indexOf('?');
  if (cut < 0) return pathAndSearch;
  const path = pathAndSearch.slice(0, cut);
  const params = new URLSearchParams(pathAndSearch.slice(cut + 1));
  params.delete(RETURN_TO_PARAM);
  const next = params.toString();
  return next ? `${path}?${next}` : path;
}

export function withReturnTo(href: string, returnTo?: string | null): string {
  const origin = returnTo ? stripReturnTo(returnTo) : '';
  if (!origin || !parseReturnTo(origin)) return href;
  const url = new URL(href, 'https://squadshoes.local');
  if (url.searchParams.get(RETURN_TO_PARAM)) return `${url.pathname}${url.search}${url.hash}`;
  url.searchParams.set(RETURN_TO_PARAM, origin);
  return `${url.pathname}${url.search}${url.hash}`;
}

export function labelForReturnPath(pathAndSearch: string): string {
  const path = pathAndSearch.split('?')[0] ?? pathAndSearch;
  const hit = RETURN_LABELS.find((row) => path === row.prefix || path.startsWith(`${row.prefix}/`));
  return hit?.label ?? 'tela de origem';
}

export type AtelierAvisoTab = 'receber' | 'corte' | 'lancar';
export type AtelierAvisoAcao = 'receber' | 'enviar' | 'ver';
export type AtelierAvisoSetor = 'aviamento' | 'costura_cabedal' | '';

export interface AtelierAvisoSolucao {
  tab: AtelierAvisoTab;
  acao: AtelierAvisoAcao;
  setor: AtelierAvisoSetor;
}

/** Lê o texto do aviso do cabedal e escolhe a aba/ação que resolve. */
export function inferAtelierAvisoSolucao(reason: string | null | undefined): AtelierAvisoSolucao {
  const r = String(reason ?? '').toLocaleLowerCase('pt-BR');
  const setor: AtelierAvisoSetor = r.includes('aviamento')
    ? 'aviamento'
    : (r.includes('costura') ? 'costura_cabedal' : '');

  const waitingCut = /aguardando corte|awaiting_cut|status: cut\b|kit pendente|pronto para envio|ready_to_send|ainda não envi|ainda nao envi|sem envio/.test(r);
  const waitingReceipt = /sem recebimento|recebido e conferido|a receber|parcialmente recebido|enviado ao prestador|sent_to_contractor|realized|partially_received|partially_sent/.test(r);

  if (waitingCut && !waitingReceipt) {
    return { tab: 'corte', acao: 'enviar', setor };
  }
  if (waitingReceipt || /sem recebimento/.test(r)) {
    return { tab: 'receber', acao: 'receber', setor };
  }
  return { tab: 'receber', acao: 'receber', setor };
}

export interface AvisoAtelieFiltro {
  pedido?: string | null;
  ref?: string | null;
  cor?: string | null;
  itemId?: string | null;
  setor?: AtelierAvisoSetor | string | null;
  acao?: AtelierAvisoAcao | string | null;
  tab?: AtelierAvisoTab | string | null;
}

export function avisoAtelieHref(filtro: AvisoAtelieFiltro): string {
  const tab = filtro.tab || 'receber';
  const params = new URLSearchParams();
  params.set('tab', tab);
  if (filtro.pedido) params.set('pedido', filtro.pedido);
  if (filtro.ref) params.set('ref', filtro.ref);
  if (filtro.cor) params.set('cor', filtro.cor);
  if (filtro.itemId) params.set('item', filtro.itemId);
  if (filtro.setor) params.set('setor', filtro.setor);
  if (filtro.acao) params.set('acao', filtro.acao);
  return `/terceirizados?${params.toString()}`;
}

export function avisoAtelieFromHold(input: {
  orderNumber?: string | null;
  referenceCode?: string | null;
  color?: string | null;
  itemId?: string | null;
  reason?: string | null;
  /** Força a aba (ex.: 'lancar' no painel do PV). Sem isso, deduz pelo motivo. */
  tab?: AtelierAvisoTab | string | null;
}): string {
  const solucao = inferAtelierAvisoSolucao(input.reason);
  return avisoAtelieHref({
    pedido: input.orderNumber,
    ref: input.referenceCode,
    cor: input.color,
    itemId: input.itemId,
    setor: solucao.setor || undefined,
    acao: solucao.acao,
    tab: input.tab || solucao.tab,
  });
}

export function avisoTaloesHref(input: {
  pv?: string | null;
  aba?: 'chao' | 'os' | 'montagem' | 'gerenciamento' | string | null;
  op?: string | null;
  talao?: string | number | null;
  acao?: string | null;
}): string {
  const params = new URLSearchParams();
  if (input.pv) params.set('pv', input.pv);
  if (input.aba) params.set('aba', input.aba);
  if (input.op) params.set('op', input.op);
  if (input.talao != null && input.talao !== '') params.set('talao', String(input.talao));
  if (input.acao) params.set('acao', input.acao);
  const qs = params.toString();
  return qs ? `/producao/taloes?${qs}` : '/producao/taloes';
}

export function avisoFichaHref(input: {
  sheetId: string;
  tab?: string | null;
  cor?: string | null;
  focus?: string | null;
}): string {
  const params = new URLSearchParams();
  params.set('ref', input.sheetId);
  if (input.tab) params.set('tab', input.tab);
  if (input.cor) params.set('cor', input.cor);
  if (input.focus) params.set('focus', input.focus);
  return `/fichas-tecnicas?${params.toString()}`;
}

export function avisoOcHref(input: { orderNumber?: string | null; id?: string | null; status?: string | null }): string {
  const params = new URLSearchParams();
  if (input.orderNumber) params.set('q', input.orderNumber);
  if (input.id) params.set('open', input.id);
  if (input.status) params.set('status', input.status);
  const qs = params.toString();
  return qs ? `/purchase-orders?${qs}` : '/purchase-orders';
}

export function avisoPedidoHref(saleOrderId: string): string {
  return `/sales?pv=${encodeURIComponent(saleOrderId)}`;
}

export function avisoFinanceiroHref(input: { tab?: 'payable' | 'receivable' | string; status?: string; q?: string }): string {
  const params = new URLSearchParams();
  if (input.tab) params.set('tab', input.tab);
  if (input.status) params.set('status', input.status);
  if (input.q) params.set('q', input.q);
  const qs = params.toString();
  return qs ? `/financeiro?${qs}` : '/financeiro';
}

export function avisoEstoqueHref(input: { tab?: string; q?: string } = {}): string {
  const params = new URLSearchParams();
  if (input.tab) params.set('tab', input.tab);
  if (input.q) params.set('q', input.q);
  const qs = params.toString();
  return qs ? `/estoque?${qs}` : '/estoque';
}

export function avisoApontamentoHref(sub?: string | null): string {
  if (!sub) return '/producao/gestao?aba=setores';
  return `/producao/gestao?aba=setores&sub=${encodeURIComponent(sub.toLowerCase())}`;
}

export function avisoGargalosHref(): string {
  return '/producao/analises?view=gargalos';
}

export function normalizeSetor(raw: string | null | undefined): AtelierAvisoSetor | '' {
  const v = String(raw ?? '').trim().toLocaleLowerCase('pt-BR');
  if (v === 'aviamento') return 'aviamento';
  if (v === 'costura_cabedal' || v === 'costura cabedal' || v === 'costura') return 'costura_cabedal';
  return '';
}

export interface AvisoJobMatchInput {
  itemId?: string | null;
  ref?: string | null;
  cor?: string | null;
  pedido?: string | null;
  setor?: string | null;
}

export interface AvisoJobCandidate<TJob, TLot> {
  lot: TLot;
  job: TJob;
}

type AvisoLotBase = {
  reference_code?: string | null;
  color?: string | null;
  jobs?: readonly AvisoJobBase[] | null;
};

type AvisoJobBase = {
  id: string;
  sale_order_item_id?: string | null;
  order_number?: string | null;
  sector?: string | null;
};

type JobOf<TLot extends AvisoLotBase> = TLot extends { jobs?: ReadonlyArray<infer J> | null | undefined }
  ? J
  : AvisoJobBase;

function norm(value: string | null | undefined): string {
  return String(value ?? '').trim().toLocaleLowerCase('pt-BR');
}

/**
 * Escolhe o job do Ateliê que o aviso descreve.
 * Prefere o item do pedido, depois ref+cor+setor, e jobs que ainda podem receber.
 * O tipo do job sai do lote (não do callback), para o TypeScript preservar o job real.
 */
export function matchAtelierJobForAviso<TLot extends AvisoLotBase>(
  lots: readonly TLot[],
  filtro: AvisoJobMatchInput,
  canReceive?: (job: JobOf<TLot>) => boolean,
): AvisoJobCandidate<JobOf<TLot>, TLot> | null {
  const itemId = String(filtro.itemId ?? '').trim();
  const ref = norm(filtro.ref);
  const cor = norm(filtro.cor);
  const pedido = String(filtro.pedido ?? '').trim();
  const setor = normalizeSetor(filtro.setor);

  const rows: AvisoJobCandidate<JobOf<TLot>, TLot>[] = [];
  for (const lot of lots) {
    for (const job of (lot.jobs ?? []) as ReadonlyArray<JobOf<TLot>>) {
      rows.push({ lot, job });
    }
  }
  if (rows.length === 0) return null;

  const scored = rows.map((row) => {
    let score = 0;
    if (itemId && row.job.sale_order_item_id === itemId) score += 100;
    if (ref && norm(row.lot.reference_code) === ref) score += 40;
    if (cor && norm(row.lot.color) === cor) score += 40;
    if (pedido && String(row.job.order_number ?? '').trim() === pedido) score += 20;
    if (setor && normalizeSetor(row.job.sector) === setor) score += 15;
    if (canReceive?.(row.job)) score += 10;
    return { ...row, score };
  }).filter((row) => row.score > 0);

  scored.sort((a, b) => b.score - a.score);
  return scored[0] ?? null;
}
