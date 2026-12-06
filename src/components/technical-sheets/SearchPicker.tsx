import { useMemo, useState, type ReactNode } from 'react';
import { Check, CaretUpDown as ChevronsUpDown, X } from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { HighlightMatch } from '@/components/ui/highlight-match';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { SearchLocatorStrip } from '@/components/ui/searchable-select';
import { supabase } from '@/integrations/supabase/client';
import {
  SEARCH_RENDER_CAP,
  capSearchResults,
  rankBySearchScore,
  searchMatchesAllTerms,
  searchRefineHint,
  normalizeForSearch,
} from '@/lib/searchUtils';
import { cn } from '@/lib/utils';

/* ───────── Amostras de cor ───────── */

/**
 * Aproximação VISUAL por nome, usada só quando o cadastro `colors` não tem hex
 * nem imagem (hoje nenhuma cor tem). Não grava nada; serve para o olho achar a cor.
 */
const NAME_HEX: Array<[string, string]> = [
  ['off white', '#f3efe6'], ['branc', '#ffffff'], ['preto', '#1c1c1c'], ['prata', '#c4c7cc'], ['dourad', '#c9a227'],
  ['champagne', '#e6d3a8'], ['cobre', '#b8693d'], ['bronze', '#a0702f'], ['rose gold', '#d9a58c'], ['rose', '#e8a1b4'],
  ['rosado', '#f0b6c1'], ['rosa', '#ec8fb0'], ['pink', '#ee5a9b'], ['vermelho', '#c62828'], ['vinho', '#6d1f2f'],
  ['laranja', '#ef7d22'], ['amarelo', '#f2c200'], ['mostarda', '#c99a1c'], ['verde', '#2f8a4f'], ['mint', '#9fe3c3'],
  ['oliva', '#6b6b2e'], ['azul', '#2d5fb4'], ['marinho', '#1a2a52'], ['turquesa', '#2bb5b0'], ['roxo', '#6a3d9a'],
  ['lilas', '#b9a1d8'], ['nude', '#e1b99a'], ['bege', '#d9c3a0'], ['areia', '#d8c7a4'], ['palha', '#e0cf9f'],
  ['caramelo', '#b86b2b'], ['tan', '#b88a5a'], ['whisky', '#a8641f'], ['carvalho', '#8a5a2b'], ['cogumelo', '#a39382'],
  ['capuccino', '#8c6a4f'], ['cappuccino', '#8c6a4f'], ['cafe', '#5a3a26'], ['marrom', '#5d3a1a'], ['chocolate', '#4a2c17'],
  ['rocha', '#8b8680'], ['cinza', '#8a8d91'], ['grafite', '#4b4e53'], ['chumbo', '#55595e'], ['cristal', '#e8f1f6'],
  ['glow', '#c8f7a8'], ['metal', '#aeb4bb'],
];

function hexFromName(name: string): string | null {
  const key = normalizeForSearch(name);
  for (const [token, hex] of NAME_HEX) if (key.includes(token)) return hex;
  return null;
}


export interface ColorSwatchInfo { hex?: string | null; image?: string | null }

/** Nome da cor → amostra (hex/imagem) do cadastro `colors`. Somente leitura, cache de 10 min. */
export function useColorSwatches(): (name?: string | null) => ColorSwatchInfo | null {
  const { data } = useQuery({
    queryKey: ['colors_swatches'],
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const { data: rows, error } = await supabase
        .from('colors')
        .select('nome, referencia_hex, imagem_swatch')
        .eq('status', 'ativo');
      if (error) throw error;
      const map = new Map<string, ColorSwatchInfo>();
      (rows || []).forEach((r) => {
        const key = normalizeForSearch(r.nome);
        if (key) map.set(key, { hex: r.referencia_hex || null, image: r.imagem_swatch || null });
      });
      return map;
    },
  });
  return (name) => {
    if (!name) return null;
    if (!data) { const g = hexFromName(name); return g ? { hex: g } : null; }
    const registered = (info: ColorSwatchInfo | null | undefined) =>
      (info && (info.hex || info.image)) ? info : null;
    const direct = registered(data.get(normalizeForSearch(name)));
    if (direct) return direct;
    // "NAPA SOFT · NEW TAN" / "Elástico (PRATA)": tenta a última parte e o que está entre parênteses.
    const paren = /\(([^)]+)\)\s*$/.exec(name)?.[1];
    const tail = name.split(/[·\-–|]/).pop();
    const byPart = registered(paren ? data.get(normalizeForSearch(paren)) : null) || registered(tail ? data.get(normalizeForSearch(tail)) : null);
    if (byPart) return byPart;
    const guess = hexFromName(paren || tail || name);
    return guess ? { hex: guess } : null;
  };
}

