import { useQuery, useMutation, useQueryClient, UseQueryResult, QueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { Json, Tables, TablesInsert, TablesUpdate } from '@/integrations/supabase/types';
import { toast } from 'sonner';
import {
  ensureTechnicalStrapLineIds,
  type TechnicalStrapLineLike,
} from '@/lib/technicalStrapLines';
import { replaceTechnicalSheetCacheRow } from '@/lib/technicalSheetPatch';
import { invalidateProductionCaches } from '@/hooks/useProductionTransitions';
import {
  autoResyncUnstartedOpsForSheet,
  toastAutoResyncSummary,
} from '@/lib/resyncOPs';
import {
  technicalSheetsKeys,
  invalidateProducts,
  invalidateTechnicalSheets,
  invalidateSaleOrders,
} from '@/lib/queryKeys';
import { isPublishBlockedByDraftMaterials } from '@/lib/technicalSheetCatalogScope';

/**
 * Alterar uma ficha invalida o plano/snapshot por trigger do banco. Em seguida
 * o cliente propaga o consumo automaticamente para OPs de PVs Aprovado / Em
 * Produção sem fato físico (auto_resync_unstarted_ops_for_sheet). OPs já
 * iniciadas (PZ105) recebem só reserva aditiva do delta — resync destrutivo
 * continua manual/admin.
 */
function invalidateSheetAudit(qc: QueryClient) {
  // A auditoria industrial alimenta os badges do catálogo e a régua da
  // própria referência. Sem invalidar essas chaves, a pendência continuava
  // visível por até um minuto depois de o usuário corrigi-la na ficha.
  qc.invalidateQueries({ queryKey: ['sheets_audit'] });
  qc.invalidateQueries({ queryKey: ['sheets_audit_summary'] });
  qc.invalidateQueries({ queryKey: ['technical_sheet_audit'] });
}

function invalidateSheetImpact(qc: QueryClient) {
  invalidateSaleOrders(qc);
  qc.invalidateQueries({ queryKey: ['pv_outdated_status'] });
  qc.invalidateQueries({ queryKey: ['sale-order-command-preflight'] });
  qc.invalidateQueries({ queryKey: ['system-diag', 'pv-system'] });
  qc.invalidateQueries({ queryKey: ['pv-consumption'] });
  invalidateSheetAudit(qc);
}

/**
 * Save da ficha já persistiu — realinha tiras dos itens de PV Aprovado/Em
 * Produção sem fato físico e propaga consumo/reservas das OPs (delta em
 * OP iniciada). Falha aqui NÃO desfaz o UPDATE.
 */
async function propagateSheetConsumption(
  qc: QueryClient,
  sheetId: string,
  opts?: { emptyMessage?: string; saveLabel?: string },
) {
  invalidateSheetImpact(qc);
  try {
    const summary = await autoResyncUnstartedOpsForSheet(sheetId);
    invalidateSheetImpact(qc);
    toastAutoResyncSummary(summary, { emptyMessage: opts?.emptyMessage });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'falha ao propagar consumo';
    const label = opts?.saveLabel || 'Ficha salva';
    toast.warning(
      `${label}, mas o consumo das OPs não foi atualizado automaticamente: ${message}`,
      { duration: 10000 },
    );
  }
}

export type OverheadHistoryEntry = {
  id: string;
  sheet_id: string;
  changed_by: string;
  old_value: number | null;
  new_value: number | null;
  created_at: string;
  profiles?: {
    full_name: string;
  };
};
export function useOverheadHistory(sheetId: string | null): UseQueryResult<OverheadHistoryEntry[], Error> {
  return useQuery({
    queryKey: ['overhead_history', sheetId],
    enabled: !!sheetId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('technical_sheet_overhead_history')
        .select('*')
        .eq('sheet_id', sheetId!)
        .order('created_at', { ascending: false });
      
      if (error) throw error;
      return data as unknown as OverheadHistoryEntry[];
    },
  });
}

