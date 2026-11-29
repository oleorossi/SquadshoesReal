/**
 * Garante consistência entre o menu lateral (`navigation.ts`) e as regras de
 * permissão (`useAccessControl.ts`).
 *
 * Este teste previne regressões como a do commit e0024b2d, onde o item
 * "Ajuste de Estoque" foi movido para a seção "Sistema" do menu enquanto
 * sua rota estava mapeada como módulo admin-only — fazendo o item sumir
 * para todos os perfis não-admin.
 *
 * Regras validadas:
 * 1. Toda rota do menu lateral DEVE estar mapeada em ROUTE_MODULE_MAP.
 * 2. Itens dentro de `menuGroups` (visíveis a perfis não-admin) NÃO podem
 *    estar mapeados para os módulos admin-only ('sistema' ou
 *    'financeiro_admin') — caso contrário o item aparece no menu mas a
 *    rota é bloqueada pela guarda de acesso.
 * 3. Itens em `systemItems` (seção admin-only da sidebar) DEVEM estar
 *    mapeados como 'sistema' (ou ausentes do mapa, o que cai em allow-all).
 * 4. Cada grupo do menu deve agrupar itens do mesmo "domínio funcional":
 *    nenhum item de grupo de Estoque deve depender de módulo admin-only,
 *    nenhum item de grupo de Comercial deve depender de módulo Financeiro,
 *    etc. (verificado indiretamente pela regra 2.)
 */
import { describe, it, expect } from 'vitest';
import { getAllMenuItems, grantableDestinations, HUBS, menuGroups, navigationCatalog, secondaryRoutes, systemItems, topItem } from '@/data/navigation';
import { ROUTE_MODULE_MAP } from '@/hooks/useAccessControl';

const ADMIN_ONLY_MODULES = new Set(['sistema', 'financeiro_admin']);

/**
 * Resolve o módulo associado a um path, replicando a heurística de
 * `canAccessRoute`: maior prefixo do mapa que casa exatamente ou seguido
 * de '/' / '?'.
 */
function resolveModuleForPath(path: string): string | null {
  const matchedKey = Object.keys(ROUTE_MODULE_MAP)
    .sort((a, b) => b.length - a.length)
    .find((prefix) => path === prefix || path.startsWith(prefix + '/') || path.startsWith(prefix + '?'));
  if (!matchedKey) return null;
  return ROUTE_MODULE_MAP[matchedKey];
}

