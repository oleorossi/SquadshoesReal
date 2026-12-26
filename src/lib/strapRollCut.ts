/**
 * Corte do rolo para TIRAS ARTESANAIS.
 *
 * Tiras artesanais são cortadas de um rolo padrão (40 m × 1370 mm). A `cut_width_mm`
 * cadastrada da tira é a LARGURA da banda cortada ao longo da dimensão de 1370 mm do
 * rolo — cada banda vira UMA tira pronta e tem o comprimento inteiro do rolo (40 m).
 * O nome da tira (ex. "Tira chata 8mm") é a medida
 * FINAL da peça, não a banda.
 *
 * O valor de saída (`cm_a_cortar`) é quanto da LARGURA do rolo (dos 1370 mm) precisa
 * ser cortado para atender o consumo do PV — NÃO o comprimento percorrido. Confirmado
 * pelo Leonardo em 2026-06-14 (PV-00140).
 *
 * Fórmula:
 *   metros_uteis_por_banda = 40 m
 *   n_bandas               = ceil(metros_necessarios ÷ 40)
 *   cm_a_cortar            = (n_bandas × cut_width_mm) ÷ 10
 *
 * Conferência (cut=20mm, PV-00140):
 *   2448 m   → ⌈2448/40⌉ = 62 bandas × 20mm = 1240mm = 124,0 cm
 *   2148 m   → 54 × 20mm = 1080mm = 108,0 cm
 *   1509,6 m → 38 × 20mm =  760mm =  76,0 cm
 *   384 m    → 10 × 20mm =  200mm =  20,0 cm
 *
 * Esta é a FONTE ÚNICA da matemática usada nos painéis de consumo do PV (Resumo de
 * Consumo, Lista de Separação e modal Consumo de Materiais). Toda mudança mora aqui.
 */

import { strapNapaFallbackMeters } from '@/lib/strapNapaFallback';

export const ROLO_LARGURA_MM = 1370;
/** Largura do rolo em CENTÍMETROS (1370 mm = 137 cm). Base do breakdown multi-rolo. */
export const ROLO_LARGURA_CM = ROLO_LARGURA_MM / 10;
export const ROLO_COMPRIMENTO_M = 40;

export interface StrapRollCutInput {
  /** Largura de corte cadastrada da tira artesanal, em mm. */
  largura_mm: number | null | undefined;
  /** Total de metros LINEARES de tira necessários (PV inteiro, não por par). */
  metros_necessarios: number;
}

export interface StrapRollCutResult {
  largura_mm: number;
  /** Metros lineares úteis por banda cortada (= comprimento integral do rolo). */
  metros_uteis_por_banda: number;
  /** Quantas bandas (= tiras prontas) de `cut_width_mm` precisam ser cortadas. */
  n_bandas: number;
  /** Centímetros da LARGURA do rolo a cortar (`n_bandas × cut_width_mm ÷ 10`). */
  cm_a_cortar: number;
  /** Equivalência em rolos (largura cortada ÷ 1370 mm). > 1 ⇒ multi-rolos. */
  rolos: number;
  /** Rolos INTEIROS (137 cm cada) que a largura cortada preenche. `floor(cm_a_cortar / 137)`. */
  n_rolos_completos: number;
  /** cm cortados no último rolo (parcial). `cm_a_cortar − n_rolos_completos × 137`.
   *  É 0 quando `cm_a_cortar` é múltiplo exato de 137 (⇒ "N rolos completos" sem sobra). */
  cm_no_ultimo_rolo: number;
  /** true quando a largura é válida e deu pra calcular o corte. */
  valid: boolean;
  /** true quando a tira não tem largura cadastrada (≤ 0 / ausente). */
  widthMissing: boolean;
  /** Aviso âmbar para a UI quando algo impede o cálculo. */
  warning?: string;
}

/**
 * Normaliza uma largura cadastrada (que pode estar em mm/cm/m) para milímetros.
 * Default da unidade é mm — é o padrão de cadastro de tiras no sistema.
 */
