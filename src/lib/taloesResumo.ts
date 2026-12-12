/**
 * Resumo do lote de talões (1 folha A4 paisagem para vários talões) e as opções da
 * impressão: formato (folhas, resumo ou os dois) e ordem dos talões no papel.
 * Só funções puras; não lê nem grava nada no banco.
 */
import {
  canonicalStage, codigoTalao, faltaTotal, gradeTotal, nomeSetorCanonico, qrTalao, setorAtual, sortSizes,
  type Grade, type Talao, type TalaoOp,
} from '@/lib/taloes';
import { etiquetasResumoDosItens } from '@/lib/etiquetaResumoTalaoElgin';
import { folhasDoTalao } from '@/lib/taloesLayout';
import type { TalaoParaImprimir } from '@/lib/taloesImpressao';

/**
 * O que sai: folha de cada talão (com os tickets), o resumo do lote, os dois, ou as etiquetas
 * do resumo para a térmica Elgin (1 por ficha/OP; só esta não abre a janela de impressão A4).
 */
export type FormatoImpressao = 'folhas' | 'resumo' | 'ambos' | 'elgin';
/** Ordem dos talões: fila do motor (como na tela), referência e cor, ou setor em que o talão está. */
export type OrdemImpressao = 'fila' | 'ref' | 'setor';

export const FORMATOS: { id: FormatoImpressao; label: string; detalhe: string }[] = [
  { id: 'folhas', label: 'Folha de cada talão', detalhe: 'com os tickets de setor' },
  { id: 'resumo', label: 'Resumo do lote', detalhe: 'vários talões por folha, com visto por setor' },
  { id: 'ambos', label: 'Resumo + folhas', detalhe: 'resumo na frente, depois as folhas' },
  { id: 'elgin', label: 'Resumo na Elgin', detalhe: '1 etiqueta 50 × 30 mm por ficha (grade de 12 pares), com QR' },
];

/** Formatos que abrem a janela de impressão A4 (a Elgin gera o PDF das etiquetas na prévia). */
export type FormatoA4 = Exclude<FormatoImpressao, 'elgin'>;
export function formatoA4(f: FormatoImpressao): FormatoA4 {
  return f === 'elgin' ? 'folhas' : f;
}

export const ORDENS: { id: OrdemImpressao; label: string }[] = [
  { id: 'fila', label: 'Fila do motor' },
  { id: 'ref', label: 'Referência e cor' },
  { id: 'setor', label: 'Setor atual' },
];

/** Formato vindo da URL da janela A4: 'elgin' não existe lá (volta ao padrão). */
export function lerFormato(v: string | null | undefined): FormatoA4 {
  return v === 'resumo' || v === 'ambos' ? v : 'folhas';
}
export function lerOrdem(v: string | null | undefined): OrdemImpressao {
  return v === 'ref' || v === 'setor' ? v : 'fila';
}

/** Parâmetros extras da URL de impressão (só o que difere do padrão, para a URL ficar curta). */
export function parametrosImpressao(formato: FormatoImpressao, ordem: OrdemImpressao): Record<string, string> {
  const p: Record<string, string> = {};
  if (formato !== 'folhas') p.formato = formato;
  if (ordem !== 'fila') p.ordem = ordem;
  return p;
}

const ORDEM_SETOR_PADRAO = [
  'Palmilha · Fibra', 'Palmilha · Forração', 'Acabamento Palmilha', 'Corte Cabedal', 'Corte de Tiras',
  'Costura Cabedal', 'Aviamento', 'Silk', 'Colagem', 'Montagem', 'Solagem', 'Acabamento', 'Expedição',
].map((s) => canonicalStage(s));

function posicaoSetor(setor: string | null): number {
  if (!setor) return 999; // concluído vai para o fim
  const i = ORDEM_SETOR_PADRAO.indexOf(canonicalStage(nomeSetorCanonico(setor)));
  return i < 0 ? 500 : i;
}