export type SheetFormData = {
  name: string;
  brand?: string;
  model?: string;
  description: string;
  shoe_category: string;
  sizes: string;
  status: string;
  code: string;
  // (Removido em 2026-05: campo `gender` era dead — coluna existia no DB
  // mas sem uso em business logic. Migration drop_gender_column elimina.)
  // Commercial fields (unified from references)
  collection: string;
  sale_price: number;
  has_straps: boolean;
  strap_colors: any[];
  // (Removidos em 2026-05 — dead fields auditados, sem uso em business logic:
  //   colors, cost_price, suggested_price, image_url, barcode (do sheet — barcode
  //   vive em material_variants), assembly_steps, cor_palmilha_id, cor_tiras_id.
  //   Migration drop_dead_technical_sheets_fields elimina do banco.)
  // Color lookup fields ainda usados (cor_predominante_id e cor_solado_id
  // são lidos por ReadyStockPanel + getClientLogo).
  cor_predominante_id: string | null;
  cor_solado_id: string | null;
  box_type_id: string | null;
  status_ficha: string;
  // Technical fields
  upper_material: string;
  /** Grupo-folha canônico do Cabedal Material 1. O nome continua salvo em
   *  upper_material por compatibilidade com os motores legados, mas o UUID
   *  evita perder o vínculo quando o grupo é renomeado. */
  upper_material_group_id?: string | null;
  dublagem_glue_id?: string | null;
  /** Pin do SKU exato do Cabedal Material 1 (2026-06-28). Precedência no débito:
   *  variante > este pin > grupo+cor. null = resolve pela cor do PV. */
  upper_material_product_id?: string | null;
  upper_thickness: string;
  /** Corte a fio (2026-06-12): true = cabedal sem costura (borda crua do
   *  corte) — NÃO gera ficha de operador 'Costura Cabedal'; false = cabedal
   *  vai para costura. Só camada de impressão — não afeta fluxo/ondas. */
  upper_corte_a_fio: boolean;
  /** Peças de cabedal por par na Costura Cabedal (default 2). SP201 = 4 etc.
   *  Só imprime na ficha de operador — não multiplica consumo/débito. */
  upper_sewing_pieces_per_pair: number;
  /** Palmilha furada (2026-10-10): true = a palmilha da referência sai FURADA.
   *  Destaque nas fichas de operador de Silk e Palmilha. Só impressão. */
  insole_perforated: boolean;
  lining_material: string;
  /** Pin do SKU exato da Forração Material 1 (2026-06-28). Mesma precedência. */
  lining_material_product_id?: string | null;
  /** Grupo de material da forração de salto (fachete) — usado quando o solado
   *  é fachetado. Consumo por numeração vem do cadastro do solado. Segue o
   *  mesmo padrão de lining_material (nome do grupo, coluna text no DB). */
  fachete_material: string;
  insole_material: string;
  sole_type: string;
  sole_group_id: string | null;
  primary_sole_id?: string | null;
  sole_material: string;
  sole_color: string;
  insole_color: string;
  insole_plate_product: string;
  sole_process: string;
  heel_height: string;
  fit_type: string;
  version_number: string;
  images: any[];
  color_images: any[];
  safety_margin_pct: number;
  components_accessories: any[];
  upper_consumption: number;
  lining_consumption: number;
  lining_accessories: any[];
  insole_consumption: number;
  sole_consumption: number;
  direct_components: any[];
  /** Opt-in: quando true, os componentes vêm de technical_sheet_component_colors
   *  (por cor predominante) em vez de direct_components. Poucos modelos usam. */
  component_colors_enabled: boolean;
  default_silk_url: string;
  lining_consumption_per_size: Record<string, number>;
  insole_consumption_per_size: Record<string, number>;
  // Forração da palmilha (napa do forro que cobre a placa) — área própria por número, vinda do solado
  insole_lining_consumption: number;
  insole_lining_consumption_per_size: Record<string, number>;
  upper_consumption_per_size: Record<string, number>;
  // Construction & routing complexity
  construction_type: 'corte_fio' | 'corte_costura' | 'tiras' | 'misto';
  requires_cutting: boolean;
  requires_cutting_cabedal: boolean;
  requires_sewing: boolean;
  has_colored_lining: boolean;
  colored_lining_mode: 'standard' | 'follows_variant' | 'manual_mapping';
  insole_color_mode: 'single' | 'follows_lining' | 'restricted_palette' | 'free';
  max_insole_colors: number;
   sole_drives_consumption: boolean;
   /** Quais componentes seguem o MATERIAL PRINCIPAL da variante do item do PV
    *  (mig 20261027120000). Desligado = o componente usa sempre o material
    *  cadastrado na ficha — é o que protege material de identidade (ex.: a PALHA
    *  do cabedal do DS21/DS19).
    *  Não existe equivalente pra PALMILHA de propósito: aquele slot aponta a
    *  PLACA (EVA) e o material principal é sempre napa, então a cascata seria
    *  erro de categoria — a flag foi removida na mig 20261027120800. Variante que
    *  usa outra placa continua usando `insole_material_group_id`. */
   variant_drives_upper: boolean;
   variant_drives_lining: boolean;
   variant_drives_fachete: boolean;
   custom_overhead?: number | null;
   /** Whether insole (palmilha) has a lining (forração). true = follows cabedal color; false = use palmilha color mapping. */
   insole_has_lining: boolean;
   /** Palmilha comes ready-made in the correct color — no cutting or lining needed. */
   insole_ready_made: boolean;
   /** Daily production capacity at the Mesa sector (pairs/day). Required for tiras model. */
   mesa_daily_capacity: number;
   /** Peso do par do produto acabado em kg. Usado em NF-e, romaneio, MDF-e e rota. */
   weight_per_pair_kg: number | null;
   /** Peso da caixinha individual de 1 par em kg. Soma ao peso bruto. */
   box_weight_kg: number | null;
   /** NCM (Nomenclatura Comum do Mercosul) — 8 dígitos, obrigatório pra NF-e.
    *  Adicionado ao type em 20/05/2026 — antes faltava aqui, então o
    *  hidratador do form não copiava sheet.ncm → form.ncm (campo aparecia
    *  vazio ao reabrir a ficha mesmo com NCM gravado no DB). */
   ncm?: string | null;
   /** Mapeamento de facas de Corte Cabedal por ref (22/05/2026). Cada bucket
    *  agrega numerações (ex: P=[34,35,36], M=[37,38], G=[39,40]). Usado APENAS
    *  no setor Corte Cabedal pra somar quantidades por faca em vez de mostrar
    *  número-a-número. NULL = sem cadastro, ficha mostra sizes individuais.
    *  `code` (2026-06-12) = código físico da faca — opcional e retrocompatível
    *  (JSONB livre, ranges antigos sem o campo seguem válidos; sem migration). */
   knife_size_ranges?: Array<{ label: string; sizes: string[]; code?: string }> | null;
   /** Navalhas do Corte de Tiras (balancim), separadas do Cabedal. NULL = por número. */
   corte_tiras_knife_ranges?: Array<{ label: string; sizes: string[]; code?: string }> | null;
   /** Faixas P/M/G PRÓPRIAS do setor de Aviamento (segmento independente das
    *  facas de Corte Cabedal). Agrega numerações por faixa na ficha de operador
    *  de Aviamento. NULL = herda padrão global aviamento_pmg_default; [] = sem
    *  faixa (numeração individual); [{label,sizes[]}] = faixas próprias da ref. */
  aviamento_size_ranges?: Array<{ label: string; sizes: string[] }> | null;
  /** Setor de consumo de cada componente técnico da ficha. */
  component_consumption_sectors?: Record<string, string>;
  /** A referência passa pela máquina de cortar tiras. O dono marca; default false. */
  requires_corte_tiras?: boolean;
  /** Partes/tiras desta ficha no Corte de Tiras. */
  corte_tiras_parts?: unknown;
};

export const emptySheetForm: SheetFormData = {
  name: '', brand: '', model: '', description: '', shoe_category: '', sizes: '33-41', status: 'Ativo',
  code: '',
  collection: '', sale_price: 0, has_straps: false, strap_colors: [],
  cor_predominante_id: null, cor_solado_id: null, box_type_id: null,
  status_ficha: 'rascunho',
  upper_material: '', upper_material_group_id: null, upper_material_product_id: null, upper_thickness: '',
  dublagem_glue_id: null,
  upper_corte_a_fio: false,
  upper_sewing_pieces_per_pair: 2,
  insole_perforated: false,
  lining_material: '', lining_material_product_id: null,
  fachete_material: '',
  insole_material: '',
  sole_type: '', sole_material: '', sole_color: '', sole_process: '', sole_group_id: null, primary_sole_id: null, insole_color: '', insole_plate_product: '',
  heel_height: '',
  fit_type: 'normal',
  version_number: 'v1',
  images: [], color_images: [], safety_margin_pct: 5, components_accessories: [], component_colors_enabled: false,
  upper_consumption: 0, lining_consumption: 0, lining_accessories: [], insole_consumption: 0, sole_consumption: 0,
  direct_components: [],
  default_silk_url: '',
  lining_consumption_per_size: {},
  insole_consumption_per_size: {},
  insole_lining_consumption: 0,
  insole_lining_consumption_per_size: {},
  upper_consumption_per_size: {},
  construction_type: 'corte_costura',
  requires_cutting: true,
  requires_cutting_cabedal: true,
  requires_sewing: true,
  has_colored_lining: false,
  colored_lining_mode: 'standard',
  insole_color_mode: 'free',
  max_insole_colors: 3,
   sole_drives_consumption: true,
   variant_drives_upper: false,
   variant_drives_lining: false,
   variant_drives_fachete: false,
   custom_overhead: null,
   insole_has_lining: true,
   insole_ready_made: false,
   mesa_daily_capacity: 0,
   weight_per_pair_kg: null,
   box_weight_kg: null,
   ncm: null,
   knife_size_ranges: null,
   corte_tiras_knife_ranges: null,
  aviamento_size_ranges: null,
  component_consumption_sectors: {
    fibra: 'Corte Fibra',
    forracao_palmilha: 'Corte Forração',
    cabedal: 'Corte Cabedal',
    solado: 'Solagem',
  },
};

