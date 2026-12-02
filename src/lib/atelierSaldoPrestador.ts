/**
 * Ateliê · Com prestadores: o que está em poder de cada prestador e os ajustes
 * de quantidade. Só regra pura (agrupar, saldo por tamanho, filtros, validação e
 * o texto do que cada ajuste move) — a tela e a RPC usam daqui.
 *
 * Saldo por tamanho: o recibo do Ateliê guarda só o total que voltou, não o
 * tamanho. Enquanto o ajuste não gravar o tamanho (atelier_part_adjustments.grade),
 * o que voltou "sem tamanho" é repartido proporcional ao que ainda estava em
 * aberto (maior resto) e a tela marca o número como estimado.
 */
import { apportionIntegers, gradeTotal, type SizeGrade } from '@/lib/atelierSplit';
import { normalizeForSearch, searchMatchesAllTerms } from '@/lib/searchUtils';

export type AjusteKind = 'reduzir_envio' | 'receber_parcial' | 'transferir' | 'cancelar_saldo' | 'estornar_devolucao';

export interface SaldoHistorico {
  id: string;
  createdAt: string;
  kind: AjusteKind;
  pairs: number;
  grade: SizeGrade;
  reason: string;
  targetContractorId: string | null;
}

export interface SaldoRecibo {
  id: string;
  pairs: number;
  defect: number;
  loss: number;
  createdAt: string;
  /** cancela_titulo | debito_proximo_fechamento | bloqueia_fechamento | sem_titulo */
  finMode: string;
  finAmount: number;
  finSettlement: string | null;
}

export interface SaldoParte {
  partId: string;
  jobId: string;
  contractorId: string | null;
  contractorName: string;
  serviceOrderId: string | null;
  orderNumber: string | null;
  osStatus: string | null;
  saleOrderNumber: string | null;
  referenceCode: string | null;
  color: string | null;
  sector: string;
  sheetId: string | null;
  sentAt: string | null;
  returnOn: string | null;
  pairs: number;
  receivedPairs: number;
  grade: SizeGrade;
  unitPrice: number | null;
  receipts: { good: number; defect: number; loss: number };
  adjustedClosedGrade: SizeGrade;
  adjustedClosedPairs: number;
  history: SaldoHistorico[];
  osQuantity: number;
  osTotalValue: number;
  /** Revisões da OS por ajuste de quantidade (0 = OS original). */
  osRevision: number;
  recibos: SaldoRecibo[];
}

export type Servico = 'costura' | 'aviamento';

const num = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};
const str = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null);

function toGrade(value: unknown): SizeGrade {
  const out: SizeGrade = {};
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, qty] of Object.entries(value as Record<string, unknown>)) {
      const n = Math.trunc(num(qty));
      if (n > 0) out[key] = n;
    }
  }
  return out;
}

export function servicoDoSetor(sector: string): Servico {
  return sector === 'aviamento' ? 'aviamento' : 'costura';
}

export const SERVICO_LABEL: Record<Servico, string> = { costura: 'Costura', aviamento: 'Aviamento' };

