import { beforeEach, describe, expect, it, vi } from 'vitest';
import { withAbortSignal } from '@/lib/withAbortSignal';

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: { rpc },
}));

import { buscarGlobal } from '@/lib/buscaGlobal';

describe('withAbortSignal', () => {
  it('devolve a consulta quando abortSignal não é função (Promise do rpc async)', async () => {
    const pending = (async () => ({ data: [{ id: 'oc-1' }], error: null }))();
    const signal = new AbortController().signal;

    // O estouro visto no Safari: chamar o método que não existe.
    expect(() => {
      (pending as unknown as { abortSignal: (s: AbortSignal) => unknown }).abortSignal(signal);
    }).toThrow(/abortSignal/);

    await expect(withAbortSignal(pending, signal)).resolves.toEqual({
      data: [{ id: 'oc-1' }],
      error: null,
    });
  });

  it('chama abortSignal(signal) e usa o builder devolvido', () => {
    const signal = new AbortController().signal;
    const chained = { id: 'chained' };
    const query = {
      abortSignal: vi.fn(() => chained),
    };
    expect(withAbortSignal(query, signal)).toBe(chained);
    expect(query.abortSignal).toHaveBeenCalledWith(signal);
  });

  it('não chama abortSignal sem signal', () => {
    const query = { abortSignal: vi.fn(() => 'nope') };
    expect(withAbortSignal(query, undefined)).toBe(query);
    expect(withAbortSignal(query, null)).toBe(query);
    expect(query.abortSignal).not.toHaveBeenCalled();
  });

  it('ignora null e valor que não é objeto', () => {
    const signal = new AbortController().signal;
    expect(withAbortSignal(null, signal)).toBeNull();
    expect(withAbortSignal(undefined, signal)).toBeUndefined();
    expect(withAbortSignal('rpc', signal)).toBe('rpc');
  });

  it('mantém a consulta se abortSignal não devolve o builder', () => {
    const query = { abortSignal: vi.fn(() => undefined) };
    const signal = new AbortController().signal;
    expect(withAbortSignal(query, signal)).toBe(query);
  });
});

describe('buscarGlobal — abort no termo "compra"', () => {
  beforeEach(() => {
    rpc.mockReset();
  });

  it('não estoura quando rpc devolve Promise sem abortSignal', async () => {
    const rows = [{ tipo: 'oc', id: '1', titulo: 'OC compra', rank: 10 }];
    rpc.mockImplementation(async () => ({ data: rows, error: null }));
    const signal = new AbortController().signal;

    await expect(buscarGlobal('compra', { tipos: ['oc'], signal })).resolves.toEqual(rows);
    expect(rpc).toHaveBeenCalledWith('busca_global', {
      p_query: 'compra',
      p_limite: 5,
      p_tipos: ['oc'],
    });
  });

  it('liga o signal no builder antes de a consulta disparar', async () => {
    const signal = new AbortController().signal;
    let signalAtFetch: AbortSignal | undefined;
    const builder = {
      attached: undefined as AbortSignal | undefined,
      abortSignal(sig: AbortSignal) {
        this.attached = sig;
        return this;
      },
      then(onFulfilled: (v: { data: unknown[]; error: null }) => unknown) {
        signalAtFetch = this.attached;
        return Promise.resolve({ data: [], error: null }).then(onFulfilled);
      },
    };
    rpc.mockReturnValue(builder);

    await expect(buscarGlobal('compra', { tipos: ['oc'], limite: 5, signal })).resolves.toEqual([]);
    expect(signalAtFetch).toBe(signal);
  });

  it('propaga a mensagem de erro do RPC', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'timeout', code: '57014' } });
    await expect(buscarGlobal('compra', { tipos: ['oc'] })).rejects.toMatchObject({
      message: 'timeout',
      code: '57014',
    });
  });
});