export type SheetMaterialFormData = {
  /** Null = linha-rascunho (só em rascunho/em_revisao) ou ajuste. */
  product_id: string | null;
  group_id?: string | null;
  quantity_per_unit: number;
  consumption_per_size?: Record<string, number>;
  color: string;
  width: string;
  weight: string;
  supplier: string;
  notes: string;
  sizes: string;
  /** Setor físico que recebe e consome este item. NULL = ainda não definido (kit/rascunho). */
  consumption_sector: string | null;
  part_name?: string | null;
  draft_name?: string | null;
  line_kind?: 'material' | 'ajuste';
  cost_mode?: 'fixed_per_pair' | 'consumo_x_preco';
  cost_per_pair?: number | null;
  estimated_unit_price?: number | null;
  is_active?: boolean;
  include_in_consumption?: boolean;
  from_kit_item_id?: string | null;
};

export function useTechnicalSheets() {
  return useQuery({
    queryKey: technicalSheetsKeys.all,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('technical_sheets')
        .select('*')
        .order('updated_at', { ascending: false });
      if (error) throw error;
      return data;
    },
    staleTime: 5 * 60 * 1000,
    gcTime: 15 * 60 * 1000,
  });
}

/**
 * Colunas do catálogo `/fichas-tecnicas` (lista + filtros + autofill/BOM peer).
 * Não inclui JSONBs pesados que só o editor abre (strap_colors, production_sectors,
 * direct_components, size_multipliers, lead times, capacidades).
 *
 * ⚠ Ao ler coluna nova no catálogo/autofill/BOM copy, incluir AQUI — TS loose
 * não acusa ausência.
 */
export const TECHNICAL_SHEET_CATALOG_COLUMNS = [
  'id',
  'code',
  'name',
  'collection',
  'shoe_category',
  'status',
  'status_ficha',
  'retired_at',
  'colors',
  'description',
  'sale_price',
  'images',
  'sole_material',
  'upper_material',
  'lining_material',
  'insole_material',
  'upper_consumption',
  'lining_consumption',
  'insole_consumption',
  'components_accessories',
  'sole_consumption',
  'sole_process',
  'sole_group_id',
  'primary_sole_id',
  'updated_at',
].join(', ');

/**
 * Lista do hub de fichas — substitui `select('*')` na abertura do catálogo.
 * Detalhe da ficha aberta: `useTechnicalSheetDetail(id)`.
 */
export function useTechnicalSheetsCatalog() {
  return useQuery({
    queryKey: technicalSheetsKeys.catalog,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('technical_sheets')
        // Cast: o client tipado só aceita `*` ou literais do schema; lista
        // explícita montada em runtime vira GenericStringError sem o `as`.
        .select(TECHNICAL_SHEET_CATALOG_COLUMNS as '*')
        .order('updated_at', { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
    staleTime: 5 * 60 * 1000,
    gcTime: 15 * 60 * 1000,
  });
}

/**
 * Row completa de uma ficha — editor. Não reusar o cache do catálogo como se
 * fosse `*`: campos ausentes viram undefined em TS loose e o save pode gravar
 * NULL por cima do valor real (mesmo padrão de `useProductDetail`).
 */
export function useTechnicalSheetDetail(id: string | null | undefined) {
  return useQuery({
    queryKey: technicalSheetsKeys.detail(id),
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('technical_sheets')
        .select('*')
        .eq('id', id!)
        .single();
      if (error) throw error;
      return data;
    },
    staleTime: 60 * 1000,
    gcTime: 5 * 60 * 1000,
  });
}

/** Colunas que a lista de PV realmente lê das fichas. Auditadas em SaleOrders.tsx
 *  (busca por sku, refById, segmento Adulto/Infantil, rótulo do item). */
export const TECHNICAL_SHEET_LITE_COLUMNS = 'id, code, name, shoe_category, retired_at';

/**
 * Versão enxuta de `useTechnicalSheets` para telas que só precisam identificar a
 * ficha (código, nome, segmento) — não a ficha inteira.
 *
 * Por que existe (auditoria PV 07/08/2026): o hook canônico faz `select('*')` e,
 * com 53 fichas, isso são ~227 kB de JSON para entregar ~6 kB de dados usados —
 * a MAIOR consulta da tela /sales, maior que a própria lista de PVs. O peso está
 * em colunas que a lista nunca abre (strap_colors 27 kB, production_sectors 7,4 kB,
 * direct_components 5,8 kB, size_multipliers 5 kB, images 3,6 kB).
 *
 * ⚠ NÃO estreite o `useTechnicalSheets` original: TechnicalSheets.tsx e o
 * SaleOrderForm leem muito mais colunas.
 *
 * ⚠ Ao passar a ler uma coluna nova no consumidor, ela TEM que entrar em
 * `TECHNICAL_SHEET_LITE_COLUMNS` — o TS é loose (`strict:false`), então uma coluna
 * ausente vira `undefined` silencioso em runtime, não erro de compilação. Mesma
 * armadilha já documentada em TECHNICAL_SHEET_CONSUMPTION_COLUMNS.
 *
 * A sub-key ['technical_sheets','lite'] é invalidada de graça por todo
 * `invalidateQueries({ queryKey: technicalSheetsKeys.all })` do projeto — o match do
 * React Query é por prefixo.
 */
export function useTechnicalSheetsLite() {
  return useQuery({
    queryKey: technicalSheetsKeys.lite,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('technical_sheets')
        .select(TECHNICAL_SHEET_LITE_COLUMNS)
        .order('updated_at', { ascending: false });
      if (error) throw error;
      return data;
    },
    staleTime: 5 * 60 * 1000,
    gcTime: 15 * 60 * 1000,
  });
}

