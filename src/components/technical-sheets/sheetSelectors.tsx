import { useState, useMemo, useEffect, useLayoutEffect, useCallback, type ReactNode } from 'react';
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { Check, CaretUpDown as ChevronsUpDown, Warning as AlertTriangle, Plus } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { SearchableSelect, SearchLocatorStrip } from '@/components/ui/searchable-select';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { useSoleModels } from '@/hooks/useSoleModels';
import { normalizeForSearch, searchMatchesAllTerms, SEARCH_RENDER_CAP, capSearchResults, searchRefineHint, rankBySearchScore } from '@/lib/searchUtils';
import { HighlightMatch } from '@/components/ui/highlight-match';
import { useGroups, type ProductGroup } from '@/hooks/useGroups';
import { useProducts } from '@/hooks/useProducts';
import { getGroupPath } from '@/lib/groupHierarchy';
import { sectorOfGroup } from '@/lib/categoryFromGroup';
import { resolveDirectComponentSelection } from '@/lib/directComponentSelection';
import GroupEditDialog from '@/components/groups/GroupEditDialog';

/**
 * Seletores de cadastro da Ficha Tecnica.
 *
 * Extraidos de `src/pages/TechnicalSheets.tsx` em 10/08/2026 — a pagina tinha
 * 7.297 linhas e 25 componentes definidos dentro do proprio arquivo, o que
 * fazia de qualquer ajuste um exercicio de achar onde mexer.
 *
 * Estes 7 vieram primeiro porque sao os unicos com superficie ZERO: nenhum
 * referencia simbolo de modulo da pagina — nem helper, nem constante, nem
 * estado. So props e imports. Foi transporte, nao refatoracao: o corpo de cada
 * um esta identico ao que era.
 *
 * ⚠ Os que NAO vieram (SheetDetail, SheetBOM, CostsTab, PhotosByColorTab…)
 * dependem de estado e helpers do escopo da pagina. Extrai-los exige DESENHAR
 * a fronteira antes — enfiar 20 props num componente e pior que o monolito.
 */

/**
 * O popover cabe no espaço que o Radix mede (viewport, teclado incluso).
 * A lista rola por dentro; o teto de 20rem evita um painel gigante no desktop.
 * Itens seguem com min-h-11 (44px).
 */
const SELECTOR_POPOVER_CLASS =
  'flex w-[var(--radix-popover-trigger-width)] min-w-[min(18rem,calc(100vw-1.5rem))] max-h-[var(--radix-popover-content-available-height)] max-w-[calc(100vw-1.5rem)] flex-col overflow-y-auto p-0';

const SELECTOR_COMMAND_CLASS = 'h-auto [&_[cmdk-input-wrapper]]:shrink-0';

// 6rem reserva a faixa "Localizar" e o campo de busca. A lista usa o que
// sobra na viewport (o Radix já desconta o teclado) e não passa de 20rem.
const SELECTOR_LIST_CLASS =
  'max-h-[min(calc(var(--radix-popover-content-available-height)_-_6rem),20rem)] overflow-y-auto';

/**
 * `block: 'nearest'` só no miolo da lista. `scrollIntoView` também rola o
 * popover e a página, e some com a faixa "Localizar".
 */
export const selectorListScroll = {
  scrollSelectedWithinList(list: HTMLElement) {
    if (list.clientHeight <= 0) return;
    const selected = list.querySelector<HTMLElement>('[data-selector-selected="true"]');
    if (!selected) return;
    const listRect = list.getBoundingClientRect();
    const itemRect = selected.getBoundingClientRect();
    if (itemRect.height <= 0) return;
    if (itemRect.bottom > listRect.bottom) {
      list.scrollTop += itemRect.bottom - listRect.bottom;
    } else if (itemRect.top < listRect.top) {
      list.scrollTop -= listRect.top - itemRect.top;
    }
  },
};

/**
 * O conteúdo do Radix monta depois do efeito de `open`. O callback ref
 * registra o observer quando a lista existe; o ResizeObserver espera a
 * altura final antes de rolar de novo.
 */
function useScrollSelectedOption() {
  const [listNode, setListNode] = useState<HTMLDivElement | null>(null);
  const listRef = useCallback((node: HTMLDivElement | null) => {
    setListNode((current) => (current === node ? current : node));
  }, []);

  useLayoutEffect(() => {
    if (!listNode) return;
    let outer = 0;
    let inner = 0;
    const run = () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
      selectorListScroll.scrollSelectedWithinList(listNode);
      outer = requestAnimationFrame(() => {
        inner = requestAnimationFrame(() => {
          selectorListScroll.scrollSelectedWithinList(listNode);
        });
      });
    };
    const observer = new ResizeObserver(run);
    observer.observe(listNode);
    run();
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
      observer.disconnect();
    };
  }, [listNode]);

  return listRef;
}

function SelectorPopover({ children }: { children: ReactNode }) {
  return (
    <PopoverContent
      side="bottom"
      align="start"
      avoidCollisions
      collisionPadding={8}
      className={SELECTOR_POPOVER_CLASS}
    >
      {children}
    </PopoverContent>
  );
}

function locatorCountText(pending: boolean, failed: boolean): string | undefined {
  if (pending) return '…';
  if (failed) return '—';
  return undefined;
}

const SKELETON_NAME = ['w-[78%]', 'w-[62%]', 'w-[70%]', 'w-[54%]'] as const;
const SKELETON_META = ['w-[48%]', 'w-[40%]', 'w-[52%]', 'w-[36%]'] as const;

