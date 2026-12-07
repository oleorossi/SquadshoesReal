import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CampoQuantidade } from '@/components/taloes/CampoQuantidade';
import { ModoCorte } from '@/components/taloes/ModoCorte';
import { opsPrevia } from '@/lib/taloesPrevia';
import { resumirAvisosLote } from '@/lib/lancamentoAvisos';

const PADRAO = [{ label: 'P', upTo: '35' }, { label: 'M', upTo: '37' }, { label: 'G', upTo: null }];

function stubLargura(ipadOuDesktop: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes('min-width: 768px') ? ipadOuDesktop : false,
    media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(), onchange: null,
  }));
}

describe('CampoQuantidade — aviso de limite (iPhone)', () => {
  it('passou do que falta: fica no máximo e avisa embaixo do campo', () => {
    const onValue = vi.fn();
    const { rerender } = render(<CampoQuantidade aria-label="Fichas" unidade="fichas" value={0} max={32} onValue={onValue} />);
    fireEvent.change(screen.getByLabelText('Fichas'), { target: { value: '40' } });
    expect(onValue).toHaveBeenLastCalledWith(32);
    rerender(<CampoQuantidade aria-label="Fichas" unidade="fichas" value={32} max={32} onValue={onValue} />);
    const aviso = screen.getByRole('status');
    expect(aviso.textContent).toBe('Você digitou 40 fichas, mas só falta 32 fichas. Ficou 32.');
    expect(screen.getByLabelText('Fichas').getAttribute('aria-describedby')).toBe(aviso.id);
  });

  it('dentro do saldo não mostra aviso; corrigir o número tira o aviso', () => {
    const onValue = vi.fn();
    const { rerender } = render(<CampoQuantidade aria-label="Fichas" value={0} max={32} onValue={onValue} />);
    fireEvent.change(screen.getByLabelText('Fichas'), { target: { value: '12' } });
    expect(onValue).toHaveBeenLastCalledWith(12);
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.change(screen.getByLabelText('Fichas'), { target: { value: '99' } });
    rerender(<CampoQuantidade aria-label="Fichas" value={32} max={32} onValue={onValue} />);
    expect(screen.getByRole('status')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Fichas'), { target: { value: '5' } });
    rerender(<CampoQuantidade aria-label="Fichas" value={5} max={32} onValue={onValue} />);
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('ModoCorte — lote sempre limitado ao saldo + avisos do banco', () => {
  beforeEach(() => { localStorage.clear(); stubLargura(false); });

  it('Confirmar e lançar sempre pede limitar ao saldo e fechar já lançados', () => {
    const onLancarLote = vi.fn();
    render(<ModoCorte ops={opsPrevia()} onLancarLote={onLancarLote} facaPadrao={PADRAO} />);
    fireEvent.click(document.querySelector('[data-setor-corte="Palmilha · Forração"]') as HTMLElement);
    fireEvent.click(document.querySelector('[data-refcor="INL01|ROSADO|PV-00252"]') as HTMLElement);
    fireEvent.click(screen.getByRole('tab', { name: 'Número a número' }));
    fireEvent.change(screen.getByLabelText('Nº 34 · pares'), { target: { value: '6' } });
    fireEvent.click(screen.getByRole('button', { name: /^Lançar 6 pares/ }));
    const resumo = screen.getByRole('region', { name: 'Resumo antes de gravar' });
    fireEvent.click(within(resumo).getByRole('button', { name: 'Confirmar e lançar' }));
    expect(onLancarLote).toHaveBeenCalledTimes(1);
    expect(onLancarLote.mock.calls[0][3]).toEqual({ limitarAoSaldo: true, fecharJaLancado: true });
  });

  it('mostra o que pulou e o que entrou, e fecha o aviso', () => {
    const onFechar = vi.fn();
    const avisos = resumirAvisosLote({
      pares_lancados: 10,
      results: [
        { stage_name: 'Corte de Tiras', status: 'lancado', pedido: 10, lancado: 10 },
        { stage_name: 'Colagem', status: 'pulado', pedido: 10, lancado: 0, motivo: 'Setor "Colagem": não pode iniciar porque o setor anterior "Silk" não está finalizado (status atual: pendente).' },
      ],
    });
    render(<ModoCorte ops={opsPrevia()} onLancarLote={vi.fn()} facaPadrao={PADRAO} avisosLancamento={avisos} onFecharAvisos={onFechar} />);
    const box = document.querySelector('[data-avisos-lancamento="atencao"]') as HTMLElement;
    expect(box.getAttribute('role')).toBe('status');
    expect(box.textContent).toContain('Gravado com avisos');
    expect(box.textContent).toContain('Lançou 10 pares · 1 aviso');
    expect(box.querySelector('[data-aviso-status="pulado"]')!.textContent).toContain('Colagem: não lançou (1 talão)');
    fireEvent.click(screen.getByRole('button', { name: 'Fechar avisos do lançamento' }));
    expect(onFechar).toHaveBeenCalled();
  });
});