/**
 * Colunas que o editor do PV lê do array `references` (SaleOrderForm +
 * SaleOrderItemForm + painel). Auditadas 07/09/2026 — NÃO incluir
 * upper/lining/sole (vão em `sheet_specs_for_colors` por item) nem
 * production_sectors / images pesadas além do que a UI mostra.
 *
 * ⚠ Ao passar a ler uma coluna nova via `references`/`selectedRef`, ela TEM
 * que entrar aqui. TS loose não acusa coluna ausente.
 */
export const TECHNICAL_SHEET_EDITOR_COLUMNS = [
  'id',
  'code',
  'name',
  'colors',
  'sizes',
  'shoe_category',
  'sale_price',
  'images',
  'image_url',
  'ncm',
  'status_ficha',
  'retired_at',
  'has_straps',
  'strap_colors',
  'updated_at',
].join(', ');

/**
 * Catálogo de fichas do editor do PV — ~subconjunto do `select('*')` canônico.
 * Com 53 fichas o `*` chegava a ~227 kB e BLOQUEAVA o hydrate do snapshot.
 */
export function useTechnicalSheetsEditor() {
  return useQuery({
    queryKey: technicalSheetsKeys.editor,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('technical_sheets')
        .select(TECHNICAL_SHEET_EDITOR_COLUMNS)
        .order('updated_at', { ascending: false });
      if (error) throw error;
      return data;
    },
    staleTime: 5 * 60 * 1000,
    gcTime: 15 * 60 * 1000,
  });
}

export function useSheetMaterials(sheetId: string | null) {
  return useQuery({
    queryKey: ['sheet_materials', sheetId],
    enabled: !!sheetId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('sheet_materials')
        .select('*, products(name, unit, sku, ncm, category, unit_price, quantity, group_id, color), product_groups(id, name)')
        .eq('sheet_id', sheetId!);
      if (error) throw error;
      return data;
    },
  });
}

import { sanitizeUuidFields } from '@/lib/utils';
import { applyBaseMaterialKitToSheet } from '@/hooks/useBaseMaterialKits';


/**
 * Nome de ficha JÁ EM USO por outra ficha, ou null. É a trave de identidade
 * pedida pelo dono em 20/08/2026: "não permitir cadastrar a mesma referência
 * que já tem no sistema".
 *
 * ⚠ A identidade da ficha é o `name`, NÃO o `code`. O campo de código é
 * rotulado "Código interno / SKU (opcional)" na própria tela e é reusado de
 * propósito entre fichas diferentes — medido em 20/08/2026: BT01/BT02 dividem
 * o code 'BT01', I100/I90/I91 dividem 'I90I', NL01/NL02 dividem 'NL02' e
 * CF 07/CF 09 dividem 'CONFORTO'. Travar por código quebraria esses 11
 * cadastros legítimos; travar por nome não quebra nenhum, porque `name` é
 * único na base inteira (o único par repetido era SP130, uma duplicata
 * acidental criada em 20/08 — foi ela que originou este pedido: a foto foi
 * parar na cópia e a ficha em uso ficou sem imagem).
 *
 * Nome vazio não é travado: quem decide se ficha sem nome pode existir é outro
 * lugar, e bloquear aqui impediria salvar as fichas legadas sem nome.
 * Ficha aposentada também não reserva o nome operacional: o histórico segue
 * ligado ao UUID antigo, enquanto uma ficha corrigida pode reutilizar o nome.
 */
type SheetNameRow = {
  id: string;
  name: string | null;
  code: string | null;
  retired_at: string | null;
};

type TechnicalSheetCacheRow = {
  id: string;
  name?: string | null;
  code?: string | null;
  shoe_category?: string | null;
  [key: string]: unknown;
};

export async function findSheetNameCollision(
  name: string,
  ignoreId?: string,
): Promise<SheetNameRow | null> {
  const alvo = (name || '').trim();
  if (!alvo) return null;
  const { data, error } = await supabase
    .from('technical_sheets')
    .select('id, name, code, retired_at')
    .is('retired_at', null)
    .ilike('name', alvo);
  // Erro de leitura NÃO bloqueia o cadastro: a trave é uma conveniência, e
  // derrubar o save por causa de um SELECT que falhou seria pior que o
  // duplicado que ela evita. A integridade de verdade fica no índice único
  // parcial (só fichas ativas) — mig 20270101043800.
  if (error) {
    console.warn('[findSheetNameCollision] checagem falhou, seguindo sem travar:', error);
    return null;
  }
  const rows = (data || []) as unknown as SheetNameRow[];
  return rows.find(sheet =>
    sheet.id !== ignoreId
    && !sheet.retired_at
    && (sheet.name || '').trim().toLowerCase() === alvo.toLowerCase()
  ) ?? null;
}

/** Traduz 23505 do índice de nome pra mensagem acionável (não o texto cru do Postgres). */

const STRAP_SAVE_ERRORS: Array<[RegExp, string]> = [
  [/Esta tira é comprada pronta e não usa material base/i,
    'Esta tira é comprada pronta (ex.: Strass) e não usa napa. Selecione o grupo de estoque acabado, como TIRA STRASS 6MM ou 15MM. A cor é escolhida no pedido.'],
  [/Grupo comprado pronto nao pertence ao catalogo ativo desta medida/i,
    'Esta tira pronta não precisa de material base. Selecione o grupo de estoque acabado. Se o Hub estiver incompleto, o grupo com SKU ativo já basta.'],
  [/Medida da tira sem producao interna cadastrada/i,
    'Esta medida ainda não tem receita de napa no Hub. Se for tira pronta (Strass ou elástico acabado), selecione o grupo de estoque — ela não é artesanal. Se for artesanal, cadastre o rendimento no Hub de Tiras.'],
  [/Linha STRASS por UUID explicito/i,
    'Strass é tira comprada pronta e não usa napa. Selecione o grupo de estoque acabado (TIRA STRASS 6MM ou 15MM).'],
  [/Tira comprada pronta exige color_mode select_on_order/i,
    'Tira comprada pronta exige que a cor seja escolhida no pedido. Selecione de novo o grupo de estoque da tira e salve.'],
];

export function formatTechnicalSheetStrapSaveError(message: string | null | undefined): string | null {
  const text = String(message || '');
  for (const [pattern, friendly] of STRAP_SAVE_ERRORS) {
    if (pattern.test(text)) return friendly;
  }
  return null;
}