export function ColorSwatch({ info, className }: { info: ColorSwatchInfo | null | undefined; className?: string }) {
  const base = 'inline-block h-5 w-5 shrink-0 rounded-full border border-foreground/15';
  if (info?.image) {
    return <span aria-hidden className={cn(base, 'bg-cover bg-center', className)} style={{ backgroundImage: `url(${info.image})` }} />;
  }
  if (info?.hex) {
    return <span aria-hidden className={cn(base, className)} style={{ backgroundColor: info.hex }} />;
  }
  return <span aria-hidden className={cn(base, 'border-dashed bg-muted', className)} />;
}

/* ───────── Seletor com busca (mesmo padrão do painel "Adicionar referência") ───────── */

export interface SearchPickerOption {
  id: string;
  label: string;
  /** Segunda linha (grupo, medidas, estoque…). */
  subtitle?: string | null;
  /** Texto mono pequeno (SKU/código). */
  code?: string | null;
  /** Nome de cor → amostra automática; ou passe `swatch` pronto. */
  colorName?: string | null;
  swatch?: ColorSwatchInfo | null;
  imageUrl?: string | null;
  /** Etiqueta à direita, ex.: "já na ficha". */
  badge?: string | null;
  /** Bloqueia a escolha (ex.: já na ficha). */
  disabled?: boolean;
  /** Termos extras buscáveis. */
  keywords?: string | null;
}