export function normalizeWidthToMm(
  value: number | null | undefined,
  unit?: string | null,
): number {
  const w = Number(value) || 0;
  if (w <= 0) return 0;
  const u = (unit || 'mm').toString().toLowerCase().trim();
  if (u === 'cm') return w * 10;
  if (u === 'm') return w * 1000;
  return w; // mm
}

/**
 * Calcula o corte do rolo para uma tira artesanal.
 *
 * Degrada com elegância: largura ausente/inválida → `valid:false` + `warning`,
 * para a UI mostrar a linha em vermelho com o aviso (em vez de quebrar).
 */
export function computeStrapRollCut({ largura_mm, metros_necessarios }: StrapRollCutInput): StrapRollCutResult {
  const largura = Number(largura_mm) || 0;
  const metros = Number(metros_necessarios) || 0;
  const metros_uteis_por_banda = ROLO_COMPRIMENTO_M;

  const base: StrapRollCutResult = {
    largura_mm: largura,
    metros_uteis_por_banda,
    n_bandas: 0,
    cm_a_cortar: 0,
    rolos: 0,
    n_rolos_completos: 0,
    cm_no_ultimo_rolo: 0,
    valid: false,
    widthMissing: false,
  };

  if (largura <= 0) {
    return { ...base, widthMissing: true, warning: 'Largura não cadastrada — não foi possível calcular corte' };
  }
  if (largura > ROLO_LARGURA_MM) {
    return { ...base, warning: `Largura maior que a largura do rolo (${ROLO_LARGURA_MM} mm)` };
  }

  // Quantas bandas de `largura` mm cortar ao longo da LARGURA do rolo — cada banda é
  // 1 tira pronta e rende o comprimento integral. Uma banda parcial conta inteira (ceil).
  const n_bandas = metros > 0 ? Math.ceil(metros / metros_uteis_por_banda) : 0;
  const mm_largura_a_cortar = n_bandas * largura;
  const cm_a_cortar = mm_largura_a_cortar / 10;
  // Largura cortada vs largura do rolo: > 1 ⇒ precisa de mais de um rolo (nota informativa).
  const rolos = mm_largura_a_cortar / ROLO_LARGURA_MM;
  // Breakdown multi-rolo: quantos rolos INTEIROS (137 cm) + quanto sobra no último.
  // Ex.: 182 cm → 1 rolo completo + 45 cm; 274 cm → 2 rolos completos (sobra 0).
  const n_rolos_completos = Math.floor(cm_a_cortar / ROLO_LARGURA_CM);
  // Arredonda a sobra a 0,1 cm pra matar poeira de ponto-flutuante em múltiplos exatos
  // (ex.: 411 − 3×137 = 0, mas a subtração crua pode dar 1e-13).
  const cm_no_ultimo_rolo = Math.max(0, Math.round((cm_a_cortar - n_rolos_completos * ROLO_LARGURA_CM) * 10) / 10);

  return {
    largura_mm: largura,
    metros_uteis_por_banda,
    n_bandas,
    cm_a_cortar,
    rolos,
    n_rolos_completos,
    cm_no_ultimo_rolo,
    valid: true,
    widthMissing: false,
  };
}

/**
 * Texto do breakdown multi-rolo para UI/impressão:
 *   "1 rolo completo + 45 cm do próximo"  (sobra > 0)
 *   "3 rolos completos"                    (múltiplo exato, sem sobra)
 * Retorna `null` quando o corte cabe em MENOS de 1 rolo (< 137 cm) — aí a UI mostra
 * só o cm total, sem breakdown. FONTE ÚNICA do texto nos 4 render-sites (bloco em
 * tela + 3 PDFs), pra não divergir a redação.
 */
export function rollBreakdownLabel(
  cut: Pick<StrapRollCutResult, 'valid' | 'n_rolos_completos' | 'cm_no_ultimo_rolo'>,
): string | null {
  if (!cut.valid || cut.n_rolos_completos < 1) return null;
  const n = cut.n_rolos_completos;
  const rolos = `${n} rolo${n === 1 ? '' : 's'} completo${n === 1 ? '' : 's'}`;
  const sobra = Math.round(cut.cm_no_ultimo_rolo);
  return sobra > 0 ? `${rolos} + ${sobra} cm do próximo` : rolos;
}

