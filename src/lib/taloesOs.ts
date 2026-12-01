/**
 * Remessa ao prestador = uma Ordem de Serviço (OS-xxxxx) com os talões
 * escolhidos. O cabedal volta no mesmo talão (mesmo código/QR) para casar
 * palmilha + solado + cabedal na Montagem.
 */
import {
  canonicalStage, codigoTalao, faltaTotal, pedidoCliente, qrTalao,
  type Grade, type Talao, type TalaoOp,
} from '@/lib/taloes';

export type StatusComponente = 'pronto' | 'aguardando' | 'na_rua';
export type StatusItemOs = 'a_enviar' | 'enviado' | 'retornado';
export type StatusOs = 'aberta' | 'enviada' | 'parcial' | 'retornada';

export interface ItemOsTalao {
  lotId: string;
  op: string;
  pv: string;
  pedido_cliente: string | null;
  client: string | null;
  ref: string | null;
  color: string | null;
  n: number;
  quantity: number;
  grade: Grade;
  status: StatusItemOs;
  enviadoEm: string | null;
  retornadoEm: string | null;
}

export interface OsTaloes {
  id: string;
  os: string;
  prestador: string;
  prestadorId?: string | null;
  status: StatusOs;
  enviadaEm: string | null;
  prazoVolta: string | null;
  itens: ItemOsTalao[];
}

export function totaisOs(os: OsTaloes) {
  const enviados = os.itens.filter((i) => i.status !== 'a_enviar');
  const voltaram = os.itens.filter((i) => i.status === 'retornado');
  const falta = enviados.filter((i) => i.status === 'enviado');
  return {
    taloes: os.itens.length,
    pares: os.itens.reduce((s, i) => s + i.quantity, 0),
    enviados: enviados.length,
    paresEnviados: enviados.reduce((s, i) => s + i.quantity, 0),
    voltaram: voltaram.length,
    paresVoltaram: voltaram.reduce((s, i) => s + i.quantity, 0),
    falta: falta.length,
    paresFalta: falta.reduce((s, i) => s + i.quantity, 0),
  };
}

export function qrOs(os: string): string {
  return `SQ:OS:${os}`;
}

export function parseCodigoOs(raw: string): string | null {
  const m = raw.trim().toUpperCase().match(/\bOS-(\d{3,})\b/);
  return m ? `OS-${m[1].padStart(5, '0')}` : null;
}

export function rotuloItemOs(item: ItemOsTalao): string {
  const oc = pedidoCliente(item);
  return oc
    ? `${codigoTalao(item.op, item.n)} · ${item.op} · ${item.pv} · Ped. cliente ${oc}`
    : `${codigoTalao(item.op, item.n)} · ${item.op} · ${item.pv}`;
}

const PALMILHA_FINAL = 'Acabamento Palmilha';
const CABEDAL_INTERNO_FINAL = 'Colagem';

export interface CasamentoTalao {
  op: TalaoOp;
  talao: Talao;
  palmilha: StatusComponente;
  solado: StatusComponente;
  cabedal: StatusComponente;
  cabedalModo: 'interno' | 'prestador';
  prestador: string | null;
  os: string | null;
  completo: boolean;
  aguardando: { componente: 'palmilha' | 'solado' | 'cabedal'; detalhe: string }[];
}

function palmilhaStatus(talao: Talao): StatusComponente {
  if (talao.soladoPronto !== undefined && talao.palmilhaPronto !== undefined) {
    return talao.palmilhaPronto ? 'pronto' : 'aguardando';
  }
  return faltaTotal(talao, PALMILHA_FINAL) === 0 && Object.keys(talao.grade).length > 0
    ? 'pronto'
    : 'aguardando';
}

/** Situação do talão na Montagem: completo ou o que falta casar. */
export function casamentoTalao(op: TalaoOp, talao: Talao, osList: OsTaloes[] = []): CasamentoTalao {
  const item = osList.flatMap((o) => o.itens.map((i) => ({ os: o, i }))).find((x) => x.i.lotId === talao.id);
  const cabedalMeta = talao.cabedal;
  const modo: 'interno' | 'prestador' = cabedalMeta?.modo ?? (item ? 'prestador' : 'interno');
  let cabedal: StatusComponente = 'aguardando';
  const prestador: string | null = cabedalMeta?.prestador ?? item?.os.prestador ?? null;
  const osNo: string | null = cabedalMeta?.os ?? item?.os.os ?? null;
  if (modo === 'prestador') {
    const st = cabedalMeta?.status ?? item?.i.status;
    if (st === 'retornado' || cabedalMeta?.status === 'pronto') cabedal = 'pronto';
    else if (st === 'enviado' || cabedalMeta?.status === 'na_rua') cabedal = 'na_rua';
    else cabedal = 'aguardando';
  } else {
    cabedal = faltaTotal(talao, CABEDAL_INTERNO_FINAL) === 0 ? 'pronto' : 'aguardando';
    if (talao.cabedal?.status === 'pronto') cabedal = 'pronto';
    if (talao.cabedal?.status === 'aguardando') cabedal = 'aguardando';
  }
  const palmilha = palmilhaStatus(talao);
  const solado: StatusComponente = talao.soladoPronto ? 'pronto' : 'aguardando';
  const aguardando: CasamentoTalao['aguardando'] = [];
  if (palmilha !== 'pronto') aguardando.push({ componente: 'palmilha', detalhe: 'Palmilha ainda não fechou as 10 fichas deste talão.' });
  if (solado !== 'pronto') aguardando.push({ componente: 'solado', detalhe: 'Solado ainda não foi separado para este talão.' });
  if (cabedal === 'na_rua') aguardando.push({ componente: 'cabedal', detalhe: `Cabedal na rua${prestador ? ` · ${prestador}` : ''}${osNo ? ` · ${osNo}` : ''}. Volta no mesmo QR.` });
  else if (cabedal !== 'pronto') {
    const resumo = cabedalMeta?.detalhe ? ` ${cabedalMeta.detalhe}.` : '';
    aguardando.push({ componente: 'cabedal', detalhe: (modo === 'prestador' ? 'Cabedal ainda não foi enviado ao prestador.' : 'Cabedal interno ainda não chegou na Colagem.') + resumo });
  }
  return {
    op, talao, palmilha, solado, cabedal, cabedalModo: modo, prestador, os: osNo,
    completo: aguardando.length === 0,
    aguardando,
  };
}

export function resumoCasamento(ops: TalaoOp[], osList: OsTaloes[]) {
  const itens = ops.flatMap((op) => op.lots.map((t) => casamentoTalao(op, t, osList)));
  return {
    total: itens.length,
    completos: itens.filter((c) => c.completo).length,
    aguardando: itens.filter((c) => !c.completo).length,
    itens,
  };
}

export function validarEnvioTaloes(lotIds: string[], jaEnviados: Set<string>): { ok: boolean; erros: string[] } {
  const erros: string[] = [];
  if (!lotIds.length) erros.push('Escolha ao menos 1 talão inteiro para a OS.');
  for (const id of lotIds) {
    if (jaEnviados.has(id)) erros.push('Há talão que já está em uma OS em aberto.');
  }
  return { ok: erros.length === 0, erros };
}

export { codigoTalao, qrTalao, pedidoCliente, canonicalStage };