/** Reordena os talões para o papel. A ordem 'fila' mantém a ordem recebida (a da tela). */
export function ordenarItens(itens: TalaoParaImprimir[], ordem: OrdemImpressao): TalaoParaImprimir[] {
  if (ordem === 'fila') return itens;
  const idx = new Map(itens.map((it, i) => [it, i]));
  const chaveRef = (it: TalaoParaImprimir) => `${it.op.ref ?? ''}\u0000${it.op.color ?? ''}`;
  return itens.slice().sort((a, b) => {
    if (ordem === 'ref') {
      const c = chaveRef(a).localeCompare(chaveRef(b), 'pt-BR');
      if (c) return c;
    } else {
      const c = posicaoSetor(setorAtual(a.op, a.talao)) - posicaoSetor(setorAtual(b.op, b.talao));
      if (c) return c;
    }
    return (idx.get(a) ?? 0) - (idx.get(b) ?? 0);
  });
}

/** Rótulo curto do setor para a coluna de visto (cabe em ~13 mm). */
const CURTO: Record<string, string> = {
  [canonicalStage('Palmilha · Fibra')]: 'Fibra',
  [canonicalStage('Palmilha · Forração')]: 'Forração',
  [canonicalStage('Acabamento Palmilha')]: 'Acab. palmilha',
  [canonicalStage('Corte Cabedal')]: 'Corte cabedal',
  [canonicalStage('Corte de Tiras')]: 'Corte tiras',
  [canonicalStage('Costura Cabedal')]: 'Costura cabedal',
  [canonicalStage('Aviamento')]: 'Aviamento',
  [canonicalStage('Silk')]: 'Silk',
  [canonicalStage('Colagem')]: 'Colagem',
  [canonicalStage('Montagem')]: 'Montagem',
  [canonicalStage('Solagem')]: 'Solagem',
  [canonicalStage('Acabamento')]: 'Acabamento',
  [canonicalStage('Expedição')]: 'Expedição',
};
export function rotuloCurtoSetor(setor: string): string {
  return CURTO[canonicalStage(nomeSetorCanonico(setor))] ?? nomeSetorCanonico(setor);
}

export type EstadoSetorTalao = 'feito' | 'parcial' | 'agora' | 'falta';

export interface LinhaResumo {
  codigo: string;
  qr: string;
  talao: Talao;
  pares: number;
  /** estado do talão em cada setor do roteiro (mesma ordem de `GrupoResumo.setores`) */
  estados: EstadoSetorTalao[];
}

export interface GrupoResumo {
  op: TalaoOp;
  sizes: string[];
  setores: string[];
  linhas: LinhaResumo[];
  /** soma da grade dos talões deste grupo (só os impressos) */
  total: Grade;
}

function setoresDaOp(op: TalaoOp): string[] {
  return op.stages.length ? op.stages.slice().sort((a, b) => a.order - b.order).map((s) => s.name) : [];
}

/** Agrupa os talões por OP (blocos consecutivos: a ordem escolhida é respeitada). */
export function gruposResumo(itens: TalaoParaImprimir[]): GrupoResumo[] {
  const out: GrupoResumo[] = [];
  for (const it of itens) {
    let g = out[out.length - 1];
    if (!g || g.op.order_id !== it.op.order_id) {
      g = { op: it.op, sizes: [], setores: setoresDaOp(it.op), linhas: [], total: {} };
      out.push(g);
    }
    const atual = setorAtual(it.op, it.talao);
    const estados = g.setores.map((s): EstadoSetorTalao => {
      const falta = faltaTotal(it.talao, s);
      if (falta <= 0) return 'feito';
      if (atual && canonicalStage(atual) === canonicalStage(s)) return falta < it.talao.quantity ? 'parcial' : 'agora';
      return falta < it.talao.quantity ? 'parcial' : 'falta';
    });
    g.linhas.push({ codigo: codigoTalao(it.op.op, it.talao.n), qr: qrTalao(it.op.op, it.talao.n), talao: it.talao, pares: it.talao.quantity, estados });
    for (const [k, v] of Object.entries(it.talao.grade ?? {})) g.total[k] = (g.total[k] ?? 0) + (Number(v) || 0);
  }
  for (const g of out) {
    g.sizes = sortSizes([...new Set([...Object.keys(g.op.grade ?? {}), ...Object.keys(g.total)])].filter((k) => !k.startsWith('_')));
  }
  return out;
}

