import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

/** Registro das chamadas, na ordem em que saíram. */
const chamadas: string[] = [];
let resolverLots: (() => void) | null = null;

const PEDIDOS = [
  { id: 'so-255', order_number: 'PV-00255', status: 'Aprovado', client_name: 'LNG', client_order_number: '306187', delivery_deadline: '2026-11-23', billing_week: '2026-11-S5', notes: '' },
  { id: 'so-257', order_number: 'PV-00257', status: 'Em Produção', client_name: 'LNG', client_order_number: '306164', delivery_deadline: '2026-12-01', billing_week: '2026-12-S1', notes: '' },
];
const MIN = [
  { sale_order_id: 'so-255', min_billing_date: '2027-01-12' },
  { sale_order_id: 'so-257', min_billing_date: '2027-01-08' },
];

function q(t: string) {
  let rows: Record<string, unknown>[] = t === 'sale_orders' ? PEDIDOS : [];
  const api: Record<string, unknown> = {
    select: () => api,
    in: (c: string, v: unknown[]) => { rows = rows.filter((r) => v.includes(r[c])); chamadas.push(`from:${t}`); return api; },
    neq: () => api,
    then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(ok),
  };
  return api;
}

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    rpc: (fn: string, args?: { p_sale_order_ids?: string[] }) => {
      chamadas.push(`rpc:${fn}`);
      if (fn === 'list_atelier_lots') return new Promise((r) => { resolverLots = () => r({ data: [], error: null }); });
      if (fn === 'compute_min_billing_dates') return Promise.resolve({ data: MIN.filter((m) => args?.p_sale_order_ids?.includes(m.sale_order_id)), error: null });
      return Promise.resolve({ data: [], error: null });
    },
    from: (t: string) => q(t),
  },
}));

describe('carregarFichasAcompanhamento — caminho real das consultas', () => {
  beforeEach(() => { chamadas.length = 0; resolverLots = null; });

  it('data mínima vem de compute_min_billing_dates só dos PVs (não da view que calcula todos)', async () => {
    const { carregarFichasAcompanhamento } = await import('@/hooks/useFichaAcompanhamento');
    const p = carregarFichasAcompanhamento({ pvs: ['PV-00255', 'pv-00257'] });
    await vi.waitFor(() => expect(resolverLots).toBeTruthy());
    resolverLots!();
    const d = await p;
    expect(d.map((x) => [x.pedido?.order_number, x.pedido?.min_billing_date])).toEqual([
      ['PV-00255', '2027-01-12'],
      ['PV-00257', '2027-01-08'],
    ]);
    expect(chamadas).toContain('rpc:compute_min_billing_dates');
    expect(chamadas).not.toContain('from:sale_order_min_billing');
  });

  it('PVs digitados: o cabeçalho do pedido é lido junto com o painel, sem esperar os lotes', async () => {
    const { carregarFichasAcompanhamento } = await import('@/hooks/useFichaAcompanhamento');
    const p = carregarFichasAcompanhamento({ pvs: ['PV-00255'] });
    await vi.waitFor(() => expect(resolverLots).toBeTruthy());
    // list_atelier_lots ainda não respondeu e sale_orders já saiu.
    expect(chamadas).toContain('from:sale_orders');
    resolverLots!();
    const [um] = await p;
    expect(um.pedido?.order_number).toBe('PV-00255');
  });

  it('PV inexistente volta pedido null (a tela avisa "não encontrado" só depois de ler)', async () => {
    const { carregarFichasAcompanhamento } = await import('@/hooks/useFichaAcompanhamento');
    const p = carregarFichasAcompanhamento({ pvs: ['PV-99999'] });
    await vi.waitFor(() => expect(resolverLots).toBeTruthy());
    resolverLots!();
    expect((await p)[0].pedido).toBeNull();
  });

  it('a tela não lista "Não encontrado" enquanto carrega', () => {
    const page = readFileSync('src/pages/ImprimirAcompanhamentoPedidoPrintWork.tsx', 'utf8');
    expect(page).toMatch(/todos \|\| !data \? \[\]/);
    expect(readFileSync('src/hooks/useFichaAcompanhamento.ts', 'utf8')).toContain('retry: 1');
  });
});