function SelectorPending({ label }: { label: string }) {
  return (
    <div role="status" aria-live="polite" className="px-2 py-2">
      <p className="px-2 pb-1.5 text-sm text-muted-foreground">{label}</p>
      <div className="space-y-0.5" aria-hidden="true">
        {SKELETON_NAME.map((nameWidth, index) => (
          <div key={index} className="flex min-h-11 items-center gap-2 rounded-sm px-2">
            <Skeleton className="h-4 w-4 shrink-0 rounded-sm" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <Skeleton className={cn('h-3.5', nameWidth)} />
              <Skeleton className={cn('h-2.5', SKELETON_META[index])} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function SelectorFailed({ label, onRetry }: { label: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-col gap-3 px-3 py-4">
      <p className="text-sm leading-snug text-foreground">{label}</p>
      <Button type="button" variant="outline" className="min-h-11 w-full" onClick={onRetry}>
        Tentar de novo
      </Button>
    </div>
  );
}

function SearchMiss({ term, onClear }: { term: string; onClear: () => void }) {
  return (
    <span className="flex flex-col items-center gap-2">
      <span>Nenhum resultado para "{term}"</span>
      <Button type="button" variant="outline" className="min-h-11" onClick={onClear}>Limpar busca</Button>
    </span>
  );
}

/* ===== Component Group Select (for Cores tab — selects group and shows available colors) ===== */

export function ComponentGroupSelect({ label, value, onChange, groups, products, required }: {
  label: string; value: string | null; onChange: (v: string | null) => void;
  groups: any[]; products: any[]; required?: boolean;
}) {
  const availableColors = useMemo(() => {
    if (!value) return [];
    const groupProducts = products.filter((p: any) => p.active && p.group_id === value);
    const colors = new Set<string>();
    groupProducts.forEach((p: any) => {
      if (p.color?.trim()) {
        p.color.split(',').forEach((c: string) => {
          const t = c.trim();
          if (t) colors.add(t);
        });
      }
    });
    return Array.from(colors).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [value, products]);

  return (
    <div>
      <Label className="text-xs text-muted-foreground">{label}{required && ' *'}</Label>
      <Select value={value || 'none'} onValueChange={v => onChange(v === 'none' ? null : v)}>
        <SelectTrigger className="mt-1 h-9 text-sm"><SelectValue placeholder="Selecionar grupo..." /></SelectTrigger>
        <SelectContent>
          <SelectItem value="none">— Nenhum —</SelectItem>
          {groups.map((g: any) => (
            <SelectItem key={g.id} value={g.id} className="text-xs">{g.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      {availableColors.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          <span className="text-xs text-muted-foreground mr-1">Cores disponíveis:</span>
          {availableColors.map(c => (
            <Badge key={c} variant="outline" className="text-xs h-5">{c}</Badge>
          ))}
        </div>
      )}
      {value && availableColors.length === 0 && (
        <p className="text-xs text-warning mt-1 flex items-center gap-1">
          <AlertTriangle className="h-3 w-3" /> Nenhuma cor cadastrada neste grupo
        </p>
      )}
    </div>
  );
}

/* ===== Group Material Select — seleciona o tipo de material (grupo) ===== */
interface GroupMaterialSelectProps {
  label: string;
  /** Nome legado gravado na ficha técnica. */
  value: string;
  /** Mantido por compatibilidade com todos os consumidores existentes. */
  onChange: (value: string) => void;
  /** Entrega a identidade estável do grupo-folha e o rótulo de caminho. */
  onGroupSelect?: (group: ProductGroup, pathLabel: string) => void;
  /** Restringe os grupos-folha a um setor industrial, quando informado. */
  sector?: string;
  /** UUID do grupo-folha já gravado (vence o match por nome — folhas "25MM"). */
  selectedGroupId?: string | null;
  /** Filtro extra além de setor (ex.: só grupos de tira no estoque). */
  groupFilter?: (group: ProductGroup) => boolean;
  /** Classe extra no botão (validação visual). */
  triggerClassName?: string;
  /**
   * Grupo-folha sem SKU ativo também pode ser escolhido (com aviso), em vez de
   * ficar só como atalho "cadastre antes de usar". Tira (spec
   * tira-material-de-estoque R6/R7): o SKU é criado ao salvar o PV, então o
   * grupo da bitola NÃO pode sumir da ficha só por ainda não ter SKU.
   */
  allowEmptyGroups?: boolean;
}

type GroupSelectSummary = {
  count: number;
  colors: string[];
  searchBlob: string;
};

type GroupSelectProduct = {
  group_id?: string | null;
  name?: string | null;
  sku?: string | null;
  color?: string | null;
  active?: boolean | null;
};

type GroupSelectOption = {
  group: ProductGroup;
  pathLabel: string;
  familyLabel: string | null;
};

/**
 * Seletor industrial Setor → Família → Grupo.
 *
 * Família é container organizacional e nunca pode ser gravada como material:
 * apenas grupos-folha disparam `onChange`. O callback legado por nome permanece,
 * enquanto `onGroupSelect` permite aos fluxos novos persistirem o UUID do grupo.
 */
export function GroupMaterialSelect({
  label,
  value,
  onChange,
  onGroupSelect,
  sector,
  selectedGroupId = null,
  groupFilter,
  triggerClassName,
  allowEmptyGroups = false,
}: GroupMaterialSelectProps) {
  const groupsQuery = useGroups();
  const productsQuery = useProducts();
  const groups = useMemo(() => groupsQuery.data ?? [], [groupsQuery.data]);
  const allProducts = useMemo(() => productsQuery.data ?? [], [productsQuery.data]);
  // Sem dado ainda não é lista vazia: o default `[]` fazia o combobox dizer
  // "Nenhum grupo-folha encontrado" enquanto grupos e produtos carregavam.
  const catalogPending = (groupsQuery.isPending && groupsQuery.data == null)
    || (productsQuery.isPending && productsQuery.data == null);
  const catalogFailed = !catalogPending && (
    (groupsQuery.isError && groupsQuery.data == null)
    || (productsQuery.isError && productsQuery.data == null)
  );
  // Produtos ativos (SKU/cor) permitem localizar o material por sua identidade
  // comercial e mostram a paleta REAL do grupo, não um catálogo desacoplado.
  const groupProducts = useMemo(
    () => (allProducts as GroupSelectProduct[]).filter(product => product.active !== false),
    [allProducts],
  );
  const groupIndex = useMemo(() => {
    const draft: Record<string, { count: number; colors: Set<string>; searchBlob: string }> = {};
    for (const p of groupProducts) {
      if (!p.group_id) continue;
      const e = draft[p.group_id] || (draft[p.group_id] = { count: 0, colors: new Set<string>(), searchBlob: '' });
      e.count++;
      if (p.color?.trim()) {
        p.color.split(',').forEach((rawColor: string) => {
          const color = rawColor.trim();
          if (color) e.colors.add(color);
        });
      }
      e.searchBlob += ' ' + normalizeForSearch([p.name, p.sku, p.color].filter(Boolean).join(' '));
    }
    const map: Record<string, GroupSelectSummary> = {};
    Object.entries(draft).forEach(([groupId, summary]) => {
      map[groupId] = {
        count: summary.count,
        colors: Array.from(summary.colors).sort((a, b) => a.localeCompare(b, 'pt-BR')),
        searchBlob: summary.searchBlob,
      };
    });
    return map;
  }, [groupProducts]);

  const parentIds = useMemo(
    () => new Set(groups.map(group => group.parent_group_id).filter(Boolean) as string[]),
    [groups],
  );
  const passesFilters = (group: ProductGroup) => (
    (!sector || sectorOfGroup(group) === sector)
    && (!groupFilter || groupFilter(group))
  );
  const itemSelectableGroups = useMemo<GroupSelectOption[]>(() => groups
    .filter(group => !parentIds.has(group.id))
    .filter(passesFilters)
    .filter(group => (groupIndex[group.id]?.count || 0) > 0)
    .map(group => {
      const path = getGroupPath(groups, group.id);
      const familyPath = path.slice(0, -1).map(node => node.name).join(' › ');
      return {
        group,
        pathLabel: path.map(node => node.name).join(' › ') || group.name,
        familyLabel: familyPath || null,
      };
    })
    .sort((a, b) => a.pathLabel.localeCompare(b.pathLabel, 'pt-BR')), [groups, parentIds, sector, groupFilter, groupIndex]);

  // Grupo-folha SEM item ativo continua fora da seleção (sem SKU o PV não tem o
  // que debitar e o custo/par sai R$ 0), mas aparece com atalho para cadastrar.
  // Antes ficava invisível e o usuário concluía que o grupo não tinha sido
  // salvo (NAPA ROOTS, 11/10/2026 — spec grupo-cor-obrigatoria.md, D7).
  const itemEmptyGroups = useMemo<GroupSelectOption[]>(() => groups
    .filter(group => !parentIds.has(group.id) && group.is_family !== true)
    .filter(passesFilters)
    .filter(group => (groupIndex[group.id]?.count || 0) === 0)
    .map(group => {
      const path = getGroupPath(groups, group.id);
      return {
        group,
        pathLabel: path.map(node => node.name).join(' › ') || group.name,
        familyLabel: null,
      };
    })
    .sort((a, b) => a.pathLabel.localeCompare(b.pathLabel, 'pt-BR')), [groups, parentIds, sector, groupFilter, groupIndex]);
  // Tira: grupo-folha sem SKU vira opção selecionável (o PV cria o SKU ao salvar).
  const selectableGroups = useMemo<GroupSelectOption[]>(() => {
    if (!allowEmptyGroups) return itemSelectableGroups;
    const promoted = itemEmptyGroups.map(option => {
      const familyPath = getGroupPath(groups, option.group.id).slice(0, -1).map(node => node.name).join(' › ');
      return { ...option, familyLabel: familyPath || null };
    });
    return [...itemSelectableGroups, ...promoted]
      .sort((a, b) => a.pathLabel.localeCompare(b.pathLabel, 'pt-BR'));
  }, [allowEmptyGroups, itemSelectableGroups, itemEmptyGroups, groups]);
  const emptyGroups = useMemo<GroupSelectOption[]>(
    () => (allowEmptyGroups ? [] : itemEmptyGroups),
    [allowEmptyGroups, itemEmptyGroups],
  );
  const [groupToFill, setGroupToFill] = useState<ProductGroup | null>(null);

  const [open, setOpen] = useState(false);
  const listRef = useScrollSelectedOption();
  const [search, setSearch] = useState('');
  /** Cascata: null = lista famílias + folhas soltas; uuid = filhos da família. */
  const [browseFamilyId, setBrowseFamilyId] = useState<string | null>(null);

  const childrenByParent = useMemo(() => {
    const map = new Map<string, ProductGroup[]>();
    for (const group of groups) {
      if (!group.parent_group_id) continue;
      const list = map.get(group.parent_group_id) || [];
      list.push(group);
      map.set(group.parent_group_id, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    }
    return map;
  }, [groups]);

  const familyRoots = useMemo(() => {
    const ids = new Set<string>();
    for (const option of selectableGroups) {
      if (option.group.parent_group_id) ids.add(option.group.parent_group_id);
    }
    for (const option of emptyGroups) {
      if (option.group.parent_group_id) ids.add(option.group.parent_group_id);
    }
    return groups
      .filter((group) => ids.has(group.id) || (group.is_family === true && (!sector || sectorOfGroup(group) === sector)))
      .filter((group, index, arr) => arr.findIndex((g) => g.id === group.id) === index)
      .filter((group) => ids.has(group.id))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, [groups, selectableGroups, emptyGroups, sector]);

  const orphanLeaves = useMemo(
    () => selectableGroups.filter((option) => !option.group.parent_group_id),
    [selectableGroups],
  );
  const orphanEmpty = useMemo(
    () => emptyGroups.filter((option) => !option.group.parent_group_id),
    [emptyGroups],
  );

  const browseFamily = useMemo(
    () => (browseFamilyId ? groups.find((g) => g.id === browseFamilyId) ?? null : null),
    [browseFamilyId, groups],
  );

  const familyLeafOptions = useMemo(() => {
    if (!browseFamilyId) return [] as GroupSelectOption[];
    const kids = childrenByParent.get(browseFamilyId) || [];
    return kids
      .filter((group) => !allowEmptyGroups || group.is_family !== true)
      .filter((group) => allowEmptyGroups || (groupIndex[group.id]?.count || 0) > 0)
      .filter(passesFilters)
      .map((group) => {
        const path = getGroupPath(groups, group.id);
        return {
          group,
          pathLabel: path.map((node) => node.name).join(' › ') || group.name,
          familyLabel: browseFamily?.name || null,
        };
      })
      .sort((a, b) => a.pathLabel.localeCompare(b.pathLabel, 'pt-BR'));
  }, [browseFamilyId, childrenByParent, groupIndex, sector, groupFilter, groups, browseFamily, allowEmptyGroups]);

  const familyEmptyOptions = useMemo(() => {
    if (!browseFamilyId) return [] as GroupSelectOption[];
    const kids = childrenByParent.get(browseFamilyId) || [];
    return kids
      .filter((group) => group.is_family !== true)
      .filter((group) => !allowEmptyGroups && (groupIndex[group.id]?.count || 0) === 0)
      .filter(passesFilters)
      .map((group) => {
        const path = getGroupPath(groups, group.id);
        return {
          group,
          pathLabel: path.map((node) => node.name).join(' › ') || group.name,
          familyLabel: browseFamily?.name || null,
        };
      })
      .sort((a, b) => a.pathLabel.localeCompare(b.pathLabel, 'pt-BR'));
  }, [browseFamilyId, childrenByParent, groupIndex, sector, groupFilter, groups, browseFamily, allowEmptyGroups]);

  const filtered = useMemo(() => {
    // Com família aberta: só os filhos. Na raiz com busca: todas as folhas (atalho).
    // Na raiz sem busca: famílias + órfãos (montado no JSX).
    const source = browseFamilyId
      ? familyLeafOptions
      : (search.trim() ? selectableGroups : orphanLeaves);
    if (!search.trim()) return source;
    const hits = source.filter(({ group, pathLabel }) =>
      searchMatchesAllTerms(
        search,
        pathLabel,
        group.description,
        groupIndex[group.id]?.searchBlob,
        browseFamily?.name,
      ));
    return rankBySearchScore(
      hits,
      search,
      ({ pathLabel }) => pathLabel,
      ({ group }) => group.description,
      ({ group }) => groupIndex[group.id]?.searchBlob,
    );
  }, [browseFamilyId, familyLeafOptions, orphanLeaves, selectableGroups, search, groupIndex, browseFamily]);

  const { visible: visibleOptions, capped, totalMatched, cap } = useMemo(
    () => capSearchResults(filtered, SEARCH_RENDER_CAP),
    [filtered],
  );
  const filteredEmpty = useMemo(() => {
    // Com busca na raiz, também acha grupo-folha vazio que tem família (antes só
    // os órfãos apareciam e "20mm" dava "Nenhum resultado").
    const pool = browseFamilyId ? familyEmptyOptions : (search.trim() ? emptyGroups : orphanEmpty);
    return search.trim()
      ? pool.filter(({ group, pathLabel }) => searchMatchesAllTerms(search, pathLabel, group.description, browseFamily?.name))
      : pool;
  }, [browseFamilyId, familyEmptyOptions, orphanEmpty, emptyGroups, search, browseFamily]);

  const filteredFamilies = useMemo(() => {
    if (browseFamilyId || search.trim()) return [] as ProductGroup[];
    return familyRoots;
  }, [browseFamilyId, search, familyRoots]);

  const sections = useMemo(() => {
    // Cascata: na raiz sem busca as folhas órfãs ficam numa seção; com busca
    // (ou dentro da família) as opções já vêm filtradas.
    if (browseFamilyId) {
      return [{ key: browseFamilyId, label: browseFamily?.name || 'Larguras', options: visibleOptions }];
    }
    if (search.trim()) {
      const byFamily = new Map<string, { label: string; options: GroupSelectOption[] }>();
      for (const option of visibleOptions) {
        const key = option.familyLabel || '__SEM_FAMILIA__';
        const section = byFamily.get(key) || {
          label: option.familyLabel || 'Grupos sem família',
          options: [],
        };
        section.options.push(option);
        byFamily.set(key, section);
      }
      return Array.from(byFamily.entries())
        .map(([key, section]) => ({ key, ...section }))
        .sort((a, b) => {
          if (a.key === '__SEM_FAMILIA__') return 1;
          if (b.key === '__SEM_FAMILIA__') return -1;
          return a.label.localeCompare(b.label, 'pt-BR');
        });
    }
    if (visibleOptions.length === 0) return [];
    return [{ key: '__SEM_FAMILIA__', label: 'Grupos sem família', options: visibleOptions }];
  }, [browseFamilyId, browseFamily, visibleOptions, search]);

  const selectedGroup = useMemo(() => {
    if (selectedGroupId) {
      const byId = groups.find((group) => group.id === selectedGroupId);
      if (byId) return byId;
    }
    if (!value.trim()) return undefined;
    return groups.find((group) =>
      group.name.trim().localeCompare(value.trim(), 'pt-BR', { sensitivity: 'base' }) === 0);
  }, [groups, value, selectedGroupId]);
  const selectedIsContainer = !!selectedGroup && parentIds.has(selectedGroup.id);
  const selectedHasActiveProduct = !!selectedGroup && (groupIndex[selectedGroup.id]?.count || 0) > 0;
  const selectedOption = selectedGroup
    ? selectableGroups.find(option => option.group.id === selectedGroup.id)
      || emptyGroups.find(option => option.group.id === selectedGroup.id)
    : null;
  const selectedSummary = selectedGroup ? groupIndex[selectedGroup.id] : undefined;

  const chooseGroup = (group: ProductGroup) => {
    const path = getGroupPath(groups, group.id).map((node) => node.name).join(' › ') || group.name;
    // Ordem intencional: primeiro preserva o contrato por nome; depois entrega o
    // UUID/metadados para consumidores novos persistirem a identidade estável.
    // Em tiras, folhas "25MM" usam o path completo no value pra não colidir.
    onChange(groupFilter ? path : group.name);
    onGroupSelect?.(group, path);
    setOpen(false);
    setSearch('');
    setBrowseFamilyId(null);
  };

  const selectedPathLabel = selectedOption?.pathLabel
    || (selectedGroup
      ? getGroupPath(groups, selectedGroup.id).map((n) => n.name).join(' › ')
      : '');

  return (
    <div>
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <Popover open={open} onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) {
          setSearch('');
          setBrowseFamilyId(null);
        }
      }}>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" role="combobox" aria-expanded={open} aria-busy={catalogPending} className={cn('mt-1 h-auto min-h-11 w-full justify-between text-sm font-normal', triggerClassName)}>
            <span className={cn('min-w-0 truncate text-left', !value && !selectedGroupId && 'text-muted-foreground')}>
              {selectedPathLabel || value || 'Selecionar material...'}
            </span>
            {selectedIsContainer && (
              <Badge variant="outline" className="ml-auto mr-2 h-5 shrink-0 text-[10px] text-warning">
                família
              </Badge>
            )}
            <ChevronsUpDown className="ml-2 h-3.5 w-3.5 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <SelectorPopover>
          <Command shouldFilter={false} label="Buscar família, grupo, SKU ou cor..." className={SELECTOR_COMMAND_CLASS}>
            <SearchLocatorStrip
              label="Localizar material"
              matchedCount={browseFamilyId ? totalMatched : (search.trim() ? totalMatched : familyRoots.length + orphanLeaves.length)}
              totalCount={selectableGroups.length}
              hasQuery={!!search.trim()}
              countText={locatorCountText(catalogPending, catalogFailed)}
            />
            {browseFamily && !catalogPending && !catalogFailed && (
              <button
                type="button"
                className="flex min-h-11 w-full shrink-0 items-center gap-2 border-b border-foreground/10 px-3 py-2 text-left text-xs font-semibold hover:bg-muted/40"
                onClick={() => { setBrowseFamilyId(null); setSearch(''); }}
              >
                <ChevronsUpDown className="h-3.5 w-3.5 rotate-90 opacity-60" />
                {browseFamily.name}
                <span className="ml-auto font-normal text-muted-foreground">voltar · escolher largura</span>
              </button>
            )}
            <CommandInput placeholder="Buscar família, grupo, SKU ou cor..." value={search} onValueChange={setSearch} disabled={catalogPending || catalogFailed} />
            <CommandList ref={listRef} className={SELECTOR_LIST_CLASS}>
              {catalogPending ? (
                <SelectorPending label="Carregando materiais…" />
              ) : catalogFailed ? (
                <SelectorFailed
                  label="Não foi possível carregar os materiais"
                  onRetry={() => {
                    void groupsQuery.refetch();
                    void productsQuery.refetch();
                  }}
                />
              ) : (
              <>
              <CommandEmpty>
                {search ? (
                  <SearchMiss term={search} onClear={() => setSearch('')} />
                ) : browseFamilyId ? (
                  'Nenhuma largura/grupo com itens nesta família'
                ) : (
                  'Nenhum grupo-folha encontrado'
                )}
              </CommandEmpty>
              {filteredFamilies.length > 0 && (
                <CommandGroup heading="Famílias · escolha para ver as larguras">
                  {filteredFamilies.map((family) => {
                    const kids = childrenByParent.get(family.id) || [];
                    const withSku = kids.filter((k) => (groupIndex[k.id]?.count || 0) > 0).length;
                    return (
                      <CommandItem
                        key={family.id}
                        value={`__familia__${family.id}`}
                        onSelect={() => { setBrowseFamilyId(family.id); setSearch(''); }}
                        className="min-h-11 items-start py-2"
                      >
                        <ChevronsUpDown className="mr-2 mt-0.5 h-4 w-4 shrink-0 -rotate-90 opacity-50" />
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <span className="block truncate text-sm font-medium">{family.name}</span>
                          <span className="block text-xs text-muted-foreground tabular-nums">
                            {kids.length} bitola{kids.length !== 1 ? 's' : ''}
                            {' · '}{withSku} com estoque
                          </span>
                        </div>
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              )}
              {sections.map(section => (
                <CommandGroup
                  key={section.key}
                  heading={browseFamilyId
                    ? 'Larguras / grupos desta família'
                    : section.key === '__SEM_FAMILIA__'
                      ? section.label
                      : `${section.label} · família`}
                >
                  {section.options.map(({ group, pathLabel }) => {
                    const summary = groupIndex[group.id];
                    const selected = selectedGroup?.id === group.id;
                    const leafLabel = browseFamilyId ? group.name : pathLabel;
                    return (
                      <CommandItem
                        key={group.id}
                        value={pathLabel}
                        onSelect={() => chooseGroup(group)}
                        className="min-h-11 items-start py-2"
                        data-selector-selected={selected ? 'true' : undefined}
                      >
                        <Check className={cn('mr-2 mt-0.5 h-4 w-4 shrink-0', selected ? 'opacity-100' : 'opacity-0')} />
                        <div className="min-w-0 flex-1 space-y-1">
                          <span className="block truncate text-sm font-medium"><HighlightMatch text={leafLabel} term={search} /></span>
                          {summary ? (
                            <div className="space-y-1">
                              <span className="block text-xs text-muted-foreground tabular-nums">
                                {summary.count} produto{summary.count !== 1 ? 's' : ''}
                                {' · '}{summary.colors.length} cor{summary.colors.length !== 1 ? 'es' : ''}
                                {Number(group.dimensions_width) > 0 ? ` · ${Number(group.dimensions_width)} ${group.dimensions_unit || 'mm'}` : ''}
                              </span>
                              {summary.colors.length > 0 && (
                                <div className="flex flex-wrap gap-1">
                                  {summary.colors.slice(0, 5).map(color => (
                                    <Badge key={color} variant="outline" className="h-5 max-w-28 truncate px-1.5 text-[10px] font-normal">
                                      {color}
                                    </Badge>
                                  ))}
                                  {summary.colors.length > 5 && (
                                    <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
                                      +{summary.colors.length - 5}
                                    </Badge>
                                  )}
                                </div>
                              )}
                            </div>
                          ) : group.description ? (
                            <span className="block truncate text-xs text-muted-foreground">{group.description}</span>
                          ) : (
                            <span className="block text-xs text-warning">
                              {allowEmptyGroups
                                ? 'Sem SKU ainda · o SKU é criado ao salvar o pedido'
                                : 'Sem produtos ativos'}
                            </span>
                          )}
                        </div>
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              ))}
              {capped && (
                <div className="px-2 py-1.5 text-xs text-muted-foreground">
                  {searchRefineHint(totalMatched, cap)}
                </div>
              )}
              {filteredEmpty.length > 0 && (
                <CommandGroup heading="Sem itens ativos · cadastre antes de usar">
                  {filteredEmpty.map(({ group, pathLabel }) => (
                    <CommandItem
                      key={group.id}
                      value={`__sem_itens__${group.id}`}
                      onSelect={() => {
                        setOpen(false);
                        setSearch('');
                        setBrowseFamilyId(null);
                        setGroupToFill(group);
                      }}
                      className="min-h-11 items-start py-2 text-muted-foreground"
                    >
                      <Plus className="mr-2 mt-0.5 h-4 w-4 shrink-0 opacity-60" />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <span className="block truncate text-sm"><HighlightMatch text={browseFamilyId ? group.name : pathLabel} term={search} /></span>
                        <span className="block text-xs text-warning">
                          0 itens · {group.is_color_agnostic ? 'Cadastrar itens' : 'Cadastrar cores'} →
                        </span>
                      </div>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              </>
              )}
            </CommandList>
          </Command>
        </SelectorPopover>
      </Popover>
      {groupToFill && (
        <GroupEditDialog
          open
          onOpenChange={(next) => { if (!next) setGroupToFill(null); }}
          group={groupToFill}
          initialTab={groupToFill.is_color_agnostic ? 'items' : 'colors'}
        />
      )}
      {selectedIsContainer && (
        <p className="mt-1 flex items-center gap-1 text-xs text-warning">
          <AlertTriangle className="h-3 w-3 shrink-0" weight="fill" />
          Escolha um grupo dentro da família {selectedGroup?.name}.
        </p>
      )}
      {selectedGroup && !selectedIsContainer && !selectedHasActiveProduct && !allowEmptyGroups && (
        <p className="mt-1 flex items-center gap-1 text-xs text-warning">
          <AlertTriangle className="h-3 w-3 shrink-0" weight="fill" />
          {selectedGroup.name} não possui item ativo. Cadastre ao menos um SKU/cor antes de usar este material.
        </p>
      )}
      {!selectedIsContainer && selectedSummary && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          <span className="mr-1 text-[11px] text-muted-foreground tabular-nums">
            {selectedSummary.count} produto{selectedSummary.count !== 1 ? 's' : ''}
            {' · '}{selectedSummary.colors.length} cor{selectedSummary.colors.length !== 1 ? 'es' : ''}
          </span>
          {selectedSummary.colors.slice(0, 4).map(color => (
            <Badge key={color} variant="outline" className="h-5 max-w-28 truncate px-1.5 text-[10px] font-normal">
              {color}
            </Badge>
          ))}
          {selectedSummary.colors.length > 4 && (
            <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
              +{selectedSummary.colors.length - 4}
            </Badge>
          )}
        </div>
      )}
    </div>
  );
}

/* ===== Sole Classification Badge =====
 * Mostra o tipo do solado (tradicional/palmilha_pronta/conjugado) + número
 * de conjugações/coligações cadastradas, ajudando o usuário a saber se o
 * solado está totalmente configurado.
 */
export function SoleClassificationBadge({ groupId, soleMaterial, process, products }: {
  groupId: string;
  soleMaterial: string;
  process: string;
  products: any[];
}) {
  // Pega a classificação do produto específico (não agrega o grupo — pode ter
  // variantes com tipos diferentes em teoria, embora a recomendação seja
  // separar em grupos próprios).
  const matchedProduct = products.find(p => {
    if (p.group_id !== groupId) return false;
    const n = (p.name || '').toLowerCase().trim();
    const m = (soleMaterial || '').toLowerCase().trim();
    return n === m || n.startsWith(m + ' ') || n.startsWith(m + '-');
  });
  const classification = (matchedProduct as any)?.sole_classification || 'tradicional';

  // Query auxiliar pra contar conjugações/coligações
  const { data: extras } = useQuery({
    queryKey: ['sole_extras', groupId],
    enabled: !!groupId,
    queryFn: async () => {
      const { count: conjCount } = await supabase
        .from('sole_size_conjugations')
        .select('id', { count: 'exact', head: true })
        .eq('sole_group_id', groupId);
      return { conjCount: conjCount || 0 };
    },
    staleTime: 5 * 60_000,
  });

  const styles = {
    tradicional: { bg: 'bg-emerald-50 dark:bg-emerald-950/30', border: 'border-emerald-200 dark:border-emerald-800', fg: 'text-emerald-700 dark:text-emerald-400', label: 'TRADICIONAL', hint: 'Cada número individual · palmilha cortada (dm²)' },
    palmilha_pronta: { bg: 'bg-violet-50 dark:bg-violet-950/30', border: 'border-violet-200 dark:border-violet-800', fg: 'text-violet-700 dark:text-violet-400', label: 'PALMILHA PRONTA', hint: 'Palmilha em un · coligação cor cabedal → palmilha' },
    conjugado: { bg: 'bg-amber-50 dark:bg-amber-950/30', border: 'border-amber-200 dark:border-amber-800', fg: 'text-amber-700 dark:text-amber-400', label: 'CONJUGADO', hint: 'Algumas numerações agrupadas (ex.: 33/34)' },
  } as const;
  const s = styles[classification as keyof typeof styles] || styles.tradicional;

  return (
    <div className={`p-3 rounded-md border-2 ${s.bg} ${s.border}`}>
      <div className="flex items-center gap-2 flex-wrap">
        <Check className={`h-3.5 w-3.5 ${s.fg}`} />
        <span className={`text-xs font-bold uppercase tracking-wider ${s.fg}`}>{s.label}</span>
        <span className="text-xs font-medium text-foreground">
          {soleMaterial}{process && ` • ${process}`}
        </span>
        {classification === 'conjugado' && extras && (
          <Badge variant="outline" className="text-xs h-5">
            {extras.conjCount} conjugação{extras.conjCount !== 1 ? 'ões' : ''} cadastrada{extras.conjCount !== 1 ? 's' : ''}
          </Badge>
        )}
      </div>
      <p className={`text-xs mt-1 ${s.fg} opacity-80`}>{s.hint}</p>
      {classification === 'conjugado' && extras?.conjCount === 0 && (
        <p className="text-xs mt-1 text-destructive font-semibold">
          ⚠ Nenhuma conjugação cadastrada — configure em Solados → editar este solado → aba Conjugações.
        </p>
      )}
    </div>
  );
}

/* ===== Sole Product Select (products from Solado groups — color-independent) ===== */
export function StrapGroupCombobox({ value, groups, onChange }: {
  value: string;
  groups: any[];
  onChange: (groupId: string) => void;
}) {
  const options = useMemo(
    () => groups.map((g: any) => ({ value: g.id as string, label: String(g.name || '') })),
    [groups],
  );
  return (
    <SearchableSelect
      value={value}
      onChange={onChange}
      options={options}
      placeholder="Grupo de material..."
      searchPlaceholder="Buscar tira/material..."
      searchLabel="Localizar grupo"
      emptyText="Nenhum grupo encontrado."
      className="h-8 w-[200px] px-2 text-xs"
    />
  );
}

export function SoleProductSelect({ label, value, onChange }: { label: string; value: string; onChange: (productName: string, groupId: string | null, productId?: string) => void }) {
  const { data, isPending, isError, refetch } = useSoleModels();
  const soleModels = useMemo(() => data ?? [], [data]);
  const catalogFailed = isError && data == null;
  const [open, setOpen] = useState(false);
  const listRef = useScrollSelectedOption();
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    if (!search.trim()) return soleModels;
    const hits = soleModels.filter((m) => searchMatchesAllTerms(search, m.name, m.sku, m.groupName));
    return rankBySearchScore(hits, search, (m) => m.name, (m) => m.sku, (m) => m.groupName);
  }, [soleModels, search]);
  const { visible, capped, totalMatched, cap } = useMemo(
    () => capSearchResults(filtered, SEARCH_RENDER_CAP),
    [filtered],
  );

  return (
    <div>
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setSearch(''); }}>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" role="combobox" aria-expanded={open} aria-busy={isPending} className="mt-1 h-auto min-h-11 w-full justify-between text-left text-sm font-normal">
            <span className={cn('min-w-0 flex-1 truncate', !value && 'text-muted-foreground')}>{value || 'Selecionar solado...'}</span>
            <ChevronsUpDown className="ml-2 h-3.5 w-3.5 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <SelectorPopover>
          <Command shouldFilter={false} label="Buscar solado..." className={SELECTOR_COMMAND_CLASS}>
            <SearchLocatorStrip
              label="Localizar solado"
              matchedCount={totalMatched}
              totalCount={soleModels.length}
              hasQuery={!!search.trim()}
              countText={locatorCountText(isPending, catalogFailed)}
            />
            <CommandInput placeholder="Buscar solado..." value={search} onValueChange={setSearch} disabled={isPending || catalogFailed} />
            <CommandList ref={listRef} className={SELECTOR_LIST_CLASS}>
              {isPending ? (
                <SelectorPending label="Carregando solados…" />
              ) : catalogFailed ? (
                <SelectorFailed label="Não foi possível carregar os solados" onRetry={() => { void refetch(); }} />
              ) : (
                <>
                  <CommandEmpty>
                    {search ? (
                      <SearchMiss term={search} onClear={() => setSearch('')} />
                    ) : (
                      'Nenhum solado encontrado nos grupos de solado.'
                    )}
                  </CommandEmpty>
                  <CommandGroup heading="Modelos de solado">
                    {visible.map((m) => (
                      <CommandItem key={m.id} value={m.id} onSelect={() => { onChange(m.name, m.group_id, m.id); setOpen(false); setSearch(''); }} className="min-h-11 items-start py-2" data-selector-selected={value === m.name ? 'true' : undefined}>
                        <Check className={cn("mr-2 mt-0.5 h-4 w-4 shrink-0", value === m.name ? "opacity-100" : "opacity-0")} />
                        <div className="flex min-w-0 flex-col">
                          <span className="truncate text-sm font-medium"><HighlightMatch text={m.name} term={search} /></span>
                          <span className="text-xs text-muted-foreground">
                            {m.groupName} • {m.variantCount} cor{m.variantCount !== 1 ? 'es' : ''} • Estoque total: {m.totalStock.toLocaleString('pt-BR')}
                          </span>
                        </div>
                      </CommandItem>
                    ))}
                    {capped && (
                      <div className="px-2 py-1.5 text-xs text-muted-foreground">
                        {searchRefineHint(totalMatched, cap)}
                      </div>
                    )}
                  </CommandGroup>
                </>
              )}
            </CommandList>
          </Command>
        </SelectorPopover>
      </Popover>
    </div>
  );
}

type DirectComponentProductRow = {
  id: string;
  name: string;
  sku?: string | null;
  unit_price?: number | null;
  unit?: string | null;
  color?: string | null;
  group_id?: string | null;
  active?: boolean | null;
  product_groups?: { name?: string | null } | null;
  groupName: string;
};

export function DirectComponentSelect({
  label,
  value,
  onChange,
  fallbackLabel,
  fallbackGroupLabel,
}: {
  label: string;
  value: string;
  onChange: (productId: string, productName: string, unitPrice: number, unit: string) => void;
  /** Snapshot `product_name` do JSONB — usado quando o produto sumiu/está inativo. */
  fallbackLabel?: string;
  /** Snapshot `group_name` — subtítulo quando o produto vivo não resolve o grupo. */
  fallbackGroupLabel?: string;
}) {
  const { data, isPending, isError, refetch } = useQuery({
    // Inclui o value atual mesmo inativo: senão a ficha mostra "Selecionar item…"
    // em branco enquanto o SQL ainda debita o SKU (JOIN sem filtro active).
    queryKey: ['products_direct_components_all', value || null],
    queryFn: async (): Promise<DirectComponentProductRow[]> => {
      // Trazemos tudo que está ativo (+ o product_id já pinado na ficha, mesmo
      // inativo). Solados/cabedais/forrações/palmilhas/tiras têm os próprios
      // seletores em outras seções, mas acessórios (e elásticos) entram aqui —
      // NÃO filtramos por category; a busca por nome cobre.
      let q = supabase
        .from('products')
        .select('id, name, sku, unit_price, unit, color, group_id, active, product_groups!products_group_id_fkey(name)')
        .order('name');
      q = value
        ? q.or(`active.eq.true,id.eq.${value}`)
        : q.eq('active', true);
      const { data, error } = await q;
      if (error) throw error;
      return (data || []).map((p) => ({
        id: p.id,
        name: p.name,
        sku: p.sku,
        unit_price: p.unit_price,
        unit: p.unit,
        color: p.color,
        group_id: p.group_id,
        active: p.active,
        product_groups: p.product_groups,
        groupName: (p.product_groups?.name || '').toString(),
      }));
    },
  });
  const products = useMemo(() => data ?? [], [data]);
  const catalogFailed = isError && data == null;

  // Um seletor só de SKU: débito já exige product_id; o grupo é metadado derivado.
  const activeItems = useMemo(
    () => products.filter((p) => p.active !== false),
    [products],
  );

  const selected = products.find((p) => p.id === value);
  const resolve = resolveDirectComponentSelection({
    value,
    selected,
    fallbackLabel,
  });

  const [open, setOpen] = useState(false);
  const listRef = useScrollSelectedOption();
  const [search, setSearch] = useState('');

  const filteredItems = useMemo(() => {
    if (!search.trim()) return activeItems;
    const hits = activeItems.filter((p) =>
      searchMatchesAllTerms(search, p.name, p.sku, p.color, p.groupName),
    );
    return rankBySearchScore(
      hits,
      search,
      (p) => p.name,
      (p) => p.sku,
      (p) => p.color,
      (p) => p.groupName,
    );
  }, [activeItems, search]);
  const itemCap = useMemo(
    () => capSearchResults(filteredItems, SEARCH_RENDER_CAP),
    [filteredItems],
  );

  // Enquanto a query não responde, o id gravado ainda não está na lista.
  // Tratar isso como "removido" piscava o aviso de produto apagado.
  const unresolved = !isPending && !catalogFailed && resolve.status !== 'ok' && !!value;
  const itemTitle = isPending && !selected
    ? (fallbackLabel || 'Carregando…')
    : unresolved
    ? resolve.label
    : (selected && selected.active !== false
      ? `${selected.name}${selected.color ? ` (${selected.color})` : ''}`
      : 'Selecionar item...');
  const groupSubtitle = unresolved
    ? (fallbackGroupLabel || selected?.groupName || '').toString().trim()
    : (selected?.groupName || fallbackGroupLabel || '').toString().trim();

  return (
    <div>
      <Label className="text-xs text-muted-foreground">{label}</Label>
      {unresolved && (
        <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400 flex items-start gap-1">
          <AlertTriangle className="h-3 w-3 mt-0.5 shrink-0" />
          <span>
            {resolve.status === 'inactive'
              ? 'Produto inativo no estoque — ainda entra no consumo SQL. Reative o SKU ou troque o componente.'
              : 'Produto apagado do estoque — a ficha ainda guarda o vínculo no JSON. Religue em Diagnósticos → Consumo ou escolha outro item.'}
          </span>
        </p>
      )}
      <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setSearch(''); }}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            aria-busy={isPending}
            className={cn(
              'mt-1 h-auto min-h-11 w-full justify-between py-1.5 text-sm font-normal',
              unresolved && 'border-amber-500/60 text-amber-800 dark:text-amber-300',
            )}
          >
            <span className="min-w-0 flex-1 text-left">
              <span className="block truncate">{itemTitle}</span>
              {groupSubtitle ? (
                <span className="block truncate text-[11px] text-muted-foreground font-normal">
                  {groupSubtitle}
                </span>
              ) : null}
            </span>
            <ChevronsUpDown className="ml-2 h-3.5 w-3.5 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <SelectorPopover>
          <Command shouldFilter={false} label="Buscar item por nome, SKU, cor ou grupo..." className={SELECTOR_COMMAND_CLASS}>
            <SearchLocatorStrip
              label="Localizar item"
              matchedCount={itemCap.totalMatched}
              totalCount={activeItems.length}
              hasQuery={!!search.trim()}
              countText={locatorCountText(isPending, catalogFailed)}
            />
            <CommandInput
              placeholder="Buscar item por nome, SKU, cor ou grupo..."
              value={search}
              onValueChange={setSearch}
              disabled={isPending || catalogFailed}
            />
            <CommandList ref={listRef} className={SELECTOR_LIST_CLASS}>
              {isPending ? (
                <SelectorPending label="Carregando itens…" />
              ) : catalogFailed ? (
                <SelectorFailed label="Não foi possível carregar os itens" onRetry={() => { void refetch(); }} />
              ) : (
              <>
              <CommandEmpty>
                {search ? (
                  <SearchMiss term={search} onClear={() => setSearch('')} />
                ) : (
                  'Nenhum item ativo no estoque.'
                )}
              </CommandEmpty>
              <CommandGroup heading="Itens (SKU)">
                {itemCap.visible.map((p) => (
                  <CommandItem
                    key={p.id}
                    value={p.id}
                    className="min-h-11 items-start py-2"
                    data-selector-selected={value === p.id ? 'true' : undefined}
                    onSelect={() => {
                      const unit = (p.unit || '').toString().trim();
                      onChange(p.id, p.name, Number(p.unit_price || 0), unit);
                      setOpen(false);
                      setSearch('');
                    }}
                  >
                    <Check className={cn('mr-2 h-4 w-4', value === p.id ? 'opacity-100' : 'opacity-0')} />
                    <div className="flex min-w-0 flex-col">
                      <span className="text-sm">
                        <HighlightMatch text={`${p.name}${p.color ? ` (${p.color})` : ''}`} term={search} />
                        {p.unit ? (
                          <span className="text-xs text-muted-foreground font-mono ml-1">[{p.unit}]</span>
                        ) : null}
                      </span>
                      {p.groupName ? (
                        <span className="text-[11px] text-muted-foreground">
                          <HighlightMatch text={p.groupName} term={search} />
                        </span>
                      ) : null}
                      {p.sku ? (
                        <span className="text-xs text-muted-foreground font-mono">
                          <HighlightMatch text={p.sku} term={search} />
                        </span>
                      ) : null}
                    </div>
                  </CommandItem>
                ))}
                {itemCap.capped && (
                  <div className="px-2 py-1.5 text-xs text-muted-foreground">
                    {searchRefineHint(itemCap.totalMatched, itemCap.cap)}
                  </div>
                )}
              </CommandGroup>
              </>
              )}
            </CommandList>
          </Command>
        </SelectorPopover>
      </Popover>
    </div>
  );
}

/**
 * @deprecated Q11-a revertido: Engineering usa DirectComponentSelect (SKU obrigatório).
 * Mantido só se algum call-site legado ainda listar grupos.
 */
export function DirectComponentGroupSelect({
  label,
  groupId,
  groupName,
  onChange,
}: {
  label: string;
  groupId: string | null | undefined;
  groupName?: string | null;
  onChange: (groupId: string, groupName: string, unit: string) => void;
}) {
  const { data, isPending, isError, refetch } = useQuery({
    queryKey: ['direct_component_groups_active'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('products')
        .select('group_id, unit, product_groups!products_group_id_fkey(id, name)')
        .eq('active', true)
        .not('group_id', 'is', null);
      if (error) throw error;
      const m = new Map<string, { id: string; name: string; unit: string }>();
      for (const row of data || []) {
        const g = (row as { product_groups?: { id?: string; name?: string } | null }).product_groups;
        const gid = g?.id || (row as { group_id?: string }).group_id;
        const gname = g?.name;
        if (!gid || !gname || m.has(gid)) continue;
        m.set(gid, {
          id: gid,
          name: gname,
          unit: ((row as { unit?: string }).unit || 'un').toString().trim() || 'un',
        });
      }
      return [...m.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' }));
    },
    staleTime: 60_000,
  });
  const groups = useMemo(() => data ?? [], [data]);
  const catalogFailed = isError && data == null;

  const [open, setOpen] = useState(false);
  const listRef = useScrollSelectedOption();
  const [search, setSearch] = useState('');
  const filtered = useMemo(() => {
    if (!search.trim()) return groups;
    const hits = groups.filter((g) => searchMatchesAllTerms(search, g.name));
    return rankBySearchScore(hits, search, (g) => g.name);
  }, [groups, search]);
  const cap = useMemo(() => capSearchResults(filtered, SEARCH_RENDER_CAP), [filtered]);
  const selected = groups.find((g) => g.id === groupId);
  const trigger = selected?.name || groupName || 'Selecionar grupo…';

  return (
    <div>
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <p className="mt-0.5 text-[11px] text-muted-foreground">
        Só o grupo — a cor do item sai do pedido na hora do envio.
      </p>
      <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setSearch(''); }}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            aria-busy={isPending}
            className="mt-1 h-auto min-h-11 w-full justify-between text-sm font-normal"
          >
            <span className="truncate">{trigger}</span>
            <ChevronsUpDown className="ml-2 h-3.5 w-3.5 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <SelectorPopover>
          <Command shouldFilter={false} label="Buscar grupo de componente…" className={SELECTOR_COMMAND_CLASS}>
            <SearchLocatorStrip
              label="Localizar grupo"
              matchedCount={cap.totalMatched}
              totalCount={groups.length}
              hasQuery={!!search.trim()}
              countText={locatorCountText(isPending, catalogFailed)}
            />
            <CommandInput placeholder="Buscar grupo…" value={search} onValueChange={setSearch} disabled={isPending || catalogFailed} />
            <CommandList ref={listRef} className={SELECTOR_LIST_CLASS}>
              {isPending ? (
                <SelectorPending label="Carregando grupos…" />
              ) : catalogFailed ? (
                <SelectorFailed label="Não foi possível carregar os grupos" onRetry={() => { void refetch(); }} />
              ) : (
              <>
              <CommandEmpty>
                {search ? (
                  <SearchMiss term={search} onClear={() => setSearch('')} />
                ) : (
                  'Nenhum grupo com item ativo.'
                )}
              </CommandEmpty>
              <CommandGroup heading="Grupos">
                {cap.visible.map((g) => (
                  <CommandItem
                    key={g.id}
                    value={g.id}
                    className="min-h-11"
                    data-selector-selected={groupId === g.id ? 'true' : undefined}
                    onSelect={() => {
                      onChange(g.id, g.name, g.unit);
                      setOpen(false);
                      setSearch('');
                    }}
                  >
                    <Check className={cn('mr-2 h-4 w-4', groupId === g.id ? 'opacity-100' : 'opacity-0')} />
                    <span className="text-sm"><HighlightMatch text={g.name} term={search} /></span>
                  </CommandItem>
                ))}
                {cap.capped && (
                  <div className="px-2 py-1.5 text-xs text-muted-foreground">
                    {searchRefineHint(cap.totalMatched, cap.cap)}
                  </div>
                )}
              </CommandGroup>
              </>
              )}
            </CommandList>
          </Command>
        </SelectorPopover>
      </Popover>
    </div>
  );
}

/* ===== BOM / Materials ===== */
/**
 * Editor inline de NCM por produto.
 * - Validação leve: 8 dígitos + capítulo NCM válido (01-99 — captulos com 00,
 *   98, 99 são reservados e geralmente bloqueiam emissão)
 * - Mostra histórico das últimas 3 mudanças (audit log via ncm_change_log)
 * - Atualiza products.ncm direto, trigger DB grava no log automaticamente
 */
export function NcmInlineEditor({ productId, currentNcm }: { productId: string; currentNcm: string }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(currentNcm);

  useEffect(() => { if (open) setValue(currentNcm); }, [open, currentNcm]);

  // Histórico de mudanças (carregado só quando o popover abre)
  const { data: history = [] } = useQuery({
    queryKey: ['ncm_change_log', productId],
    enabled: open,
    queryFn: async () => {
      const { data } = await (supabase as any)
        .from('ncm_change_log')
        .select('old_ncm, new_ncm, changed_at, changed_by')
        .eq('product_id', productId)
        .order('changed_at', { ascending: false })
        .limit(3);
      return (data || []) as Array<{ old_ncm: string | null; new_ncm: string | null; changed_at: string; changed_by: string | null }>;
    },
    staleTime: 30_000,
  });

  const cleaned = value.replace(/\D/g, '');
  const isFormatValid = !cleaned || /^\d{8}$/.test(cleaned);
  // Capítulo NCM = primeiros 2 dígitos. 00, 98, 99 são reservados/inválidos.
  const chapter = cleaned.slice(0, 2);
  const isChapterValid = !cleaned || (cleaned.length === 8 && chapter !== '00' && chapter !== '99');
  const willBeValid = isFormatValid && isChapterValid;

  const save = useMutation({
    mutationFn: async () => {
      if (cleaned && !willBeValid) {
        throw new Error('NCM inválido: precisa 8 dígitos e capítulo válido (01-98).');
      }
      const { error } = await supabase
        .from('products')
        .update({ ncm: cleaned || null } as any)
        .eq('id', productId);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sheet_materials'] });
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['ncm_change_log', productId] });
      toast.success('NCM atualizado.');
      setOpen(false);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const isCurrentValid = !currentNcm || /^\d{8}$/.test(currentNcm);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            'px-1.5 py-0.5 rounded text-xs font-mono w-full text-left hover:bg-muted transition-colors',
            !isCurrentValid && 'text-warning bg-warning/10',
            !currentNcm && 'text-muted-foreground/60 italic',
          )}
          title={currentNcm ? (isCurrentValid ? 'Clique pra editar NCM' : 'NCM inválido — clique pra corrigir') : 'Clique pra adicionar NCM'}
        >
          {currentNcm || '+ NCM'}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-3 space-y-2">
        <Label className="text-xs uppercase tracking-wider font-bold">NCM (8 dígitos)</Label>
        <Input
          autoFocus
          value={value}
          onChange={e => setValue(e.target.value)}
          placeholder="00000000"
          maxLength={20}
          className={cn('font-mono text-sm h-8', !willBeValid && 'border-destructive')}
          onKeyDown={e => { if (e.key === 'Enter') save.mutate(); if (e.key === 'Escape') setOpen(false); }}
        />
        {cleaned && !isFormatValid && (
          <p className="text-xs text-destructive">⚠ NCM precisa ter exatamente 8 dígitos (atual: {cleaned.length})</p>
        )}
        {cleaned && isFormatValid && !isChapterValid && (
          <p className="text-xs text-destructive">⚠ Capítulo "{chapter}" é reservado/inválido. Use 01-97.</p>
        )}
        {!cleaned && (
          <p className="text-xs text-muted-foreground">
            Usado na emissão de NF-e. Validação: 8 dígitos numéricos + capítulo válido (01-97).
          </p>
        )}
        {history.length > 0 && (
          <div className="pt-2 border-t space-y-1">
            <Label className="text-xs uppercase tracking-wider font-bold text-muted-foreground">Últimas mudanças</Label>
            {history.map((h, i) => (
              <div key={i} className="text-xs font-mono text-muted-foreground">
                <span>{new Date(h.changed_at).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' })} · </span>
                <span>{h.old_ncm || '—'} → <strong className="text-foreground">{h.new_ncm || '—'}</strong></span>
              </div>
            ))}
          </div>
        )}
        <div className="flex justify-end gap-1.5 pt-1">
          <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setOpen(false)}>Cancelar</Button>
          <Button size="sm" className="h-7 text-xs" onClick={() => save.mutate()} disabled={save.isPending || (!!cleaned && !willBeValid)}>
            {save.isPending ? 'Salvando…' : 'Salvar'}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