export function formatSheetNameUniqueViolation(
  error: { code?: string; message?: string } | null | undefined,
  attemptedName?: string | null,
): string | null {
  if (!error) return null;
  const msg = error.message || '';
  const isNameUnique = error.code === '23505'
    && (msg.includes('technical_sheets_name_unique_idx') || /unique constraint.*technical_sheets.*name/i.test(msg));
  if (!isNameUnique && !msg.includes('technical_sheets_name_unique_idx')) return null;
  const nome = (attemptedName || '').trim();
  return nome
    ? `A referência "${nome}" já existe no sistema (ficha ativa). Escolha outro nome.`
    : 'Já existe uma ficha ativa com este nome. Escolha outro nome.';
}

type TechnicalSheetCloneCompletionState = {
  clone_completed_request_id?: string | null;
  clone_cleanup_request_id?: string | null;
};

type TechnicalSheetCloneMetadata = {
  retired_at?: string | null;
  retired_by?: string | null;
  retirement_reason?: string | null;
  retirement_request_id?: string | null;
  created_by?: string | null;
  clone_source_id?: string | null;
  clone_cleanup_request_id?: string | null;
  clone_cleanup_started_at?: string | null;
  clone_completed_request_id?: string | null;
  clone_completed_at?: string | null;
};

type TechnicalSheetCloneSource = Tables<'technical_sheets'> & TechnicalSheetCloneMetadata;
type TechnicalSheetCloneInsert = TablesInsert<'technical_sheets'> & TechnicalSheetCloneMetadata;

export function prepareTechnicalStrapLinesForClone(value: Json | null | undefined) {
  if (!Array.isArray(value)) return [];
  if (value.some(line => !line || typeof line !== 'object' || Array.isArray(line))) {
    throw new Error('A ficha de origem contém uma linha de tira inválida.');
  }

  // Fichas legadas podem ter IDs ordinais numéricos. Não descarte essas linhas:
  // ensureTechnicalStrapLineIds substitui a identidade antiga por UUIDs novos.
  return ensureTechnicalStrapLineIds(
    value as unknown as TechnicalStrapLineLike[],
    true,
  );
}

export function isTechnicalSheetCloneCompletionConfirmed(
  state: TechnicalSheetCloneCompletionState | null | undefined,
  requestId: string,
): boolean {
  return !!state
    && state.clone_completed_request_id === requestId
    && state.clone_cleanup_request_id == null;
}

export function useAddSheet() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (form: Partial<SheetFormData>) => {
      // Defesa: code duplicado entre fichas com NOMES DIFERENTES quebra o
      // dropdown do PV (dedup mantém só uma). Avisa o usuário, mas não bloqueia
      // (pode ser intencional em versionamento da mesma ref).
      const code = (form as any).code?.toString().trim();
      const name = (form as any).name?.toString().trim();

      // TRAVA (bloqueia): referência com o mesmo nome já existe.
      const nameCollision = await findSheetNameCollision(name);
      if (nameCollision) {
        throw new Error(
          `A referência "${nameCollision.name}" já existe no sistema`
          + `${nameCollision.code ? ` (código ${nameCollision.code})` : ''}.`
          + ' Abra a ficha existente em vez de criar outra, ou use um nome diferente.'
        );
      }

      if (code) {
        const { data: existing } = await supabase
          .from('technical_sheets')
          .select('id, name, code')
          .ilike('code', code);
        const dup = (existing || []).find(
          (s: any) => (s.name?.trim().toLowerCase() || '') !== (name?.toLowerCase() || '')
        );
        if (dup) {
          toast.warning(
            `⚠ Código "${code}" já é usado pela ficha "${dup.name}". Ambas vão aparecer no PV (fix 2026-05-12), mas considere usar códigos únicos.`,
            { duration: 8000 },
          );
        }
      }
      const { data, error } = await supabase
        .from('technical_sheets')
        .insert(sanitizeUuidFields(form as any) as any)
        .select()
        .single();
      if (error) {
        throw new Error(
          formatSheetNameUniqueViolation(error, name)
          || formatTechnicalSheetStrapSaveError(error.message)
          || error.message,
        );
      }

      // Kit de materiais base da categoria → linhas na Precificação (rascunho).
      let kitApplied = 0;
      let kitError: string | null = null;
      try {
        kitApplied = await applyBaseMaterialKitToSheet(data.id);
      } catch (kitErr) {
        kitError = kitErr instanceof Error ? kitErr.message : String(kitErr);
        console.warn('[useAddSheet] falha ao aplicar kit de materiais base:', kitErr);
      }

      return { sheet: data, kitApplied, kitError };
    },
    onSuccess: (result) => {
      invalidateTechnicalSheets(qc);
      invalidateSheetAudit(qc);
      qc.invalidateQueries({ queryKey: ['sheet_materials'] });
      toast.success('Ficha técnica criada!');
      if (result.kitApplied > 0) {
        toast.message(`${result.kitApplied} material(is) base aplicados na Precificação.`);
      } else if (result.kitError) {
        toast.error(`Ficha criada, mas o kit base não foi aplicado: ${result.kitError}`);
      }
    },
    onError: (err: Error) => toast.error(`Erro: ${err.message}`),
  });
}