/**
 * Caption do PREENCHIMENTO do rolo (tela + PDFs):
 *   < 1 rolo : "usa 58% do rolo · sobra 57 cm"   (% da largura útil de 137 cm)
 *   ≥ 1 rolo : rollBreakdownLabel ("2 rolos completos + 31 cm do próximo")
 *   inválido : '' (sem largura → a UI mostra o aviso, não a caption)
 * FONTE ÚNICA da caption — usada no StrapRollGauge (tela) e nas 3 tabelas HTML
 * (modal Consumo de Materiais, Resumo de Consumo, Lista de Separação) pra não divergir.
 */
export function rollFillLabel(
  cut: Pick<StrapRollCutResult, 'valid' | 'n_rolos_completos' | 'cm_no_ultimo_rolo' | 'cm_a_cortar'>,
): string {
  if (!cut.valid) return '';
  const breakdown = rollBreakdownLabel(cut);
  if (breakdown) return breakdown;
  const pct = ROLO_LARGURA_CM > 0 ? Math.round((cut.cm_a_cortar / ROLO_LARGURA_CM) * 100) : 0;
  const sobra = Math.max(0, ROLO_LARGURA_CM - cut.cm_a_cortar);
  return `usa ${pct}% do rolo · sobra ${sobra.toFixed(0)} cm`;
}

/**
 * Barra B&W do corte do rolo como **string HTML inline** (pros geradores de PDF /
 * impressão que montam HTML próprio em `window.open`). Espelha o `StrapRollGauge` da
 * tela: a faixa É um rolo (137 cm de largura útil), a hachura PRETA = quanto cortar,
 * branco = sobra; rolos INTEIROS viram mini-blocos hachurados antes da faixa do
 * último rolo. `print-color-adjust:exact` garante a hachura na impressora B&W.
 *
 * FONTE ÚNICA da barra nos 3 HTMLs (modal Consumo de Materiais, Resumo de Consumo,
 * Lista de Separação) — assim a barra não diverge entre as superfícies. Retorna ''
 * quando inválido (sem largura → a tabela mostra só o aviso, sem barra).
 */
export function strapRollBarHtml(
  cut: Pick<StrapRollCutResult, 'valid' | 'n_rolos_completos' | 'cm_no_ultimo_rolo'>,
): string {
  if (!cut.valid) return '';
  const last = cut.cm_no_ultimo_rolo;
  const pct = last > 0 ? Math.min(100, (last / ROLO_LARGURA_CM) * 100) : 100;
  const fullMini = last > 0 ? cut.n_rolos_completos : Math.max(0, cut.n_rolos_completos - 1);
  const miniShown = Math.min(fullMini, 6);
  const miniExtra = fullMini - miniShown;
  const hatch = 'background:#fff;background-image:repeating-linear-gradient(45deg,#000 0 1.2px,transparent 1.2px 5px);-webkit-print-color-adjust:exact;print-color-adjust:exact';
  const minis = Array.from({ length: miniShown })
    .map(() => `<span style="display:inline-block;width:9px;height:12px;border:1px solid #000;${hatch}"></span>`)
    .join('');
  const extra = miniExtra > 0 ? `<span style="font-size:9px;font-family:monospace">+${miniExtra}</span>` : '';
  return `<div style="display:flex;align-items:center;gap:2px;margin-top:3px;justify-content:flex-end">
    ${minis}${extra}
    <span style="position:relative;display:inline-block;width:118px;height:12px;border:1px solid #000;background:#fff">
      <span style="position:absolute;left:0;top:0;bottom:0;width:${pct.toFixed(1)}%;${hatch}"></span>
    </span>
    <span style="font-size:9px;font-family:monospace;color:#555;white-space:nowrap">137 cm</span>
  </div>`;
}

// ─── Detecção de "tira artesanal" ───────────────────────────────────────────

