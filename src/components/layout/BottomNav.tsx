import { useState, useEffect, useMemo, useRef } from 'react';
import { House as Home, Factory, Package, ShoppingCart, DotsThree as MoreHorizontal, X, Star, Lightning as Zap, ListChecks, ChartBar } from '@phosphor-icons/react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { cn } from '@/lib/utils';
import {
  HUBS,
  orderGroupsForRoles,
  secondaryRoutes,
  hubHasAccessibleChild,
  getAllMenuItems,
  systemShortcuts,
} from '@/data/navigation';
import { useAccessControl } from '@/hooks/useAccessControl';
import { useMenuFavorites } from '@/hooks/useMenuFavorites';
import { usePrefetchRoute } from '@/hooks/usePrefetchRoute';
import { useCurrentUserRoles } from '@/hooks/useUserManagement';
import { searchScreens } from '@/lib/screenSearch';
import { SearchInput } from '@/components/ui/search-input';

const PRIMARY_ITEMS = [
  // Gestão e Talões são funções separadas, cada uma com ícone na barra.
  // Estoque sai da barra e fica no menu Mais (e no hub Materiais).
  { icon: ChartBar,     label: 'Gestão',   path: '/producao/gestao' },
  { icon: ListChecks,   label: 'Talões',   path: '/producao/taloes' },
  { icon: Home,         label: 'Painel',   path: '/dashboard' },
  { icon: ShoppingCart, label: 'Vendas',   path: '/sales' },
  { icon: Factory,      label: 'Produção', path: '/motor' },
];

function pathOnly(path: string): string {
  return path.split('?')[0];
}

function pathMatches(currentPathname: string, currentSearch: string, itemPath: string): boolean {
  const [pathname, qs] = itemPath.split('?');
  if (currentPathname !== pathname) {
    return pathname !== '/dashboard' && !qs && currentPathname.startsWith(`${pathname}/`);
  }
  if (!qs) return true;
  const want = new URLSearchParams(qs);
  const have = new URLSearchParams(currentSearch);
  for (const [key, value] of want) {
    if (have.get(key) !== value) return false;
  }
  return true;
}