export function useUpdateSheet() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data, silentError: _silentError }: { id: string; data: Partial<SheetFormData>; silentError?: boolean }) => {
      // Mesma trave do cadastro: renomear uma ficha PARA um nome já usado cria
      // a duplicata pela porta dos fundos. Só checa quando o nome vem no
      // payload — salvamento parcial de outros campos não paga o SELECT.
      if (Object.prototype.hasOwnProperty.call(data, 'name')) {
        const renameCollision = await findSheetNameCollision(data.name ?? '', id);
        if (renameCollision) {
          throw new Error(
            `A referência "${renameCollision.name}" já existe no sistema`
            + `${renameCollision.code ? ` (código ${renameCollision.code})` : ''}.`
            + ' Escolha outro nome.'
          );
        }
      }
      const payload = sanitizeUuidFields(data as any);
      // .select('*') retorna a linha final para atualizar só esse item no cache.
      // Se RLS bloquear silently (admin do client sem role admin no DB), data
      // fica []. Antes esse caso passava por "sucesso" e o user via toast verde
      // sem nada ter sido salvo.
      type UpdateResult = { data: TechnicalSheetCacheRow[] | null; error: { message: string; code?: string } | null };
      const sheetsTable = supabase as unknown as {
        from: (t: string) => { update: (b: Record<string, unknown>) => { eq: (c: string, v: string) => { select: (c: string) => PromiseLike<UpdateResult> } } };
      };
      const runUpdate = async (body: Record<string, unknown>) => sheetsTable
        .from('technical_sheets')
        .update(body)
        .eq('id', id)
        .select('*');
      let { data: updated, error } = await runUpdate(payload);
      if (error && /corte_tiras_knife_ranges/i.test(String(error.message)) && /does not exist|schema cache|column/i.test(String(error.message))) {
        if (payload.corte_tiras_knife_ranges != null) {
          throw new Error(
            'As navalhas do Corte de Tiras ainda não podem ser gravadas: a migração não foi aplicada. Elas entram depois da aprovação, junto com o merge.',
          );
        }
        const { corte_tiras_knife_ranges: _omit, ...rest } = payload as Record<string, unknown>;
        ({ data: updated, error } = await runUpdate(rest));
      }
      if (error) {
        console.error('[useUpdateSheet] erro Supabase:', { id, payload, error });
        throw new Error(
          formatSheetNameUniqueViolation(error, data.name)
          || formatTechnicalSheetStrapSaveError(error.message)
          || error.message,
        );
      }
      if (!updated || updated.length === 0) {
        console.error('[useUpdateSheet] 0 rows affected — possível RLS bloqueando:', { id, payload });
        throw new Error(
          'Atualização não persistiu. Verifique permissões (admin/gerente) ou se a ficha foi excluída em outra aba.'
        );
      }
      return updated[0];
    },
    onSuccess: (updatedSheet) => {
      // O UPDATE já devolve a linha final (incluindo updated_at e efeitos de
      // triggers). Substituí-la no cache evita baixar novamente todas as fichas
      // e seus JSONBs pesados após cada pequena correção.
      qc.setQueryData<TechnicalSheetCacheRow[]>(technicalSheetsKeys.all, (cached) => (
        replaceTechnicalSheetCacheRow(cached, updatedSheet)
      ));
      qc.setQueryData(technicalSheetsKeys.detail(updatedSheet.id), updatedSheet);
      // Catálogo / lite / editor têm chave própria — patchar campos de identidade
      // e os que o catálogo mostra, sem forçar refetch do `*`.
      qc.setQueryData<TechnicalSheetCacheRow[]>(technicalSheetsKeys.catalog, (cached) => (
        replaceTechnicalSheetCacheRow(cached, updatedSheet)
      ));
      qc.setQueryData<TechnicalSheetCacheRow[]>(technicalSheetsKeys.lite, (cached) => {
        if (!cached) return cached;
        return cached.map((row) => row.id === updatedSheet.id
          ? {
              ...row,
              name: updatedSheet.name,
              code: updatedSheet.code,
              shoe_category: updatedSheet.shoe_category,
              retired_at: updatedSheet.retired_at,
            }
          : row);
      });
      qc.setQueryData<TechnicalSheetCacheRow[]>(technicalSheetsKeys.editor, (cached) => (
        replaceTechnicalSheetCacheRow(cached, updatedSheet)
      ));
      qc.invalidateQueries({ queryKey: technicalSheetsKeys.cabedalParPeAudit });
      void propagateSheetConsumption(qc, updatedSheet.id, {
        emptyMessage: 'Ficha salva. Nenhum PV Aprovado/Em Produção pendente de atualização de consumo.',
        saveLabel: 'Ficha salva',
      });
    },
    onError: (err: Error, variables) => {
      console.error('[useUpdateSheet] mutationFn falhou:', err);
      if (variables?.silentError) return;
      if (isPublishBlockedByDraftMaterials(err.message)) {
        toast.error(`Falha ao publicar: ${err.message}`, { duration: 10000 });
        return;
      }
      toast.error(`Falha ao salvar: ${err.message}`, { duration: 8000 });
    },
  });
}

export interface TechnicalSheetDeleteLinks {
  orders: number;
  sale_order_items: number;
  technical_sheet_snapshots: number;
  technical_strap_line_identity_map: number;
  production_wave_items: number;
  product_references: number;
  ready_stock: number;
  ready_stock_movements: number;
  reference_materials: number;
  sop_plan_items: number;
  nfe_devolucao_item_claims: number;
}

export interface TechnicalSheetActiveOrderImpact {
  id: string;
  order_number: string;
  status: string;
  quantity: number;
  sale_order_id: string;
  parent_status?: string | null;
  has_terminal_parent?: boolean;
  has_non_reversible_facts: boolean;
}

export interface TechnicalSheetDeleteImpact {
  sheet_id: string;
  sheet_name: string;
  sheet_code: string | null;
  sheet_status: string;
  sheet_publication_status: string;
  updated_at: string;
  mode: 'retire';
  can_hard_delete: false;
  can_retire: boolean;
  active_orders: TechnicalSheetActiveOrderImpact[];
  active_order_count: number;
  blocking_active_order_count: number;
  terminal_parent_active_order_count: number;
  blocking_wave_count: number;
  blocking_strap_demand_count?: number;
  reversible_strap_demand_count?: number;
  blocking_service_order_count?: number;
  reversible_service_order_count?: number;
  active_pairs: number;
  active_sale_item_count: number;
  active_sale_item_pairs: number;
  historical_order_count: number;
  links: TechnicalSheetDeleteLinks;
}

export interface TechnicalSheetDeleteResult {
  ok: boolean;
  mode: 'retire';
  sheet_id: string;
  sheet_name: string;
  sheet_code: string | null;
  cancelled_active_orders: number;
  cancelled_order_ids?: string[];
  cancelled_order_numbers?: string[];
  excluded_sale_order_item_ids?: string[];
  excluded_sale_order_item_count: number;
  excluded_sale_order_item_pairs: number;
  cancelled_strap_demand_count?: number;
  cancelled_service_order_count?: number;
  removed_wave_source_count?: number;
  active_pairs_removed: number;
  historical_orders_preserved: number;
  total_orders_preserved: number;
  links_preserved: TechnicalSheetDeleteLinks;
  alert_id: string | null;
  retired_at?: string;
}

export function useTechnicalSheetDeleteImpact(sheetId: string | null) {
  return useQuery({
    queryKey: ['technical_sheet_delete_impact', sheetId],
    enabled: !!sheetId,
    queryFn: async () => {
      const { data, error } = await supabase.rpc(
        'get_technical_sheet_retirement_impact' as never,
        { p_sheet_id: sheetId } as never,
      );
      if (error) throw error;
      return data as TechnicalSheetDeleteImpact;
    },
    staleTime: 0,
    gcTime: 60 * 1000,
  });
}

