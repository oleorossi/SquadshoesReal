import { canonicalStage, type Grade, type TalaoOp } from '@/lib/taloes';
import { opPassaPeloSetor } from '@/lib/gestaoLancamento';
import {
  definirRascunho,
  faltaLinha,
  fichasDaOp,
  montarCorte,
  paresDaOp,
  paresDoTalao,
  planejarLancamentoTotal,
  rotuloAtraso,
  papelFromParam,
  type CorteOp,
  type LinhaNumero,
  type PapelModoOperador,
  type RascunhoCorte,
  type TalaoCorte,
} from '@/lib/modoOperador';
import { opsExemploOperador, rascunhoExemplo, SETOR_CORTE_EXEMPLO } from '@/lib/modoOperadorExemplo';
import { aplicarLancamentoLocal } from '@/lib/taloesPrevia';

/**
 * Prévia de UX da Gestão. Três direções, dados de exemplo, nada gravado.
 * A tela de produção só entra aqui com ?previa=ux-a|ux-b|ux-c.
 */
export type OpcaoUx = 'a' | 'b' | 'c';
export type ModoUx = 'cortar' | 'lancar';
export type ColunaFila = 'cortando' | 'fila' | 'parado';

export const ROTULO_OPCAO: Record<OpcaoUx, { curto: string; titulo: string }> = {
  a: { curto: 'Lista', titulo: 'Lista por OP' },
  b: { curto: 'Fila', titulo: 'Próximo a fazer' },
  c: { curto: 'Grade', titulo: 'Número a número' },
};

export function opcaoUxFromParam(value: string | null | undefined): OpcaoUx | null {
  if (value === 'ux-a') return 'a';
  if (value === 'ux-b') return 'b';
  if (value === 'ux-c') return 'c';
  return null;
}

export function papelUxFromParam(value: string | null | undefined): PapelModoOperador | null {
  return papelFromParam(value);
}

export function modoInicial(papel: PapelModoOperador): ModoUx {
  return papel === 'encarregado' ? 'lancar' : 'cortar';
}

export function podeAlternarModo(papel: PapelModoOperador): boolean {
  return papel !== 'encarregado';
}

/** O rascunho de exemplo é do Corte Cabedal. Outro setor não herda esses pares. */
export function rascunhoNoSetor(setor: string, rascunho: RascunhoCorte): RascunhoCorte {
  if (canonicalStage(setor) !== canonicalStage(SETOR_CORTE_EXEMPLO)) return {};
  return rascunho;
}

export interface EstadoUx {
  ops: TalaoOp[];
  rascunho: RascunhoCorte;
}

export function estadoExemplo(): EstadoUx {
  return { ops: opsExemploOperador(), rascunho: rascunhoExemplo() };
}

/** Prévia: o 34 do talão 1 já foi fechado pelo Tudo (10/10). O resto segue parcial. */
export function estadoDaPrevia(): EstadoUx {
  const base = estadoExemplo();
  const id = 'op-06293::T1';
  return {
    ops: base.ops,
    rascunho: { ...base.rascunho, [id]: { ...(base.rascunho[id] ?? {}), '34': 10 } },
  };
}

export function cortadoDoNumero(n: { lancado: number; rascunho: number }): number {
  return Math.max(0, n.lancado) + Math.max(0, n.rascunho);
}

export function cortesDoEstado(estado: EstadoUx, setor: string): CorteOp[] {
  const rascunho = rascunhoNoSetor(setor, estado.rascunho);
  return estado.ops
    .filter((op) => opPassaPeloSetor(op, setor))
    .map((op) => montarCorte(op, setor, rascunho));
}

/**
 * Pares do rascunho que este lançamento já cobre saem do rascunho.
 * O que passa do digitado não fica negativo. Estorno (quantidade ≤ 0) não mexe.
 * Espelha limpar_rascunho_corte_coberto.
 */
export function consumirRascunhoCoberto(
  rascunho: RascunhoCorte,
  lotId: string,
  sizes: Grade,
): { rascunho: RascunhoCorte; pares: number } {
  const atual: Grade = { ...(rascunho[lotId] ?? {}) };
  let pares = 0;
  for (const [k, raw] of Object.entries(sizes)) {
    if (k.startsWith('_')) continue;
    const pedido = Math.trunc(Number(raw) || 0);
    if (pedido <= 0) continue;
    const tinha = Math.max(0, Math.trunc(Number(atual[k]) || 0));
    const come = Math.min(tinha, pedido);
    if (come <= 0) continue;
    pares += come;
    const fica = tinha - come;
    if (fica <= 0) delete atual[k];
    else atual[k] = fica;
  }
  for (const k of Object.keys(atual)) {
    if ((atual[k] ?? 0) <= 0) delete atual[k];
  }
  return { rascunho: { ...rascunho, [lotId]: atual }, pares };
}

