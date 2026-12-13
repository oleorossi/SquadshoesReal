import { useState, useMemo, useRef, useCallback, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useDebounce } from "use-debounce";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { toastError } from "@/lib/toast-messages";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FileArrowUp as FileUp, FloppyDisk as Save, CircleNotch as Loader2, X, Warning as AlertTriangle, Sliders as SlidersHorizontal, CaretDown as ChevronDown, CaretRight as ChevronRight, ClockCounterClockwise as History } from '@phosphor-icons/react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import StockHistory from "./StockHistory";
import { cn } from "@/lib/utils";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { EditorialPageHeader } from '@/components/layout/EditorialPageHeader';
import { EmptyState } from "@/components/ui/empty-state";
import { SearchInput } from '@/components/ui/search-input';
import { searchMatchesAllTerms } from '@/lib/searchUtils';
import { useCan } from '@/hooks/useAccessControl';
import { StockPasteRejectedPanel } from '@/components/inventory/StockPasteRejectedPanel';
import { StockCountImportDialog } from '@/components/inventory/StockCountImportDialog';
import { normalizeSku, parseStockPaste, type PasteReject, type SkuIndexEntry } from '@/lib/stockPasteImport';
import {
  getStockQuantityIssue,
  isDiscreteStockUnit,
  parseStockQuantityDraft as parseQtyDraft,
} from '@/lib/stockQuantity';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { adjustProductsStock } from '@/lib/stockCommand';
import { inboundEntrySince, openInboundAllocationReview } from '@/lib/inboundAllocationReviewStore';

interface Product {
  id: string;
  name: string;
  sku: string | null;
  category: string | null;
  color: string | null;
  quantity: number;
  unit: string;
  stock_grade: Record<string, any> | null;
  group_id: string | null;
  active: boolean;
  reserved_stock: number;
}

interface SoleConjugationRow {
  sole_group_id: string;
  size_key: string;
  sizes: number[];
}

// ── Sole helpers ────────────────────────────────────────────────────────────

function isSole(p: Product) {
  const cat = (p.category ?? "").toLowerCase();
  return cat === "solado" || cat === "sola" || cat.startsWith("solado");
}

function resolveSizeRange(grade: Record<string, any> | null): { from: number; to: number } | null {
  if (!grade || typeof grade !== "object" || Array.isArray(grade)) return null;
  const f = grade._size_from != null ? Number(grade._size_from) : null;
  const t = grade._size_to != null ? Number(grade._size_to) : null;
  if (f != null && t != null && !isNaN(f) && !isNaN(t) && t >= f) return { from: f, to: t };
  const keys = Object.keys(grade).map(Number).filter((n) => !isNaN(n)).sort((a, b) => a - b);
  if (keys.length > 0) return { from: keys[0], to: keys[keys.length - 1] };
  return null;
}

/**
 * Lista as CHAVES DE EXIBIÇÃO/ESTOQUE de um solado, considerando conjugações.
 *
 * Exemplo: solado com range 33–40 e conjugações 33/34 e 39/40 → retorna
 * ["33/34", "35", "36", "37", "38", "39/40"]. Sem conjugações, retorna
 * apenas inteiros como string ("33", "34", ...).
 *
 * Mesma lógica usada em SoladoGradeDialog — mantem consistência entre
 * editor inline e o modal completo.
 */
/**
 * Lê quantidade de um key efetivo do grade. Quando o key é conjugado
 * (ex: "33/34") e ainda não foi consolidado no stock_grade — formato legado
 * com tamanhos individuais — soma os componentes (qty_33 + qty_34) pra dar
 * o valor real. Origem: 20/05/2026, user reportou estoque mostrando "0"
 * em 33/34 mesmo tendo pares lançados nas linhas individuais 33 e 34.
 */
function getQtyForKey(existing: Record<string, any>, key: string): number {
  if (existing == null) return 0;
  if (existing[key] != null) return Number(existing[key]) || 0;
  if (key.includes('/')) {
    return key.split('/')
      .map(p => Number(p))
      .filter(n => !isNaN(n))
      .reduce((s, n) => s + (Number(existing[String(n)]) || 0), 0);
  }
  return 0;
}

function getSoleEffectiveKeys(
  grade: Record<string, any> | null,
  conjugations: Array<{ size_key: string; sizes: number[] }>,
): string[] {
  const range = resolveSizeRange(grade);
  if (!range) {
    // Sem range: exibe só os keys já presentes no estoque (incluindo conjugados)
    if (!grade) return [];
    return Object.keys(grade).filter(k => !k.startsWith('_'));
  }

  if (conjugations.length === 0) {
    const out: string[] = [];
    for (let s = range.from; s <= range.to; s++) out.push(String(s));
    return out;
  }

  // Mapa size→size_key para evitar inserir duplicatas
  const sizeToKey = new Map<number, string>();
  for (const c of conjugations) for (const s of c.sizes) sizeToKey.set(s, c.size_key);

  const seen = new Set<string>();
  const out: string[] = [];
  for (let s = range.from; s <= range.to; s++) {
    const key = sizeToKey.get(s) || String(s);
    if (!seen.has(key)) { seen.add(key); out.push(key); }
  }
  return out;
}

function gradeTotal(grade: Record<string, number>): number {
  return Object.entries(grade)
    .filter(([k]) => !k.startsWith('_'))
    .reduce((s, [, v]) => s + (Number(v) || 0), 0);
}

// ── Main page ───────────────────────────────────────────────────────────────

// E3 (audit): presets de motivo padronizados. Antes era texto livre — análises
// posteriores ficavam difíceis (cada operador escrevia "ajuste do invent." de
// um jeito). Categoria estruturada vai pro stock_movements.description já formatada
// e ainda permite texto adicional.
const REASON_PRESETS: Array<{ key: string; label: string; needsDetail?: boolean }> = [
  { key: 'inventario',   label: 'Inventário (contagem física)', needsDetail: false },
  { key: 'avaria',       label: 'Avaria / perda',                needsDetail: true },
  { key: 'devolucao',    label: 'Devolução de cliente',          needsDetail: true },
  { key: 'erro_lcto',    label: 'Correção de lançamento',        needsDetail: true },
  { key: 'amostra',      label: 'Saída de amostra / mostruário', needsDetail: true },
  { key: 'transferencia', label: 'Transferência de filial/setor', needsDetail: true },
  { key: 'outro',        label: 'Outro motivo',                   needsDetail: true },
];