export function useDeleteSheet() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      expectedUpdatedAt,
      clientRequestId,
      reason,
    }: {
      id: string;
      expectedUpdatedAt: string;
      clientRequestId: string;
      reason: string;
    }) => {
      const { data, error } = await supabase.rpc(
        'admin_retire_technical_sheet' as never,
        {
          p_sheet_id: id,
          p_expected_updated_at: expectedUpdatedAt,
          p_client_request_id: clientRequestId,
          p_reason: reason,
        } as never,
      );
      if (error) throw error;
      const result = data as TechnicalSheetDeleteResult;
      if (!result?.ok) throw new Error('O servidor não confirmou a exclusão da ficha.');
      return result;
    },
    onSuccess: (result) => {
      invalidateTechnicalSheets(qc);
      invalidateProductionCaches(qc);
      qc.invalidateQueries({ queryKey: ['production_waves'] });
      qc.invalidateQueries({ queryKey: ['production_alerts_active'] });
      invalidateProducts(qc);
      qc.invalidateQueries({ queryKey: ['stock_movements'] });
      qc.invalidateQueries({ queryKey: ['material_reservations'] });
      qc.invalidateQueries({ queryKey: ['production_consumptions'] });
      qc.invalidateQueries({ queryKey: ['sale_order_items'] });
      qc.invalidateQueries({ queryKey: ['sale_order_items_all'] });
      qc.invalidateQueries({ queryKey: ['mrp-needs'] });
      qc.invalidateQueries({ queryKey: ['mrp_suggestions'] });
      qc.invalidateQueries({ queryKey: ['materials_per_pv'] });
      qc.invalidateQueries({ queryKey: ['pv-consumption'] });
      qc.invalidateQueries({ queryKey: ['consumption-source'] });
      qc.invalidateQueries({ queryKey: ['purchase_projection_for_mrp'] });
      qc.invalidateQueries({ queryKey: ['purchase_projection_timeline'] });
      qc.invalidateQueries({ queryKey: ['purchase_projection_timeline_for_agenda'] });
      qc.invalidateQueries({ queryKey: ['sector-period-load'] });
      qc.invalidateQueries({ queryKey: ['capacity_overflow'] });
      qc.invalidateQueries({ queryKey: ['artisanal-strap-demands'] });
      qc.invalidateQueries({ queryKey: ['artisanal-strap-production'] });
      qc.invalidateQueries({ queryKey: ['artisanal-strap-external-operations'] });
      qc.invalidateQueries({ queryKey: ['strap-contractor-operations'] });
      qc.invalidateQueries({ queryKey: ['strap_stock_lines_preview'] });
      qc.invalidateQueries({ queryKey: ['service_orders'] });
      invalidateSheetImpact(qc);

      toast.success(`Ficha ${result.sheet_name} retirada da produção.`, {
        description: `${result.excluded_sale_order_item_count} item(ns) de PV e ${result.excluded_sale_order_item_pairs} pares retirados da produção; ${result.cancelled_active_orders} OP(s) cancelada(s) e ${result.historical_orders_preserved} histórica(s) preservada(s).`,
        duration: 10000,
      });
    },
    onError: (err: Error) => toast.error(`Erro: ${err.message}`, { duration: 8000 }),
  });
}

export function useAddSheetMaterial() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ sheetId, data }: { sheetId: string; data: SheetMaterialFormData }) => {
      const { error } = await supabase
        .from('sheet_materials')
        .insert({ sheet_id: sheetId, ...data });
      if (error) throw error;
    },
    onSuccess: (_data, variables) => {
      qc.invalidateQueries({ queryKey: ['sheet_materials', variables.sheetId] });
      toast.success('Material adicionado.');
      void propagateSheetConsumption(qc, variables.sheetId, {
        saveLabel: 'Material adicionado',
      });
    },
    onError: (err: Error) => toast.error(`Erro: ${err.message}`),
  });
}

export function useBulkAddSheetMaterials() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ sheetId, materials }: { sheetId: string; materials: SheetMaterialFormData[] }) => {
      const rows = materials.map(m => ({ sheet_id: sheetId, ...m }));
      const { error } = await supabase.from('sheet_materials').insert(rows);
      if (error) throw error;
    },
    onSuccess: (_data, variables) => {
      qc.invalidateQueries({ queryKey: ['sheet_materials', variables.sheetId] });
      toast.success(`${variables.materials.length} materiais adicionados.`);
      void propagateSheetConsumption(qc, variables.sheetId, {
        saveLabel: 'Materiais adicionados',
      });
    },
    onError: (err: Error) => toast.error(`Erro: ${err.message}`),
  });
}

export function useUpdateSheetMaterial(sheetId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Partial<SheetMaterialFormData> }) => {
      const { error } = await supabase
        .from('sheet_materials')
        .update(data)
        .eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      if (!sheetId) {
        invalidateSheetImpact(qc);
        return;
      }
      qc.invalidateQueries({ queryKey: ['sheet_materials', sheetId] });
      toast.success('Material atualizado.');
      void propagateSheetConsumption(qc, sheetId, { saveLabel: 'Material atualizado' });
    },
    onError: (err: Error) => toast.error(`Erro: ${err.message}`),
  });
}

export function useDeleteSheetMaterial(sheetId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase
        .from('sheet_materials')
        .delete()
        .eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      if (!sheetId) {
        invalidateSheetImpact(qc);
        return;
      }
      qc.invalidateQueries({ queryKey: ['sheet_materials', sheetId] });
      toast.success('Material removido.');
      void propagateSheetConsumption(qc, sheetId, { saveLabel: 'Material removido' });
    },
    onError: (err: Error) => toast.error(`Erro: ${err.message}`),
  });
}

