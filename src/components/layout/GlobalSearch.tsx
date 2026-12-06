import { useState, useEffect, useMemo, useCallback, useRef, useContext, createContext, type ReactNode } from 'react';
import { Command as CommandPrimitive } from 'cmdk';
import { useNavigate } from 'react-router-dom';
import {
  MagnifyingGlass as Search, ClipboardText as ClipboardList, Users, Package, FileText,
  X, ArrowRight, House as Home, Buildings, ClockCounterClockwise as Clock, Star,
  Receipt, ShoppingBag, Truck, FolderOpen, UserCircle, Lightning, Plus, Tag, CircleNotch,
  type Icon,
} from '@phosphor-icons/react';
import { useMenuFavorites } from '@/hooks/useMenuFavorites';
import { useAccessControl } from '@/hooks/useAccessControl';
import { useBuscaGlobal } from '@/hooks/useBuscaGlobal';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Command, CommandEmpty, CommandGroup, CommandItem, CommandList } from '@/components/ui/command';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { normalizeForSearch, searchMatchesAllTerms } from '@/lib/searchUtils';
import { searchScreens } from '@/lib/screenSearch';
import { HighlightMatch as Highlight } from '@/components/ui/highlight-match';
import { hasVisibleSlashTarget } from '@/lib/slashFocus';
import { BUSCA_GROUP_LABEL, commandItemValue, hrefForBusca, type BuscaRapidaRow } from '@/lib/globalSearchQuery';
import { isBuscaHotkey, rotuloMeta, tiposPermitidos, type BuscaEscopo, type BuscaTipoRemoto } from '@/lib/buscaGlobal';

const SCOPES: { key: BuscaEscopo; label: string }[] = [
  { key: 'all', label: 'Tudo' },
  { key: 'orders', label: 'OPs e talões' },
  { key: 'sales', label: 'Pedidos' },
  { key: 'clients', label: 'Clientes' },
  { key: 'products', label: 'Materiais' },
  { key: 'references', label: 'Modelos' },
  { key: 'suppliers', label: 'Fornecedores' },
  { key: 'purchases', label: 'OCs' },
  { key: 'os', label: 'OSs' },
  { key: 'nfe', label: 'NF-e' },
  { key: 'employees', label: 'Pessoas' },
  { key: 'groups', label: 'Grupos' },
];

const RECENT_KEY = 'global-search-recent';
function loadRecent(): string[] {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch { return []; }
}
function pushRecent(term: string) {
  const t = term.trim();
  if (t.length < 2) return;
  const next = [t, ...loadRecent().filter(x => x.toLowerCase() !== t.toLowerCase())].slice(0, 6);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* quota */ }
}

// ── Itens acessados recentemente (spec R9b) ────────────────────────────────
// Diferente das "buscas recentes" (termos), aqui guardamos os RESULTADOS que o
// usuário abriu: {type,id,label,href}. Cap 10, dedup por type+id, localStorage.
export interface RecentItem {
  type: 'op' | 'pv' | 'talao' | 'client' | 'product' | 'supplier' | 'reference' | 'oc' | 'os' | 'nfe' | 'employee' | 'group' | 'page';
  id: string;
  label: string;
  href: string;
  meta?: string;
}
const RECENT_ITEMS_KEY = 'global-search-recent-items';
function loadRecentItems(): RecentItem[] {
  try {
    const arr = JSON.parse(localStorage.getItem(RECENT_ITEMS_KEY) || '[]');
    return Array.isArray(arr) ? arr.filter(i => i && i.href && i.label) : [];
  } catch { return []; }
}
function pushRecentItem(item: RecentItem) {
  const next = [item, ...loadRecentItems().filter(i => !(i.type === item.type && i.id === item.id))].slice(0, 10);
  try { localStorage.setItem(RECENT_ITEMS_KEY, JSON.stringify(next)); } catch { /* quota */ }
}

const RECENT_TYPE_BY_TIPO: Record<BuscaTipoRemoto, RecentItem['type']> = {
  pv: 'pv', op: 'op', talao: 'talao', cliente: 'client', referencia: 'reference', oc: 'oc', os: 'os', os_tira: 'os',
  produto: 'product', fornecedor: 'supplier', nfe: 'nfe', pessoa: 'employee', grupo: 'group', grupo_economico: 'group',
};