export function BottomNav() {
  const location = useLocation();
  const navigate = useNavigate();
  const [moreOpen, setMoreOpen] = useState(false);
  const [maisQuery, setMaisQuery] = useState('');
  const { canAccessRoute } = useAccessControl();
  const { prefetch, prefetchNow, cancel: cancelPrefetch } = usePrefetchRoute();
  const primaryItems = useMemo(() => PRIMARY_ITEMS.filter(i => canAccessRoute(pathOnly(i.path))), [canAccessRoute]);
  const { data: currentRoles = [] } = useCurrentUserRoles();
  const roleNames = useMemo(() => currentRoles.map(role => role.role), [currentRoles]);

  const visibleHubs = useMemo(
    () => orderGroupsForRoles(
      HUBS.filter((hub) => hubHasAccessibleChild(hub, canAccessRoute)),
      roleNames,
    ),
    [canAccessRoute, roleNames],
  );

  const secondaryItems = useMemo(
    () => secondaryRoutes.filter(item => canAccessRoute(item.path)),
    [canAccessRoute],
  );

  const shortcutItems = useMemo(
    () => systemShortcuts.filter(item => canAccessRoute(item.path)),
    [canAccessRoute],
  );

  const { favorites } = useMenuFavorites();
  const favItems = useMemo(() => favorites.filter(f => canAccessRoute(f.path)), [favorites, canAccessRoute]);
  const iconForPath = (path: string) =>
    getAllMenuItems().find(i => i.path === path)?.icon ?? Star;

  const screenHits = useMemo(() => {
    if (!maisQuery.trim()) return null;
    return new Set(searchScreens(maisQuery).map((hit) => hit.path));
  }, [maisQuery]);

  const filteredFavItems = useMemo(() => {
    if (!screenHits) return favItems;
    return favItems.filter((item) => screenHits.has(item.path));
  }, [favItems, screenHits]);

  const filteredShortcuts = useMemo(() => {
    if (!screenHits) return shortcutItems;
    return shortcutItems.filter((item) => screenHits.has(item.path));
  }, [shortcutItems, screenHits]);

  const filteredHubs = useMemo(() => {
    if (!screenHits) return visibleHubs;
    return visibleHubs.filter((hub) =>
      screenHits.has(hub.path)
      || hub.children.some((child) => canAccessRoute(child.path) && screenHits.has(child.path)),
    );
  }, [visibleHubs, screenHits, canAccessRoute]);

  const filteredSecondary = useMemo(() => {
    if (!screenHits) return secondaryItems;
    return secondaryItems.filter((item) => screenHits.has(item.path));
  }, [secondaryItems, screenHits]);

  const hasMaisResults =
    filteredFavItems.length > 0
    || filteredShortcuts.length > 0
    || filteredHubs.length > 0
    || filteredSecondary.length > 0;
  const maisResultCount =
    filteredFavItems.length
    + filteredShortcuts.length
    + filteredHubs.length
    + filteredSecondary.length;
  const maisTotalCount =
    favItems.length
    + shortcutItems.length
    + visibleHubs.length
    + secondaryItems.length;

  useEffect(() => {
    setMoreOpen(false);
    setMaisQuery('');
  }, [location.pathname]);

  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const gatilhoRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!moreOpen) {
      setMaisQuery('');
      return;
    }

    gatilhoRef.current = document.activeElement as HTMLElement | null;
    searchInputRef.current?.focus();

    const focaveis = () => Array.from(
      sheetRef.current?.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ) ?? [],
    ).filter((el) => el.offsetParent !== null);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setMoreOpen(false); return; }
      if (e.key !== 'Tab') return;
      const els = focaveis();
      if (els.length === 0) return;
      const primeiro = els[0];
      const ultimo = els[els.length - 1];
      const atual = document.activeElement;
      if (e.shiftKey && (atual === primeiro || !sheetRef.current?.contains(atual))) {
        e.preventDefault(); ultimo.focus();
      } else if (!e.shiftKey && atual === ultimo) {
        e.preventDefault(); primeiro.focus();
      }
    };

    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      gatilhoRef.current?.focus?.();
    };
  }, [moreOpen]);

  const isActive = (path: string) => pathMatches(location.pathname, location.search, path);

  // Ativo = tipografia/ícone primary + barra 3px, SEM wash de fundo
  // (mesma gramática da sidebar flutuante).
  const tileClass = (active: boolean, favorited = false) => cn(
    'relative flex min-h-11 flex-col items-center justify-center gap-1 px-2 py-2.5 rounded-xl text-xs font-medium transition-colors duration-150 active:opacity-80',
    active
      ? 'text-primary'
      : favorited
        ? 'bg-muted/40 text-foreground hover:bg-muted'
        : 'bg-muted/50 text-muted-foreground hover:bg-muted hover:text-foreground',
  );

  const tileBarClass = (active: boolean) => cn(
    'absolute left-1.5 top-2 bottom-2 w-[3px] rounded-full bg-primary transition-opacity',
    active ? 'opacity-100' : 'opacity-0',
  );

  return (
    <>
      {moreOpen && (
        <div
          className="md:hidden fixed inset-0 bg-black/40 backdrop-blur-sm z-40 animate-in fade-in duration-150"
          onClick={() => setMoreOpen(false)}
        />
      )}

      {moreOpen && (
        <div
          id="bottom-nav-mais"
          role="dialog"
          aria-modal="true"
          aria-label="Navegação"
          ref={sheetRef}
          className="md:hidden fixed bottom-16 inset-x-0 z-50 bg-background/98 backdrop-blur-md border-t border-border rounded-t-2xl shadow-elevated safe-bot animate-in slide-in-from-bottom-2 fade-in duration-150"
        >
          <div className="flex items-center justify-between px-4 pt-3 pb-2">
            <p className="text-sm font-semibold text-foreground">Navegação</p>
            <button
              ref={closeBtnRef}
              onClick={() => setMoreOpen(false)}
              aria-label="Fechar menu"
              className="h-11 w-11 rounded-full bg-muted flex items-center justify-center text-muted-foreground hover:text-foreground"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <div className="px-4 pb-2">
            <SearchInput
              ref={searchInputRef}
              value={maisQuery}
              onChange={setMaisQuery}
              placeholder="Buscar tela…"
              aria-label="Buscar tela"
              autoFocus
              hideHint
              disableSlashFocus
              enterKeyHint="search"
              resultCount={maisResultCount}
              totalCount={maisTotalCount}
              className="w-full"
              inputClassName="rounded-xl bg-muted/40"
            />
          </div>
          <div className="px-4 pb-4 space-y-4 max-h-[60vh] overflow-y-auto">
            {(!maisQuery.trim() || (screenHits?.has('/a-fazer') ?? false)) && canAccessRoute('/a-fazer') && (
              <div>
                <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1.5">
                  <ListChecks className="h-3 w-3" />
                  Pendências
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => { navigate('/a-fazer'); setMoreOpen(false); }}
                    onTouchStart={() => prefetchNow('/a-fazer')}
                    className={tileClass(isActive('/a-fazer'))}
                  >
                    <span className={tileBarClass(isActive('/a-fazer'))} aria-hidden="true" />
                    <ListChecks className="h-4 w-4" weight={isActive('/a-fazer') ? 'bold' : 'regular'} />
                    <span className="leading-none text-center">A fazer</span>
                  </button>
                  {canAccessRoute('/estoque') && (
                    <button
                      type="button"
                      onClick={() => { navigate('/estoque'); setMoreOpen(false); }}
                      onTouchStart={() => prefetchNow('/estoque')}
                      className={tileClass(isActive('/estoque'))}
                    >
                      <span className={tileBarClass(isActive('/estoque'))} aria-hidden="true" />
                      <Package className="h-4 w-4" weight={isActive('/estoque') ? 'bold' : 'regular'} />
                      <span className="leading-none text-center">Estoque</span>
                    </button>
                  )}
                </div>
              </div>
            )}
            {!hasMaisResults && !(canAccessRoute('/a-fazer') && (!maisQuery.trim() || (screenHits?.has('/a-fazer') ?? false))) && (
              <p className="py-6 text-center text-sm text-muted-foreground">
                Nenhuma tela encontrada para “{maisQuery.trim()}”.
              </p>
            )}
            {filteredFavItems.length > 0 && (
              <div>
                <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-primary mb-1.5">
                  <Star className="h-3 w-3 fill-current" />
                  Favoritos
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {filteredFavItems.map((item) => {
                    const Icon = iconForPath(item.path);
                    const active = isActive(item.path);
                    return (
                      <button
                        key={item.path}
                        onClick={() => { navigate(item.path); setMoreOpen(false); }}
                        onTouchStart={() => prefetchNow(item.path)}
                        className={tileClass(active, true)}
                      >
                        <span className={tileBarClass(active)} aria-hidden="true" />
                        <Icon className="h-4 w-4" weight={active ? 'bold' : 'regular'} />
                        <span className="leading-none text-center">{item.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            {filteredShortcuts.length > 0 && (
              <div>
                <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1.5">
                  <Zap className="h-3 w-3" />
                  Atalhos
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {filteredShortcuts.map((item) => {
                    const active = isActive(item.path);
                    return (
                      <button
                        key={item.path}
                        onClick={() => { navigate(item.path); setMoreOpen(false); }}
                        onTouchStart={() => prefetchNow(item.path)}
                        className={tileClass(active)}
                      >
                        <span className={tileBarClass(active)} aria-hidden="true" />
                        <item.icon className="h-4 w-4" weight={active ? 'bold' : 'regular'} />
                        <span className="leading-none text-center">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            {filteredHubs.length > 0 && (
              <div className="space-y-3">
                {filteredHubs.map((hub) => {
                  const children = hub.children.filter((child) => {
                    if (!canAccessRoute(child.path)) return false;
                    if (!screenHits) return true;
                    return screenHits.has(child.path);
                  });
                  if (screenHits && children.length === 0 && !screenHits.has(hub.path)) return null;
                  return (
                    <div key={hub.path}>
                      <button
                        type="button"
                        onClick={() => { navigate(hub.path); setMoreOpen(false); }}
                        onTouchStart={() => prefetchNow(hub.path)}
                        className="mb-1.5 flex min-h-11 w-full items-center gap-2 text-left text-xs font-bold uppercase tracking-wider text-muted-foreground"
                      >
                        <hub.icon className="h-3.5 w-3.5" />
                        {hub.label}
                      </button>
                      <div className="grid grid-cols-2 gap-1.5">
                        {children.map((child) => {
                          const active = isActive(child.path.split('?')[0]);
                          return (
                            <button
                              key={child.path}
                              type="button"
                              onClick={() => { navigate(child.path); setMoreOpen(false); }}
                              onTouchStart={() => prefetchNow(child.path)}
                              className={tileClass(active)}
                            >
                              <span className={tileBarClass(active)} aria-hidden="true" />
                              <child.icon className="h-4 w-4" weight={active ? 'bold' : 'regular'} />
                              <span className="leading-none text-center">{child.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            {filteredSecondary.length > 0 && (
              <div>
                <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1.5">
                  <MoreHorizontal className="h-3 w-3" />
                  Ferramentas
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {filteredSecondary.map((item) => {
                    const active = isActive(item.path);
                    return (
                      <button
                        key={item.path}
                        onClick={() => { navigate(item.path); setMoreOpen(false); }}
                        onTouchStart={() => prefetchNow(item.path)}
                        className={tileClass(active)}
                      >
                        <span className={tileBarClass(active)} aria-hidden="true" />
                        <item.icon className="h-4 w-4" weight={active ? 'bold' : 'regular'} />
                        <span className="leading-none text-center">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <nav className="md:hidden fixed bottom-0 left-0 right-0 bg-background border-t border-border z-40 safe-bot">
        <div className="flex justify-around items-stretch h-16 px-1">
          {primaryItems.map((item) => {
            const active = isActive(item.path);
            return (
              <NavLink
                key={item.path}
                to={item.path}
                onTouchStart={() => prefetchNow(item.path)}
                onMouseEnter={() => prefetch(item.path)}
                onMouseLeave={cancelPrefetch}
                className="flex flex-col items-center justify-center gap-1 flex-1 h-full min-h-11 transition-colors duration-150 active:opacity-80 relative pt-2"
              >
                <span className={cn(
                  "absolute top-0 left-1/2 -translate-x-1/2 h-[3px] rounded-b-full bg-primary transition-all duration-150 ease-out",
                  active ? "w-8 opacity-100" : "w-0 opacity-0"
                )} />
                <item.icon
                  weight={active ? 'bold' : 'regular'}
                  className={cn("h-5 w-5 transition-colors duration-200", active ? "text-primary" : "text-muted-foreground")}
                />
                <span className={cn("text-xs font-medium transition-colors leading-none", active ? "text-primary" : "text-muted-foreground")}>
                  {item.label}
                </span>
              </NavLink>
            );
          })}

          <button
            onClick={() => setMoreOpen(v => !v)}
            aria-expanded={moreOpen}
            aria-controls="bottom-nav-mais"
            className="flex flex-col items-center justify-center gap-1 flex-1 h-full min-h-11 transition-colors duration-150 active:opacity-80 relative pt-2"
          >
            <span className={cn(
              "absolute top-0 left-1/2 -translate-x-1/2 h-[3px] rounded-b-full bg-primary transition-all duration-150 ease-out",
              moreOpen ? "w-8 opacity-100" : "w-0 opacity-0"
            )} />
            <MoreHorizontal
              weight={moreOpen ? 'bold' : 'regular'}
              className={cn("h-5 w-5 transition-colors duration-200", moreOpen ? "text-primary" : "text-muted-foreground")}
            />
            <span className={cn("text-xs font-medium transition-colors leading-none", moreOpen ? "text-primary" : "text-muted-foreground")}>
              Mais
            </span>
          </button>
        </div>
      </nav>
    </>
  );
}