// E6 (audit): filtros persistem em localStorage. Antes: F5/troca de aba zerava
// filtros aplicados — usuário tinha que reaplicar toda vez que voltava.
const STOCK_FILTERS_KEY = "stock-adjustment-filters-v1";
function loadStoredFilters() {
  try {
    const raw = localStorage.getItem(STOCK_FILTERS_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as {
      categoryFilter?: string;
      groupFilter?: string;
      // "low" (estoque baixo) existiu até 10/10/2026 — ver abaixo.
      statusFilter?: "all" | "ok" | "low" | "zero" | "pending";
      unitFilter?: string;
      typeFilter?: "all" | "soles" | "regular";
    };
  } catch {
    return null;
  }
}

export default function StockAdjustmentPage({ embedded = false }: { embedded?: boolean } = {}) {
  const qc = useQueryClient();
  const perm = useCan('/ajuste-estoque');
  const stored = loadStoredFilters();
  const [search, setSearch] = useState("");
  // Debounce só pro filtro (re-render de toda a tabela de produtos por tecla).
  // Input fica em `search` (responsivo); filtro roda 250ms após parar. (auditoria perf)
  const [debouncedSearch] = useDebounce(search, 250);
  const [categoryFilter, setCategoryFilter] = useState(stored?.categoryFilter ?? "all");
  // Família (grupo filho, ex.: NAPA SOFT) dentro do grupo Pai (categoria).
  const [groupFilter, setGroupFilter] = useState(stored?.groupFilter ?? "all");
  // Estoque mínimo foi removido (specs/remover-estoque-minimo.md): o filtro
  // "Estoque baixo" saiu; um "low" salvo no navegador volta para "all".
  const [statusFilter, setStatusFilter] = useState<"all" | "ok" | "zero" | "pending">(
    stored?.statusFilter && stored.statusFilter !== "low" ? stored.statusFilter : "all",
  );
  const [unitFilter, setUnitFilter] = useState(stored?.unitFilter ?? "all");
  const [typeFilter, setTypeFilter] = useState<"all" | "soles" | "regular">(stored?.typeFilter ?? "all");

  useEffect(() => {
    try {
      localStorage.setItem(
        STOCK_FILTERS_KEY,
        JSON.stringify({ categoryFilter, groupFilter, statusFilter, unitFilter, typeFilter }),
      );
    } catch {}
  }, [categoryFilter, groupFilter, statusFilter, unitFilter, typeFilter]);
  const [reasonPreset, setReasonPreset] = useState<string>('inventario');
  const [reasonDetail, setReasonDetail] = useState("");
  // Combina preset + detalhe. Se preset não exige detalhe e usuário não informou,
  // usa só o preset. Caso contrário concatena pra audit trail.
  const reason = useMemo(() => {
    const preset = REASON_PRESETS.find(p => p.key === reasonPreset);
    if (!preset) return reasonDetail.trim();
    const presetLabel = preset.label;
    const detail = reasonDetail.trim();
    if (preset.needsDetail) {
      return detail ? `${presetLabel} — ${detail}` : '';
    }
    return detail ? `${presetLabel} — ${detail}` : presetLabel;
  }, [reasonPreset, reasonDetail]);
  const [saving, setSaving] = useState(false);
  const [countImportOpen, setCountImportOpen] = useState(false);
  const [reservationConfirmOpen, setReservationConfirmOpen] = useState(false);

  // E1 (audit): snapshot dos valores atuais quando o usuário começa a editar.
  // Se outro usuário (ou o próprio em outra aba) salvar mudança no DB, a query
  // refetch automaticamente; comparamos snapshot vs atual e alertamos antes
  // que o usuário sobrescreva sem perceber.
  // staleSnapshot: produto.id → quantity vista quando o draft foi iniciado.
  const [staleSnapshot, setStaleSnapshot] = useState<Map<string, number>>(new Map());
  // Set de productIds com conflito detectado (DB mudou enquanto editado).
  const [conflictedIds, setConflictedIds] = useState<Set<string>>(new Set());
   const [historyProductId, setHistoryProductId] = useState<string | null>(null);
   const [isHistoryOpen, setIsHistoryOpen] = useState(false);

  // Regular products: productId → raw string
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [lastPaste, setLastPaste] = useState<{ appliedIds: string[]; rejected: PasteReject[] } | null>(null);
  // Soles: productId → sizeStr → raw string
  const [soleDrafts, setSoleDrafts] = useState<Record<string, Record<string, string>>>({});
  // Expanded sole rows
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  // Refs for keyboard navigation
  const cellRefs = useRef<(HTMLInputElement | null)[]>([]);
  const sizeRefs = useRef<Record<string, Record<string, HTMLInputElement | null>>>({});

  const draftIds = useMemo(
    () => [...new Set([...Object.keys(drafts), ...Object.keys(soleDrafts)])].sort(),
    [drafts, soleDrafts],
  );

  // Catálogo leve (sem stock_grade) — alimenta filtros, cola de SKU e listas
  // de categoria/unidade/família sem baixar a grade de todos os solados.
  const { data: catalogLite = [] } = useQuery<Array<Pick<Product, "id" | "name" | "sku" | "category" | "color" | "unit" | "group_id" | "active">>>({
    queryKey: ["stock-adjustment-catalog-lite"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("products")
        .select("id, name, sku, category, color, unit, group_id, active")
        .order("category")
        .order("name")
        .order("color");
      if (error) throw error;
      return (data || []).map((p) => ({
        id: p.id,
        name: p.name ?? "",
        sku: p.sku ?? null,
        category: p.category ?? null,
        color: p.color && p.color !== "" ? p.color : null,
        unit: p.unit ?? "un",
        group_id: p.group_id ?? null,
        active: p.active !== false,
      }));
    },
    staleTime: 5 * 60 * 1000,
  });

  const STOCK_ADJUSTMENT_SELECT =
    "id, name, sku, category, color, quantity, unit, stock_grade, group_id, active, reserved_stock";

  const mapProduct = (p: {
    id: string;
    name: string | null;
    sku: string | null;
    category: string | null;
    color: string | null;
    quantity: number | null;
    unit: string | null;
    stock_grade: unknown;
    group_id: string | null;
    active: boolean | null;
    reserved_stock: number | null;
  }): Product => ({
    id: p.id,
    name: p.name ?? "",
    sku: p.sku ?? null,
    category: p.category ?? null,
    color: p.color && p.color !== "" ? p.color : null,
    quantity: Number(p.quantity ?? 0),
    unit: p.unit ?? "un",
    stock_grade: p.stock_grade && typeof p.stock_grade === "object" && !Array.isArray(p.stock_grade)
      ? p.stock_grade as Product["stock_grade"]
      : null,
    group_id: p.group_id ?? null,
    active: p.active !== false,
    reserved_stock: Number(p.reserved_stock ?? 0),
  });

  // Lista editável: filtros no banco (categoria/família/unidade/tipo/busca/
  // saldo). rascunhos fora do recorte entram de qualquer jeito pra não perder
  // alteração ao trocar o filtro.
  const { data: products = [], isLoading } = useQuery<Product[]>({
    queryKey: ["stock-adjustment-products", debouncedSearch, categoryFilter, groupFilter, unitFilter, typeFilter, statusFilter, draftIds],
    queryFn: async () => {
      let q = supabase
        .from("products")
        .select(STOCK_ADJUSTMENT_SELECT)
        .order("category")
        .order("name")
        .order("color");
      if (categoryFilter !== "all") q = q.eq("category", categoryFilter) as typeof q;
      if (groupFilter !== "all") q = q.eq("group_id", groupFilter) as typeof q;
      if (unitFilter !== "all") q = q.eq("unit", unitFilter) as typeof q;
      if (typeFilter === "soles") {
        q = q.or("category.ilike.Solado%,category.ilike.Sola") as typeof q;
      }
      if (statusFilter === "zero") q = q.lte("quantity", 0) as typeof q;
      else if (statusFilter === "ok") q = q.gt("quantity", 0) as typeof q;
      const terms = debouncedSearch.trim().replace(/;/g, " ").split(/\s+/).map((term) => term.replace(/[,()]/g, " ").trim()).filter(Boolean);
      for (const term of terms) {
        q = q.or(`name.ilike.%${term}%,sku.ilike.%${term}%,color.ilike.%${term}%,category.ilike.%${term}%`) as typeof q;
      }
      const { data, error } = await q;
      if (error) throw error;
      const rows = (data || []).map(mapProduct);
      if (draftIds.length === 0) return rows;
      const have = new Set(rows.map((row) => row.id));
      const missing = draftIds.filter((id) => !have.has(id));
      if (missing.length === 0) return rows;
      const { data: extra, error: extraError } = await supabase
        .from("products")
        .select(STOCK_ADJUSTMENT_SELECT)
        .in("id", missing);
      if (extraError) throw extraError;
      return rows.concat((extra || []).map(mapProduct));
    },
  });

  // Conjugações de todos os solados em tela. Carrega uma vez (todas as regras)
  // e indexa por sole_group_id — queries repetidas seriam wasteful.
  const { data: allConjugations = [] } = useQuery<SoleConjugationRow[]>({
    queryKey: ["sole-size-conjugations-all"],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("sole_size_conjugations")
        .select("sole_group_id, size_key, sizes");
      if (error) throw error;
      return (data || []) as SoleConjugationRow[];
    },
    staleTime: 5 * 60 * 1000,
  });

  const conjugationsByGroup = useMemo(() => {
    const m = new Map<string, Array<{ size_key: string; sizes: number[] }>>();
    for (const c of allConjugations) {
      const arr = m.get(c.sole_group_id) ?? [];
      arr.push({ size_key: c.size_key, sizes: c.sizes });
      m.set(c.sole_group_id, arr);
    }
    return m;
  }, [allConjugations]);

  // Index produtos por id pra lookup rápido em comparações de snapshot/concurrency.
  const productsById = useMemo(() => {
    const m = new Map<string, Product>();
    for (const p of products) m.set(p.id, p);
    return m;
  }, [products]);

  // E1 (audit): refetch periódico (15s) só pra detectar concorrência. Não invalida
  // queries — só compara silenciosamente. Quando há draft ativo e o DB mudou,
  // adiciona ao set de conflictedIds pra UI alertar.
  useEffect(() => {
    if (Object.keys(drafts).length === 0 && Object.keys(soleDrafts).length === 0) return;
    const interval = setInterval(async () => {
      const editingIds = Array.from(new Set([...Object.keys(drafts), ...Object.keys(soleDrafts)]));
      if (editingIds.length === 0) return;
      const { data, error } = await supabase
        .from('products')
        .select('id, quantity, stock_grade')
        .in('id', editingIds);
      if (error || !data) return;
      const newConflicts = new Set<string>();
      for (const fresh of data as any[]) {
        const snap = staleSnapshot.get(fresh.id);
        if (snap !== undefined && Number(fresh.quantity) !== snap) {
          newConflicts.add(fresh.id);
        }
      }
      setConflictedIds((prev) => {
        const merged = new Set(prev);
        newConflicts.forEach(id => merged.add(id));
        return merged;
      });
    }, 15000);
    return () => clearInterval(interval);
  }, [drafts, soleDrafts, staleSnapshot]);

  // Captura snapshot quando draft abre pela primeira vez para um produto.
  useEffect(() => {
    setStaleSnapshot((prev) => {
      const next = new Map(prev);
      let changed = false;
      for (const id of Object.keys(drafts)) {
        if (!next.has(id)) {
          const p = productsById.get(id);
          if (p) { next.set(id, p.quantity); changed = true; }
        }
      }
      for (const id of Object.keys(soleDrafts)) {
        if (!next.has(id)) {
          const p = productsById.get(id);
          if (p) { next.set(id, p.quantity); changed = true; }
        }
      }
      // Limpa snapshots de produtos sem mais draft
      const activeIds = new Set([...Object.keys(drafts), ...Object.keys(soleDrafts)]);
      for (const id of Array.from(next.keys())) {
        if (!activeIds.has(id)) { next.delete(id); changed = true; }
      }
      return changed ? next : prev;
    });
    // Limpa conflitos pra produtos sem draft (resolve o conflito implicitamente
    // ao descartar o draft).
    setConflictedIds((prev) => {
      const activeIds = new Set([...Object.keys(drafts), ...Object.keys(soleDrafts)]);
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (activeIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [drafts, soleDrafts, productsById]);

  const getConjugationsFor = useCallback(
    (groupId: string | null) => (groupId ? conjugationsByGroup.get(groupId) ?? [] : []),
    [conjugationsByGroup],
  );

  const categories = useMemo(() => {
    const cats = Array.from(new Set(catalogLite.map((p) => p.category).filter(Boolean))) as string[];
    return cats.sort();
  }, [catalogLite]);

  const units = useMemo(() => {
    const us = Array.from(new Set(catalogLite.map((p) => p.unit).filter(Boolean))) as string[];
    return us.sort();
  }, [catalogLite]);

  // Famílias (grupo filho): nome via product_groups; grupo Pai (categoria) vem
  // dos próprios produtos. Ex.: NAPA SOFT (família) → Forração (Pai) → cores.
  const { data: groupRows = [] } = useQuery({
    queryKey: ["stock-adjustment-groups"],
    queryFn: async () => {
      const { data, error } = await supabase.from("product_groups").select("id, name");
      if (error) throw error;
      return (data || []) as { id: string; name: string }[];
    },
  });
  const groupOptions = useMemo(() => {
    const nameById = new Map(groupRows.map((g) => [g.id, g.name] as const));
    const byId = new Map<string, { id: string; name: string; category: string }>();
    for (const p of catalogLite) {
      if (!p.group_id || byId.has(p.group_id)) continue;
      byId.set(p.group_id, { id: p.group_id, name: nameById.get(p.group_id) || p.group_id, category: p.category || "" });
    }
    return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  }, [catalogLite, groupRows]);
  // Famílias visíveis = só as do grupo Pai selecionado (ou todas).
  const visibleGroupOptions = useMemo(
    () => groupOptions.filter((g) => categoryFilter === "all" || g.category === categoryFilter),
    [groupOptions, categoryFilter],
  );
  // Trocou o grupo Pai e a família não pertence mais a ele → limpa.
  useEffect(() => {
    if (groupFilter !== "all" && !visibleGroupOptions.some((g) => g.id === groupFilter)) setGroupFilter("all");
  }, [visibleGroupOptions, groupFilter]);

  const filtered = useMemo(() => {
    return products.filter((p) => {
      const matchSearch = searchMatchesAllTerms(debouncedSearch, p.name, p.sku, p.category, p.color);
      const matchCategory = categoryFilter === "all" || p.category === categoryFilter;
      const matchGroup = groupFilter === "all" || p.group_id === groupFilter;
      const matchUnit = unitFilter === "all" || p.unit === unitFilter;
      const matchType =
        typeFilter === "all" ||
        (typeFilter === "soles" ? isSole(p) : !isSole(p));
      let matchStatus = true;
      if (statusFilter === "zero") matchStatus = p.quantity <= 0;
      else if (statusFilter === "ok") matchStatus = p.quantity > 0;
      else if (statusFilter === "pending") matchStatus = !!drafts[p.id] || !!soleDrafts[p.id];
      return matchSearch && matchCategory && matchGroup && matchUnit && matchType && matchStatus;
    });
  }, [products, debouncedSearch, categoryFilter, groupFilter, unitFilter, typeFilter, statusFilter, drafts, soleDrafts]);

  cellRefs.current = cellRefs.current.slice(0, filtered.length);

  // ── Pending changes ────────────────────────────────────────────────────

  const pendingRegular = useMemo(() =>
    products.filter((p) => !isSole(p)).filter((p) => {
      const raw = drafts[p.id];
      if (!raw && raw !== "0") return false;
      const val = parseQtyDraft(raw);
      return !isNaN(val) && val !== p.quantity;
    }).map((p) => {
      const newQty = parseQtyDraft(drafts[p.id]);
      return { product: p, newQty, delta: newQty - p.quantity };
    }),
    [products, drafts]
  );

  const pendingSoles = useMemo(() =>
    products.filter(isSole).filter((p) => {
      const sd = soleDrafts[p.id];
      if (!sd) return false;
      return Object.keys(sd).some((k) => {
        const v = parseQtyDraft(sd[k]);
        if (isNaN(v)) return false;
        const orig = Number((p.stock_grade as any)?.[k] ?? 0);
        return v !== orig;
      });
    }).map((p) => {
      const sd = soleDrafts[p.id] ?? {};
      const existing = (p.stock_grade as Record<string, any>) ?? {};
      // Merge: existing grade + overrides from drafts. Usa as chaves efetivas
      // (que respeitam conjugações), ao invés de inteiros.
      const newGrade: Record<string, number> = {};
      const conjs = getConjugationsFor(p.group_id);
      const keys = getSoleEffectiveKeys(p.stock_grade, conjs);
      keys.forEach((key) => {
        const raw = sd[key];
        const val = parseQtyDraft(raw);
        newGrade[key] = isNaN(val) ? getQtyForKey(existing, key) : val;
      });
      // Preserva baldes que existem no estoque mas estão FORA das chaves efetivas
      // (numeração fora de _size_from.._size_to). Sem isto o save montava a grade
      // só com as chaves do range e APAGAVA esses pares — e como `newTotal` sai
      // da mesma grade, o saldo sumia junto, coerente com o trigger de coerência.
      // Chave conjugada ("33/34") já absorve as individuais via getQtyForKey, então
      // elas contam como cobertas e não podem ser re-somadas aqui.
      const covered = new Set<string>();
      for (const key of keys) {
        covered.add(key);
        if (key.includes('/')) {
          for (const part of key.split('/')) {
            const n = Number(part);
            if (Number.isFinite(n)) covered.add(String(n));
          }
        }
      }
      for (const [k, v] of Object.entries(existing)) {
        if (k.startsWith('_') || covered.has(k)) continue;
        const n = Number(v);
        if (Number.isFinite(n) && n !== 0) newGrade[k] = n;
      }
      // Preserve metadata keys
      const range = resolveSizeRange(p.stock_grade);
      if (range) { newGrade._size_from = range.from as any; newGrade._size_to = range.to as any; }
      const newTotal = gradeTotal(newGrade);
      return { product: p, newGrade, newTotal, delta: newTotal - p.quantity };
    }),
    [products, soleDrafts, getConjugationsFor]
  );

  const draftIssues = useMemo(() => {
    const issues: Array<{ product: Product; size?: string; message: string }> = [];
    for (const product of products) {
      if (isSole(product)) {
        const sizeDrafts = soleDrafts[product.id];
        if (!sizeDrafts) continue;
        for (const [size, raw] of Object.entries(sizeDrafts)) {
          const issue = getStockQuantityIssue(raw, product.unit);
          if (issue) issues.push({ product, size, message: issue.message });
        }
      } else {
        const issue = getStockQuantityIssue(drafts[product.id], product.unit);
        if (issue) issues.push({ product, message: issue.message });
      }
    }
    return issues;
  }, [products, drafts, soleDrafts]);

  const reservationImpacts = useMemo(() => {
    return [
      ...pendingRegular.map(({ product, newQty }) => ({ product, newQty })),
      ...pendingSoles.map(({ product, newTotal }) => ({ product, newQty: newTotal })),
    ]
      .filter(({ product, newQty }) => product.reserved_stock > newQty)
      .map(({ product, newQty }) => ({
        product,
        newQty,
        shortage: product.reserved_stock - newQty,
      }));
  }, [pendingRegular, pendingSoles]);

  const totalPending = pendingRegular.length + pendingSoles.length;
  const visibleIds = useMemo(() => new Set(filtered.map((p) => p.id)), [filtered]);
  const hiddenPendingCount = useMemo(
    () => [...pendingRegular, ...pendingSoles].filter(({ product }) => !visibleIds.has(product.id)).length,
    [pendingRegular, pendingSoles, visibleIds],
  );

  const skuIndex = useMemo(() => {
    const index = new Map<string, SkuIndexEntry | 'ambiguous'>();
    for (const product of catalogLite) {
      if (!product.sku) continue;
      const key = normalizeSku(product.sku);
      if (!product.active) {
        if (!index.has(key)) index.set(key, { id: product.id, isSole: isSole(product as Product), active: false, unit: product.unit });
        continue;
      }
      const previous = index.get(key);
      if (previous && previous !== 'ambiguous' && previous.active) index.set(key, 'ambiguous');
      else index.set(key, { id: product.id, isSole: isSole(product as Product), active: true, unit: product.unit });
    }
    return index;
  }, [catalogLite]);

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (!perm.canEdit || isHistoryOpen) return;
      const text = event.clipboardData?.getData('text/plain') ?? '';
      if (!text.includes('\t')) return;

      event.preventDefault();
      const result = parseStockPaste(text, skuIndex);
      if (result.matched.length > 0) {
        setDrafts((previous) => {
          const next = { ...previous };
          for (const match of result.matched) next[match.productId] = String(match.qty).replace('.', ',');
          return next;
        });
      }
      setLastPaste({
        appliedIds: result.matched.map((match) => match.productId),
        rejected: result.rejected,
      });
      toast[result.rejected.length ? 'warning' : 'success'](
        `${result.matched.length} linha(s) aplicada(s) como rascunho` +
        (result.rejected.length ? ` · ${result.rejected.length} rejeitada(s)` : '') +
        '. Nada foi salvo ainda — revise e clique em Salvar.',
      );
    };

    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [skuIndex, perm.canEdit, isHistoryOpen]);

  // ── Keyboard navigation ────────────────────────────────────────────────

  const navigateTo = useCallback((index: number) => {
    const el = cellRefs.current[index];
    if (el) { el.focus(); el.select(); }
  }, []);

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>, rowIndex: number) => {
    if (e.key === "Enter" || (e.key === "Tab" && !e.shiftKey)) {
      e.preventDefault();
      navigateTo(rowIndex + 1);
    } else if (e.key === "Tab" && e.shiftKey) {
      e.preventDefault();
      navigateTo(rowIndex - 1);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      navigateTo(rowIndex + 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      navigateTo(rowIndex - 1);
    } else if (e.key === "Escape") {
      const productId = filtered[rowIndex]?.id;
      if (productId) {
        setDrafts((prev) => { const next = { ...prev }; delete next[productId]; return next; });
        (e.target as HTMLInputElement).blur();
      }
    }
  }, [filtered, navigateTo]);

  const handleSizeKeyDown = useCallback((
    e: React.KeyboardEvent<HTMLInputElement>,
    productId: string,
    keys: string[],
    sizeIndex: number,
    rowIndex: number,
  ) => {
    const nextSizeEl = sizeRefs.current[productId]?.[keys[sizeIndex + 1]];
    const prevSizeEl = sizeRefs.current[productId]?.[keys[sizeIndex - 1]];

    if (e.key === "Tab" && !e.shiftKey) {
      e.preventDefault();
      if (nextSizeEl) { nextSizeEl.focus(); nextSizeEl.select(); }
      else navigateTo(rowIndex + 1);
    } else if (e.key === "Tab" && e.shiftKey) {
      e.preventDefault();
      if (prevSizeEl) { prevSizeEl.focus(); prevSizeEl.select(); }
      else navigateTo(rowIndex - 1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      if (nextSizeEl) { nextSizeEl.focus(); nextSizeEl.select(); }
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      if (prevSizeEl) { prevSizeEl.focus(); prevSizeEl.select(); }
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      navigateTo(rowIndex + 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      navigateTo(rowIndex - 1);
    } else if (e.key === "Escape") {
      setSoleDrafts((prev) => { const next = { ...prev }; delete next[productId]; return next; });
      (e.target as HTMLInputElement).blur();
    }
  }, [navigateTo]);

  const toggleExpand = useCallback((id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);

  // ── Save ───────────────────────────────────────────────────────────────

  const handleSave = async (reservationImpactConfirmed = false) => {
    if (draftIssues.length > 0) {
      const first = draftIssues[0];
      toast.error(
        `${first.product.name}${first.size ? ` · numeração ${first.size}` : ''}: ${first.message}` +
        `${draftIssues.length > 1 ? ` Há mais ${draftIssues.length - 1} célula(s) para corrigir.` : ''}`,
        { duration: 7000 },
      );
      return;
    }
    if (totalPending === 0) {
      toast.info("Nenhuma alteração para salvar.");
      return;
    }
    const preset = REASON_PRESETS.find(p => p.key === reasonPreset);
    if (preset?.needsDetail && !reasonDetail.trim()) {
      toast.error(`Informe o detalhe pra "${preset.label}" antes de salvar.`);
      return;
    }
    if (!reason.trim()) {
      toast.error("Informe o motivo do ajuste antes de salvar.");
      return;
    }
    if (conflictedIds.size > 0) {
      // E1 (audit): bloqueio explícito quando há concorrência detectada — usuário
      // tem que decidir descartar drafts ou recarregar. Antes seguia direto e
      // CONCURRENCY_ERROR vinha do RPC, mas com mensagem confusa.
      toast.error(
        `${conflictedIds.size} ${conflictedIds.size === 1 ? 'produto foi alterado' : 'produtos foram alterados'} em outra sessão enquanto você editava. ` +
        `Recarregue a página (F5) ou descarte seus drafts antes de salvar pra evitar sobrescrever.`,
        { duration: 8000 },
      );
      return;
    }

    for (const { product, newQty } of pendingRegular) {
      if (newQty < 0) {
        toast.error(`Novo estoque de "${product.name}" seria negativo (${newQty}). Corrija o valor.`);
        return;
      }
    }
    for (const { product, newGrade, newTotal } of pendingSoles) {
      for (const key of Object.keys(newGrade)) {
        if (key.startsWith('_')) continue;
        if ((newGrade[key] as number) < 0) {
          toast.error(`Tamanho ${key} de "${product.name}" ficaria negativo. Corrija o valor.`);
          return;
        }
      }
      if (newTotal < 0) {
        toast.error(`Novo estoque total de "${product.name}" seria negativo (${newTotal}). Corrija.`);
        return;
      }
    }

    if (reservationImpacts.length > 0 && !reservationImpactConfirmed) {
      setReservationConfirmOpen(true);
      return;
    }

    const items = [
      ...pendingRegular.map(({ product, newQty }) => ({
        product_id: product.id,
        expected_previous_qty: product.quantity,
        new_qty: newQty,
        new_grade: null,
        reason: `Ajuste manual — ${reason.trim()}`,
      })),
      ...pendingSoles.map(({ product, newGrade, newTotal }) => ({
        product_id: product.id,
        expected_previous_qty: product.quantity,
        new_qty: newTotal,
        new_grade: newGrade,
        reason: `Ajuste grade solado — ${reason.trim()}`,
      })),
    ];

    // Rateio da entrada: só ajuste POSITIVO pode quitar falta de PV (solado:
    // qualquer numeração que subiu).
    const inboundSince = inboundEntrySince();
    const positiveProductIds = [
      ...pendingRegular
        .filter(({ product, newQty }) => newQty > Number(product.quantity ?? 0))
        .map(({ product }) => product.id),
      ...pendingSoles
        .filter(({ product, newGrade, newTotal }) =>
          newTotal > Number(product.quantity ?? 0)
          || Object.entries(newGrade).some(([k, v]) =>
            !k.startsWith('_') && Number(v) > Number(product.stock_grade?.[k] ?? 0)))
        .map(({ product }) => product.id),
    ];

    setSaving(true);
    try {
      type BatchError = {
        product_id: string | null;
        error: string;
        current_db_qty: number | null;
      };
      const result = await adjustProductsStock(items.map((item) => ({
        ...item,
        expected_grade: productsById.get(item.product_id)?.stock_grade ?? null,
      }))) as {
        success: boolean;
        applied: number;
        errors: BatchError[];
      };

      if (!result.success) {
        const errors = result.errors ?? [];
        const concurrencyErrors = errors.filter((item) => item.error === 'CONCURRENCY_ERROR');
        const negativeErrors = errors.filter((item) =>
          item.error === 'NEGATIVE_QTY_NOT_ALLOWED' || item.error === 'NEGATIVE_GRADE_BUCKET'
        );
        const unitOrGradeErrors = errors.filter((item) => [
          'FRACTIONAL_DISCRETE_UNIT',
          'INVALID_GRADE_BUCKET',
          'FRACTIONAL_GRADE_BUCKET',
          'GRADE_TOTAL_MISMATCH',
        ].includes(item.error));

        if (concurrencyErrors.length > 0) {
          setConflictedIds((previous) => {
            const next = new Set(previous);
            concurrencyErrors.forEach((item) => {
              if (item.product_id) next.add(item.product_id);
            });
            return next;
          });
          const details = concurrencyErrors.slice(0, 3).map((item) => {
            const name = item.product_id ? productsById.get(item.product_id)?.name ?? item.product_id : 'produto inválido';
            const current = item.current_db_qty == null
              ? 'estoque atual indisponível'
              : `agora ${Number(item.current_db_qty).toLocaleString('pt-BR')}`;
            return `"${name}" (${current})`;
          }).join('; ');
          const remaining = concurrencyErrors.length - 3;
          toast.error(
            `Conflito de estoque: ${details}${remaining > 0 ? ` … e mais ${remaining}` : ''}. Nenhum ajuste foi salvo.`,
            { duration: 8000 },
          );
        } else if (negativeErrors.length > 0) {
          const names = negativeErrors.slice(0, 3).map((item) =>
            item.product_id ? productsById.get(item.product_id)?.name ?? item.product_id : 'produto inválido'
          );
          const remaining = negativeErrors.length - 3;
          toast.error(
            `Quantidade negativa não permitida em ${names.map((name) => `"${name}"`).join(', ')}` +
            `${remaining > 0 ? ` … e mais ${remaining}` : ''}. Nenhum ajuste foi salvo.`,
            { duration: 8000 },
          );
        } else if (unitOrGradeErrors.length > 0) {
          const labels: Record<string, string> = {
            FRACTIONAL_DISCRETE_UNIT: 'a unidade aceita somente quantidade inteira',
            INVALID_GRADE_BUCKET: 'há uma quantidade inválida na grade',
            FRACTIONAL_GRADE_BUCKET: 'a grade aceita somente pares inteiros',
            GRADE_TOTAL_MISMATCH: 'o total não confere com a soma da grade',
          };
          const details = unitOrGradeErrors.slice(0, 3).map((item) => {
            const name = item.product_id ? productsById.get(item.product_id)?.name ?? item.product_id : 'produto inválido';
            return `"${name}": ${labels[item.error] ?? item.error}`;
          }).join('; ');
          const remaining = unitOrGradeErrors.length - 3;
          toast.error(
            `Ajuste rejeitado: ${details}${remaining > 0 ? ` … e mais ${remaining}` : ''}. Nenhum dado foi salvo.`,
            { duration: 8000 },
          );
        } else {
          const details = errors.slice(0, 3).map((item) => {
            const name = item.product_id ? productsById.get(item.product_id)?.name ?? item.product_id : 'produto inválido';
            return `"${name}" (${item.error})`;
          }).join('; ');
          const remaining = errors.length - 3;
          toast.error(
            `O lote foi rejeitado${details ? `: ${details}` : ''}${remaining > 0 ? ` … e mais ${remaining}` : ''}. Nenhum ajuste foi salvo.`,
            { duration: 8000 },
          );
        }

        qc.invalidateQueries({ queryKey: ['stock-adjustment-products'] });
        setSaving(false);
        return;
      }

      toast.success(
        `${totalPending} produto${totalPending > 1 ? "s" : ""} ajustado${totalPending > 1 ? "s" : ""}.`
      );
       setDrafts({});
       setSoleDrafts({});
       setExpanded(new Set());
       setReasonDetail("");
       setStaleSnapshot(new Map());
       setConflictedIds(new Set());
       setLastPaste(null);
       qc.invalidateQueries({ queryKey: ["products"] });
       qc.invalidateQueries({ queryKey: ["stock-adjustment-products"] });
       qc.invalidateQueries({ queryKey: ["stock_movements"] });
       if (positiveProductIds.length > 0) {
         void openInboundAllocationReview({ productIds: positiveProductIds, since: inboundSince });
       }
     } catch (err: unknown) {
       toastError(err, 'salvar ajuste de estoque', { duration: 8000 });
     } finally {
       setSaving(false);
     }
   };

  const copyRejectedPaste = async () => {
    if (!lastPaste) return;
    const tsv = [
      'linha\tsku\tqtd\tmotivo',
      ...lastPaste.rejected.map((item) =>
        [item.line, item.sku, item.rawQty, item.reason].join('\t')
      ),
    ].join('\n');
    try {
      await navigator.clipboard.writeText(tsv);
      toast.success('Linhas rejeitadas copiadas.');
    } catch {
      toast.error('Não foi possível copiar as linhas rejeitadas.');
    }
  };

  const discardLastPaste = () => {
    if (!lastPaste) return;
    setDrafts((previous) => {
      const next = { ...previous };
      lastPaste.appliedIds.forEach((id) => delete next[id]);
      return next;
    });
    setLastPaste(null);
  };

  // ── Render ─────────────────────────────────────────────────────────────

  return (
    <div className={cn('flex flex-col page-enter', embedded ? 'h-[calc(100vh-240px)] min-h-[520px]' : 'h-[calc(100vh-80px)]')}>

      {/* Dentro de /estoque (aba Contagem) o cabeçalho é o da página-mãe. */}
      {!embedded && (
        <EditorialPageHeader
          sectionLabel="ESTOQUE · AJUSTES"
          title="Ajuste de Estoque"
          description="Edição rápida de quantidades em planilha, com motivo padronizado e trilha de auditoria."
          className="shrink-0"
        />
      )}

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2 pb-3 border-b border-border shrink-0">
        <SlidersHorizontal className="h-4 w-4 text-primary shrink-0" />

        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Buscar por produto, SKU, cor, categoria…"
          resultCount={filtered.length}
          totalCount={products.length}
          className="w-64"
          inputClassName="h-8 text-sm"
        />

        <Select value={categoryFilter} onValueChange={setCategoryFilter}>
          <SelectTrigger className="h-8 w-44 text-sm" title="Grupo Pai (categoria)">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todas categorias</SelectItem>
            {categories.map((c) => (
              <SelectItem key={c} value={c}>{c}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        {/* Família (grupo filho) dentro do grupo Pai — ex.: NAPA SOFT → cores. */}
        <Select value={groupFilter} onValueChange={setGroupFilter}>
          <SelectTrigger className="h-8 w-48 text-sm" title="Família (grupo)">
            <SelectValue placeholder="Todas famílias" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todas famílias</SelectItem>
            {visibleGroupOptions.map((g) => (
              <SelectItem key={g.id} value={g.id}>{g.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as any)}>
          <SelectTrigger className="h-8 w-36 text-sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos status</SelectItem>
            <SelectItem value="ok">OK</SelectItem>
            <SelectItem value="zero">Zerados</SelectItem>
            <SelectItem value="pending">Com alterações</SelectItem>
          </SelectContent>
        </Select>

        <Select value={unitFilter} onValueChange={setUnitFilter}>
          <SelectTrigger className="h-8 w-32 text-sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todas un.</SelectItem>
            {units.map((u) => (
              <SelectItem key={u} value={u}>{u}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={typeFilter} onValueChange={(v) => setTypeFilter(v as any)}>
          <SelectTrigger className="h-8 w-32 text-sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos tipos</SelectItem>
            <SelectItem value="soles">Apenas solados</SelectItem>
            <SelectItem value="regular">Sem solados</SelectItem>
          </SelectContent>
        </Select>

        <div className="flex-1" />

        {perm.canEdit && (
          <Button
            size="sm"
            variant="outline"
            className="h-8 gap-1.5 shrink-0"
            onClick={() => setCountImportOpen(true)}
            title="Enviar a planilha de contagem física e ver as diferenças antes de salvar"
          >
            <FileUp className="h-3.5 w-3.5" /> Importar contagem
          </Button>
        )}
        <StockCountImportDialog
          open={countImportOpen}
          onOpenChange={setCountImportOpen}
          onLoadDrafts={(next, preview) => {
            setDrafts((previous) => ({ ...previous, ...next }));
            setReasonPreset('inventario');
            setStatusFilter('pending');
            toast.success(
              `${preview.rows.length} diferença(s) carregada(s). Revise na lista e clique em Salvar para gravar.`,
              { duration: 7000 },
            );
          }}
        />

        {/* E3 (audit): preset de motivo padronizado + detalhe opcional. Antes
            era texto livre — relatórios não conseguiam categorizar e cada
            operador inventava sua nomenclatura. */}
        <Select value={reasonPreset} onValueChange={setReasonPreset}>
          <SelectTrigger className="h-8 w-44 text-sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {REASON_PRESETS.map(p => (
              <SelectItem key={p.key} value={p.key}>{p.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        {(() => {
          const preset = REASON_PRESETS.find(p => p.key === reasonPreset);
          const needsDetail = preset?.needsDetail ?? false;
          const placeholder = needsDetail
            ? `Detalhe ${preset?.label.toLowerCase() ?? ''} (obrigatório)…`
            : 'Detalhe (opcional)…';
          return (
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Input
                    placeholder={placeholder}
                    value={reasonDetail}
                    onChange={(e) => setReasonDetail(e.target.value)}
                    className={cn(
                      "h-8 text-sm w-64",
                      needsDetail && !reasonDetail.trim() && totalPending > 0 &&
                        "border-destructive focus-visible:ring-destructive"
                    )}
                  />
                </TooltipTrigger>
                <TooltipContent side="bottom" className="max-w-xs">
                  <p className="text-xs">
                    O motivo selecionado é registrado em <span className="font-mono">stock_movements.description</span>
                    {' '}junto com seu usuário e data/hora. Detalhes ajudam auditoria posterior.
                    Veja o histórico completo no botão <span className="font-semibold">Hist.</span> da linha.
                  </p>
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          );
        })()}
        {conflictedIds.size > 0 && (
          /* E1 (audit): badge global de conflito. Detail-level alert é mostrado
             na linha individual também. */
          <span
            className="text-xs font-semibold text-destructive bg-destructive/10 border border-destructive/30 rounded px-2 py-1 shrink-0 cursor-help"
            title={`${conflictedIds.size} ${conflictedIds.size === 1 ? 'produto que você está editando foi alterado' : 'produtos que você está editando foram alterados'} em outra sessão. Recarregue antes de salvar pra evitar perder dados.`}
          >
            ⚠ {conflictedIds.size} conflito{conflictedIds.size > 1 ? 's' : ''}
          </span>
        )}

        {totalPending > 0 && (
          <span className="text-xs font-semibold text-warning bg-warning/10 border border-warning/30 rounded px-2 py-1 shrink-0">
            {totalPending} pendente{totalPending > 1 ? "s" : ""}
          </span>
        )}

        {draftIssues.length > 0 && (
          <span className="text-xs font-semibold text-destructive bg-destructive/10 border border-destructive/30 rounded px-2 py-1 shrink-0">
            {draftIssues.length} célula{draftIssues.length > 1 ? 's' : ''} inválida{draftIssues.length > 1 ? 's' : ''}
          </span>
        )}

        {/* E2: bloqueia Salvar quando motivo vazio. E1 (audit): bloqueia também
            quando há produtos com conflito de versão. */}
        {perm.canEdit && (
          <Button
            size="sm"
            onClick={() => void handleSave()}
            disabled={saving || totalPending === 0 || !reason.trim() || conflictedIds.size > 0 || draftIssues.length > 0}
            className="h-8 gap-1.5 shrink-0"
            title={
              conflictedIds.size > 0
                ? 'Há produtos alterados em outra sessão. Recarregue a página antes de salvar.'
                : draftIssues.length > 0
                  ? 'Corrija as células destacadas antes de salvar.'
                : !reason.trim() && totalPending > 0
                  ? 'Preencha o motivo do ajuste antes de salvar'
                  : undefined
            }
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            Salvar
          </Button>
        )}

        {totalPending > 0 && (
          <Button size="sm" variant="ghost" className="h-8 text-xs text-muted-foreground shrink-0"
            onClick={() => { setDrafts({}); setSoleDrafts({}); setConflictedIds(new Set()); setStaleSnapshot(new Map()); setLastPaste(null); }}>
            <X className="h-3 w-3 mr-1" /> Limpar
          </Button>
        )}
      </div>

      {lastPaste && lastPaste.rejected.length > 0 && (
        <StockPasteRejectedPanel
          rejected={lastPaste.rejected}
          appliedCount={lastPaste.appliedIds.length}
          onCopy={copyRejectedPaste}
          onDiscardPaste={discardLastPaste}
          onDismiss={() => setLastPaste(null)}
        />
      )}

      {reservationImpacts.length > 0 && (
        <div className="my-2 flex items-start justify-between gap-4 border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
          <div className="flex min-w-0 items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
            <div className="min-w-0">
              <p className="font-semibold text-foreground">
                {reservationImpacts.length} {reservationImpacts.length === 1 ? 'reserva ficará' : 'reservas ficarão'} sem cobertura
              </p>
              <p className="text-xs text-muted-foreground">
                A contagem física pode ser salva, mas o saldo novo ficará abaixo do que já está reservado para produção.
              </p>
            </div>
          </div>
          <span className="shrink-0 font-mono text-xs font-semibold text-warning">
            revisar {reservationImpacts.length} {reservationImpacts.length === 1 ? 'item' : 'itens'}
          </span>
        </div>
      )}

      {/* Spreadsheet */}
      {isLoading ? (
        <div className="flex-1 flex items-center justify-center">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <div className="flex-1 overflow-auto border-x border-b border-border rounded-b-lg">
          <table className="w-full border-collapse text-sm" style={{ tableLayout: "fixed" }}>
            <colgroup>
              <col style={{ width: 44 }} />
              <col style={{ width: 44 }} />
              <col style={{ width: "26%" }} />
              <col style={{ width: "12%" }} />
              <col style={{ width: 88 }} />
              <col style={{ width: "14%" }} />
              <col style={{ width: 48 }} />
              <col style={{ width: 96 }} />
              <col style={{ width: 72 }} />
              <col style={{ width: 108 }} />
              <col style={{ width: 76 }} />
            </colgroup>
            <thead className="sticky top-0 z-10">
              <tr className="bg-muted/40 backdrop-blur-sm border-b border-border [&_th]:text-xs [&_th]:font-bold [&_th]:uppercase [&_th]:tracking-wider [&_th]:text-muted-foreground">
                 <th className="text-center py-2 border-r border-border/40">#</th>
                 <th className="text-center py-2 border-r border-border/40">Hist.</th>
                <th className="text-left px-3 py-2 border-r border-border/40">Produto</th>
                <th className="text-left px-2 py-2 border-r border-border/40">Cor</th>
                <th className="text-left px-2 py-2 border-r border-border/40">SKU</th>
                <th className="text-left px-2 py-2 border-r border-border/40">Categoria</th>
                <th className="text-center py-2 border-r border-border/40">Un.</th>
                <th className="text-right px-3 py-2 border-r border-border/40">Atual</th>
                <th className="text-right px-3 py-2 border-r border-border/40">Reservado</th>
                <th className="!text-primary text-right px-3 py-2 border-r border-border/40">Nova Qtd ✎</th>
                <th className="text-right px-3 py-2">Variação</th>
              </tr>
            </thead>

            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={11}>
                    {/* E8 (audit): empty state distingue "nenhum produto cadastrado"
                        de "filtros zeraram resultado". Hint pra reset rápido se for filtro. */}
                    {(search || categoryFilter !== 'all' || groupFilter !== 'all' || statusFilter !== 'all') ? (
                      <EmptyState
                        icon={SlidersHorizontal}
                        title={search ? `Nenhum resultado para "${search}"` : "Nenhum produto bate com os filtros"}
                        description="Ajuste a busca ou os filtros para ver os produtos."
                        action={
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setSearch('');
                              setCategoryFilter('all');
                              setStatusFilter('all');
                            }}
                          >
                            Limpar todos os filtros
                          </Button>
                        }
                      />
                    ) : (
                      <EmptyState
                        icon={SlidersHorizontal}
                        title="Nenhum produto cadastrado"
                        description="Cadastre produtos para ajustar o estoque."
                      />
                    )}
                  </td>
                </tr>
              ) : (
                filtered.map((product, rowIndex) => {
                  const sole = isSole(product);
                  const isExpanded = expanded.has(product.id);
                  const isEven = rowIndex % 2 === 0;

                  if (sole) {
                    // ── Sole row ─────────────────────────────────────────
                    const conjs = getConjugationsFor(product.group_id);
                    const keys = getSoleEffectiveKeys(product.stock_grade, conjs);
                    const range = resolveSizeRange(product.stock_grade);
                    const sd = soleDrafts[product.id] ?? {};
                    const existing = (product.stock_grade as Record<string, any>) ?? {};

                    // Compute draft total
                    let draftTotal = product.quantity;
                    let hasSoleDraft = false;
                    if (Object.keys(sd).length > 0) {
                      let t = 0;
                      keys.forEach((key) => {
                        const raw = sd[key];
                        const val = parseQtyDraft(raw);
                        t += isNaN(val) ? getQtyForKey(existing, key) : val;
                      });
                      draftTotal = t;
                      hasSoleDraft = pendingSoles.some((c) => c.product.id === product.id);
                    }
                    const delta = draftTotal - product.quantity;
                    const hasConjugations = conjs.length > 0;

                    return [
                      // Main sole row
                      <tr key={product.id}
                        className={cn(
                          "border-b border-border/30 transition-colors",
                          conflictedIds.has(product.id)
                            ? "bg-destructive/10 border-l-4 border-l-destructive"
                            : hasSoleDraft ? "bg-amber-50/70 dark:bg-amber-950/25" : isEven ? "bg-background" : "bg-muted/20",
                          isExpanded && "border-b-0"
                        )}
                      >
                         <td className="text-xs text-muted-foreground/50 text-center select-none border-r border-border/30 py-0">{rowIndex + 1}</td>
                         <td className="text-center border-r border-border/30 py-0">
                           <TooltipProvider>
                             <Tooltip>
                               <TooltipTrigger asChild>
                                 <Button 
                                   variant="ghost" 
                                   size="icon" 
                                   className="h-6 w-6 text-muted-foreground hover:text-primary"
                                   onClick={() => { setHistoryProductId(product.id); setIsHistoryOpen(true); }}
                                 >
                                   <History className="h-3.5 w-3.5" />
                                 </Button>
                               </TooltipTrigger>
                               <TooltipContent>Ver histórico detalhado</TooltipContent>
                             </Tooltip>
                           </TooltipProvider>
                         </td>
                        <td className="px-3 py-1.5 border-r border-border/30">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {conflictedIds.has(product.id) && (
                              <span
                                className="text-xs font-bold uppercase tracking-wide bg-destructive/15 text-destructive border border-destructive/40 rounded px-1 py-0.5 shrink-0"
                                title="Outra sessão alterou este produto enquanto você editava. Recarregue antes de salvar."
                              >
                                conflito
                              </span>
                            )}
                            {!product.active && <span className="text-xs font-semibold uppercase tracking-wide bg-muted text-muted-foreground rounded px-1 py-0.5 shrink-0">inativo</span>}
                            <span className="truncate font-medium text-foreground text-base">{product.name}</span>
                          </div>
                        </td>
                        <td className="px-2 py-1.5 text-sm text-muted-foreground border-r border-border/30 truncate">{product.color ?? "—"}</td>
                        <td className="px-2 py-1.5 font-mono text-xs text-muted-foreground border-r border-border/30">{product.sku ?? "—"}</td>
                        <td className="px-2 py-1.5 text-sm text-muted-foreground border-r border-border/30 truncate">{product.category ?? "—"}</td>
                        <td className="text-xs text-muted-foreground text-center border-r border-border/30">{product.unit}</td>
                        <td className="px-3 py-1.5 text-right font-mono text-base border-r border-border/30 tabular-nums select-none">
                          <span className="text-foreground">{product.quantity.toLocaleString("pt-BR")}</span>
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono tabular-nums text-muted-foreground border-r border-border/30 select-none">
                          {product.reserved_stock > 0
                            ? product.reserved_stock.toLocaleString('pt-BR')
                            : <span className="text-muted-foreground/25">—</span>}
                        </td>
                        {/* Sole: toggle expand instead of a quantity input */}
                        <td className="py-0 border-r border-border/30">
                          <button
                            ref={(el) => { cellRefs.current[rowIndex] = el as any; }}
                            onClick={() => toggleExpand(product.id)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleExpand(product.id); }
                              else if (e.key === "Tab" && !e.shiftKey) { e.preventDefault(); navigateTo(rowIndex + 1); }
                              else if (e.key === "Tab" && e.shiftKey) { e.preventDefault(); navigateTo(rowIndex - 1); }
                              else if (e.key === "ArrowDown") { e.preventDefault(); navigateTo(rowIndex + 1); }
                              else if (e.key === "ArrowUp") { e.preventDefault(); navigateTo(rowIndex - 1); }
                            }}
                            className={cn(
                              "w-full h-[33px] px-3 flex items-center justify-between gap-1.5 text-sm font-mono",
                              "hover:bg-muted/40 transition-colors focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary/60",
                              hasSoleDraft ? "text-foreground font-semibold" : "text-muted-foreground",
                              keys.length === 0 && "opacity-40 cursor-not-allowed"
                            )}
                            disabled={keys.length === 0}
                            title={keys.length === 0 ? "Nenhuma numeração cadastrada neste solado" : (hasConjugations ? "Solado com conjugações de numeração" : "")}
                          >
                            <span className="flex items-center gap-1">
                              {isExpanded
                                ? <ChevronDown className="h-3 w-3 shrink-0" />
                                : <ChevronRight className="h-3 w-3 shrink-0" />}
                              <span className="text-xs font-semibold uppercase tracking-wide opacity-60">
                                {keys.length > 0
                                  ? (range ? `Grade ${range.from}–${range.to}` : `${keys.length} ${keys.length === 1 ? 'chave' : 'chaves'}`)
                                  : "Sem grade"}
                              </span>
                              {hasConjugations && (
                                /* E5 (audit): tooltip lista quais numerações estão conjugadas
                                   neste solado. Antes: badge "conj." não dizia ao usuário
                                   *quais* eram, exigindo abrir o cadastro do solado. */
                                <TooltipProvider>
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <span className="text-xs font-bold text-primary bg-primary/10 px-1 rounded cursor-help">
                                        conj.
                                      </span>
                                    </TooltipTrigger>
                                    <TooltipContent className="max-w-xs">
                                      <p className="text-xs font-semibold mb-1">Numerações conjugadas:</p>
                                      <p className="text-xs">
                                        {conjs.map((c) => c.size_key).join(' · ')}
                                      </p>
                                    </TooltipContent>
                                  </Tooltip>
                                </TooltipProvider>
                              )}
                            </span>
                            {hasSoleDraft && (
                              <span className="tabular-nums">{draftTotal.toLocaleString("pt-BR")}</span>
                            )}
                          </button>
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono text-sm tabular-nums">
                          {hasSoleDraft ? (
                            <span className={cn("font-semibold", delta > 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400")}>
                              {delta > 0 ? "+" : ""}{delta.toLocaleString("pt-BR")}
                            </span>
                          ) : <span className="text-muted-foreground/25">—</span>}
                        </td>
                      </tr>,

                      // Expanded grade sub-row
                      isExpanded && keys.length > 0 && (
                        <tr key={`${product.id}-grade`}
                          className={cn(
                            "border-b border-border/40",
                            hasSoleDraft ? "bg-amber-50/40 dark:bg-amber-950/15" : isEven ? "bg-muted/10" : "bg-muted/25"
                          )}
                        >
                          <td colSpan={11} className="px-4 py-3">
                            <div className="flex items-center gap-1 flex-wrap">
                              {keys.map((key, sizeIndex) => {
                                const raw = sd[key];
                                const origVal = getQtyForKey(existing, key);
                                const draftVal = parseQtyDraft(raw);
                                const quantityIssue = getStockQuantityIssue(raw, product.unit);
                                const isDirtyCell = raw !== undefined && !quantityIssue && !isNaN(draftVal) && draftVal !== origVal;
                                const isConjugated = key.includes('/');

                                if (!sizeRefs.current[product.id]) sizeRefs.current[product.id] = {};

                                return (
                                  <div key={key} className="flex flex-col items-center gap-0.5">
                                    <span className={cn(
                                      "text-xs font-semibold tabular-nums",
                                      isConjugated ? "text-primary" : "text-muted-foreground",
                                    )}>{key}</span>
                                    <input
                                      ref={(el) => { sizeRefs.current[product.id][key] = el; }}
                                      type="text"
                                      inputMode={isDiscreteStockUnit(product.unit) ? "numeric" : "decimal"}
                                      value={raw ?? ""}
                                      placeholder={String(origVal)}
                                      aria-invalid={!!quantityIssue}
                                      title={quantityIssue?.message}
                                      onChange={(e) =>
                                        setSoleDrafts((prev) => ({
                                          ...prev,
                                          [product.id]: { ...(prev[product.id] ?? {}), [key]: e.target.value },
                                        }))
                                      }
                                      onKeyDown={(e) => handleSizeKeyDown(e, product.id, keys, sizeIndex, rowIndex)}
                                      onFocus={(e) => e.target.select()}
                                      className={cn(
                                        "h-8 text-center font-mono text-sm tabular-nums",
                                        isConjugated ? "w-14 border-primary/40" : "w-12 border-border/60",
                                        "border rounded-sm outline-none",
                                        "placeholder:text-muted-foreground/30",
                                        quantityIssue
                                          ? "border-destructive bg-destructive/10 text-destructive focus:border-destructive focus:ring-1 focus:ring-destructive/50"
                                          : isDirtyCell
                                          ? "border-amber-400 bg-amber-50 dark:bg-amber-950/40 font-semibold text-foreground"
                                          : "bg-background focus:border-primary focus:ring-1 focus:ring-primary/50"
                                      )}
                                    />
                                  </div>
                                );
                              })}

                              {/* Totals */}
                              <div className="ml-4 pl-4 border-l border-border/40 flex flex-col items-start gap-0.5">
                                <span className="text-xs text-muted-foreground">Total</span>
                                <div className="flex items-baseline gap-1.5">
                                  <span className="font-mono text-base text-muted-foreground">{product.quantity}</span>
                                  {hasSoleDraft && (
                                    <>
                                      <span className="text-muted-foreground/40 text-xs">→</span>
                                      <span className={cn("font-mono text-[14px] font-bold",
                                        draftTotal > product.quantity ? "text-green-600" :
                                        draftTotal < product.quantity ? "text-red-600" : "text-foreground"
                                      )}>
                                        {draftTotal.toLocaleString("pt-BR")}
                                      </span>
                                    </>
                                  )}
                                  <span className="text-xs text-muted-foreground">{product.unit}</span>
                                </div>
                              </div>

                              {/* Clear sole drafts */}
                              {hasSoleDraft && (
                                <button
                                  onClick={() => setSoleDrafts((prev) => { const next = { ...prev }; delete next[product.id]; return next; })}
                                  className="ml-2 text-xs text-muted-foreground hover:text-destructive transition-colors"
                                  title="Desfazer alterações deste solado"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ),
                    ];
                  }

                  // ── Regular product row ───────────────────────────────
                  const raw = drafts[product.id];
                  const draftNum = parseQtyDraft(raw);
                  const quantityIssue = getStockQuantityIssue(raw, product.unit);
                  const hasDraft = raw !== undefined && raw !== "" && !quantityIssue && !isNaN(draftNum);
                  const isDirty = hasDraft && draftNum !== product.quantity;
                  const delta = isDirty ? draftNum - product.quantity : 0;

                  return (
                    <tr key={product.id}
                      className={cn(
                        "border-b border-border/30 last:border-0 transition-colors",
                        conflictedIds.has(product.id)
                          ? "bg-destructive/10 border-l-4 border-l-destructive"
                          : isDirty ? "bg-amber-50/70 dark:bg-amber-950/25" : isEven ? "bg-background" : "bg-muted/20"
                      )}
                    >
                       <td className="text-xs text-muted-foreground/50 text-center select-none border-r border-border/30 py-0">{rowIndex + 1}</td>
                       <td className="text-center border-r border-border/30 py-0">
                         <TooltipProvider>
                           <Tooltip>
                             <TooltipTrigger asChild>
                               <Button 
                                 variant="ghost" 
                                 size="icon" 
                                 className="h-6 w-6 text-muted-foreground hover:text-primary"
                                 onClick={() => { setHistoryProductId(product.id); setIsHistoryOpen(true); }}
                               >
                                 <History className="h-3.5 w-3.5" />
                               </Button>
                             </TooltipTrigger>
                             <TooltipContent>Ver histórico detalhado</TooltipContent>
                           </Tooltip>
                         </TooltipProvider>
                       </td>
                      <td className="px-3 py-1.5 border-r border-border/30">
                        <div className="flex items-center gap-1.5 min-w-0">
                          {isDiscreteStockUnit(product.unit) && !Number.isInteger(product.quantity) && (
                            <span
                              className="text-xs font-semibold uppercase tracking-wide bg-warning/10 text-warning border border-warning/30 rounded px-1 py-0.5 shrink-0"
                              title="Saldo legado fracionado em uma unidade de contagem. Digite uma quantidade inteira para regularizar."
                            >
                              saldo fracionado
                            </span>
                          )}
                          {!product.active && <span className="text-xs font-semibold uppercase tracking-wide bg-muted text-muted-foreground rounded px-1 py-0.5 shrink-0">inativo</span>}
                          <span className="truncate font-medium text-foreground text-base">{product.name}</span>
                        </div>
                      </td>
                      <td className="px-2 py-1.5 text-sm text-muted-foreground border-r border-border/30 truncate">{product.color ?? "—"}</td>
                      <td className="px-2 py-1.5 font-mono text-xs text-muted-foreground border-r border-border/30">{product.sku ?? "—"}</td>
                      <td className="px-2 py-1.5 text-sm text-muted-foreground border-r border-border/30 truncate">{product.category ?? "—"}</td>
                      <td className="text-xs text-muted-foreground text-center border-r border-border/30">{product.unit}</td>
                      <td className="px-3 py-1.5 text-right font-mono text-base border-r border-border/30 tabular-nums select-none">
                        <span className="text-foreground">
                          {product.quantity % 1 === 0
                            ? product.quantity.toLocaleString("pt-BR")
                            : product.quantity.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}
                        </span>
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums text-muted-foreground border-r border-border/30 select-none">
                        {product.reserved_stock > 0
                          ? product.reserved_stock.toLocaleString('pt-BR')
                          : <span className="text-muted-foreground/25">—</span>}
                      </td>
                      <td className="py-0 border-r border-border/30 p-0">
                        <input
                          ref={(el) => { cellRefs.current[rowIndex] = el; }}
                          type="text"
                          inputMode={isDiscreteStockUnit(product.unit) ? "numeric" : "decimal"}
                          value={raw ?? ""}
                          placeholder={String(product.quantity)}
                          aria-invalid={!!quantityIssue}
                          title={quantityIssue?.message}
                          onChange={(e) => setDrafts((prev) => ({ ...prev, [product.id]: e.target.value }))}
                          onKeyDown={(e) => handleKeyDown(e, rowIndex)}
                          onFocus={(e) => e.target.select()}
                          className={cn(
                            "w-full h-[33px] px-3 text-right font-mono text-base tabular-nums",
                            "border-0 outline-none bg-transparent",
                            "focus:bg-card",
                            "focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary/60",
                            "placeholder:text-muted-foreground/30",
                            quantityIssue
                              ? "bg-destructive/10 text-destructive focus:ring-destructive/60"
                              : isDirty && "bg-amber-50 dark:bg-amber-950/30 font-semibold text-foreground"
                          )}
                        />
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-sm tabular-nums">
                        {isDirty ? (
                          <span className={cn("font-semibold", delta > 0 ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400")}>
                            {delta > 0 ? "+" : ""}
                            {delta % 1 === 0
                              ? delta.toLocaleString("pt-BR")
                              : delta.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}
                          </span>
                        ) : <span className="text-muted-foreground/25">—</span>}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Status bar */}
      <div className="flex items-center justify-between pt-2 shrink-0 text-xs text-muted-foreground select-none">
        <span>
          {filtered.length.toLocaleString("pt-BR")} produto{filtered.length !== 1 ? "s" : ""}
          {products.length !== filtered.length && ` (de ${products.length.toLocaleString("pt-BR")})`}
          {" · "}Tab/Enter próxima linha · ↑↓ navegar · ↔ entre numerações · Esc cancelar célula · Ctrl+V cola bloco SKU/Qtd do Excel
        </span>
        {totalPending > 0 && (
          <div className="flex items-center gap-1 text-amber-600 dark:text-amber-400 font-medium">
            <span>
              {totalPending} ajuste{totalPending > 1 ? "s" : ""} não salvo{totalPending > 1 ? "s" : ""}
            </span>
            {hiddenPendingCount > 0 && (
              <span>
                · {hiddenPendingCount} pendente{hiddenPendingCount !== 1 ? "s" : ""} fora do filtro atual{' '}
                <button
                  type="button"
                  className="underline underline-offset-2 hover:text-foreground transition-colors"
                  onClick={() => {
                    setSearch('');
                    setCategoryFilter('all');
                    setGroupFilter('all');
                    setUnitFilter('all');
                    setTypeFilter('all');
                    setStatusFilter('pending');
                  }}
                >
                  mostrar
                </button>
              </span>
            )}
          </div>
        )}
      </div>

      <AlertDialog open={reservationConfirmOpen} onOpenChange={setReservationConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-warning" />
              Salvar contagem abaixo das reservas?
            </AlertDialogTitle>
            <AlertDialogDescription>
              A contagem física é a fonte de verdade e pode ser salva. Confirme sabendo que os itens abaixo passarão a ter reserva sem cobertura imediata.
            </AlertDialogDescription>
          </AlertDialogHeader>

          <div className="max-h-64 overflow-y-auto border-y border-border">
            {reservationImpacts.slice(0, 8).map(({ product, newQty, shortage }) => (
              <div key={product.id} className="grid grid-cols-[1fr_auto] gap-4 border-b border-border/50 px-1 py-2.5 last:border-b-0">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-foreground">{product.name}</p>
                  <p className="font-mono text-xs text-muted-foreground">{product.sku || 'sem SKU'} · reservado {product.reserved_stock.toLocaleString('pt-BR')}</p>
                </div>
                <div className="text-right font-mono text-xs">
                  <p className="text-foreground">novo {newQty.toLocaleString('pt-BR', { maximumFractionDigits: 4 })} {product.unit}</p>
                  <p className="font-semibold text-warning">falta {shortage.toLocaleString('pt-BR', { maximumFractionDigits: 4 })} {product.unit}</p>
                </div>
              </div>
            ))}
            {reservationImpacts.length > 8 && (
              <p className="px-1 py-2 text-xs text-muted-foreground">E mais {reservationImpacts.length - 8} item(ns).</p>
            )}
          </div>

          <AlertDialogFooter>
            <AlertDialogCancel>Revisar ajustes</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleSave(true)}>
              Salvar contagem mesmo assim
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* History dialog */}
      <Dialog open={isHistoryOpen} onOpenChange={setIsHistoryOpen}>
        <DialogContent className="max-w-6xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Histórico de Movimentações</DialogTitle>
          </DialogHeader>
          <div className="py-4">
            <StockHistory filterProductId={historyProductId || undefined} hideHeader={true} />
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
