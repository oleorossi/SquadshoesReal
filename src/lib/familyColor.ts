import { supabase } from '@/integrations/supabase/client';
import type { QuickGroupVariantInput, QuickGroupVariantResult } from '@/lib/quickGroupVariant';

/** Campos técnicos que a cor herda da família (products.spec_overrides). */
export const FAMILY_SPEC_FIELDS = [
  { key: 'unidade', label: 'Unidade' },
  { key: 'conversao', label: 'Conversão' },
  { key: 'largura', label: 'Largura' },
  { key: 'comprimento', label: 'Comprimento' },
  { key: 'espessura', label: 'Espessura' },
  { key: 'ncm', label: 'NCM' },
  { key: 'fornecedor', label: 'Fornecedor preferencial' },
  { key: 'preco', label: 'Preço padrão' },
  { key: 'multiplo', label: 'Múltiplo de compra' },
  { key: 'pedido_minimo', label: 'Pedido mínimo' },
  { key: 'prazo', label: 'Prazo de entrega' },
] as const;

export type FamilySpecField = typeof FAMILY_SPEC_FIELDS[number]['key'];

export interface FamilyColorSuggestion {
  prefix: string;
  color_code: string;
  sku: string;
}

export interface FamilyColorExtras {
  sku?: string | null;
  colorCode?: string | null;
  supplierColorCode?: string | null;
  colorHex?: string | null;
}

/** Prefixo padrão: nome da família sem espaços, acentos e símbolos (máx. 16). */
export function defaultSkuPrefix(name: string): string {
  return (name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '')
    .slice(0, 16);
}

export function buildFamilySku(prefix: string, colorCode: string): string {
  const p = (prefix || '').trim().toUpperCase();
  const c = (colorCode || '').trim().toUpperCase();
  if (!p) return c;
  if (!c) return p;
  return `${p}-${c}`;
}

export function normalizeSku(value: string): string {
  return (value || '').trim().toUpperCase().replace(/\s+/g, '-');
}

/** Aceita "abc", "#abc", "aabbcc" ou "#AABBCC"; devolve "#AABBCC" ou null. */
export function normalizeColorHex(value: string | null | undefined): string | null {
  const raw = (value || '').trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(raw)) {
    return `#${raw.split('').map(ch => ch + ch).join('').toUpperCase()}`;
  }
  if (/^[0-9a-f]{6}$/i.test(raw)) return `#${raw.toUpperCase()}`;
  return null;
}

export function isOverridden(overrides: string[] | null | undefined, field: FamilySpecField): boolean {
  return (overrides || []).includes(field);
}

export function toggleOverride(
  overrides: string[] | null | undefined,
  field: FamilySpecField,
  on: boolean,
): string[] {
  const set = new Set(overrides || []);
  if (on) set.add(field); else set.delete(field);
  return FAMILY_SPEC_FIELDS.map(f => f.key).filter(key => set.has(key));
}

export async function suggestFamilyColorCode(groupId: string): Promise<FamilyColorSuggestion> {
  // RPC nova: os tipos do Supabase são regenerados depois da migration.
  const { data, error } = await supabase.rpc('suggest_family_color_code' as never, {
    p_group_id: groupId,
  } as never);
  if (error) throw new Error(error.message);
  return data as unknown as FamilyColorSuggestion;
}

export async function isSkuAvailable(sku: string): Promise<boolean> {
  const normalized = normalizeSku(sku);
  if (!normalized) return false;
  const { data, error } = await supabase.rpc('sku_is_available' as never, {
    p_sku: normalized,
  } as never);
  if (error) throw new Error(error.message);
  return data === true;
}

function friendlyError(message: string): Error {
  if (message.includes('SKU_ALREADY_EXISTS')) return new Error('Este SKU já existe. Escolha outro código.');
  if (message.includes('COLOR_CODE_ALREADY_EXISTS')) return new Error('Este código de cor já existe na família.');
  if (message.includes('COLOR_ALREADY_EXISTS')) return new Error('Esta cor já possui um item neste grupo.');
  if (message.includes('UNIT_PRICE_MISMATCH')) {
    return new Error('O valor unitário precisa ser exatamente igual ao padrão da família.');
  }
  return new Error(message || 'Não foi possível criar a cor.');
}

/** Cria a cor pela RPC canônica e grava SKU/código/código do fornecedor/amostra. */
export async function createFamilyColor(
  input: QuickGroupVariantInput,
  extras: FamilyColorExtras,
): Promise<QuickGroupVariantResult> {
  const requestId = input.requestId || globalThis.crypto?.randomUUID?.();
  if (!requestId) throw new Error('O navegador não oferece UUID seguro para esta operação.');
  const { data, error } = await supabase.rpc('create_family_color' as never, {
    p_group_id: input.groupId,
    p_template_product_id: input.templateProductId,
    p_color: input.color,
    p_quantity: input.quantity,
    p_unit_price: input.unitPrice,
    p_request_id: requestId,
    p_sku: extras.sku ? normalizeSku(extras.sku) : null,
    p_color_code: extras.colorCode?.trim() || null,
    p_supplier_color_code: extras.supplierColorCode?.trim() || null,
    p_color_hex: normalizeColorHex(extras.colorHex),
  } as never);
  if (error) throw friendlyError(error.message || '');
  const result = data as unknown as QuickGroupVariantResult;
  if (!result?.success || !result.product_id) {
    throw new Error('A cor não foi criada. Nenhuma alteração foi mantida.');
  }
  return result;
}