const RECENT_ITEM_ICON: Record<RecentItem['type'], Icon> = {
  op: ClipboardList, pv: FileText, talao: Tag, client: Users, product: Package,
  supplier: Buildings, reference: Package, oc: ShoppingBag, os: Truck,
  nfe: Receipt, employee: UserCircle, group: FolderOpen, page: ArrowRight,
};

/** Ícone + cor por tipo de resultado. */
const TIPO_VISUAL: Record<BuscaTipoRemoto, { icon: Icon; tone: string; doc: boolean }> = {
  op: { icon: ClipboardList, tone: 'text-primary', doc: true },
  talao: { icon: Tag, tone: 'text-primary', doc: true },
  pv: { icon: FileText, tone: 'text-success', doc: true },
  cliente: { icon: Users, tone: 'text-warning', doc: false },
  grupo_economico: { icon: Buildings, tone: 'text-primary', doc: false },
  referencia: { icon: Package, tone: 'text-primary', doc: false },
  oc: { icon: ShoppingBag, tone: 'text-primary', doc: true },
  produto: { icon: Package, tone: 'text-muted-foreground', doc: false },
  fornecedor: { icon: Buildings, tone: 'text-muted-foreground', doc: false },
  os: { icon: Truck, tone: 'text-primary', doc: true },
  os_tira: { icon: Truck, tone: 'text-primary', doc: true },
  nfe: { icon: Receipt, tone: 'text-muted-foreground', doc: true },
  pessoa: { icon: UserCircle, tone: 'text-muted-foreground', doc: false },
  grupo: { icon: FolderOpen, tone: 'text-muted-foreground', doc: false },
};

/** Tipos cujo `meta` é um status/setor (vira badge); nos demais é texto auxiliar (SKU, CNPJ, setor…). */
const META_COMO_BADGE = new Set<BuscaTipoRemoto>(['pv', 'op', 'talao', 'oc', 'os', 'os_tira']);
/** `meta` que é chave técnica (chave de acesso da NF-e, CNPJ…): não vale mostrar. */
const META_OCULTA = new Set<BuscaTipoRemoto>(['nfe', 'fornecedor', 'cliente']);

// ── Ações rápidas (spec R9d) — navegam pra rotas existentes; filtradas por
// permissão de menu (canAccessRoute) e pelo termo digitado. ────────────────
const QUICK_ACTIONS: { label: string; path: string; permPath: string; keywords: string }[] = [
  { label: 'Criar PV (novo pedido de venda)', path: '/sales/new', permPath: '/sales', keywords: 'criar novo pv pedido venda' },
  { label: 'Novo cliente', path: '/clients', permPath: '/clients', keywords: 'novo cliente cadastrar' },
  { label: 'Ir para Diagnósticos', path: '/system-diagnostics', permPath: '/system-diagnostics', keywords: 'diagnostico diagnosticos sistema' },
  { label: 'Ajuste de estoque', path: '/estoque?tab=ajuste', permPath: '/ajuste-estoque', keywords: 'ajuste estoque ajustar saida perda planilha' },
  { label: 'Planilha de contagem', path: '/estoque?tab=ajuste&vista=planilha', permPath: '/ajuste-estoque', keywords: 'planilha de contagem planilha estoque inventário' },
  { label: 'Contagem de estoque', path: '/estoque?tab=contagem', permPath: '/ajuste-estoque', keywords: 'contagem contar inventario estoque ciclica' },
  { label: 'Dar entrada no estoque', path: '/estoque?tab=entrada', permPath: '/estoque', keywords: 'entrada estoque nota fiscal nf xml receber' },
  // Motor de produção (/motor): cada aba achável pelo que a pessoa digita.
  { label: 'Prazos do motor', path: '/motor?tab=prazos', permPath: '/motor', keywords: 'prazos prazo motor prestador dias uteis lead oc faturamento' },
  { label: 'Plano e agenda do motor', path: '/motor?tab=plano', permPath: '/motor', keywords: 'plano agenda motor fim previsto ordem unica' },
  { label: 'Sequência do motor', path: '/motor?tab=sequencia', permPath: '/motor', keywords: 'sequencia fila liberacao motor' },
  { label: 'Compras do motor (OCs priorizadas)', path: '/motor?tab=compras', permPath: '/motor', keywords: 'compras oc ocs rascunho comprar ate motor prioridade' },
  { label: 'Ateliê e reservas do motor', path: '/motor?tab=atelie', permPath: '/motor', keywords: 'atelie reservas reserva kit prestador volta motor' },
  { label: 'Capacidade e equipe por setor', path: '/motor?tab=capacidade', permPath: '/motor', keywords: 'capacidade equipe setor setores prestador motor' },
  { label: 'Configurações do motor', path: '/motor?tab=config', permPath: '/motor', keywords: 'configuracoes configuracao motor automatico urgente chaves' },
  { label: 'Ficha de conferência', path: '/expedicao/ficha-conferencia', permPath: '/expedicao/ficha-conferencia', keywords: 'ficha conferencia expedicao' },
  { label: 'Etiquetas e cartões do talão', path: '/producao/taloes?aba=cartoes', permPath: '/producao/taloes', keywords: 'etiqueta elgin corrugado palmilha cartao a4 talao costura aviamento caixa pacote do talao' },
];

