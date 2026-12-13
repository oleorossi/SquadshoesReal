/**
 * Seleção guiada por busca na tela de Talões (parte que vira /producao/taloes/imprimir).
 * Só funções puras: índice dos talões, resumo da seleção (talões · folhas A4 · pares)
 * e o texto de busca "efetivo" (um QR bipado vira o código do talão).
 */
import { resumoFichasDoTalao } from '@/lib/talaoCorrugados';
import { codigoTalao, parseCodigoTalao, type Talao, type TalaoOp } from '@/lib/taloes';
import { folhasDoTalao } from '@/lib/taloesLayout';

export interface EntradaTalao {
  op: TalaoOp;
  lot: Talao;
}

/** código do talão (06199-T01) → OP e talão. Um passo só; reaproveitado a cada clique. */
export function indiceTaloes(ops: TalaoOp[]): Map<string, EntradaTalao> {
  const m = new Map<string, EntradaTalao>();
  for (const op of ops) for (const lot of op.lots) m.set(codigoTalao(op.op, lot.n), { op, lot });
  return m;
}

export interface ResumoSelecao {
  taloes: number;
  /** Folhas A4 paisagem: 1 por talão (roteiros acima de 15 setores ocupam mais). */
  folhas: number;
  pares: number;
}

export function resumoSelecao(codigos: Iterable<string>, indice: Map<string, EntradaTalao>): ResumoSelecao {
  let taloes = 0;
  let folhas = 0;
  let pares = 0;
  for (const c of codigos) {
    const e = indice.get(c);
    if (!e) continue;
    taloes += 1;
    folhas += folhasDoTalao(e.op.stages.length);
    pares += e.lot.quantity;
  }
  return { taloes, folhas, pares };
}

/** Fichas (corrugados) dos talões escolhidos. Só leitura, a mesma conta da folha. */
export function fichasDaSelecao(codigos: Iterable<string>, indice: Map<string, EntradaTalao>): number {
  let fichas = 0;
  for (const c of codigos) {
    const e = indice.get(c);
    if (!e) continue;
    fichas += resumoFichasDoTalao(e.op, e.lot).fichas;
  }
  return fichas;
}

/**
 * Texto que vai para a busca. Um QR bipado ("SQ:TALAO:OP-2026-06199:T01") vira
 * "06199-T01"; o resto segue como digitado.
 */
export function termoEfetivoBusca(texto: string): string {
  const t = texto.trim();
  if (/^SQ:TALAO:/i.test(t)) {
    const p = parseCodigoTalao(t);
    if (p) return `${p.opSuffix.padStart(5, '0')}-T${String(p.n).padStart(2, '0')}`;
  }
  return t;
}

/**
 * O que o Enter / o botão "Gerar" imprime: os talões marcados; sem marcação, todos os
 * resultados — mas só quando há busca ou filtro (nunca "tudo" por acidente).
 */
export function alvoDeImpressao(marcados: Set<string>, visiveis: string[], filtrando: boolean): string[] {
  if (marcados.size) return [...marcados];
  return filtrando ? visiveis : [];
}