/** Alturas do resumo, em mm (folha útil A4 paisagem: 281 × 194). */
export const RESUMO_MM = {
  folha: 194,
  cabecalho: 13,
  rodape: 6,
  grupoTitulo: 9,
  tabelaCabecalho: 6,
  linha: 10.5,
  totalGrupo: 6,
  espacoGrupo: 3,
} as const;

export interface PedacoGrupo {
  grupo: GrupoResumo;
  linhas: LinhaResumo[];
  /** primeira parte deste grupo nesta folha? (senão é continuação) */
  inicio: boolean;
  /** última parte (leva a linha de total) */
  fim: boolean;
}

/**
 * Pagina o resumo: enche cada folha com quantos talões couberem; uma OP que não cabe
 * continua na folha seguinte com o cabeçalho repetido ("continuação"). Nunca deixa
 * o título de uma OP sozinho no pé da folha.
 */
export function paginarResumo(grupos: GrupoResumo[], mm = RESUMO_MM): PedacoGrupo[][] {
  const util = mm.folha - mm.cabecalho - mm.rodape;
  const paginas: PedacoGrupo[][] = [];
  let atual: PedacoGrupo[] = [];
  let livre = util;
  const novaFolha = () => {
    if (atual.length) paginas.push(atual);
    atual = [];
    livre = util;
  };
  for (const g of grupos) {
    let i = 0;
    while (i < g.linhas.length) {
      const fixo = (atual.length ? mm.espacoGrupo : 0) + mm.grupoTitulo + mm.tabelaCabecalho;
      // cabe o título + pelo menos 1 linha (e o total, se for a última)?
      const restam = g.linhas.length - i;
      const minimo = fixo + mm.linha + (restam === 1 ? mm.totalGrupo : 0);
      if (livre < minimo) {
        if (!atual.length) break; // folha vazia e nem assim cabe: não acontece com as medidas acima
        novaFolha();
        continue;
      }
      let cabem = Math.floor((livre - fixo) / mm.linha);
      if (cabem >= restam) {
        // a linha de total também precisa caber
        if (fixo + restam * mm.linha + mm.totalGrupo > livre) cabem = restam - 1;
        else cabem = restam;
      }
      cabem = Math.max(1, Math.min(cabem, restam));
      const linhas = g.linhas.slice(i, i + cabem);
      const fim = i + cabem >= g.linhas.length;
      atual.push({ grupo: g, linhas, inicio: i === 0, fim });
      livre -= fixo + cabem * mm.linha + (fim ? mm.totalGrupo : 0);
      i += cabem;
      if (!fim) novaFolha();
    }
  }
  if (atual.length) paginas.push(atual);
  return paginas;
}

/** Folhas que o resumo ocupa. */
export function folhasResumo(itens: TalaoParaImprimir[]): number {
  return itens.length ? paginarResumo(gruposResumo(itens)).length : 0;
}

/**
 * Folhas da impressão inteira, por formato A4. Na Elgin a contagem é de etiquetas
 * (1 por grade de ficha); cada avanço de 106 × 30 mm leva 2.
 */
export function folhasPorFormato(itens: TalaoParaImprimir[]): Record<FormatoImpressao, number> {
  const folhas = itens.reduce((s, i) => s + folhasDoTalao(i.op.stages.length), 0);
  const resumo = folhasResumo(itens);
  return { folhas, resumo, ambos: folhas + resumo, elgin: etiquetasResumoDosItens(itens).length };
}

export function totalPares(itens: TalaoParaImprimir[]): number {
  return itens.reduce((s, i) => s + (i.talao.quantity || gradeTotal(i.talao.grade)), 0);
}