export interface ArtisanalDetectionInput {
  /** Flag explícita no objeto da tira (strap_colors JSONB). Prefere esta. */
  strapFlag?: boolean | null;
  /**
   * Grupo da tira é o RESULTADO (`artisanal_product_name`) de uma receita ativa
   * em "Receitas → Produtos artesanais" (`artisanal_recipes`). Fonte AUTORITATIVA:
   * marcar o produto/grupo como artesanal no Estoque ("Marcar como artesanal")
   * cria essa receita → a tira passa a ser reconhecida como artesanal.
   */
  recipeFlag?: boolean | null;
  /** Flag de cadastro no grupo do produto (product_groups.is_artisanal_strap). */
  groupFlag?: boolean | null;
  /**
   * @deprecated NÃO é mais usado. A detecção não adivinha mais pelo nome (decisão
   * do usuário, 2026-07-24). Mantido no shape só pra não quebrar chamadores que
   * ainda passam o nome; qualquer valor aqui é ignorado.
   */
  name?: string | null;
}

/**
 * Decide se uma tira é "artesanal cortada do rolo".
 *
 * SÓ por cadastro EXPLÍCITO — nunca por palpite de nome. O heurístico por nome
 * (qualquer "tira" não-comprada-pronta virava artesanal) foi REMOVIDO em
 * 2026-07-24 a pedido do usuário: "as tiras só devem seguir a lógica de artesanal
 * quando estiverem cadastradas em artesanais". Uma tira SEM cadastro é material
 * comprado normal, mesmo que tenha "tira"/"artesanal" no nome — assim some o
 * consumo/pendência fantasma de tiras compradas prontas (strass etc.), e o que
 * for de fato artesanal aparece só depois de marcado no Estoque.
 *
 * Prioridade:
 *   1. flag explícita por tira (`strap_colors.is_artisanal_strap`) — `false` opta por fora.
 *   2. grupo é resultado de uma receita artesanal cadastrada (`recipeFlag`) —
 *      criada ao "Marcar como artesanal" o produto/grupo no Estoque.
 *   3. flag de cadastro no grupo (`product_groups.is_artisanal_strap`).
 */
export function isArtisanalStrap({ strapFlag, recipeFlag, groupFlag }: ArtisanalDetectionInput): boolean {
  if (strapFlag === true) return true;
  if (strapFlag === false) return false;
  if (recipeFlag === true) return true;
  if (groupFlag === true) return true;
  return false;
}

// ─── Agregação (shape comum aos dois painéis) ───────────────────────────────

export interface ArtisanalStrapCutRow {
  /** Chave de agregação: grupo + cor normalizados. */
  key: string;
  /** Nome do grupo/material da tira (ex.: "TIRA NAPA"). */
  groupName: string;
  /** Cor da tira. */
  color: string;
  /** Largura de corte em mm (0 = não cadastrada). */
  largura_mm: number;
  /** Total de metros lineares de tira necessários no PV inteiro. */
  metros_necessarios: number;
  /** Resultado do cálculo de corte do rolo. */
  cut: StrapRollCutResult;
  /** Snapshot canônico da receita. Presente nos fluxos operacionais novos;
   *  quando existe, a fábrica separa metros da napa-base por rendimento e
   *  jamais usa o rolo fixo legado de 40 m × 1370 mm. */
  canonical?: {
    recipeId: string | null;
    baseRequiredM: number;
    confirmedYieldMPerM: number;
    usableBaseWidthMm: number;
    theoreticalYieldMPerM: number;
    /** Custo de transformação (mão de obra) R$/m; null se indisponível. */
    transformationCostPerM: number | null;
    blockingReasons: string[];
    snapshotWarning?: string | null;
    /**
     * Decisão D9 já tomada por linha na origem (`strapNapaBlockReason`). Quando
     * definida, é a FONTE da situação — linha da tabela, bloco e PDF concordam.
     * Ausente em rows legadas montadas à mão (cai na heurística abaixo).
     */
    napaBlocked?: boolean;
    /** Motivo do bloqueio da napa, exibido no lugar do número. */
    napaBlockReason?: string | null;
    /** Metros de tira pronta consumidos do estoque antes do corte (D15). */
    fromStockM?: number;
  };
  /**
   * Material-base do rolo (ex.: "NAPA SOFT") — `base_product_name` da receita
   * artesanal cujo resultado é esta tira. Usado pelo otimizador para AGRUPAR
   * várias tiras da mesma base+cor num rolo (`planRollsFromStrapRows`). Ausente
   * quando a tira não casa com nenhuma receita (heurístico) — aí cada tira é seu
   * próprio grupo.
   */
  baseName?: string;
  /** Medida canônica (`artisanal_strap_measures.id`) — p/ modal de rendimento. */
  measureId?: string;
  /** Rótulo da medida (`display_name` ou "TIPO + display"). */
  measureName?: string;
  /** Família de tira (`artisanal_strap_types.id`). */
  typeId?: string;
  /** Grupo da napa-base desta linha (`product_groups.id`). */
  baseGroupId?: string;
}

