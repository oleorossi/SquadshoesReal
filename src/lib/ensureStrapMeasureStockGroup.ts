/**
 * Garante grupo de estoque para medida do Hub (grill 19/10/2026).
 * Nome canônico: `TIPO NMM` (ex.: TIRA CHATA 20MM). Se já existir (case-insensitive),
 * só religa o mapa medida → grupo.
 */
import { MATERIAL_BASE_SECTOR } from '@/lib/categoryFromGroup';
import { supabase } from '@/integrations/supabase/client';
import { STRAP_PARENT_GROUP_NAME, strapStockGroupName } from '@/lib/strapMeasureWizard';

export { strapStockGroupName } from '@/lib/strapMeasureWizard';

interface UntypedQueryResult {
  data: unknown;
  error: unknown;
}

interface GroupFilter {
  limit: (n: number) => PromiseLike<UntypedQueryResult>;
  maybeSingle: () => PromiseLike<UntypedQueryResult>;
}

interface UntypedSupabaseClient {
  from: (table: string) => {
    select: (columns: string) => {
      ilike: (column: string, pattern: string) => GroupFilter;
      eq: (column: string, value: string) => GroupFilter;
    };
    insert: (values: Record<string, unknown>) => {
      select: (columns: string) => {
        single: () => PromiseLike<UntypedQueryResult>;
      };
    };
    update: (values: Record<string, unknown>) => {
      eq: (column: string, value: string) => PromiseLike<UntypedQueryResult>;
    };
    upsert: (
      values: Record<string, unknown>,
      options?: { onConflict?: string },
    ) => PromiseLike<UntypedQueryResult>;
  };
}

const db = supabase as unknown as UntypedSupabaseClient;

export interface EnsureStrapMeasureStockGroupResult {
  strapGroupId: string;
  groupName: string;
  created: boolean;
}

interface StockGroupRow {
  id: string;
  name: string;
  parent_group_id?: string | null;
  dimensions_width?: number | null;
  sector?: string | null;
  consumption_unit?: string | null;
  shared_specs?: boolean | null;
  is_color_agnostic?: boolean | null;
}

async function findGroupByName(name: string): Promise<StockGroupRow | null> {
  const { data, error } = await db.from('product_groups')
    .select('id, name, parent_group_id, dimensions_width')
    .ilike('name', name)
    .limit(5);
  if (error) throw error;
  const rows = Array.isArray(data) ? data as StockGroupRow[] : [];
  const exact = rows.find((row) => row.name.trim().toUpperCase() === name.toUpperCase());
  return exact || rows[0] || null;
}

async function requireTirasParent(): Promise<StockGroupRow> {
  const parent = await findGroupByName(STRAP_PARENT_GROUP_NAME);
  if (!parent?.id || parent.name.trim().toUpperCase() !== STRAP_PARENT_GROUP_NAME) {
    throw new Error('Grupo pai TIRAS não encontrado. Crie a família TIRAS no estoque antes de cadastrar a medida.');
  }
  return parent;
}

async function siblingDefaults(parentId: string): Promise<Partial<StockGroupRow>> {
  const { data, error } = await db.from('product_groups')
    .select('sector, consumption_unit, shared_specs, is_color_agnostic')
    .eq('parent_group_id', parentId)
    .limit(1);
  if (error) throw error;
  const row = Array.isArray(data) ? (data[0] as StockGroupRow | undefined) : null;
  return row || {};
}

/**
 * Cria ou reutiliza o grupo e grava `strap_hub_measure_group_map`.
 * Flags: Material Base, is_artisanal_strap, strap_uses_napa, origem prestador.
 */
export async function ensureStrapMeasureStockGroup(input: {
  measureId: string;
  typeName: string;
  finishedWidthMm: number;
  cutBandWidthMm?: number | null;
  /** Quando informado, grava a origem. Sem isso, grupo novo nasce prestador e grupo existente não muda a origem. */
  strapOrigin?: 'fabrica' | 'prestador' | null;
  contractorId?: string | null;
}): Promise<EnsureStrapMeasureStockGroupResult> {
  const groupName = strapStockGroupName(input.typeName, input.finishedWidthMm);
  const parent = await requireTirasParent();
  const sibling = await siblingDefaults(parent.id);
  const existing = await findGroupByName(groupName);

  let strapGroupId: string;
  let created = false;

  if (existing?.id) {
    strapGroupId = existing.id;
    const patch: Record<string, unknown> = {
      is_artisanal_strap: true,
      strap_uses_napa: true,
      updated_at: new Date().toISOString(),
    };
    if (!existing.parent_group_id) patch.parent_group_id = parent.id;
    if (!(Number(existing.dimensions_width) > 0)) {
      patch.dimensions_width = input.finishedWidthMm;
      patch.dimensions_unit = 'mm';
    }
    if (input.cutBandWidthMm != null && input.cutBandWidthMm > 0) {
      patch.strap_cut_band_width_mm = input.cutBandWidthMm;
    }
    if (input.strapOrigin) {
      patch.strap_origin = input.strapOrigin;
      patch.strap_default_contractor_id = input.strapOrigin === 'prestador'
        ? (input.contractorId || null)
        : null;
    }
    const { error: updateError } = await db.from('product_groups').update(patch).eq('id', strapGroupId);
    if (updateError) throw updateError;
  } else {
    const origin = input.strapOrigin || 'prestador';
    const insertPayload: Record<string, unknown> = {
      name: groupName,
      description: `Grupo de tira criado pelo Hub · ${groupName}`,
      sector: sibling.sector || MATERIAL_BASE_SECTOR,
      is_artisanal_strap: true,
      strap_uses_napa: true,
      strap_origin: origin,
      strap_default_contractor_id: origin === 'prestador' ? (input.contractorId || null) : null,
      consumption_unit: sibling.consumption_unit || 'm',
      shared_specs: sibling.shared_specs !== false,
      is_color_agnostic: sibling.is_color_agnostic === true,
      is_family: false,
      auto_component_sheet: false,
      parent_group_id: parent.id,
      dimensions_width: input.finishedWidthMm,
      dimensions_unit: 'mm',
    };
    if (input.cutBandWidthMm != null && input.cutBandWidthMm > 0) {
      insertPayload.strap_cut_band_width_mm = input.cutBandWidthMm;
    }
    const { data, error } = await db.from('product_groups').insert(insertPayload).select('id, name').single();
    if (error) {
      // Corrida: outro save criou o mesmo nome — religa.
      if ((error as { code?: string }).code === '23505') {
        const raced = await findGroupByName(groupName);
        if (!raced?.id) throw error;
        strapGroupId = raced.id;
      } else {
        throw error;
      }
    } else {
      const row = data as { id: string; name: string } | null;
      if (!row?.id) throw new Error('Grupo criado sem identificador.');
      strapGroupId = row.id;
      created = true;
    }
  }

  const { error: mapError } = await db.from('strap_hub_measure_group_map').upsert(
    { measure_id: input.measureId, strap_group_id: strapGroupId, updated_at: new Date().toISOString() },
    { onConflict: 'measure_id' },
  );
  if (mapError) throw mapError;

  return { strapGroupId, groupName, created };
}
