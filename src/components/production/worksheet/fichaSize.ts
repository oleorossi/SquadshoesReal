/**
 * fichaSize — resolução do CORRUGADO físico de uma OP (7º passe, 2026-06-12).
 *
 * REGRA DO DONO (literal): uma "ficha" é um CORRUGADO físico que só existe em
 * TRÊS tamanhos: **12, 15 ou 18 pares**. Um pedido de 120 pares = 10 fichas
 * de 12. NÃO existe "ficha de 120/360/444 pares". O corrugado é DERIVADO do
 * próprio pedido (total + grade) — não há campo no banco.
 *
 * Problema que isto corrige: `order.grid` ora chega como CURVA-BASE (soma 12 —
 * ex.: {34:1..40:1}), ora como GRADE TOTAL do pedido (soma 120/360/444 — ex.
 * real TAMARA: total 120 com grid {35:10,36:30,37:40,38:20,39:20}). O cálculo
 * antigo (`fichas = round(total / Σgrid)`) assumia sempre curva-base e, com a
 * grade total, imprimia "POR FICHA (120P) · 1 ficha · 1 quadradinho".
 */

export const CORRUGADOS = [12, 15, 18] as const;

export interface FichaResolution {
  /** Pares por corrugado físico: 12 | 15 | 18 (12 no fallback). */
  corrugado: number;
  /** Nº de fichas (quadradinhos do Controle de Fichas). */
  fichas: number;
  /** Curva de 1 ficha (soma = corrugado). NULL quando a divisão não é exata
   *  (fallback) — não existe curva-base confiável pra exibir "Por Ficha". */
  baseCurve: Record<string, number> | null;
  /** FALSE = última ficha parcial (total não divide pelo corrugado). */
  exact: boolean;
}

/** Normaliza o grid pra células numéricas > 0. */
function cleanGrid(grid: Record<string, number> | null | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(grid || {})) {
    const n = Number(v) || 0;
    if (n > 0) out[k] = n;
  }
  return out;
}

/** Divide cada célula do grid por `divisor` (assume divisibilidade já validada). */
function divideGrid(grid: Record<string, number>, divisor: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(grid)) out[k] = v / divisor;
  return out;
}

/** TRUE quando TODAS as células do grid são divisíveis por `divisor`. */
function allCellsDivisible(grid: Record<string, number>, divisor: number): boolean {
  return Object.values(grid).every(v => v % divisor === 0);
}

/**
 * Deriva o corrugado (12/15/18), o nº de fichas e a curva-base de UMA OP a
 * partir do total de pares + grade — qualquer que seja a forma do grid
 * (curva-base, grade total ou curva multiplicada).
 *
 * Ordem de resolução:
 *  1. Grid JÁ é curva-base (Σ ∈ {12,15,18} e total divisível) → preserva.
 *  2. Grid é a GRADE TOTAL (Σ == total): tenta c ∈ [12,15,18] (nesta ordem de
 *     preferência) com fichas = total/c inteiro e toda célula divisível.
 *  3. Grid é curva multiplicada (Σ ∉ {12,15,18} mas total % Σ == 0): tenta
 *     reduzir a curva pra um corrugado válido.
 *  4. FALLBACK: corrugado 12, fichas = ceil(total/12), exact=false, sem curva.
 */