/** Payload de list_atelier_saldo_prestador → linhas tipadas. Linha sem id é descartada. */
export function parseSaldoPartes(raw: unknown): SaldoParte[] {
  if (!Array.isArray(raw)) return [];
  const rows: SaldoParte[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const partId = str(r.part_id);
    const jobId = str(r.job_id);
    if (!partId || !jobId) continue;
    const receipts = (r.receipts && typeof r.receipts === 'object' ? r.receipts : {}) as Record<string, unknown>;
    rows.push({
      partId,
      jobId,
      contractorId: str(r.contractor_id),
      contractorName: str(r.contractor_name) ?? 'Sem prestador',
      serviceOrderId: str(r.service_order_id),
      orderNumber: str(r.order_number),
      osStatus: str(r.os_status),
      saleOrderNumber: str(r.sale_order_number),
      referenceCode: str(r.reference_code),
      color: str(r.color),
      sector: str(r.sector) ?? 'costura_cabedal',
      sheetId: str(r.technical_sheet_id),
      sentAt: str(r.sent_at),
      returnOn: str(r.return_on),
      pairs: num(r.pairs),
      receivedPairs: num(r.received_pairs),
      grade: toGrade(r.grade),
      unitPrice: r.unit_price == null ? null : num(r.unit_price),
      receipts: { good: num(receipts.good), defect: num(receipts.defect), loss: num(receipts.loss) },
      adjustedClosedGrade: toGrade(r.adjusted_closed_grade),
      adjustedClosedPairs: num(r.adjusted_closed_pairs),
      osQuantity: num(r.os_quantity),
      osTotalValue: num(r.os_total_value),
      osRevision: Math.trunc(num(r.os_revision)),
      recibos: (Array.isArray(r.receipt_list) ? r.receipt_list : []).flatMap((x): SaldoRecibo[] => {
        if (!x || typeof x !== 'object') return [];
        const y = x as Record<string, unknown>;
        const id = str(y.id);
        if (!id) return [];
        const fin = (y.fin && typeof y.fin === 'object' ? y.fin : {}) as Record<string, unknown>;
        return [{
          id,
          pairs: num(y.pairs),
          defect: num(y.defect),
          loss: num(y.loss),
          createdAt: str(y.created_at) ?? '',
          finMode: str(fin.mode) ?? 'sem_titulo',
          finAmount: num(fin.amount),
          finSettlement: str(fin.settlement),
        }];
      }),
      history: (Array.isArray(r.history) ? r.history : []).flatMap((h): SaldoHistorico[] => {
        if (!h || typeof h !== 'object') return [];
        const x = h as Record<string, unknown>;
        const id = str(x.id);
        const kind = str(x.kind) as AjusteKind | null;
        if (!id || !kind) return [];
        return [{
          id,
          createdAt: str(x.created_at) ?? '',
          kind,
          pairs: num(x.pairs),
          grade: toGrade(x.grade),
          reason: str(x.reason) ?? '',
          targetContractorId: str(x.target_contractor_id),
        }];
      }),
    });
  }
  return rows;
}

export function paresEmAberto(parte: Pick<SaldoParte, 'pairs' | 'receivedPairs'>): number {
  return Math.max(0, Math.round(parte.pairs - parte.receivedPairs));
}

export interface SaldoNumeracao {
  grade: SizeGrade;
  /** true quando parte do que voltou não tem tamanho gravado e foi repartida. */
  estimado: boolean;
}

/** Em aberto por numeração: enviado − o que voltou com tamanho − o resto repartido. */
export function saldoPorNumeracao(parte: SaldoParte): SaldoNumeracao {
  const keys = Object.keys(parte.grade);
  const open: SizeGrade = {};
  for (const key of keys) {
    open[key] = Math.max(0, (parte.grade[key] || 0) - (parte.adjustedClosedGrade[key] || 0));
  }
  const unknown = Math.max(0, Math.round(parte.receivedPairs) - Math.min(Math.round(parte.receivedPairs), gradeTotal(parte.adjustedClosedGrade)));
  if (unknown > 0) {
    const caps = keys.map((key) => open[key]);
    const take = apportionIntegers(caps, Math.min(unknown, caps.reduce((a, b) => a + b, 0)));
    keys.forEach((key, index) => {
      open[key] = Math.max(0, open[key] - take[index]);
    });
  }
  const grade: SizeGrade = {};
  for (const key of keys) if (open[key] > 0) grade[key] = open[key];
  return { grade, estimado: unknown > 0 && keys.length > 1 };
}

const DAY_MS = 86_400_000;

