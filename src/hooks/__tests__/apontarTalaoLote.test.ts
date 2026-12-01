import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpcMock = vi.fn();
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: (...a: unknown[]) => rpcMock(...a) } }));

import { apontarTalaoLote } from '@/hooks/useTaloes';

const itens = [
  { lotId: 'l1', stageName: 'Palmilha · Fibra', sizes: { '34': 10 } },
  { lotId: 'l2', stageName: 'Palmilha · Fibra', sizes: { '35': 10 } },
];

describe('apontarTalaoLote', () => {
  beforeEach(() => { rpcMock.mockReset(); });

  it('manda todos os itens numa única chamada, com o mesmo batch_id', async () => {
    rpcMock.mockResolvedValue({ data: { success: true, itens: 2 }, error: null });
    const r = await apontarTalaoLote({ batchId: 'b1', origem: 'fichas', itens });
    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(rpcMock.mock.calls[0][0]).toBe('apontar_talao_lote');
    expect(rpcMock.mock.calls[0][1].p_batch_id).toBe('b1');
    expect(rpcMock.mock.calls[0][1].p_items).toHaveLength(2);
    expect(r?.success).toBe(true);
  });

  it('devolve null quando a RPC ainda não existe (cai no modo antigo)', async () => {
    rpcMock.mockResolvedValue({ data: null, error: { message: 'Could not find the function public.apontar_talao_lote in the schema cache' } });
    expect(await apontarTalaoLote({ batchId: 'b1', origem: 'fichas', itens })).toBeNull();
  });

  it('propaga o erro do banco', async () => {
    rpcMock.mockResolvedValue({ data: null, error: { message: 'Nº 34: 10 passa o que falta neste talão' } });
    await expect(apontarTalaoLote({ batchId: 'b1', origem: 'fichas', itens })).rejects.toThrow(/passa o que falta/);
  });

  it('para de esperar quando o servidor não responde, sem dizer que gravou', async () => {
    rpcMock.mockReturnValue(new Promise(() => {}));
    await expect(apontarTalaoLote({ batchId: 'b1', origem: 'fichas', itens, timeoutMs: 20 })).rejects.toThrow(/não respondeu/);
  });
});