export function resolveFicha(
  totalPairs: number,
  grid: Record<string, number> | null | undefined,
): FichaResolution {
  const total = Number(totalPairs) || 0;
  const g = cleanGrid(grid);
  const sum = Object.values(g).reduce((s, v) => s + v, 0);

  if (total > 0 && sum > 0) {
    // 1. Grid já é a curva-base de 1 corrugado.
    if ((CORRUGADOS as readonly number[]).includes(sum) && total % sum === 0) {
      return { corrugado: sum, fichas: total / sum, baseCurve: g, exact: true };
    }

    // 2. Grid é a grade TOTAL do pedido.
    if (sum === total) {
      for (const c of CORRUGADOS) {
        const fichas = total / c;
        if (Number.isInteger(fichas) && fichas >= 1 && allCellsDivisible(g, fichas)) {
          return { corrugado: c, fichas, baseCurve: divideGrid(g, fichas), exact: true };
        }
      }
    }

    // 3. Grid é uma curva multiplicada (ex.: Σ=24) — tenta reduzir.
    if (sum !== total && total % sum === 0) {
      for (const c of CORRUGADOS) {
        if (sum % c !== 0) continue;
        const k = sum / c; // fator de redução da curva
        if (allCellsDivisible(g, k)) {
          return {
            corrugado: c,
            fichas: (total / sum) * k,
            baseCurve: divideGrid(g, k),
            exact: true,
          };
        }
      }
    }

    // 3.5 (F-M2 revisado, 2026-06-17). Grade IRREGULAR que fecha em pares mas
    // cujas células NÃO são todas divisíveis pelo nº de fichas (ex.: total 120
    // com grid {35:11,36:29,37:40,38:20,39:20} → 10 fichas, mas 35:11 não divide
    // por 10). NÃO existe curva "Por Ficha" CONFIÁVEL aqui: qualquer curva
    // suavizada × fichas ≠ a grade real célula-a-célula. A 1ª versão do F-M2
    // devolvia uma curva por largest-remainder com exact:true — isso fazia os
    // worksheets tratarem a curva suavizada como a grade TOTAL e imprimirem
    // QUANTIDADES POR NUMERAÇÃO ERRADAS (regressão; corrigido 2026-06-17).
    // Mantemos só a escolha do corrugado que divide o total (contagem de fichas
    // exata, ex.: 90 → 6 fichas de 15, melhor que ceil(90/12)=8), mas com
    // exact:false + baseCurve:null. Assim foldFichaIntoGroup marca mixedGrades e
    // os worksheets usam a grade combinada REAL (combinedGrid), omitindo a linha
    // "Por Ficha" (que mentiria pra grade irregular).
    if (sum > 0) {
      for (const c of CORRUGADOS) {
        const fichas = total / c;
        if (Number.isInteger(fichas) && fichas >= 1) {
          return { corrugado: c, fichas, baseCurve: null, exact: false };
        }
      }
    }
  }

  // 4. Fallback: nada divide exato — corrugado padrão 12, última ficha parcial.
  return {
    corrugado: 12,
    fichas: total > 0 ? Math.ceil(total / 12) : 0,
    baseCurve: null,
    exact: false,
  };
}

function gradeText(grid: Record<string, number>): string {
  const keys = Object.keys(grid).sort((a, b) => {
    const na = Number(a.split('/')[0]);
    const nb = Number(b.split('/')[0]);
    if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
    return a.localeCompare(b, 'pt-BR');
  });
  return keys.map((key) => `${key}:${grid[key]}`).join(' ');
}

function pairsToClose(total: number): { add: number; corrugado: number } | null {
  if (total <= 0) return null;
  let best: { add: number; corrugado: number } | null = null;
  for (const corrugado of CORRUGADOS) {
    const rest = total % corrugado;
    const add = rest === 0 ? 0 : corrugado - rest;
    if (add === 0) continue;
    if (!best || add < best.add || (add === best.add && corrugado < best.corrugado)) {
      best = { add, corrugado };
    }
  }
  return best;
}

/**
 * NULL quando a grade pode ser salva. A quantidade deve fechar em fichas
 * inteiras de 12, 15 ou 18 (total múltiplo, ou curva-base × N). Cada
 * numeração NÃO precisa dividir o nº de fichas — isso só habilita a curva
 * "Por Ficha" em resolveFicha (exact:true). Grade vazia com quantidade zero
 * ainda não é pedido.
 */
export function fichaGradeBlockMessage(input: {
  totalPairs: number;
  grade: Record<string, number> | null | undefined;
  label?: string;
}): string | null {
  const total = Number(input.totalPairs) || 0;
  const grid = cleanGrid(input.grade);
  const sum = Object.values(grid).reduce((acc, value) => acc + value, 0);
  if (total <= 0 && sum <= 0) return null;
  const resolved = resolveFicha(total, grid);
  if (resolved.exact) return null;
  // a) curva-base 12/15/18 e quantidade múltipla (mesmo se a tela ainda mostra exact:false).
  if (CORRUGADOS.some((c) => c === sum) && total % sum === 0) {
    return null;
  }
  // b) Total múltiplo de 12/15/18 com a grade somando o total (numeração irregular ok).
  if (sum === total && CORRUGADOS.some((c) => total % c === 0 && total / c >= 1)) {
    return null;
  }

  const who = input.label ? ` de ${input.label}` : '';
  const curve = sum > 0 ? ` Grade ${gradeText(grid)}.` : ' Sem grade por numeração.';
  const dividing = CORRUGADOS.filter((size) => total > 0 && total % size === 0 && total / size >= 1);
  if (dividing.length > 0 && sum > 0) {
    const corrugado = dividing[0];
    const fichas = total / corrugado;
    const broken = Object.entries(grid)
      .filter(([, qty]) => qty % fichas !== 0)
      .map(([size, qty]) => `${size} (${qty})`);
    return `A grade${who} soma ${total} pares e caberia em ${fichas} fichas de ${corrugado}, mas a numeração ${broken.join(', ') || 'informada'} não fecha ficha inteira.${curve}`;
  }
  const next = pairsToClose(total);
  const gap = next
    ? ` Faltam ${next.add} pares para fechar em ${next.corrugado}.`
    : '';
  return `A grade${who} não fecha em ficha de 12, 15 ou 18. Total ${total} pares.${curve}${gap}`;
}