// ─── Agregação por (receita/grupo + cor): soma metros ANTES de calcular ──────

/**
 * Entrada bruta de UMA tira detectada como artesanal, antes de agregar. Pode haver
 * várias por (grupo, cor) — ex.: "TIRA 1".."TIRA 5" da mesma família com consumos
 * diferentes (40 cm/par × 4 + 120 cm/par × 1).
 */
export interface ArtisanalStrapAggInput {
  /**
   * Chave ESTÁVEL de agregação. Prioridade do chamador: `group_id` da tira →
   * (fallback) nome do grupo normalizado. É o que COLAPSA variantes "TIRA N" que
   * compartilham a mesma família mesmo com `label` diferente. Vazio ⇒ usa o nome.
   */
  groupKey?: string | null;
  /** Nome de exibição (nome canônico do grupo/receita, ex.: "TIRA OVERLOCK 5MM"). */
  groupName: string;
  /** Cor da tira. */
  color: string;
  /** Metros LINEARES desta tira no PV inteiro (não por par). */
  metros: number;
  /** Largura de corte em mm (0 = não cadastrada). */
  largura_mm: number;
  /** Material-base do rolo (`base_product_name` da receita), quando houver. */
  baseName?: string;
}

const normKey = (s: string | null | undefined): string =>
  (s || '').toString().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

/**
 * Agrega tiras artesanais por **(grupo + cor)** SOMANDO os metros antes de chamar
 * `computeStrapRollCut` UMA única vez por grupo. Isto é matematicamente melhor que
 * calcular cada tira separada e somar os `cm_a_cortar`, porque
 * `Σ ceil(mᵢ/40) ≥ ceil(Σ mᵢ /40)` — a soma dos arredondamentos para cima nunca é
 * menor que o arredondamento da soma. (Ex.: 4×312 m + 936 m → 112 cm,
 * agregado 2184 m → ceil único = 110 cm.)
 *
 * A chave de agrupamento é `groupKey` (o chamador passa o `group_id` da tira; cai
 * pro nome normalizado quando ausente) + cor normalizada. A largura usada é a maior
 * largura > 0 entre as tiras do grupo (todas deveriam ter a mesma — vem da receita/
 * família). Pura e determinística (ordena por nome → cor).
 */
export function aggregateArtisanalStrapCut(inputs: ArtisanalStrapAggInput[]): ArtisanalStrapCutRow[] {
  const agg = new Map<string, {
    key: string; groupName: string; color: string; metros: number; largura_mm: number; baseName?: string;
  }>();

  for (const inp of inputs) {
    const metros = Number(inp.metros) || 0;
    if (metros <= 0) continue;
    const color = (inp.color || '—').toString().trim() || '—';
    const groupKey = (inp.groupKey || '').toString().trim() || normKey(inp.groupName);
    // Cor no key é normalizada (acento/caixa-insensível) pra "Café" e "CAFÉ" não
    // virarem rolos separados; a cor de EXIBIÇÃO preserva a 1ª grafia vista.
    const key = `${groupKey}||${normKey(color)}`;
    const largura = Number(inp.largura_mm) || 0;

    const existing = agg.get(key);
    if (existing) {
      existing.metros += metros;
      if (largura > existing.largura_mm) existing.largura_mm = largura;
      if (!existing.baseName && inp.baseName) existing.baseName = inp.baseName;
      if ((!existing.groupName || !existing.groupName.trim()) && inp.groupName) existing.groupName = inp.groupName;
    } else {
      agg.set(key, { key, groupName: inp.groupName, color, metros, largura_mm: largura, baseName: inp.baseName });
    }
  }

  const rows: ArtisanalStrapCutRow[] = Array.from(agg.values()).map((v) => ({
    key: v.key,
    groupName: v.groupName,
    color: v.color,
    largura_mm: v.largura_mm,
    metros_necessarios: v.metros,
    cut: computeStrapRollCut({ largura_mm: v.largura_mm, metros_necessarios: v.metros }),
    baseName: v.baseName,
  }));
  rows.sort((a, b) => a.groupName.localeCompare(b.groupName, 'pt-BR') || a.color.localeCompare(b.color, 'pt-BR'));
  return rows;
}