const MAX_TELAS = 6;
/** Linha selecionada tem fundo escuro (bg-accent): destaque e texto auxiliar precisam inverter. */
const ITEM_SEL = '[&[data-selected=true]_mark]:bg-white/25 [&[data-selected=true]_mark]:text-accent-foreground [&[data-selected=true]_.sub]:text-accent-foreground/75';

const GlobalSearchContext = createContext<{
  open: boolean;
  setOpen: (open: boolean) => void;
} | null>(null);

/** Estrela de favoritar uma página. Para o clique ANTES do cmdk pra não navegar ao favoritar. */
function FavStar({ name, path, fav, onToggle }: { name: string; path: string; fav: boolean; onToggle: (name: string, path: string) => void }) {
  return (
    <button
      type="button"
      aria-label={fav ? 'Remover dos favoritos' : 'Adicionar aos favoritos'}
      title={fav ? 'Remover dos favoritos' : 'Adicionar aos favoritos'}
      className={cn(
        'shrink-0 rounded p-2 -m-1 transition-colors',
        fav ? 'text-primary hover:text-primary/70' : 'text-muted-foreground/50 hover:text-primary',
      )}
      onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); onToggle(name, path); }}
    >
      <Star className="h-4 w-4" weight={fav ? 'fill' : 'regular'} />
    </button>
  );
}

function ResultadoItem({ row, term, onOpen }: { row: BuscaRapidaRow; term: string; onOpen: (row: BuscaRapidaRow) => void }) {
  const tipo = row.tipo as BuscaTipoRemoto;
  const visual = TIPO_VISUAL[tipo];
  const Icon = visual?.icon ?? ArrowRight;
  const meta = META_OCULTA.has(tipo) ? null : rotuloMeta(tipo, row.meta);
  return (
    <CommandItem
      value={commandItemValue('hit', `${row.tipo}:${row.id}`)}
      onSelect={() => onOpen(row)}
      className={cn('gap-3 min-h-12 px-3 py-2 rounded-md', ITEM_SEL)}
    >
      <Icon className={cn('h-5 w-5 shrink-0', visual?.tone)} />
      <div className="flex-1 min-w-0">
        <div className={cn('truncate text-sm font-semibold', visual?.doc && 'font-mono tracking-tight')}>
          <Highlight text={row.titulo} term={term} />
        </div>
        {row.subtitulo && (
          <div className="sub truncate text-xs text-muted-foreground">
            <Highlight text={row.subtitulo} term={term} />
          </div>
        )}
      </div>
      {meta && (META_COMO_BADGE.has(tipo)
        ? <Badge variant="outline" className="text-xs shrink-0 max-w-[40%] truncate">{meta}</Badge>
        : <span className="hidden sm:block text-xs text-muted-foreground shrink-0 max-w-[30%] truncate">{meta}</span>)}
      <ArrowRight className="h-3.5 w-3.5 text-muted-foreground shrink-0 hidden sm:block" />
    </CommandItem>
  );
}

function GlobalSearchDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<BuscaEscopo>('all');
  const [recent, setRecent] = useState<string[]>([]);
  const [recentItems, setRecentItems] = useState<RecentItem[]>([]);
  const [selecionado, setSelecionado] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const { canAccessRoute } = useAccessControl();
  const { favorites, toggleFavorite, isFavorite } = useMenuFavorites();

  // Recarrega recentes toda vez que abre.
  useEffect(() => {
    if (!open) return;
    setRecent(loadRecent());
    setRecentItems(loadRecentItems());
  }, [open]);
  // Reseta escopo e termo ao fechar; foca o campo ao abrir (iPhone Safari incluso).
  useEffect(() => {
    if (!open) {
      setScope('all');
      setQuery('');
      return;
    }
    const t = window.setTimeout(() => inputRef.current?.focus(), 50);
    return () => window.clearTimeout(t);
  }, [open]);

  const busca = useBuscaGlobal({ aberto: open, texto: query, escopo: scope });
  const q = normalizeForSearch(query);
  const temTexto = q.length > 0;
  // Chips só dos tipos que o perfil pode abrir (operador de produção não vê "Pedidos", "Clientes"…).
  const escopos = useMemo(
    () => SCOPES.filter((sc) => sc.key === 'all' || tiposPermitidos(canAccessRoute, sc.key).length > 0),
    [canAccessRoute],
  );

  // Telas (atalhos) e ações — locais, instantâneas, com sinônimos ("ponto" → Horas, "compras" → OCs).
  const telas = useMemo(() => {
    if (!query.trim() || scope !== 'all') return [];
    return searchScreens(query.replace(/^\s*\/+/, ''))
      .filter((item) => canAccessRoute(item.path))
      .slice(0, MAX_TELAS)
      .map((item) => ({ name: item.label, icon: item.icon, path: item.path, groupLabel: item.sector }));
  }, [query, scope, canAccessRoute]);
  const quickActions = useMemo(() => {
    if (scope !== 'all' || !temTexto) return [];
    return QUICK_ACTIONS.filter(a => canAccessRoute(a.permPath) && searchMatchesAllTerms(query, a.label, a.keywords));
  }, [query, scope, temTexto, canAccessRoute]);

  const goTo = useCallback((path: string, persistTerm?: string, recentItem?: RecentItem) => {
    if (persistTerm) pushRecent(persistTerm);
    if (recentItem) pushRecentItem(recentItem);
    onOpenChange(false);
    setQuery('');
    navigate(path);
  }, [navigate, onOpenChange]);

  const abrirResultado = useCallback((row: BuscaRapidaRow) => {
    const href = hrefForBusca(row.tipo, row.id, row.titulo);
    const tipo = row.tipo as BuscaTipoRemoto;
    goTo(href, query, {
      type: RECENT_TYPE_BY_TIPO[tipo] ?? 'page',
      id: row.id,
      label: [row.titulo, row.subtitulo].filter(Boolean).join(' · '),
      href,
    });
  }, [goTo, query]);

  const remotoVisivel = busca.consultavel;
  const totalRemoto = remotoVisivel ? busca.total : 0;
  const total = telas.length + quickActions.length + totalRemoto;
  const erro = remotoVisivel ? busca.erro : null;
  const carregandoSemNada = remotoVisivel && busca.buscando && totalRemoto === 0;
  const vazio = temTexto && !busca.buscando && !erro && total === 0 && (remotoVisivel || telas.length === 0);

  // O cmdk só auto-seleciona o 1º item quando a busca muda; resultados que chegam DEPOIS (RPC) ficariam
  // sem seleção (ou com a seleção velha) e o Enter abriria o item errado. Controlamos a seleção: sempre
  // o 1º item visível, na ordem em que é desenhado.
  const primeiroValor = useMemo(() => {
    if (!temTexto) {
      if (recentItems[0]) return commandItemValue(recentItems[0].type, recentItems[0].id, recentItems[0].href);
      if (recent[0]) return commandItemValue('recent', recent[0]);
      return commandItemValue('page', '/dashboard');
    }
    if (quickActions[0]) return commandItemValue('acao', quickActions[0].path);
    if (telas[0]) return commandItemValue('tela', telas[0].path);
    const r = remotoVisivel ? busca.grupos[0]?.rows[0] : undefined;
    return r ? commandItemValue('hit', `${r.tipo}:${r.id}`) : '';
  }, [temTexto, recentItems, recent, quickActions, telas, remotoVisivel, busca.grupos]);
  useEffect(() => { setSelecionado(primeiroValor); }, [primeiroValor]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        hideCloseButton
        onOpenAutoFocus={(e) => { e.preventDefault(); inputRef.current?.focus(); }}
        className={cn(
          'p-0 gap-0 overflow-hidden border-2',
          'w-[100vw] max-w-none left-0 top-0 translate-x-0 translate-y-0 rounded-none h-[100dvh] max-h-[100dvh]',
          'sm:left-[50%] sm:top-[8%] sm:translate-x-[-50%] sm:translate-y-0 sm:w-[95vw] sm:max-w-3xl sm:h-auto sm:max-h-[min(85dvh,calc(100dvh-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px)))] sm:rounded-sm',
        )}
      >
        <DialogTitle className="sr-only">Busca rápida</DialogTitle>
        <DialogDescription className="sr-only">
          Busque pedidos, OPs, talões, clientes, OCs, materiais, pessoas e telas. Atalhos: Command+K ou barra (/) para abrir, setas para navegar, Enter para abrir.
        </DialogDescription>
        <Command
          shouldFilter={false}
          value={selecionado}
          onValueChange={setSelecionado}
          loop
          className="rounded-none sm:rounded-sm flex flex-col h-full max-h-[inherit] overflow-hidden"
        >
          <div className="flex items-center gap-2 border-b border-border pl-3 pr-1 sm:px-4 pt-[env(safe-area-inset-top,0px)] sm:pt-0">
            {busca.buscando
              ? <CircleNotch className="h-5 w-5 shrink-0 text-muted-foreground animate-spin" aria-hidden="true" />
              : <Search className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />}
            <CommandPrimitive.Input
              ref={inputRef}
              value={query}
              onValueChange={setQuery}
              placeholder="Pedido, OP, talão, cliente, tela…"
              inputMode="search"
              enterKeyHint="go"
              autoCapitalize="off"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              aria-label="Buscar no sistema"
              className="flex h-14 w-full bg-transparent text-base outline-none placeholder:text-muted-foreground focus-visible:shadow-none focus-visible:ring-0 focus-visible:ring-offset-0"
            />
            {temTexto && (
              <button type="button" onClick={() => { setQuery(''); inputRef.current?.focus(); }} aria-label="Limpar busca" className="min-h-11 min-w-11 flex items-center justify-center rounded-md hover:bg-muted">
                <X className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label="Fechar busca"
              className="min-h-11 min-w-11 flex items-center justify-center rounded-md hover:bg-muted shrink-0"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          {/* Chips de escopo — rolagem horizontal no toque; alvo ≥ 44px */}
          {remotoVisivel && (
            <div role="group" aria-label="Filtrar por tipo" className="flex items-center gap-1.5 px-3 py-2 border-b border-border overflow-x-auto [scrollbar-width:none] [-webkit-overflow-scrolling:touch]">
              {escopos.map(s => (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => setScope(s.key)}
                  aria-pressed={scope === s.key}
                  className={cn(
                    'shrink-0 px-3 py-2 rounded-md text-sm font-semibold tracking-tight transition-colors min-h-11',
                    scope === s.key
                      ? 'bg-foreground text-background'
                      : 'bg-muted text-muted-foreground hover:bg-muted/70 hover:text-foreground',
                  )}
                >
                  {s.label}
                </button>
              ))}
            </div>
          )}

          <CommandList
            className="flex-1 max-h-none sm:max-h-[min(60vh,520px)] overflow-y-auto overscroll-contain p-1"
            onTouchMove={() => { if (document.activeElement === inputRef.current && 'ontouchstart' in window) inputRef.current?.blur(); }}
          >
            {/* Estado vazio: itens acessados + buscas recentes + atalhos */}
            {!temTexto && (
              <div>
                {recentItems.length > 0 && (
                  <CommandGroup heading="Acessados recentemente">
                    {recentItems.map(item => {
                      const Icon = RECENT_ITEM_ICON[item.type] ?? ArrowRight;
                      return (
                        <CommandItem key={`${item.type}:${item.id}`} value={commandItemValue(item.type, item.id, item.href)} onSelect={() => goTo(item.href, undefined, item)} className="gap-3 min-h-12 px-3">
                          <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                          <span className="text-sm font-medium truncate">{item.label}</span>
                          {item.meta && <span className="text-xs text-muted-foreground truncate">{item.meta}</span>}
                          <ArrowRight className="ml-auto h-3.5 w-3.5 text-muted-foreground shrink-0" />
                        </CommandItem>
                      );
                    })}
                  </CommandGroup>
                )}
                {recent.length > 0 && (
                  <CommandGroup heading="Buscas recentes">
                    {recent.map(term => (
                      <CommandItem key={term} value={commandItemValue('recent', term)} onSelect={() => setQuery(term)} className="gap-3 min-h-11 px-3">
                        <Clock className="h-4 w-4 shrink-0 text-muted-foreground" />
                        <span className="text-sm">{term}</span>
                      </CommandItem>
                    ))}
                  </CommandGroup>
                )}
                <CommandGroup heading="Favoritos / Atalhos">
                  <CommandItem value={commandItemValue('page', '/dashboard')} onSelect={() => goTo('/dashboard')} className="gap-3 min-h-11 px-3">
                    <Home className="h-4 w-4 shrink-0 text-primary" />
                    <span className="text-sm">Início (Dashboard)</span>
                  </CommandItem>
                  {favorites.filter(fav => canAccessRoute(fav.path)).map((fav) => (
                    <CommandItem key={fav.path} value={commandItemValue('fav', fav.path)} onSelect={() => goTo(fav.path)} className="gap-3 min-h-11 px-3">
                      <Star className="h-4 w-4 shrink-0 text-primary" weight="fill" />
                      <span className="text-sm">{fav.name}</span>
                      <span className="ml-auto flex items-center gap-1 shrink-0">
                        <FavStar name={fav.name} path={fav.path} fav={isFavorite(fav.path)} onToggle={toggleFavorite} />
                        <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" />
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
                <div className="px-3 py-3 text-sm text-muted-foreground space-y-1">
                  <p>Digite um pedido, cliente, OP, OC, talão ou o nome de uma tela.</p>
                  <p className="text-xs">
                    Sem zeros e sem acento: <span className="font-mono">6199</span> → OP-2026-06199 · <span className="font-mono">250</span> → PV-00250 ·
                    {' '}<span className="font-mono">06199-T01</span> ou o QR do talão · <span className="font-mono">ponto</span> → Horas.
                  </p>
                </div>
              </div>
            )}

            {/* Digitou 1 caractere */}
            {temTexto && !remotoVisivel && telas.length === 0 && quickActions.length === 0 && (
              <div className="py-6 text-center text-sm text-muted-foreground">Digite pelo menos 2 caracteres pra buscar.</div>
            )}

            {carregandoSemNada && telas.length === 0 && quickActions.length === 0 && (
              <div role="status" className="py-6 text-center text-sm text-muted-foreground">Buscando…</div>
            )}

            {erro && !busca.buscando && (
              <div role="alert" className="py-6 text-center text-sm">
                <p className="text-destructive font-medium">Erro ao buscar</p>
                <p className="text-xs text-muted-foreground mt-1 max-w-md mx-auto">
                  {(erro instanceof Error ? erro.message : String(erro)).slice(0, 200)}
                </p>
                <p className="text-xs text-muted-foreground mt-2">Verifique sua conexão e tente de novo. Se persistir, contate o suporte.</p>
              </div>
            )}

            {vazio && (
              <CommandEmpty>
                <div className="py-2">
                  <p>Nenhum resultado para "{query.trim()}"</p>
                  <p className="text-xs text-muted-foreground mt-1">
                    Tente o nº (6199, 250), o nome do cliente, o código do talão (06199-T01) ou o nome de uma tela.
                  </p>
                </div>
              </CommandEmpty>
            )}

            {/* Ações rápidas */}
            {quickActions.length > 0 && (
              <CommandGroup heading="Ações rápidas">
                {quickActions.map(a => (
                  <CommandItem key={a.path} value={commandItemValue('acao', a.path)} onSelect={() => goTo(a.path)} className="gap-3 min-h-11 px-3">
                    {/^(Criar|Novo|Nova)/.test(a.label)
                      ? <Plus className="h-4 w-4 shrink-0 text-primary" />
                      : <Lightning className="h-4 w-4 shrink-0 text-primary" />}
                    <span className="text-sm font-medium">{a.label}</span>
                    <ArrowRight className="ml-auto h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  </CommandItem>
                ))}
              </CommandGroup>
            )}

            {/* Telas */}
            {telas.length > 0 && (
              <CommandGroup heading="Telas">
                {telas.map(item => (
                  <CommandItem
                    key={item.path}
                    value={commandItemValue('tela', item.path)}
                    onSelect={() => goTo(item.path, undefined, { type: 'page', id: item.path, label: item.name, href: item.path, meta: item.groupLabel })}
                    className={cn('gap-3 min-h-11 px-3', ITEM_SEL)}
                  >
                    <item.icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="text-sm font-medium truncate"><Highlight text={item.name} term={query} /></span>
                    {item.groupLabel !== item.name && (
                      <span className="sub text-xs text-muted-foreground truncate">· {item.groupLabel}</span>
                    )}
                    <span className="ml-auto flex items-center gap-1 shrink-0">
                      <FavStar name={item.name} path={item.path} fav={isFavorite(item.path)} onToggle={toggleFavorite} />
                      <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" />
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}

            {/* Resultados do banco, agrupados por tipo (grupo com melhor correspondência primeiro) */}
            {remotoVisivel && busca.grupos.map(g => (
              <CommandGroup
                key={g.tipo}
                heading={`${BUSCA_GROUP_LABEL[g.tipo] ?? g.tipo} (${g.rows.length})`}
              >
                {g.rows.map(row => (
                  <ResultadoItem key={`${row.tipo}:${row.id}`} row={row} term={busca.termo} onOpen={abrirResultado} />
                ))}
              </CommandGroup>
            ))}
          </CommandList>

          {temTexto && (
            <div className="flex items-center justify-between gap-3 border-t border-border px-3 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))]">
              <span className="text-xs text-muted-foreground" aria-live="polite">
                {total} {total === 1 ? 'resultado' : 'resultados'}
              </span>
              <span className="hidden [@media(hover:hover)]:inline text-xs text-muted-foreground font-mono">↑↓ navegar · ↵ abrir · esc fechar</span>
            </div>
          )}
        </Command>
      </DialogContent>
    </Dialog>
  );
}

export function GlobalSearchProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const acao = isBuscaHotkey(e);
      if (!acao) return;
      // "/" numa tela com busca própria (SearchInput) foca ESSA busca — convenção que já existia.
      // ⌘K/Ctrl+K sempre abre a paleta; "/" abre a paleta nas telas sem busca local (Painel, etc.).
      if (acao === 'open' && hasVisibleSlashTarget()) return;
      e.preventDefault();
      if (acao === 'toggle') setOpen((prev) => !prev);
      else setOpen(true);
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, []);
  return (
    <GlobalSearchContext.Provider value={{ open, setOpen }}>
      {children}
      <GlobalSearchDialog open={open} onOpenChange={setOpen} />
    </GlobalSearchContext.Provider>
  );
}

export function GlobalSearch({ compact }: { compact?: boolean }) {
  const ctx = useContext(GlobalSearchContext);
  const open = () => ctx?.setOpen(true);
  if (compact) {
    return (
      <button
        type="button"
        onClick={open}
        title="Buscar (⌘K ou /) — pedidos, OPs, talões, clientes, telas"
        aria-label="Abrir busca global (atalho Command+K)"
        className="flex items-center justify-center h-11 w-11 rounded-lg text-sidebar-muted hover:text-sidebar-foreground hover:bg-sidebar-accent transition-colors"
      >
        <Search className="h-5 w-5 shrink-0" />
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={open}
      aria-label="Abrir busca global (atalho Command+K)"
      className={cn(
        'w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors min-h-11',
        'text-sidebar-foreground/70 hover:text-sidebar-foreground hover:bg-sidebar-accent/60',
        'border border-sidebar-border/40 bg-sidebar-accent/20'
      )}
    >
      <Search className="h-4 w-4 shrink-0" />
      <span className="flex-1 text-left">Buscar pedidos, OPs, clientes...</span>
      <kbd className="hidden sm:inline-flex h-6 items-center gap-0.5 rounded border border-sidebar-border/60 bg-sidebar-background/80 px-1.5 font-mono text-sm font-semibold text-sidebar-foreground/80 shrink-0">
        ⌘K
      </kbd>
    </button>
  );
}
