/**
 * Impressão de talões — seleção e URL da janela dedicada (/producao/taloes/imprimir).
 *
 * A impressão NÃO acontece mais dentro do layout do app (sidebar, barra inferior
 * do celular e a própria lista vazavam para a folha e geravam 9 páginas para 1
 * talão). A tela dedicada só tem as folhas A4 — 1 talão = 1 folha (A4 paisagem, roteiro inteiro).
 *
 * Seleção na URL por código do talão (06199-T02), por OP ou por pedido (PV),
 * sempre só leitura: gerar a impressão não grava nada no banco.
 */
import { codigoTalao, parseCodigoTalao, type Talao, type TalaoOp } from '@/lib/taloes';

export const ROTA_IMPRIMIR_TALOES = '/producao/taloes/imprimir';

/** Normaliza para busca: maiúsculas, sem acento. */
function norm(s: string | null | undefined): string {
  return (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
}

/**
 * Busca parcial por pedido: "250" casa PV-00250 (e não PV-00252), o nº do pedido
 * do cliente, a OP, a referência, a cor e o cliente. Vários termos combinam
 * (E), como no resto do sistema: "I90 rosado" → só a OP I90 ROSADO.
 */
export function filtrarOpsPorBusca(ops: TalaoOp[], termo: string): TalaoOp[] {
  const termos = norm(termo).split(/[\s,;]+/).filter(Boolean);
  if (!termos.length) return ops;
  return ops.filter((o) => {
    const campos = [o.pv, o.pedido_cliente, o.op, o.ref, o.color, o.client].map(norm);
    return termos.every((t) => campos.some((c) => c.includes(t)));
  });
}

/** O texto digitado é um código de talão (06203-T01 / QR)? */
export function ehCodigoTalao(termo: string): boolean {
  return !!parseCodigoTalao(termo) && /T\d/i.test(termo);
}

export interface SelecaoImpressao {
  /** Códigos de talão: 06199-T02 */
  taloes?: string[];
  /** OPs inteiras: OP-2026-06199 */
  ops?: string[];
  /** Pedidos inteiros: PV-00250 */
  pvs?: string[];
  /** Folha de cada talão (padrão), resumo do lote ou os dois. */
  formato?: 'folhas' | 'resumo' | 'ambos';
  /** Ordem no papel: fila do motor (padrão), referência e cor, setor atual. */
  ordem?: 'fila' | 'ref' | 'setor';
}

export interface TalaoParaImprimir {
  op: TalaoOp;
  talao: Talao;
  codigo: string;
}

/** Resolve a seleção nas OPs carregadas, na ordem da tela (OP → talão). */
export function resolverSelecao(ops: TalaoOp[], sel: SelecaoImpressao): TalaoParaImprimir[] {
  const pvs = new Set((sel.pvs ?? []).map(norm));
  const opSet = new Set((sel.ops ?? []).map(norm));
  const codigos = new Set(
    (sel.taloes ?? [])
      .map((c) => parseCodigoTalao(c))
      .filter((p): p is { opSuffix: string; n: number } => !!p)
      .map((p) => `${p.opSuffix}-T${String(p.n).padStart(2, '0')}`),
  );
  const out: TalaoParaImprimir[] = [];
  for (const op of ops) {
    const opInteira = pvs.has(norm(op.pv)) || opSet.has(norm(op.op));
    for (const l of op.lots.slice().sort((a, b) => a.n - b.n)) {
      const codigo = codigoTalao(op.op, l.n);
      if (opInteira || codigos.has(codigo)) out.push({ op, talao: l, codigo });
    }
  }
  return out;
}

const lista = (v: string | null) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

export function lerSelecaoDaUrl(params: URLSearchParams): SelecaoImpressao {
  return { taloes: lista(params.get('talao')), ops: lista(params.get('op')), pvs: lista(params.get('pv')) };
}

/** URL da janela de impressão. Talões de OP inteira viram `op=`, para a URL ficar curta. */
export function urlImpressao(sel: SelecaoImpressao, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams();
  if (sel.pvs?.length) p.set('pv', sel.pvs.join(','));
  if (sel.ops?.length) p.set('op', sel.ops.join(','));
  if (sel.taloes?.length) p.set('talao', sel.taloes.join(','));
  if (sel.formato && sel.formato !== 'folhas') p.set('formato', sel.formato);
  if (sel.ordem && sel.ordem !== 'fila') p.set('ordem', sel.ordem);
  for (const [k, v] of Object.entries(extra)) p.set(k, v);
  return `${ROTA_IMPRIMIR_TALOES}?${p.toString()}`;
}

/** Compacta uma seleção de códigos: OP com todos os talões marcados vira OP inteira. */
export function compactarSelecao(ops: TalaoOp[], codigos: Set<string>): SelecaoImpressao {
  const opsInteiras: string[] = [];
  const taloes: string[] = [];
  for (const op of ops) {
    const cods = op.lots.map((l) => codigoTalao(op.op, l.n));
    const marcados = cods.filter((c) => codigos.has(c));
    if (!marcados.length) continue;
    if (marcados.length === cods.length) opsInteiras.push(op.op);
    else taloes.push(...marcados);
  }
  return { ops: opsInteiras, taloes };
}

/**
 * Abre a janela de impressão. No computador abre numa aba nova (a lista fica
 * aberta atrás); se o navegador bloquear, ou no app instalado no iPhone, abre na
 * mesma aba — a tela de impressão tem "Voltar".
 */
export function abrirJanelaImpressao(url: string): void {
  const standalone = typeof window !== 'undefined'
    && (window.matchMedia?.('(display-mode: standalone)').matches
      || (window.navigator as Navigator & { standalone?: boolean }).standalone === true);
  if (!standalone) {
    const w = window.open(url, '_blank');
    if (w) return;
  }
  window.location.assign(url);
}

/**
 * CSS só desta janela. O `@page` aqui vem depois do print.css global (A4 paisagem)
 * e por isso vence. A ficha do talão é A4 PAISAGEM (página nomeada `talao`, margem
 * 7 mm, folha de 281 × 194 mm, 4 × 3 tickets); cartões A4 e ficha de corte seguem em
 * RETRATO (194 × 281 mm). Quando a impressão só tem fichas de talão, o padrão da janela
 * também vira paisagem (navegadores sem páginas nomeadas, como o Safari, usam o padrão).
 * A quebra é ANTES da 2ª folha em diante (nunca depois da última → sem página em branco).
 */
export type OrientacaoImpressao = 'paisagem' | 'retrato' | 'misto-paisagem';

/**
 * Páginas nomeadas: o Chrome abre uma página NOVA quando o nome da página muda. Se a
 * 1ª folha usa uma página nomeada e o documento começa na página padrão, sai uma folha
 * em branco na frente (era o caso de toda impressão só de talões: 1 talão → 2 folhas).
 * Por isso a página padrão tem sempre a orientação da 1ª folha e só a orientação
 * contrária usa página nomeada:
 *   - 'paisagem': só fichas de talão / resumo → padrão paisagem, sem página nomeada;
 *   - 'misto-paisagem': começa em paisagem (pacote) → cartões em retrato via `retrato`;
 *   - 'retrato': começa em retrato (corte, cartões, OS) → fichas de talão via `talao`.
 */
export function cssImpressaoTaloes(orientacao: OrientacaoImpressao | boolean = 'retrato'): string {
  const modo: OrientacaoImpressao = orientacao === true ? 'paisagem' : orientacao === false ? 'retrato' : orientacao;
  const paginas = modo === 'paisagem'
    ? '@page { size: A4 landscape; margin: 7mm; }\n'
    : modo === 'misto-paisagem'
      ? '@page { size: A4 landscape; margin: 7mm; }\n@page retrato { size: A4 portrait; margin: 7mm; }\n.folha-talao:not(.folha-paisagem), .folha-impressao:not(.folha-paisagem) { page: retrato; }\n'
      : '@page { size: A4 portrait; margin: 7mm; }\n@page talao { size: A4 landscape; margin: 7mm; }\n.folha-paisagem { page: talao; }\n';
  return `
${paginas}@media screen {
  .impressao-folhas { zoom: var(--escala-folha, 1); }
  .impressao-folhas { background: #d4d4d4; display: flex; flex-direction: column; align-items: center; gap: 16px; padding: 16px 8px 48px; overflow-x: auto; }
  .impressao-folhas .folha-talao, .impressao-folhas .folha-impressao {
    width: 210mm !important; height: 297mm !important; padding: 8mm !important; box-sizing: border-box !important;
    box-shadow: 0 1px 8px rgba(0,0,0,.3); flex-shrink: 0;
  }
  .impressao-folhas .folha-impressao { height: auto !important; min-height: 297mm; }
  .impressao-folhas .folha-paisagem { width: 297mm !important; height: 210mm !important; }
}
@media print {
  html, body { background: #fff !important; margin: 0 !important; padding: 0 !important; }
  .impressao-barra, [data-sonner-toaster], .print\\:hidden { display: none !important; }
  .impressao-folhas { display: block !important; zoom: 1 !important; padding: 0 !important; margin: 0 !important; background: #fff !important; }
  .folha-talao, .folha-impressao { margin: 0 !important; box-shadow: none !important; }
  .folha-talao + .folha-talao, .folha-impressao + .folha-impressao { break-before: page; page-break-before: always; }
  .folha-talao { break-inside: avoid; page-break-inside: avoid; }
}
`;
}

export const CSS_IMPRESSAO_TALOES = cssImpressaoTaloes(false);
