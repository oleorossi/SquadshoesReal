import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const SQL = readFileSync('supabase/migrations/20270101074200_busca_rapida.sql', 'utf8');
const GS = readFileSync('src/components/layout/GlobalSearch.tsx', 'utf8');
const LAYOUT = readFileSync('src/components/layout/AppLayout.tsx', 'utf8');

describe('busca rápida (command palette)', () => {
  it('migration cria RPC único, índices trigram e não cria tabela', () => {
    expect(SQL).toContain('CREATE OR REPLACE FUNCTION public.busca_rapida(p_query text, p_limite integer DEFAULT 8)');
    expect(SQL).toContain('SECURITY INVOKER');
    expect(SQL).toMatch(/^STABLE$/m);
    expect(SQL).toContain('extensions.gin_trgm_ops');
    expect(SQL).toContain('idx_sale_orders_order_number_trgm');
    expect(SQL).toContain('idx_sale_orders_search_norm_trgm');
    expect(SQL).toContain("'pv'::text");
    expect(SQL).toContain("'op'::text");
    expect(SQL).toContain('GRANT EXECUTE ON FUNCTION public.busca_rapida(text, integer) TO authenticated, service_role');
    expect(SQL).toContain('REVOKE ALL ON FUNCTION public.busca_rapida(text, integer) FROM PUBLIC, anon');
    expect(SQL).not.toMatch(/CREATE\s+TABLE/i);
    expect(SQL).not.toMatch(/INSERT\s+INTO|UPDATE\s+public\.|DELETE\s+FROM/i);
    expect(SQL).not.toContain('aplicar_bloqueio_operador_corte');
  });

  it('prioridade do número do documento (255 → PV-00255) está no RPC e no front', () => {
    expect(SQL).toContain('lpad(');
    expect(SQL).toContain("so.order_number ~* '^(PV|pv)'");
    expect(GS).toContain('rankDocumentNumber');
    expect(GS).toContain("queryKey: ['busca-rapida', searchTerm]");
    expect(GS).toContain('isMissingRpc');
    expect(GS).toContain('legacySearch');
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
});