export function SearchPicker({
  label,
  hideLabel,
  value,
  options,
  onChange,
  placeholder = 'Selecionar…',
  searchPlaceholder = 'Buscar por nome, código ou cor…',
  noneLabel,
  disabled,
  className,
  triggerClassName,
  emptyText = 'Nada encontrado.',
  heading,
  fallbackLabel,
  footer,
}: {
  label: string;
  hideLabel?: boolean;
  value: string | null | undefined;
  options: readonly SearchPickerOption[];
  onChange: (id: string | null, option: SearchPickerOption | null) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  /** Mostra a opção que limpa a escolha. */
  noneLabel?: string;
  disabled?: boolean;
  className?: string;
  triggerClassName?: string;
  emptyText?: string;
  heading?: string;
  /** Texto do botão quando o valor não está nas opções (ex.: produto inativo). */
  fallbackLabel?: string | null;
  footer?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const swatchOf = useColorSwatches();

  const selected = options.find((o) => o.id === value) || null;
  const filtered = useMemo(() => {
    if (!search.trim()) return options;
    const hits = options.filter((o) => searchMatchesAllTerms(search, o.label, o.subtitle, o.code, o.colorName, o.keywords));
    return rankBySearchScore(hits, search, (o) => o.label, (o) => o.code, (o) => o.colorName, (o) => o.subtitle);
  }, [options, search]);
  const cap = useMemo(() => capSearchResults([...filtered], SEARCH_RENDER_CAP), [filtered]);

  const lead = (o: SearchPickerOption | null) => {
    if (!o) return null;
    if (o.imageUrl) return <img src={o.imageUrl} alt="" className="h-8 w-8 shrink-0 rounded-md border object-cover" loading="lazy" />;
    const sw = o.swatch ?? (o.colorName ? swatchOf(o.colorName) : null);
    if (o.swatch || o.colorName) return <ColorSwatch info={sw} />;
    return null;
  };

  return (
    <div className={className}>
      {!hideLabel && <Label className="text-xs text-muted-foreground">{label}</Label>}
      <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setSearch(''); }}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            aria-label={hideLabel ? label : undefined}
            disabled={disabled}
            className={cn('h-auto min-h-9 w-full justify-between gap-2 py-1.5 text-sm font-normal', !hideLabel && 'mt-1', triggerClassName)}
          >
            <span className="flex min-w-0 flex-1 items-center gap-2 text-left">
              {lead(selected)}
              <span className="min-w-0">
                <span className={cn('block truncate', !selected && !fallbackLabel && 'text-muted-foreground')}>
                  {selected?.label || fallbackLabel || placeholder}
                </span>
                {selected?.subtitle && <span className="block truncate text-[11px] text-muted-foreground">{selected.subtitle}</span>}
              </span>
            </span>
            <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[min(440px,calc(100vw-2rem))] p-0" align="start">
          <Command shouldFilter={false} label={searchPlaceholder}>
            <SearchLocatorStrip
              label={`Localizar ${label.toLowerCase()}`}
              matchedCount={cap.totalMatched}
              totalCount={options.length}
              hasQuery={!!search.trim()}
            />
            <CommandInput placeholder={searchPlaceholder} value={search} onValueChange={setSearch} />
            <CommandList>
              <CommandEmpty>
                {search ? (
                  <span className="flex flex-col items-center gap-2">
                    <span>Nenhum resultado para "{search}"</span>
                    <Button type="button" variant="outline" size="sm" onClick={() => setSearch('')}>Limpar busca</Button>
                  </span>
                ) : emptyText}
              </CommandEmpty>
              <CommandGroup heading={heading}>
                {noneLabel && !search.trim() && (
                  <CommandItem value="__none__" onSelect={() => { onChange(null, null); setOpen(false); }}>
                    <X className="mr-2 h-4 w-4 opacity-60" />
                    <span className="text-sm text-muted-foreground">{noneLabel}</span>
                  </CommandItem>
                )}
                {cap.visible.map((o) => (
                  <CommandItem
                    key={o.id}
                    value={o.id}
                    disabled={o.disabled}
                    onSelect={() => { if (o.disabled) return; onChange(o.id, o); setOpen(false); setSearch(''); }}
                  >
                    <Check className={cn('mr-2 h-4 w-4 shrink-0', value === o.id ? 'opacity-100' : 'opacity-0')} />
                    <span className="mr-2 flex shrink-0 items-center">{lead(o)}</span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-sm"><HighlightMatch text={o.label} term={search} /></span>
                      {o.subtitle && <span className="truncate text-[11px] text-muted-foreground"><HighlightMatch text={o.subtitle} term={search} /></span>}
                      {o.code && <span className="truncate font-mono text-xs text-muted-foreground"><HighlightMatch text={o.code} term={search} /></span>}
                    </span>
                    {o.badge && (
                      <span className="ml-2 shrink-0 rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{o.badge}</span>
                    )}
                  </CommandItem>
                ))}
                {cap.capped && <div className="px-2 py-1.5 text-xs text-muted-foreground">{searchRefineHint(cap.totalMatched, cap.cap)}</div>}
              </CommandGroup>
            </CommandList>
            {footer}
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}

type ProductOptionSource = {
  id: string; name?: string | null; color?: string | null; unit?: string | null; sku?: string | null;
  active?: boolean | null; groupName?: string | null;
};

/** Produtos (SKU) → opções do picker, com amostra da cor e "já na ficha" para os ids em uso. */
export function productPickerOptions(
  items: readonly ProductOptionSource[],
  usedIds: readonly string[] = [],
): SearchPickerOption[] {
  const used = new Set(usedIds.map((s) => s.toLowerCase()));
  return items.map((p) => ({
    id: p.id,
    label: `${p.name || 'Produto'}${p.color ? ` (${p.color})` : ''}`,
    subtitle: [p.groupName, p.unit ? `[${p.unit}]` : null, p.active === false ? 'inativo' : null].filter(Boolean).join(' · ') || null,
    code: p.sku || null,
    colorName: p.color || null,
    badge: used.has(p.id.toLowerCase()) ? 'já na ficha' : null,
    disabled: used.has(p.id.toLowerCase()),
  }));
}

/** Lista de nomes de cor → opções com amostra. */
export function colorPickerOptions(names: readonly string[]): SearchPickerOption[] {
  return names.map((name) => ({ id: name, label: name, colorName: name }));
}