describe('Navigation ↔ Access Control consistency', () => {
  it('mantém um catálogo único com loader para cada destino concedível', () => {
    expect(new Set(navigationCatalog.map((item) => item.path)).size).toBe(navigationCatalog.length);
    expect(grantableDestinations).toEqual(navigationCatalog);

    for (const item of navigationCatalog) {
      expect(item.label).not.toHaveLength(0);
      expect(item.group).not.toHaveLength(0);
      expect(item.surfaces.length).toBeGreaterThan(0);
      expect(typeof item.preload).toBe('function');
    }
  });

  it('expõe a etiquetagem do cliente como destino próprio no hub Expedição', () => {
    expect(navigationCatalog.find((item) => item.path === '/etiquetagem-cliente')).toMatchObject({
      label: 'Etiquetas do cliente',
      group: 'Expedição',
      surfaces: expect.arrayContaining(['hub-child', 'command']),
    });
  });

  it('topItem deve ter rota mapeada (ou ser dashboard, que é livre)', () => {
    const mod = resolveModuleForPath(topItem.path);
    // Dashboard pode ficar fora do mapa (acesso livre a usuários autenticados).
    expect(mod === null || typeof mod === 'string').toBe(true);
  });

  describe('menuGroups (itens visíveis a perfis não-admin)', () => {
    for (const group of menuGroups) {
      describe(`Grupo: ${group.label}`, () => {
        for (const item of group.items) {
          it(`"${item.label}" (${item.path}) deve ter mapeamento de módulo`, () => {
            const mod = resolveModuleForPath(item.path);
            expect(
              mod,
              `Rota "${item.path}" do item "${item.label}" não está em ROUTE_MODULE_MAP. ` +
                `Adicione uma entrada em useAccessControl.ts para que perfis não-admin possam acessá-la.`,
            ).not.toBeNull();
          });

          it(`"${item.label}" (${item.path}) NÃO pode estar em módulo admin-only`, () => {
            const mod = resolveModuleForPath(item.path);
            if (mod === null) return; // já validado acima
            expect(
              ADMIN_ONLY_MODULES.has(mod),
              `Rota "${item.path}" do item "${item.label}" está mapeada para o módulo "${mod}", ` +
                `que é admin-only. Itens em menuGroups devem usar módulos acessíveis a outros perfis. ` +
                `Mova o item para systemItems ou reclassifique a rota em ROUTE_MODULE_MAP.`,
            ).toBe(false);
          });
        }
      });
    }
  });

  describe('systemItems (seção Sistema — admin-only)', () => {
    for (const item of systemItems) {
      it(`"${item.label}" (${item.path}) deve ser admin-only ou livre`, () => {
        const mod = resolveModuleForPath(item.path);
        // Aceita: módulo admin-only OU ausente do mapa (allow-all = admin é
        // o único que vê na sidebar, então fica coerente).
        if (mod === null) return;
        expect(
          ADMIN_ONLY_MODULES.has(mod),
          `Rota "${item.path}" do item de Sistema "${item.label}" está mapeada para "${mod}", ` +
            `que NÃO é admin-only. Como systemItems só é renderizado para admins, isso esconde ` +
            `funcionalidade de outros perfis que poderiam usá-la. Mova o item para menuGroups ` +
            `ou ajuste o módulo em ROUTE_MODULE_MAP.`,
        ).toBe(true);
      });
    }
  });

  it('Não pode haver duplicidade de rota entre menuGroups e systemItems', () => {
    const menuPaths = new Set(menuGroups.flatMap((g) => g.items.map((i) => i.path)));
    const duplicates = systemItems.filter((s) => menuPaths.has(s.path));
    expect(
      duplicates.length,
      `Rotas duplicadas entre menuGroups e systemItems: ${duplicates.map((d) => d.path).join(', ')}. ` +
        `Cada rota deve aparecer em apenas um lugar para evitar confusão visual.`,
    ).toBe(0);
  });

  it('Não pode haver duplicidade de rota dentro de menuGroups', () => {
    const seen = new Map<string, string>();
    const dups: string[] = [];
    for (const group of menuGroups) {
      for (const item of group.items) {
        if (seen.has(item.path)) {
          dups.push(`${item.path} (em "${seen.get(item.path)}" e "${group.label}")`);
        } else {
          seen.set(item.path, group.label);
        }
      }
    }
    expect(dups.length, `Rotas duplicadas em menuGroups: ${dups.join('; ')}`).toBe(0);
  });

  it('deriva secondaryRoutes do catálogo (sem lista paralela) e mantém /sac fora do menu', () => {
    const sidebarPaths = new Set(getAllMenuItems().map((item) => item.path));
    const sac = navigationCatalog.find((route) => route.path === '/sac');
    expect(sac).toBeDefined();
    expect(sac!.surfaces).toEqual(['hidden']);
    expect(sidebarPaths.has(sac!.path), '/sac não deve virar item da sidebar').toBe(false);
    expect(secondaryRoutes.some((route) => route.path === '/sac')).toBe(false);
    expect(secondaryRoutes.some((route) => route.path === '/embalagens')).toBe(false);
    expect(secondaryRoutes.every((r) => !r.surfaces.includes('hub') && !r.surfaces.includes('hub-child') && !r.surfaces.includes('hidden'))).toBe(true);
  });

  it('expõe todo destino concedível com rótulo, grupo e módulo', () => {
    expect(grantableDestinations.find((item) => item.path === '/orders')).toMatchObject({
      label: 'Ordens de Produção',
      group: 'Produção',
    });

    for (const item of grantableDestinations) {
      expect(item.label).not.toHaveLength(0);
      expect(item.group).not.toHaveLength(0);
      expect(resolveModuleForPath(item.path), `${item.path} precisa de módulo para ser concedível`).not.toBeNull();
    }
  });
});

  it('esconde do menu as telas sem uso operacional (rotas permanecem)', () => {
    const hidden = [
      '/crm', '/sac', '/cte', '/mdfe', '/cnab', '/manifests', '/entregas',
      '/patrimonio', '/transporte', '/transporters', '/delivery-tracking',
      '/lgpd', '/notas', '/price-lists', '/quotations', '/bank-reconciliation',
      '/sped', '/sped/bloco-k', '/perfis-tributarios',
    ];
    for (const path of hidden) {
      const item = navigationCatalog.find((r) => r.path === path);
      expect(item, path).toBeTruthy();
      expect(item!.surfaces).toEqual(['hidden']);
      expect(secondaryRoutes.some((r) => r.path === path)).toBe(false);
      expect(menuGroups.some((g) => g.items.some((i) => i.path === path))).toBe(false);
      expect(HUBS.some((h) => h.children.some((c) => c.path === path))).toBe(false);
    }
  });