/**
 * Segmento = tipo + base, SEM a cor.
 * Em produção `groupName` vem como `TIRA CHATA 8 mm · NAPA MADRID · OFF WHITE`.
 */
export function artisanalStrapTypeKey(row: ArtisanalStrapCutRow): string {
  const name = (row.groupName || '').trim();
  const color = (row.color || '').trim();
  if (color && color !== '—') {
    const suffix = ` · ${color}`;
    if (name.length > suffix.length
      && name.toLocaleLowerCase('pt-BR').endsWith(suffix.toLocaleLowerCase('pt-BR'))) {
      return name.slice(0, name.length - suffix.length).trim();
    }
  }
  return name || 'Tira';
}

/**
 * Aviso/código soft de pré-baseline: a transformação ainda não congelou, mas o
 * Hub já tem rendimento. NÃO é buraco de cadastro — zerar napa por isso foi o
 * bug do §03 nos PV-00222…227 (OVERLOCK 70 m/m + “congelados na 1ª demanda”).
 */
export function isSoftStrapPrebaselineNoise(text: string | null | undefined): boolean {
  const raw = (text || '').toString().trim();
  if (!raw) return false;
  const t = raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (
    t === 'variant_identity_not_persisted'
    || t === 'frozen_source_snapshot_stale'
    || t === 'reference_base_intent_mismatch'
    || t === 'catalog_resolution_blocked'
    || t.includes('variant_identity_not_persisted')
    || t.includes('frozen_source_snapshot_stale')
    || t.includes('reference_base_intent_mismatch')
    || t.includes('catalog_resolution_blocked')
  ) {
    return true;
  }
  // “serão congelados na primeira demanda” / “transformação física será congelada…”
  return t.includes('congelad') && t.includes('primeira demanda');
}

/**
 * Cadastro incompleto no §03 = sem rendimento conversível OU bloqueio duro.
 * Aviso soft de pré-baseline (congelar na 1ª demanda) NÃO bloqueia quando já
 * existe confirmed_yield — a napa é tira ÷ rendimento.
 */
export function isArtisanalStrapCutBlocked(row: ArtisanalStrapCutRow): boolean {
  const snapshot = row.canonical;
  if (!snapshot) return true;
  if (typeof snapshot.napaBlocked === 'boolean') return snapshot.napaBlocked;
  const yieldM = Number(snapshot.confirmedYieldMPerM) || 0;
  const hardReasons = (snapshot.blockingReasons || [])
    .filter((reason) => !isSoftStrapPrebaselineNoise(reason));
  const hardWarning = snapshot.snapshotWarning
    && !isSoftStrapPrebaselineNoise(snapshot.snapshotWarning)
    ? snapshot.snapshotWarning
    : null;
  if (yieldM > 0) {
    return hardReasons.length > 0 || !!hardWarning;
  }
  return true;
}