function dayStart(iso: string): number | null {
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  if (Number.isNaN(d.getTime())) return null;
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Dias desde o envio (0 = hoje). */
export function diasComPrestador(sentAt: string | null, now: Date): number | null {
  if (!sentAt) return null;
  const start = dayStart(sentAt);
  if (start == null) return null;
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  return Math.max(0, Math.round((today.getTime() - start) / DAY_MS));
}

/** Dias de atraso sobre o prazo de volta (negativo = faltam dias). */
export function diasDeAtraso(returnOn: string | null, now: Date): number | null {
  if (!returnOn) return null;
  const due = dayStart(returnOn);
  if (due == null) return null;
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  return Math.round((today.getTime() - due) / DAY_MS);
}

export interface SaldoFiltro {
  contractorId: string;
  servico: '' | Servico;
  pedido: string;
  busca: string;
}

export const FILTRO_VAZIO: SaldoFiltro = { contractorId: '', servico: '', pedido: '', busca: '' };

export function filtrarPartes(partes: readonly SaldoParte[], filtro: SaldoFiltro): SaldoParte[] {
  return partes.filter((p) => {
    if (filtro.contractorId && p.contractorId !== filtro.contractorId) return false;
    if (filtro.servico && servicoDoSetor(p.sector) !== filtro.servico) return false;
    if (filtro.pedido && p.saleOrderNumber !== filtro.pedido) return false;
    return searchMatchesAllTerms(
      filtro.busca,
      p.contractorName, p.orderNumber, p.saleOrderNumber, p.referenceCode, p.color,
      SERVICO_LABEL[servicoDoSetor(p.sector)],
    );
  });
}

export interface GrupoPrestador {
  contractorId: string | null;
  contractorName: string;
  partes: SaldoParte[];
  totais: { enviados: number; voltaram: number; emAberto: number; atrasados: number; envios: number };
}

export function agruparPorPrestador(partes: readonly SaldoParte[], now: Date): GrupoPrestador[] {
  const map = new Map<string, GrupoPrestador>();
  for (const p of partes) {
    const key = p.contractorId ?? `sem:${p.contractorName}`;
    let g = map.get(key);
    if (!g) {
      g = {
        contractorId: p.contractorId,
        contractorName: p.contractorName,
        partes: [],
        totais: { enviados: 0, voltaram: 0, emAberto: 0, atrasados: 0, envios: 0 },
      };
      map.set(key, g);
    }
    g.partes.push(p);
    g.totais.envios += 1;
    g.totais.enviados += p.pairs;
    g.totais.voltaram += Math.min(p.pairs, p.receivedPairs);
    g.totais.emAberto += paresEmAberto(p);
    if (paresEmAberto(p) > 0 && (diasDeAtraso(p.returnOn, now) ?? 0) > 0) g.totais.atrasados += 1;
  }
  const groups = [...map.values()];
  for (const g of groups) {
    g.partes.sort((a, b) => (a.sentAt ?? '').localeCompare(b.sentAt ?? '') || (a.orderNumber ?? '').localeCompare(b.orderNumber ?? ''));
  }
  return groups.sort((a, b) => normalizeForSearch(a.contractorName).localeCompare(normalizeForSearch(b.contractorName)));
}

// ── Ajustes ────────────────────────────────────────────────────────────────

export interface AjusteInfo {
  kind: AjusteKind;
  titulo: string;
  curto: string;
  descricao: string;
  /** Só admin ou gerência (a RPC também exige). */
  restrito: boolean;
  pedeDestino: boolean;
  botao: string;
}

export const AJUSTES: Record<AjusteKind, AjusteInfo> = {
  receber_parcial: {
    kind: 'receber_parcial',
    titulo: 'Registrar devolução',
    curto: 'Devolução',
    descricao: 'O prestador devolveu parte dos pares. Entra como recebimento: gera o recibo e o título dos pares bons.',
    restrito: false,
    pedeDestino: false,
    botao: 'Registrar devolução',
  },
  transferir: {
    kind: 'transferir',
    titulo: 'Passar para outro prestador',
    curto: 'Transferir',
    descricao: 'Tira pares desta OS e leva para outro prestador, na tarifa dele. O que já estava na rua volta primeiro como devolução sem produção.',
    restrito: false,
    pedeDestino: true,
    botao: 'Transferir pares',
  },
  reduzir_envio: {
    kind: 'reduzir_envio',
    titulo: 'Corrigir quantidade enviada',
    curto: 'Corrigir envio',
    descricao: 'O envio foi lançado a mais. Os pares tirados voltam para o saldo a enviar da cor. Para enviar mais, use Lançar.',
    restrito: true,
    pedeDestino: false,
    botao: 'Corrigir envio',
  },
  cancelar_saldo: {
    kind: 'cancelar_saldo',
    titulo: 'Cancelar saldo (perda/refugo)',
    curto: 'Cancelar saldo',
    descricao: 'Os pares se perderam ou foram refugados com o prestador. Voltam para "a enviar" (novo envio) e o prestador é descontado no próximo fechamento.',
    restrito: true,
    pedeDestino: false,
    botao: 'Cancelar saldo',
  },
  estornar_devolucao: {
    kind: 'estornar_devolucao',
    titulo: 'Desfazer uma devolução',
    curto: 'Desfazer devolução',
    descricao: 'A devolução foi lançada errada. Os pares voltam para o saldo do prestador e o título dela é cancelado; se já foi pago ou fechado, o estorno vira débito no próximo fechamento.',
    restrito: true,
    pedeDestino: false,
    botao: 'Desfazer devolução',
  },
};


export const AJUSTE_ORDEM: AjusteKind[] = ['receber_parcial', 'transferir', 'reduzir_envio', 'cancelar_saldo', 'estornar_devolucao'];

export interface AjusteEntrada {
  kind: AjusteKind;
  pairs: number;
  defect?: number;
  reason: string;
  targetContractorId?: string | null;
  receiptId?: string | null;
  /** R$/par digitado para o destino sem tarifa cadastrada (origem manual). */
  targetPrice?: number | null;
  /** R$/par do débito de perda digitado quando o custo do kit não está cadastrado. */
  debitPerPair?: number | null;
}

export interface AjusteErro {
  campo: 'pairs' | 'reason' | 'destino' | 'os';
  mensagem: string;
}

const OS_ENCERRADA = ['concluido', 'concluida', 'cancelado', 'cancelada'];

export function osEncerrada(status: string | null): boolean {
  return OS_ENCERRADA.includes(normalizeForSearch(status ?? ''));
}

export function osTravadaMensagem(parte: Pick<SaldoParte, 'orderNumber' | 'osStatus'>): string {
  const cancelada = normalizeForSearch(parte.osStatus ?? '').startsWith('cancel');
  return `${parte.orderNumber ?? 'A OS'} está ${cancelada ? 'cancelada' : 'concluída'}: ajustes travados. Para mexer, reabra a OS no fluxo dela.`;
}

export function validarAjuste(parte: SaldoParte, entrada: AjusteEntrada): AjusteErro | null {
  if (osEncerrada(parte.osStatus)) {
    return { campo: 'os', mensagem: osTravadaMensagem(parte) };
  }
  if (entrada.kind === 'estornar_devolucao') {
    const recibo = parte.recibos.find((r) => r.id === entrada.receiptId);
    if (!recibo) return { campo: 'pairs', mensagem: 'Escolha a devolução que será desfeita.' };
    if (recibo.finMode === 'bloqueia_fechamento') {
      return { campo: 'os', mensagem: `Esta devolução está no fechamento ${recibo.finSettlement ?? ''} ainda não pago. Cancele o fechamento antes de estornar.` };
    }
    if (entrada.reason.trim().length < 3) return { campo: 'reason', mensagem: 'Diga o motivo do ajuste.' };
    return null;
  }
  const aberto = paresEmAberto(parte);
  const pairs = Math.trunc(entrada.pairs) || 0;
  const defect = Math.max(0, Math.trunc(entrada.defect ?? 0));
  if (pairs <= 0) return { campo: 'pairs', mensagem: 'Informe ao menos 1 par.' };
  if (pairs + (entrada.kind === 'receber_parcial' ? defect : 0) > aberto) {
    return { campo: 'pairs', mensagem: `Só há ${aberto} pares em aberto neste envio.` };
  }
  if (AJUSTES[entrada.kind].pedeDestino) {
    if (!entrada.targetContractorId) return { campo: 'destino', mensagem: 'Escolha o prestador de destino.' };
    if (entrada.targetContractorId === parte.contractorId) return { campo: 'destino', mensagem: 'O destino é o mesmo prestador.' };
  }
  if (entrada.reason.trim().length < 3) return { campo: 'reason', mensagem: 'Diga o motivo do ajuste.' };
  return null;
}

export interface EfeitoLinha {
  area: 'OS e recibo' | 'Kit do prestador' | 'Contas a pagar' | 'Saldo e produção' | 'Histórico';
  texto: string;
  /** destaque (alerta ou irreversível). */
  alerta?: boolean;
}

const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** O que o ajuste mexe, em linguagem de fábrica. Os números saem do envio real. */
export function efeitosDoAjuste(parte: SaldoParte, entrada: AjusteEntrada, destinoNome?: string | null): EfeitoLinha[] {
  const os = parte.orderNumber ?? 'a OS';
  const n = Math.max(0, Math.trunc(entrada.pairs) || 0);
  const price = parte.unitPrice ?? 0;
  const restante = paresEmAberto(parte) - n;
  const out: EfeitoLinha[] = [];
  const hist: EfeitoLinha = { area: 'Histórico', texto: 'Fica registrado com seu nome, a data, o motivo e as quantidades antes e depois. Não se edita depois.' };
  if (entrada.kind === 'receber_parcial') {
    const defect = Math.max(0, Math.trunc(entrada.defect ?? 0));
    out.push({ area: 'OS e recibo', texto: `Lança o recibo na ${os}: ${n} pares bons${defect ? ` e ${defect} com defeito` : ''}. Em aberto passa a ${Math.max(0, restante - defect)}.` });
    out.push({ area: 'Kit do prestador', texto: 'O kit continua com o prestador até o último par voltar.' });
    out.push({ area: 'Contas a pagar', texto: price > 0 ? `Gera o título de ${n} pares bons × ${brl(price)} = ${brl(n * price)}. Defeito não gera título.` : 'Gera o título dos pares bons pela tarifa travada no envio.' });
    out.push({ area: 'Saldo e produção', texto: `Libera ${n} pares para a próxima etapa da produção.` });
  } else if (entrada.kind === 'transferir') {
    out.push({ area: 'OS e recibo', texto: `A ${os} diminui ${n} pares e o valor da OS cai ${price > 0 ? brl(n * price) : 'na mesma proporção'}. ${destinoNome ? `${destinoNome} recebe os pares` : 'O destino recebe os pares'} na OS dele, pela tarifa dele${entrada.targetPrice ? ` (${brl(entrada.targetPrice)}/par digitado)` : ''}. Sem tarifa cadastrada, a tela pede o R$/par.` });
    out.push({ area: 'Kit do prestador', texto: 'Os pares que já estavam na rua saem como devolução sem produção e o kit deles segue com o novo prestador. Não mexe no estoque.' });
    out.push({ area: 'Contas a pagar', texto: 'Origem: título pendente da OS é reduzido; pares bons já recebidos continuam pagos a ele. Destino: título nasce quando os pares voltarem, pela tarifa do destino.' });
    out.push({ area: 'Saldo e produção', texto: 'O saldo da cor não muda; só muda quem está com os pares e o prazo de volta.' });
  } else if (entrada.kind === 'reduzir_envio') {
    out.push({ area: 'OS e recibo', texto: `A ${os} cai de ${parte.pairs} para ${parte.pairs - n} pares (valor ${price > 0 ? `−${brl(n * price)}` : 'na mesma proporção'}). O envio já feito fica no histórico; a correção entra como devolução sem produção.` });
    out.push({ area: 'Kit do prestador', texto: `Os ${n} pares saem da rua e o kit volta para a fábrica. Não cria entrada no estoque (nada entra sem nota): o que foi baixado no envio fica como está até a gerência decidir o acerto.`, alerta: true });
    out.push({ area: 'Contas a pagar', texto: 'Não gera nem apaga título de pares bons. Título pendente da OS é reduzido.' });
    out.push({ area: 'Saldo e produção', texto: `Os ${n} pares voltam ao saldo a enviar da cor (Lançar). A liberação para a produção não muda.` });
  } else if (entrada.kind === 'estornar_devolucao') {
    const recibo = parte.recibos.find((r) => r.id === entrada.receiptId);
    const total = recibo ? recibo.pairs + recibo.defect + recibo.loss : 0;
    out.push({ area: 'OS e recibo', texto: `Estorna o recibo de ${total} pares na ${os}; eles voltam para o saldo em aberto do prestador.` });
    out.push({ area: 'Kit do prestador', texto: 'O kit dos pares volta a ficar com o prestador até serem devolvidos de novo.' });
    out.push({
      area: 'Contas a pagar',
      texto: recibo?.finMode === 'debito_proximo_fechamento'
        ? `O título de ${brl(recibo.finAmount)} já foi pago ou fechado e não é alterado: o estorno entra como débito no próximo fechamento.`
        : recibo?.finMode === 'bloqueia_fechamento'
          ? `Bloqueado: o título está no fechamento ${recibo.finSettlement ?? ''} ainda não pago. Cancele o fechamento antes.`
          : 'O título em aberto desta devolução é cancelado.',
      alerta: recibo?.finMode !== 'cancela_titulo' && recibo?.finMode !== 'sem_titulo',
    });
    out.push({ area: 'Saldo e produção', texto: `A produção perde a liberação de ${recibo?.pairs ?? 0} pares bons. Se algum já foi apontado adiante, o sistema recusa.`, alerta: true });
  } else {
    out.push({ area: 'OS e recibo', texto: `A ${os} cai de ${parte.osQuantity || parte.pairs} para ${(parte.osQuantity || parte.pairs) - n} pares${price > 0 ? ` (valor −${brl(n * price)})` : ''}. A OS é revisada para reimprimir.` });
    out.push({ area: 'Kit do prestador', texto: `O kit de ${n} pares foi perdido com o prestador. Não cria entrada no estoque (nada entra sem nota).`, alerta: true });
    out.push({ area: 'Contas a pagar', texto: 'Perda não gera título. O prestador é descontado no próximo fechamento (débito por par na prévia acima). Título já pago não muda.', alerta: true });
    out.push({ area: 'Saldo e produção', texto: `Os ${n} pares voltam para "a enviar" da cor e podem ser enviados de novo em Lançar.` });
  }
  out.push(hist);
  return out;
}

/** O que a tela manda à RPC: tamanho já repartido em numeração. */
export interface AjusteRpcArgs {
  p_part_id: string;
  p_action: AjusteKind;
  p_reason: string;
  p_grade: SizeGrade;
  p_target_contractor: string | null;
  p_defect: number;
  p_receipt_id: string | null;
  p_target_price: number | null;
  p_debit_per_pair: number | null;
}

export function montarAjusteRpc(parte: SaldoParte, entrada: AjusteEntrada, grade: SizeGrade): AjusteRpcArgs {
  return {
    p_part_id: parte.partId,
    p_action: entrada.kind,
    p_reason: entrada.reason.trim(),
    p_grade: grade,
    p_target_contractor: AJUSTES[entrada.kind].pedeDestino ? entrada.targetContractorId ?? null : null,
    p_defect: entrada.kind === 'receber_parcial' ? Math.max(0, Math.trunc(entrada.defect ?? 0)) : 0,
    p_receipt_id: entrada.kind === 'estornar_devolucao' ? entrada.receiptId ?? null : null,
    p_target_price: entrada.kind === 'transferir' && (entrada.targetPrice ?? 0) > 0 ? Number(entrada.targetPrice) : null,
    p_debit_per_pair: entrada.kind === 'cancelar_saldo' && (entrada.debitPerPair ?? 0) > 0 ? Number(entrada.debitPerPair) : null,
  };
}

// ── Prévia do ajuste (resposta de atelier_ajuste_previa) ───────────────────

export interface PreviaPerda {
  enabled: boolean;
  base: string;
  pairs: number;
  perPair: number;
  servicePerPair: number;
  kitPerPair: number;
  amount: number;
  source: string;
  precisaValor: boolean;
  nota: string | null;
}

export interface PreviaAjuste {
  ok: boolean;
  erro: string | null;
  /** OS concluída/cancelada: ajuste travado. */
  travada?: boolean;
  perda?: PreviaPerda | null;
  pairs: number;
  os: {
    orderNumber: string | null; qtyBefore: number; qtyAfter: number;
    valueBefore: number; valueAfter: number; unitPrice: number; revisionAfter: number;
    closes: boolean; reprint: boolean;
  } | null;
  financeiro: {
    aPagarBefore: number; aPagarAfter: number; titulosBefore: number; titulosAfter: number;
    pagoOuFechado: number; fechamentos: number; creditoProximoFechamento: number; nota: string | null;
  } | null;
  destino: {
    contractorName: string | null; orderNumber: string | null; novaOs: boolean;
    qtyBefore: number; qtyAfter: number; valueBefore: number; valueAfter: number | null;
    unitPrice: number | null; priceSource: string | null; precisaPreco: boolean;
  } | null;
  saldo: {
    emAbertoBefore: number; emAbertoAfter: number; aEnviarBefore: number; aEnviarAfter: number;
    liberadaBefore: number; liberadaAfter: number;
  } | null;
}

function obj(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

export function parsePrevia(raw: unknown): PreviaAjuste | null {
  const r = obj(raw);
  if (!r) return null;
  if (r.ok !== true) return { ok: false, erro: str(r.erro) ?? 'Não foi possível calcular a prévia.', travada: r.travada === true, pairs: 0, os: null, financeiro: null, destino: null, saldo: null, perda: null };
  const os = obj(r.os); const fin = obj(r.financeiro); const dest = obj(r.destino); const sal = obj(r.saldo); const pe = obj(r.perda);
  const numOrNull = (v: unknown) => (v === null || v === undefined || v === '' ? null : num(v));
  return {
    ok: true,
    erro: null,
    perda: pe && {
      enabled: pe.enabled !== false, base: str(pe.base) ?? 'custo_kit', pairs: num(pe.pairs),
      perPair: num(pe.per_pair), servicePerPair: num(pe.service_per_pair), kitPerPair: num(pe.kit_per_pair),
      amount: num(pe.amount), source: str(pe.source) ?? '', precisaValor: pe.precisa_valor === true, nota: str(pe.nota),
    },
    pairs: num(r.pairs),
    os: os && {
      orderNumber: str(os.order_number), qtyBefore: num(os.qty_before), qtyAfter: num(os.qty_after),
      valueBefore: num(os.value_before), valueAfter: num(os.value_after), unitPrice: num(os.unit_price),
      revisionAfter: Math.trunc(num(os.revision_after)), closes: os.closes === true, reprint: os.reprint === true,
    },
    financeiro: fin && {
      aPagarBefore: num(fin.a_pagar_before), aPagarAfter: num(fin.a_pagar_after),
      titulosBefore: num(fin.titulos_abertos_before), titulosAfter: num(fin.titulos_abertos_after),
      pagoOuFechado: num(fin.pago_ou_fechado), fechamentos: Math.trunc(num(fin.fechamentos)),
      creditoProximoFechamento: num(fin.credito_proximo_fechamento), nota: str(fin.nota),
    },
    destino: dest && {
      contractorName: str(dest.contractor_name), orderNumber: str(dest.order_number), novaOs: dest.nova_os === true,
      qtyBefore: num(dest.qty_before), qtyAfter: num(dest.qty_after),
      valueBefore: num(dest.value_before), valueAfter: numOrNull(dest.value_after),
      unitPrice: numOrNull(dest.unit_price), priceSource: str(dest.price_source), precisaPreco: dest.precisa_preco === true,
    },
    saldo: sal && {
      emAbertoBefore: num(sal.em_aberto_before), emAbertoAfter: num(sal.em_aberto_after),
      aEnviarBefore: num(sal.a_enviar_before), aEnviarAfter: num(sal.a_enviar_after),
      liberadaBefore: num(sal.producao_liberada_before), liberadaAfter: num(sal.producao_liberada_after),
    },
  };
}

export interface ResumoLinha {
  label: string;
  antes: string;
  depois: string;
  mudou: boolean;
  /** valor negativo para o prestador (débito) ou alerta. */
  alerta?: boolean;
}

export interface ResumoGrupo {
  titulo: string;
  linhas: ResumoLinha[];
  nota?: string | null;
}

const pares = (n: number) => `${n.toLocaleString('pt-BR')} pares`;

function linha(label: string, antes: number, depois: number, fmt: (n: number) => string, alerta?: boolean): ResumoLinha {
  return { label, antes: fmt(antes), depois: fmt(depois), mudou: Math.abs(antes - depois) > 0.004, alerta };
}

/** "O que vai mudar": antes → depois, por área, para o modal. */
const ORIGEM_PRECO: Record<string, string> = {
  os_destino: 'contrato da OS que o destino já tem aberta neste pedido',
  referencia: 'tarifa do destino para esta referência',
  setor: 'tarifa do destino para o serviço',
  manual: 'digitada agora (origem manual)',
};
const BASE_PERDA: Record<string, string> = {
  custo_kit: 'Custo do kit/material do par',
  tarifa_servico: 'Tarifa do serviço',
  custo_kit_mais_tarifa: 'Kit + tarifa',
};
const ORIGEM_PERDA: Record<string, string> = {
  custo_kit_cadastro: 'cadastro do Fechamento',
  manual: 'digitado',
  tarifa_servico: 'tarifa da OS',
  sem_desconto_material: 'sem desconto de material',
  sem_custo: 'sem custo cadastrado',
};

export function resumoDaPrevia(p: PreviaAjuste, nomePrestador: string): ResumoGrupo[] {
  if (!p.ok) return [];
  const grupos: ResumoGrupo[] = [];
  if (p.os) {
    const linhas = [
      linha('Pares na OS', p.os.qtyBefore, p.os.qtyAfter, pares),
      linha('Valor da OS', p.os.valueBefore, p.os.valueAfter, brl),
    ];
    if (p.os.reprint) linhas.push({ label: 'Revisão da OS', antes: p.os.revisionAfter <= 1 ? 'Original' : `Rev. ${p.os.revisionAfter - 1}`, depois: `Rev. ${p.os.revisionAfter}`, mudou: true });
    if (p.os.closes) linhas.push({ label: 'Situação', antes: 'Em andamento', depois: 'Concluída', mudou: true, alerta: true });
    grupos.push({ titulo: `OS ${p.os.orderNumber ?? ''} · ${nomePrestador}`.trim(), linhas, nota: p.os.reprint ? 'A OS é revisada e precisa ser reimpressa para o prestador.' : null });
  }
  if (p.destino) {
    grupos.push({
      titulo: `${p.destino.novaOs ? 'Nova OS' : `OS ${p.destino.orderNumber ?? ''}`} · ${p.destino.contractorName ?? 'destino'}`,
      linhas: [
        linha('Pares na OS', p.destino.qtyBefore, p.destino.qtyAfter, pares),
        p.destino.valueAfter === null
          ? { label: 'Valor da OS', antes: brl(p.destino.valueBefore), depois: 'falta o R$/par', mudou: true, alerta: true }
          : linha('Valor da OS', p.destino.valueBefore, p.destino.valueAfter, brl),
        {
          label: 'Tarifa do destino',
          antes: '—',
          depois: p.destino.unitPrice === null ? 'sem tarifa' : `${brl(p.destino.unitPrice)}/par`,
          mudou: true,
          alerta: p.destino.unitPrice === null,
        },
      ],
      nota: p.destino.precisaPreco
        ? `${p.destino.contractorName ?? 'O destino'} não tem tarifa cadastrada para este serviço/referência. Digite o R$/par abaixo (fica gravado como origem manual).`
        : `Tarifa: ${ORIGEM_PRECO[p.destino.priceSource ?? ''] ?? 'do destino'}.`,
    });
  }
  if (p.financeiro) {
    const f = p.financeiro;
    const linhas = [
      linha('Valor a pagar (ainda sem título)', f.aPagarBefore, f.aPagarAfter, brl),
      linha('Títulos em aberto', f.titulosBefore, f.titulosAfter, brl),
    ];
    if (Math.abs(f.creditoProximoFechamento) > 0.004) {
      linhas.push({ label: 'Próximo fechamento', antes: brl(0), depois: `${f.creditoProximoFechamento < 0 ? 'Débito ' : 'Crédito '}${brl(Math.abs(f.creditoProximoFechamento))}`, mudou: true, alerta: true });
    }
    grupos.push({
      titulo: `Financeiro de ${nomePrestador}`,
      linhas,
      nota: [f.nota, f.pagoOuFechado > 0 ? `${brl(f.pagoOuFechado)} já pagos não são alterados.` : null].filter(Boolean).join(' '),
    });
  }
  if (p.perda) {
    const d = p.perda;
    grupos.push({
      titulo: `Débito de perda de ${nomePrestador}`,
      linhas: d.enabled ? [
        { label: 'Base do débito', antes: '—', depois: BASE_PERDA[d.base] ?? d.base, mudou: true },
        { label: 'Valor por par', antes: '—', depois: d.precisaValor ? 'falta o valor' : `${brl(d.perPair)} (${ORIGEM_PERDA[d.source] ?? d.source})`, mudou: true, alerta: d.precisaValor },
        { label: 'Débito no próximo fechamento', antes: brl(0), depois: d.precisaValor ? '—' : `−${brl(d.amount)}`, mudou: true, alerta: true },
      ] : [
        { label: 'Débito no próximo fechamento', antes: brl(0), depois: brl(0), mudou: false },
      ],
      nota: !d.enabled
        ? (d.nota ?? 'Prestador sem desconto de perda.')
        : d.precisaValor
          ? 'Custo do kit por par não cadastrado para este prestador. Digite o valor por par abaixo (ou cadastre nas regras do Fechamento).'
          : `${d.pairs} pares × ${brl(d.perPair)}. Entra como linha de perda no próximo fechamento mensal; título pago não muda.`,
    });
  }
  if (p.saldo) {
    grupos.push({
      titulo: 'Saldo e estoque',
      linhas: [
        linha('Em aberto com o prestador', p.saldo.emAbertoBefore, p.saldo.emAbertoAfter, pares),
        linha('A enviar (saldo da cor)', p.saldo.aEnviarBefore, p.saldo.aEnviarAfter, pares),
        linha('Liberado para a produção', p.saldo.liberadaBefore, p.saldo.liberadaAfter, pares),
      ],
      nota: 'Nada entra no estoque sem nota fiscal: o ajuste só move saldo de pares e custódia do kit.',
    });
  }
  return grupos;
}
