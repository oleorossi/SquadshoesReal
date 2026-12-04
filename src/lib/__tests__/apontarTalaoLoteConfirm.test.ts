import { describe, expect, it, vi } from 'vitest';
import { confirmarLoteComAvisos, type LoteConfirmResult } from '@/lib/apontarTalaoLoteConfirm';

function aviso(code: string, message = code): { code: string; message: string } {
  return { code, message };
}

describe('confirmarLoteComAvisos', () => {
  it('grava na primeira chamada quando não pede confirmação', async () => {
    const launch = vi.fn()
      .mockResolvedValueOnce({ success: true } satisfies LoteConfirmResult);
    const r = await confirmarLoteComAvisos(launch, () => true);
    expect(r?.success).toBe(true);
    expect(launch).toHaveBeenCalledTimes(1);
    expect(launch).toHaveBeenCalledWith(null);
  });

  it('confirma um aviso e só então trata como gravado', async () => {
    const launch = vi.fn()
      .mockResolvedValueOnce({
        success: false,
        needs_confirmation: true,
        warnings: [aviso('material_nao_reservado', 'Sem reserva')],
      })
      .mockResolvedValueOnce({ success: true });
    const confirm = vi.fn(() => true);
    const r = await confirmarLoteComAvisos(launch, confirm);
    expect(r?.success).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(launch.mock.calls[1][0]).toEqual(['material_nao_reservado']);
  });

  it('não trata o 2º needs_confirmation como sucesso (duas OPs, avisos mistos)', async () => {
    const launch = vi.fn()
      .mockResolvedValueOnce({
        success: false,
        needs_confirmation: true,
        warnings: [aviso('material_nao_reservado', 'OP-A sem reserva')],
      })
      .mockResolvedValueOnce({
        success: false,
        needs_confirmation: true,
        warnings: [aviso('porta_sequencia', 'OP-B na porta')],
      })
      .mockResolvedValueOnce({ success: true });
    const confirm = vi.fn(() => true);
    const r = await confirmarLoteComAvisos(launch, confirm);
    expect(r?.success).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(launch.mock.calls[1][0]).toEqual(['material_nao_reservado']);
    expect(launch.mock.calls[2][0]).toEqual(['material_nao_reservado', 'porta_sequencia']);
  });

  it('acumula os códigos já confirmados em vez de trocar o conjunto', async () => {
    const launch = vi.fn()
      .mockResolvedValueOnce({
        success: false,
        needs_confirmation: true,
        warnings: [aviso('material_nao_reservado')],
      })
      .mockResolvedValueOnce({
        success: false,
        needs_confirmation: true,
        warnings: [aviso('material_nao_reservado'), aviso('porta_sequencia')],
      })
      .mockResolvedValueOnce({ success: true });
    await confirmarLoteComAvisos(launch, () => true);
    expect(launch.mock.calls[2][0]).toEqual(['material_nao_reservado', 'porta_sequencia']);
  });

  it('cancela sem lançar de novo quando o usuário recusa', async () => {
    const launch = vi.fn().mockResolvedValueOnce({
      success: false,
      needs_confirmation: true,
      warnings: [aviso('material_nao_reservado', 'Sem reserva')],
    });
    await expect(confirmarLoteComAvisos(launch, () => false))
      .rejects.toThrow(/Nada foi gravado/);
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it('não entra em loop se o mesmo aviso volta depois de confirmado', async () => {
    const launch = vi.fn()
      .mockResolvedValueOnce({
        success: false,
        needs_confirmation: true,
        warnings: [aviso('material_nao_reservado')],
      })
      .mockResolvedValueOnce({
        success: false,
        needs_confirmation: true,
        warnings: [aviso('material_nao_reservado')],
      });
    await expect(confirmarLoteComAvisos(launch, () => true))
      .rejects.toThrow(/pediu confirmação de novo/);
  });
});