/** Uma linha do bloco “Setor de Tiras”: metros de tira + napa por tipo × cor. */
export type StrapTypeNapaAgg = {
  typeKey: string;
  typeName: string;
  /** Cor do PV / variante — eixo de quantidade no §03. */
  color: string;
  strapM: number;
  napaM: number;
  baseName?: string;
  blocked: boolean;
  /** Motivo do bloqueio (D9) — exibido no lugar da napa. */
  blockedReason?: string;
  /** Sem rendimento conversível — abre modal de cadastro no consumo. */
  needsYield: boolean;
  measureId?: string;
  measureName?: string;
  typeId?: string;
};

export type StrapNapaSector = {
  types: StrapTypeNapaAgg[];
  totalStrapM: number;
  totalNapaM: number;
};

function strapNapaColorLabel(row: ArtisanalStrapCutRow): string {
  const color = (row.color || '').trim();
  return color || '—';
}

/** Agrupa por tipo de tira × cor: tira m + napa m; rodapé = total de napa (18-A). */
export function aggregateStrapNapaSector(rows: ArtisanalStrapCutRow[]): StrapNapaSector {
  const map = new Map<string, StrapTypeNapaAgg>();
  for (const row of rows) {
    const typeKey = artisanalStrapTypeKey(row);
    const color = strapNapaColorLabel(row);
    const blocked = isArtisanalStrapCutBlocked(row);
    // Bloqueada e convertível nunca dividem a linha: senão a napa das linhas
    // boas aparece ao lado de “cadastro incompleto” e ninguém sabe o que vale.
    const aggKey = `${typeKey}\0${color}\0${blocked ? 'blocked' : 'ok'}`;
    const yieldM = Number(row.canonical?.confirmedYieldMPerM) || 0;
    const needsYield = !(yieldM > 0);
    const strapM = Number(row.metros_necessarios) || 0;
    const baseFromSnap = Number(row.canonical?.baseRequiredM) || 0;
    // Napa = metros de tira a fazer ÷ rendimento, já somados POR LINHA em
    // `canonicalStrapCutRows` (napaBlocked definido). Row legada sem a decisão
    // por linha: prefere o snapshot; se só o yield veio, recalcula.
    const decided = typeof row.canonical?.napaBlocked === 'boolean';
    const napaM = blocked || !row.canonical
      ? 0
      : decided
        ? baseFromSnap
        : (row.canonical.baseRequiredM != null
          ? baseFromSnap
          : (strapNapaFallbackMeters(strapM, yieldM, row.measureName) ?? 0));
    const reason = blocked
      ? (row.canonical?.napaBlockReason
        || (row.canonical?.blockingReasons || []).join(' · ')
        || row.canonical?.snapshotWarning
        || '').trim()
      : '';
    const existing = map.get(aggKey);
    if (existing) {
      existing.strapM += strapM;
      existing.napaM += napaM;
      if (needsYield) existing.needsYield = true;
      if (reason) {
        existing.blockedReason = Array.from(new Set([
          ...(existing.blockedReason ? existing.blockedReason.split(' · ') : []),
          ...reason.split(' · '),
        ])).join(' · ');
      }
      if (!existing.baseName && row.baseName) existing.baseName = row.baseName;
      if (!existing.measureId && row.measureId) existing.measureId = row.measureId;
      if (!existing.measureName && row.measureName) existing.measureName = row.measureName;
      if (!existing.typeId && row.typeId) existing.typeId = row.typeId;
    } else {
      map.set(aggKey, {
        typeKey,
        typeName: typeKey,
        color,
        strapM,
        napaM,
        baseName: row.baseName,
        blocked,
        ...(reason ? { blockedReason: reason } : {}),
        needsYield,
        measureId: row.measureId,
        measureName: row.measureName,
        typeId: row.typeId,
      });
    }
  }
  const types = Array.from(map.values())
    .sort((a, b) => {
      const byType = a.typeName.localeCompare(b.typeName, 'pt-BR');
      if (byType !== 0) return byType;
      const byColor = a.color.localeCompare(b.color, 'pt-BR');
      if (byColor !== 0) return byColor;
      return Number(a.blocked) - Number(b.blocked);
    });
  return {
    types,
    totalStrapM: types.reduce((s, t) => s + t.strapM, 0),
    totalNapaM: types.reduce((s, t) => s + t.napaM, 0),
  };
}