export function ajustarCorte(
  estado: EstadoUx,
  setor: string,
  lotId: string,
  numero: string,
  pares: number,
  teto: number,
): EstadoUx {
  if (canonicalStage(setor) !== canonicalStage(SETOR_CORTE_EXEMPLO)) return estado;
  return { ...estado, rascunho: definirRascunho(estado.rascunho, lotId, numero, pares, teto) };
}

export function lancarFichasEstado(
  estado: EstadoUx,
  orderId: string,
  setor: string,
  fichas: number,
): { estado: EstadoUx; fichas: number; pares: number } {
  const visivel = rascunhoNoSetor(setor, estado.rascunho);
  const op = cortesDoEstado(estado, setor).find((o) => o.orderId === orderId);
  if (!op) throw new Error('Esta OP não passa por este setor.');
  const efeito = planejarLancamentoTotal(op, visivel, fichas);
  let ops = estado.ops;
  for (const parte of efeito.partes) {
    ops = aplicarLancamentoLocal(ops, parte.lotId, setor, parte.sizes);
  }
  const noCorte = canonicalStage(setor) === canonicalStage(SETOR_CORTE_EXEMPLO);
  return {
    estado: { ops, rascunho: noCorte ? efeito.rascunho : estado.rascunho },
    fichas: efeito.fichas,
    pares: efeito.paresRascunhoConsumidos,
  };
}

/** Número que impede a próxima ficha inteira. Empate: o que mais falta. */
export function numeroQueTrava(t: TalaoCorte): string | null {
  const vivos = t.numeros.filter((n) => n.porFicha > 0 && faltaLinha(n) > 0);
  if (!vivos.length) return null;
  const folhas = (n: LinhaNumero) => Math.floor((n.lancado + n.rascunho) / n.porFicha);
  vivos.sort((a, b) => folhas(a) - folhas(b) || faltaLinha(b) - faltaLinha(a) || a.numero.localeCompare(b.numero, 'pt-BR', { numeric: true }));
  return vivos[0].numero;
}

export function talaoEmCurso(op: CorteOp): TalaoCorte | null {
  return op.taloes.find((t) => paresDoTalao(t).rascunho > 0)
    ?? op.taloes.find((t) => paresDoTalao(t).falta > 0)
    ?? op.taloes[0]
    ?? null;
}

export interface ItemFilaTalao {
  orderId: string;
  lotId: string;
  numeroOp: string;
  ref: string;
  color: string;
  pv: string;
  n: number;
  falta: number;
  rascunho: number;
  coluna: ColunaFila;
  atraso: string;
}

export function filaDeTaloes(ops: CorteOp[], hoje = new Date()): ItemFilaTalao[] {
  const rank: Record<ColunaFila, number> = { cortando: 0, fila: 1, parado: 2 };
  const items: ItemFilaTalao[] = [];
  for (const op of ops) {
    const algum = op.taloes.some((t) => paresDoTalao(t).rascunho > 0);
    const atraso = rotuloAtraso(op.prazo, hoje);
    for (const t of op.taloes) {
      const p = paresDoTalao(t);
      if (p.falta <= 0 && p.rascunho <= 0) continue;
      items.push({
        orderId: op.orderId,
        lotId: t.id,
        numeroOp: op.numeroOp,
        ref: op.ref,
        color: op.color,
        pv: op.pv,
        n: t.n,
        falta: p.falta,
        rascunho: p.rascunho,
        coluna: p.rascunho > 0 ? 'cortando' : algum ? 'fila' : 'parado',
        atraso,
      });
    }
  }
  items.sort((a, b) => rank[a.coluna] - rank[b.coluna] || a.numeroOp.localeCompare(b.numeroOp) || a.n - b.n);
  return items;
}

export interface ItemFilaOp {
  orderId: string;
  numeroOp: string;
  ref: string;
  color: string;
  pv: string;
  faltaFichas: number;
  rascunhoPares: number;
  atraso: string;
  client: string | null;
}

export function filaDeOps(ops: CorteOp[], hoje = new Date()): ItemFilaOp[] {
  return ops
    .map((op) => {
      const f = fichasDaOp(op);
      const p = paresDaOp(op);
      return {
        orderId: op.orderId,
        numeroOp: op.numeroOp,
        ref: op.ref,
        color: op.color,
        pv: op.pv,
        faltaFichas: f.falta,
        rascunhoPares: p.rascunho,
        atraso: rotuloAtraso(op.prazo, hoje),
        client: op.client,
      };
    })
    .filter((o) => o.faltaFichas > 0)
    .sort((a, b) => Number(!!b.atraso) - Number(!!a.atraso) || a.numeroOp.localeCompare(b.numeroOp));
}

export function textoLancamento(fichas: number, pares: number, setor: string): string {
  const f = `${fichas.toLocaleString('pt-BR')} ${fichas === 1 ? 'ficha lançada' : 'fichas lançadas'} em ${setor}.`;
  if (pares <= 0) return f;
  return `${f} ${pares.toLocaleString('pt-BR')} pares que já estavam digitados saíram do rascunho e não entram outra vez.`;
}
