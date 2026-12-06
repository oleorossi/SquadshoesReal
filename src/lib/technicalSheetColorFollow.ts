/**
 * Ficha técnica — leitura simples de "o que acompanha a cor principal" e
 * proteção contra componentes repetidos.
 *
 * Só leitura/derivação: não muda payload, colunas nem regras de débito.
 * Caso real (dez/2026): NL03 e NL04 ficaram com "Elástico 6MM" 3x em
 * `direct_components` por seleção errada — cada linha debitava de novo.
 */
import type { DirectComponentLine } from '@/lib/directComponentGroup';
import { strapIdentityBasis } from '@/lib/strapIdentity';
import { strapMaterialMode } from '@/lib/strapMaterialPolicy';
import { strapColorMode, type TechnicalStrapLineLike } from '@/lib/technicalStrapLines';

export interface DirectComponentDuplicate {
  productId: string;
  label: string;
  /** Índices das linhas com o mesmo SKU, na ordem da ficha (o 1º é mantido). */
  indexes: number[];
}

const norm = (v: unknown) => String(v ?? '').trim();

/** Linhas de componente com o mesmo SKU (product_id). Linhas sem SKU não contam. */
export function findDuplicateDirectComponents(
  lines: readonly DirectComponentLine[] | null | undefined,
): DirectComponentDuplicate[] {
  const byId = new Map<string, DirectComponentDuplicate>();
  (lines || []).forEach((line, idx) => {
    const pid = norm(line?.product_id).toLowerCase();
    if (!pid) return;
    const hit = byId.get(pid);
    if (hit) hit.indexes.push(idx);
    else byId.set(pid, { productId: pid, label: norm(line?.product_name) || norm(line?.group_name) || 'Componente', indexes: [idx] });
  });
  return [...byId.values()].filter((d) => d.indexes.length > 1);
}

/**
 * Remove as linhas repetidas mantendo a PRIMEIRA (com a quantidade dela).
 * Não soma quantidades: no caso real a repetição era engano, não consumo.
 * Sem repetidos devolve a mesma referência.
 */
export function removeDuplicateDirectComponents<T extends DirectComponentLine>(lines: T[]): T[] {
  const dups = findDuplicateDirectComponents(lines);
  if (dups.length === 0) return lines;
  const drop = new Set(dups.flatMap((d) => d.indexes.slice(1)));
  return lines.filter((_, idx) => !drop.has(idx));
}

/** SKUs já usados nas OUTRAS linhas (para marcar "já na ficha" no seletor). */
export function usedDirectComponentIds(
  lines: readonly DirectComponentLine[] | null | undefined,
  exceptIndex: number,
): string[] {
  return (lines || [])
    .map((line, idx) => (idx === exceptIndex ? '' : norm(line?.product_id).toLowerCase()))
    .filter(Boolean);
}

const STRAP_LIKE = /EL[ÁA]STIC|\bTIRA\b|STRASS|MEIA\s*CANA|CADAR[ÇC]O/i;

/** Componente com cara de tira/elástico — esses costumam precisar seguir a cor (Range Aviamento). */
export function directComponentLooksLikeStrap(line: DirectComponentLine | null | undefined): boolean {
  return STRAP_LIKE.test(`${norm(line?.product_name)} ${norm(line?.group_name)}`);
}

export type ColorFollowKind = 'follows_main' | 'chosen_on_order' | 'fixed';

export interface ColorFollowRow {
  key: string;
  section: 'Tira' | 'Componente';
  label: string;
  /** Grupo/material mostrado como subtítulo. */
  detail: string;
  color: ColorFollowKind;
  /** Texto curto do material da tira (segue a referência, fixo, no pedido, pronta). */
  material: string | null;
  /** Componente repetido ou com cara de tira — merece atenção. */
  warning: string | null;
}

export function buildColorFollowRows({
  strapLines,
  hasStraps,
  directComponents,
  groupNameById,
}: {
  strapLines: readonly (TechnicalStrapLineLike & { label?: string | null; group_name?: string | null })[] | null | undefined;
  hasStraps: boolean;
  directComponents: readonly DirectComponentLine[] | null | undefined;
  groupNameById?: ReadonlyMap<string, string>;
}): ColorFollowRow[] {
  const rows: ColorFollowRow[] = [];
  if (hasStraps) {
    (strapLines || []).forEach((line, idx) => {
      const finished = strapIdentityBasis(line) === 'finished_product_group';
      const mode = strapMaterialMode(line);
      const fixedName = line.material_group_id ? groupNameById?.get(line.material_group_id) : null;
      const material = finished
        ? 'Tira pronta (grupo próprio)'
        : mode === 'fixed_group'
          ? `Material fixo${fixedName ? `: ${fixedName}` : ''}`
          : mode === 'select_on_order'
            ? 'Material escolhido no pedido'
            : 'Material da referência';
      rows.push({
        key: `tira-${idx}`,
        section: 'Tira',
        label: norm(line.label) || `Tira ${idx + 1}`,
        detail: norm(line.group_name),
        color: strapColorMode(line) === 'follow_main' ? 'follows_main' : 'chosen_on_order',
        material,
        warning: null,
      });
    });
  }
  const dupIdx = new Set(findDuplicateDirectComponents(directComponents).flatMap((d) => d.indexes.slice(1)));
  (directComponents || []).forEach((line, idx) => {
    if (!norm(line?.product_id) && !norm(line?.product_name)) return;
    rows.push({
      key: `comp-${idx}`,
      section: 'Componente',
      label: norm(line.product_name) || `Componente ${idx + 1}`,
      detail: norm(line.group_name),
      color: 'fixed',
      material: null,
      warning: dupIdx.has(idx)
        ? 'Repetido — debita de novo'
        : directComponentLooksLikeStrap(line)
          ? 'Parece tira/elástico (cor fixa): mova para Tiras para escolher a cor no pedido'
          : null,
    });
  });
  return rows;
}

/**
 * Consumo de um componente avulso (qtd por PAR) convertido para o consumo por
 * PÉ em cm que a linha de tira usa (`consumption_per_size`; o sistema multiplica
 * por 2). Só converte unidades de comprimento (m/cm); outra unidade → {} e o
 * usuário preenche na tira.
 */
export function componentToStrapConsumptionPerSize(
  line: Pick<DirectComponentLine, 'quantity' | 'unit'> | null | undefined,
  sizes: readonly number[],
): Record<string, number> {
  const qty = Number(line?.quantity ?? 0);
  const unit = norm(line?.unit).toLowerCase();
  if (!(qty > 0) || (unit !== 'm' && unit !== 'cm')) return {};
  const cmPerPair = unit === 'm' ? qty * 100 : qty;
  const perFoot = Math.round((cmPerPair / 2) * 100) / 100;
  return Object.fromEntries(sizes.map((s) => [String(s), perFoot]));
}