export function useCloneSheet() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ sourceId, newName }: { sourceId: string; newName: string }) => {
      const { data: source, error: srcErr } = await supabase
        .from('technical_sheets')
        .select('*')
        .eq('id', sourceId)
        .single();
      if (srcErr || !source) throw new Error(srcErr?.message || 'Ficha não encontrada');

      // `search_norm` é coluna GERADA (GENERATED ALWAYS … STORED, migration
      // 20260613120000) — o banco recusa INSERT com valor nela ("cannot insert
      // a non-DEFAULT value into column search_norm"). Como copiamos via
      // select('*') + spread, precisa ser descartada explicitamente junto de
      // id/created_at/updated_at.
      const cleanupRequestId = crypto.randomUUID();
      const {
        id: _id,
        created_at: _ca,
        updated_at: _ua,
        search_norm: _sn,
        retired_at: _retiredAt,
        retired_by: _retiredBy,
        retirement_reason: _retirementReason,
        retirement_request_id: _retirementRequestId,
        created_by: _createdBy,
        clone_source_id: _cloneSourceId,
        clone_cleanup_request_id: _cloneCleanupRequestId,
        clone_cleanup_started_at: _cloneCleanupStartedAt,
        clone_completed_request_id: _cloneCompletedRequestId,
        clone_completed_at: _cloneCompletedAt,
        ...fields
      } = source as TechnicalSheetCloneSource;
      const clonePayload: TechnicalSheetCloneInsert = {
        ...fields,
        name: newName,
        status_ficha: 'rascunho',
        clone_source_id: sourceId,
        clone_cleanup_request_id: cleanupRequestId,
      };
      const { data: newSheet, error: insertErr } = await supabase
        .from('technical_sheets')
        .insert(clonePayload)
        .select('id')
        .single();
      if (insertErr || !newSheet) throw new Error(insertErr?.message || 'Erro ao criar ficha');
      const newId = newSheet.id;

      // O DELETE direto continua revogado. A compensacao so aceita o proprio
      // criador, token exato, clone rascunho com menos de 15 minutos e nenhuma
      // FK externa alem das tres configuracoes copiadas abaixo.
      const rollback = async (cause: string): Promise<never> => {
        try {
          const { data, error } = await supabase.rpc(
            'cleanup_failed_technical_sheet_clone' as never,
            {
              p_sheet_id: newId,
              p_cleanup_request_id: cleanupRequestId,
            } as never,
          );
          if (error || !(data as { ok?: boolean } | null)?.ok) {
            const cleanupMessage = error?.message || 'servidor não confirmou a limpeza';
            throw new Error(cleanupMessage);
          }
        } catch (cleanupError) {
          const cleanupMessage = cleanupError instanceof Error
            ? cleanupError.message
            : 'erro desconhecido na limpeza';
          throw new Error(`${cause}. O clone parcial não pôde ser limpo: ${cleanupMessage}`);
        }
        throw new Error(cause);
      };

      try {
        // Trigger sync_construction_routing roda no INSERT e sobrescreve
        // has_straps/strap_colors baseado em construction_type. Reaplica a
        // configuracao com novas identidades tecnicas e confere o retorno.
        const sourceStrapColors = Array.isArray(fields.strap_colors)
          ? fields.strap_colors
          : [];
        if (fields.has_straps || sourceStrapColors.length > 0) {
          const clonedStrapColors = prepareTechnicalStrapLinesForClone(sourceStrapColors);
          const strapUpdate: TablesUpdate<'technical_sheets'> = {
            has_straps: fields.has_straps,
            strap_colors: clonedStrapColors as unknown as Json,
          };
          const { error: strapUpdateError } = await supabase
            .from('technical_sheets')
            .update(strapUpdate)
            .eq('id', newId);
          if (strapUpdateError) throw new Error(`Falha ao copiar tiras: ${strapUpdateError.message}`);
        }

        const { data: materials, error: matReadErr } = await supabase
          .from('sheet_materials')
          .select('*')
          .eq('sheet_id', sourceId);
        if (matReadErr) throw new Error(`Falha ao ler materiais da ficha origem: ${matReadErr.message}`);
        if (materials && materials.length > 0) {
          const rows: TablesInsert<'sheet_materials'>[] = materials.map(({ id: _i, created_at: _c, ...material }) => ({
            ...material,
            sheet_id: newId,
          }));
          const { error: matInsErr } = await supabase.from('sheet_materials').insert(rows);
          if (matInsErr) throw new Error(`Falha ao copiar materiais: ${matInsErr.message}`);
        }

        const { data: soleMaps, error: soleReadErr } = await supabase
          .from('technical_sheet_sole_colors')
          .select('*')
          .eq('sheet_id', sourceId);
        if (soleReadErr) throw new Error(`Falha ao ler mapeamento de cores de solado: ${soleReadErr.message}`);
        if (soleMaps && soleMaps.length > 0) {
          const rows: TablesInsert<'technical_sheet_sole_colors'>[] = soleMaps.map(({ id: _i, created_at: _c, ...soleMap }) => ({
            ...soleMap,
            sheet_id: newId,
          }));
          const { error: soleInsErr } = await supabase.from('technical_sheet_sole_colors').insert(rows);
          if (soleInsErr) throw new Error(`Falha ao copiar cores de solado: ${soleInsErr.message}`);
        }

        const { data: insoleMaps, error: insoleReadErr } = await supabase
          .from('technical_sheet_insole_colors')
          .select('*')
          .eq('sheet_id', sourceId);
        if (insoleReadErr) throw new Error(`Falha ao ler mapeamento de cores de palmilha: ${insoleReadErr.message}`);
        if (insoleMaps && insoleMaps.length > 0) {
          const rows: TablesInsert<'technical_sheet_insole_colors'>[] = insoleMaps.map(({ id: _i, created_at: _c, ...insoleMap }) => ({
            ...insoleMap,
            sheet_id: newId,
          }));
          const { error: insoleInsErr } = await supabase.from('technical_sheet_insole_colors').insert(rows);
          if (insoleInsErr) throw new Error(`Falha ao copiar cores de palmilha: ${insoleInsErr.message}`);
        }

        const { data: completed, error: completeError } = await supabase.rpc(
          'complete_technical_sheet_clone' as never,
          {
            p_sheet_id: newId,
            p_cleanup_request_id: cleanupRequestId,
          } as never,
        );
        if (completeError || !(completed as { ok?: boolean } | null)?.ok) {
          // A resposta HTTP pode se perder depois do COMMIT. Antes de executar
          // a compensacao destrutiva, reconcilia o estado gravado pelo mesmo
          // token. Se o servidor concluiu e limpou o token de cleanup, o clone
          // e valido mesmo que a chamada RPC tenha retornado erro/sem payload.
          const { data: completionState, error: completionStateError } = await supabase
            .from('technical_sheets')
            .select('clone_completed_request_id, clone_cleanup_request_id' as never)
            .eq('id', newId)
            .maybeSingle();
          const reconciled = !completionStateError
            && isTechnicalSheetCloneCompletionConfirmed(
              completionState as TechnicalSheetCloneCompletionState | null,
              cleanupRequestId,
            );
          if (!reconciled) {
            throw new Error(completeError?.message || 'Falha ao finalizar a cópia da ficha');
          }
        }

        return newId;
      } catch (error) {
        const cause = error instanceof Error ? error.message : 'Falha desconhecida ao copiar a ficha';
        return rollback(cause);
      }
    },
    onSuccess: () => {
      invalidateTechnicalSheets(qc);
      invalidateSheetAudit(qc);
      toast.success('Ficha copiada com sucesso!');
    },
    onError: (err: Error) => toast.error(`Erro ao copiar ficha: ${err.message}`),
  });
}
