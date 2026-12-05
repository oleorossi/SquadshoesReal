import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// A migration canônica é a MAIS NOVA que redefine public.busca_global (as anteriores foram aplicadas
// em sequência em produção: v1 com bug de alias, v2 corrige, v3 acelera, v4/v5 separam OS por domínio).
const MIGRATIONS = readdirSync('supabase/migrations').filter((f) => /busca_global/.test(f)).sort();
const SQL = readFileSync(`supabase/migrations/${MIGRATIONS[MIGRATIONS.length - 1]}`, 'utf8');
const GS = readFileSync('src/components/layout/GlobalSearch.tsx', 'utf8');
const HOOK = readFileSync('src/hooks/useBuscaGlobal.ts', 'utf8');
const LIB = readFileSync('src/lib/buscaGlobal.ts', 'utf8');
const LAYOUT = readFileSync('src/components/layout/AppLayout.tsx', 'utf8');

describe('busca global (command palette) — banco', () => {
  it('RPC único, só leitura, SECURITY INVOKER, sem tabela e sem índice novo', () => {
    expect(SQL).toContain('CREATE OR REPLACE FUNCTION public.busca_global(');
    expect(SQL).toContain('SECURITY INVOKER');
    expect(SQL).toMatch(/^STABLE$/m);
    expect(SQL).toContain("SET search_path = ''");
    expect(SQL).toContain('REVOKE ALL ON FUNCTION public.busca_global(text, integer, text[]) FROM PUBLIC, anon');
    expect(SQL).toContain('GRANT EXECUTE ON FUNCTION public.busca_global(text, integer, text[]) TO authenticated, service_role');
    expect(SQL).not.toMatch(/CREATE\s+(UNIQUE\s+)?(TABLE|INDEX)/i);
    expect(SQL).not.toMatch(/INSERT\s+INTO|UPDATE\s+public\.|DELETE\s+FROM/i);
    expect(SQL).not.toContain('aplicar_bloqueio_operador_corte');
  });

  it('todas as colunas da união têm nome (o 1º SELECT nomeia `rank`) — regressão do 42809', () => {
    for (const f of MIGRATIONS.slice(1)) {
      expect(readFileSync(`supabase/migrations/${f}`, 'utf8')).toContain('END AS rank');
    }
  });

  it('número de documento sem zeros, com ou sem prefixo, e código de talão', () => {
    expect(SQL).toContain("'^(pv|op|oc|os|nfe|nf)?([0-9]{1,12})$'");
    expect(SQL).toContain("'^(?:op)?([0-9]{1,5})t([0-9]{0,2})$'");
    expect(SQL).toContain('public.normalize_search');
    expect(SQL).toContain('lpad(');
    expect(SQL).toContain('FROM public.order_lots l');
    expect(SQL).toContain('LIKE ALL (v_pats)');
  });

  it('cada tipo respeita p_tipos e tem teto por tipo', () => {
    for (const tipo of ['pv', 'op', 'talao', 'cliente', 'referencia', 'oc', 'os', 'os_tira', 'produto', 'fornecedor', 'nfe', 'pessoa', 'grupo', 'grupo_economico']) {
      expect(SQL).toContain(`'${tipo}' = ANY (p_tipos)`);
    }
    expect(SQL).toContain('GREATEST(1, LEAST(coalesce(p_limite, 5), 10))');
  });

  it('Terceirizados e Tiras vêm de views canônicas independentes (permissão de domínio)', () => {
    expect(SQL).toContain('FROM public.v_non_strap_service_orders s');
    expect(SQL).toContain('FROM public.v_strap_service_orders s');
    expect(SQL).toContain("'os_tira' = ANY (p_tipos)");
    expect(SQL).not.toContain('artisanal_recipe_id');
  });
});

describe('busca global (command palette) — front', () => {
  it('uma chamada RPC cancelável, com debounce, sem cascata de consultas', () => {
    expect(LIB).toContain("'busca_global'");
    expect(LIB).toContain('abortSignal(signal)');
    expect(HOOK).toContain('useDebounce');
    expect(HOOK).toContain("queryFn: ({ signal }) => buscarGlobal(");
    expect(HOOK).toContain('keepPreviousData');
    expect(GS).not.toContain('useQueries');
    expect(GS).not.toContain('legacySearch');
    expect(GS).not.toContain('busca_rapida');
    expect(GS).not.toContain('narrowPostgrestRelation');
  });

  it('só pede os tipos que o perfil pode abrir', () => {
    expect(LIB).toContain('canAccessRoute(BUSCA_TIPO_ROTA[t])');
    expect(LIB).toContain("os: '/terceirizados'");
    expect(LIB).toContain("os_tira: '/tiras-artesanais'");
    expect(LIB).toContain("talao: '/producao/taloes'");
    expect(HOOK).toContain('permitidos.has(r.tipo)');
  });

  it('abre um único diálogo, com autofocus, hideCloseButton e instância única no layout', () => {
    expect(GS).toContain('hideCloseButton');
    expect(GS).toContain('onOpenAutoFocus');
    expect(GS).toContain('inputRef.current?.focus()');
    expect(GS).toContain('commandItemValue');
    expect(GS).toContain('export function GlobalSearchProvider');
    expect(LAYOUT).toContain('GlobalSearchProvider');
    expect(GS).toContain("path: '/motor?tab=prazos'");
    expect(GS).toContain('Etiquetas e cartões do talão');
  });

  it('teclado: ⌘K/Ctrl+K e "/" abrem; cmdk dá setas/Enter; mobile com inputMode e safe-area', () => {
    expect(GS).toContain('isBuscaHotkey');
    expect(LIB).toContain("e.key === '/'");
    expect(LIB).toContain("(e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')");
    expect(GS).toContain('hasVisibleSlashTarget()');
    expect(GS).toContain('loop');
    expect(GS).toContain('inputMode="search"');
    expect(GS).toContain('env(safe-area-inset-bottom');
    expect(GS).toContain('100dvh');
  });
});
