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
  it('só manda p_limitar_ao_saldo quando pedido', async () => {
    rpcMock.mockResolvedValue({ data: { success: true, itens: 2 }, error: null });
    await apontarTalaoLote({ batchId: 'b1', origem: 'fichas', itens });
    expect('p_limitar_ao_saldo' in rpcMock.mock.calls[0][1]).toBe(false);
    await apontarTalaoLote({ batchId: 'b2', origem: 'fichas', itens, limitarAoSaldo: true });
    expect(rpcMock.mock.calls[1][1].p_limitar_ao_saldo).toBe(true);
  });

  it('limitando ao saldo, banco sem a nova versão dá erro claro e NÃO cai no modo um a um', async () => {
    rpcMock.mockResolvedValue({ data: null, error: { message: 'Could not find the function public.apontar_talao_lote(p_batch_id, p_items, p_limitar_ao_saldo, p_origin) in the schema cache' } });
    await expect(apontarTalaoLote({ batchId: 'b1', origem: 'fichas', itens, limitarAoSaldo: true })).rejects.toThrow(/ainda não foi atualizado/);
  });

  it('p_fechar_ja_lancado só vai quando pedido (e junto com o limite ao saldo)', async () => {
    rpcMock.mockResolvedValue({ data: { success: true, itens: 2, pares_fechados: 0 }, error: null });
    await apontarTalaoLote({ batchId: 'b1', origem: 'fichas', itens });
    expect('p_fechar_ja_lancado' in rpcMock.mock.calls[0][1]).toBe(false);
    await apontarTalaoLote({ batchId: 'b2', origem: 'fichas', itens, limitarAoSaldo: true, fecharJaLancado: true });
    expect(rpcMock.mock.calls[1][1]).toMatchObject({ p_limitar_ao_saldo: true, p_fechar_ja_lancado: true });
    await apontarTalaoLote({ batchId: 'b3', origem: 'fichas', itens, fecharJaLancado: true });
    expect(rpcMock.mock.calls[2][1]).toMatchObject({ p_limitar_ao_saldo: true, p_fechar_ja_lancado: true });
  });

  it('fechando talões, banco sem a nova versão dá erro claro e NÃO cai no modo um a um', async () => {
    rpcMock.mockResolvedValue({ data: null, error: { message: 'Could not find the function public.apontar_talao_lote(p_batch_id, p_fechar_ja_lancado) in the schema cache' } });
    await expect(apontarTalaoLote({ batchId: 'b1', origem: 'fichas', itens, limitarAoSaldo: true, fecharJaLancado: true })).rejects.toThrow(/fechar talões já lançados.*Nada foi gravado/);
  });
});
