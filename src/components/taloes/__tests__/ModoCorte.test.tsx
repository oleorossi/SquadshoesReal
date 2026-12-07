import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ModoCorte } from '@/components/taloes/ModoCorte';
import type { TalaoOp } from '@/lib/taloes';
import { opsPrevia } from '@/lib/taloesPrevia';


const PADRAO = [{ label: 'P', upTo: '35' }, { label: 'M', upTo: '37' }, { label: 'G', upTo: null }];

/** Simula o breakpoint de 768px (iPad/desktop vs iPhone) usado em useMinWidth. */
function stubLargura(ipadOuDesktop: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes('min-width: 768px') ? ipadOuDesktop : false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
    onchange: null,
  }));
}

describe('ModoCorte', () => {
  beforeEach(() => { localStorage.clear(); stubLargura(false); });

  it('mostra todos os setores e os dois modos com igual destaque', () => {
    render(<ModoCorte ops={opsPrevia()} onLancarLote={vi.fn()} facaPadrao={PADRAO} />);
    const grupo = screen.getByRole('group', { name: 'Setores' });
    expect(within(grupo).getAllByRole('button').length).toBeGreaterThan(4);
    expect(within(grupo).getByRole('button', { name: /Costura Cabedal/ })).toBeTruthy();
    expect((document.querySelector('[data-setor-corte="Corte Cabedal"]') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(document.querySelector('[data-refcor="INL01|ROSADO|PV-00252"]') as HTMLElement);
    expect(screen.getByRole('tab', { name: 'Fichas' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Número a número' })).toBeTruthy();
  });

  it('número a número com campo numérico + vários setores → resumo → grava', async () => {
    const onLancarLote = vi.fn();
    render(<ModoCorte ops={opsPrevia()} onLancarLote={onLancarLote} facaPadrao={PADRAO} />);
    fireEvent.click(document.querySelector('[data-setor-corte="Palmilha · Forração"]') as HTMLElement);
    fireEvent.click(document.querySelector('[data-refcor="INL01|ROSADO|PV-00252"]') as HTMLElement);
    fireEvent.click(screen.getByRole('tab', { name: 'Número a número' }));
    const n34 = screen.getByLabelText('Nº 34 · pares') as HTMLInputElement;
    expect(n34.inputMode).toBe('numeric');
    expect(n34.getAttribute('pattern')).toBe('[0-9]*');
    expect(n34.readOnly).toBe(false);
    fireEvent.change(n34, { target: { value: '60' } });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelector('[data-teclado]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Lançar 60 pares · 2 setores' }));
    const resumo = screen.getByRole('region', { name: 'Resumo antes de gravar' });
    expect(resumo.querySelectorAll('[data-resumo-setor]')).toHaveLength(2);
    fireEvent.click(within(resumo).getByRole('button', { name: 'Confirmar e lançar' }));
    expect(onLancarLote).toHaveBeenCalledTimes(1);
    expect(onLancarLote.mock.calls[0][0]).toHaveLength(2);
  });

  it('Corte de Tiras sem cadastro lança número a número (não herda P/M/G)', () => {
    render(<ModoCorte ops={opsPrevia()} onLancarLote={vi.fn()} facaPadrao={PADRAO} />);
    fireEvent.click(document.querySelector('[data-setor-corte="Palmilha · Fibra"]') as HTMLElement);
    fireEvent.click(document.querySelector('[data-setor-corte="Corte de Tiras"]') as HTMLElement);
    fireEvent.click(document.querySelector('[data-refcor="SP143|OFF WHITE|PV-00255"]') as HTMLElement);
    expect(screen.getByRole('tab', { name: 'Número a número' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Número a número' }));
    expect(document.querySelector('[data-numero="34"]')).toBeTruthy();
    expect(screen.getByText(/não tem navalha de Corte de Tiras cadastrada/)).toBeTruthy();
  });

  it('Corte de Tiras com P/G cadastrado lança por navalha', () => {
    render(
      <ModoCorte
        ops={opsPrevia()}
        onLancarLote={vi.fn()}
        facaPadrao={PADRAO}
        facasPorRef={{
          SP143: { tiras: [{ label: 'P', sizes: ['34', '35', '36'] }, { label: 'G', sizes: ['37', '38', '39', '40'] }] },
        }}
      />,
    );
    fireEvent.click(document.querySelector('[data-setor-corte="Palmilha · Fibra"]') as HTMLElement);
    fireEvent.click(document.querySelector('[data-setor-corte="Corte de Tiras"]') as HTMLElement);
    fireEvent.click(document.querySelector('[data-refcor="SP143|OFF WHITE|PV-00255"]') as HTMLElement);
    fireEvent.click(screen.getByRole('tab', { name: 'Por navalha (P/G)' }));
    expect(document.querySelector('[data-faca="P"]')).toBeTruthy();
    expect(document.querySelector('[data-faca="G"]')).toBeTruthy();
    expect(document.querySelector('[data-faca="M"]')).toBeFalsy();
  });

  it('mostra Desfazer do último lançamento', () => {
    const onDesfazer = vi.fn();
    render(<ModoCorte ops={opsPrevia()} onLancarLote={vi.fn()} onDesfazer={onDesfazer}
      ultimo={{ quando: '14:32', refLabel: 'INL01 · ROSADO', itens: [{ lotId: 'x', codigo: '06199-T01', setor: 'Palmilha · Fibra', sizes: { '34': 10 } }] }} />);
    fireEvent.click(screen.getByRole('button', { name: /Desfazer/ }));
    expect(onDesfazer).toHaveBeenCalled();
  });

  it('ref concluída depois de lançar volta para a lista (não some tudo no celular)', () => {
    const ops = opsPrevia();
    const { rerender } = render(<ModoCorte ops={ops} onLancarLote={vi.fn()} facaPadrao={PADRAO} />);
    fireEvent.click(document.querySelector('[data-refcor="INL01|ROSADO|PV-00252"]') as HTMLElement);
    expect(document.querySelector('[data-painel-ref="INL01|ROSADO|PV-00252"]')).toBeTruthy();
    // OP-06199 inteira lançada: a ref/cor sai do saldo do setor
    rerender(<ModoCorte ops={ops.filter((o) => o.op !== 'OP-2026-06199')} onLancarLote={vi.fn()} facaPadrao={PADRAO} />);
    expect(document.querySelector('[data-painel-ref]')).toBeNull();
    const lista = document.querySelector('[data-refcor]')!.closest('div.flex.flex-col')!.parentElement!;
    expect(lista.className).not.toContain('hidden');
    expect(document.querySelectorAll('[data-refcor]').length).toBeGreaterThan(0);
  });
  it('no iPhone mostra todos os setores como ícone colorido com o nome em fonte pequena, sem o atalho Outros setores', () => {
    const onOutrosSetores = vi.fn();
    render(<ModoCorte ops={opsPrevia()} onLancarLote={vi.fn()} facaPadrao={PADRAO} onOutrosSetores={onOutrosSetores} />);
    expect(screen.queryByRole('button', { name: /Outros setores/ })).toBeNull();
    const grupo = screen.getByRole('group', { name: 'Setores' });
    expect(grupo.getAttribute('data-seletor-setores')).toBe('icones');
    const botoes = within(grupo).getAllByRole('button');
    expect(botoes.length).toBeGreaterThan(4);
    expect(within(grupo).getByRole('button', { name: /Costura Cabedal/ })).toBeTruthy();
    const fibra = document.querySelector('[data-setor-corte="Palmilha · Fibra"]') as HTMLButtonElement;
    expect(fibra.querySelector('svg')).toBeTruthy();
    expect(fibra.querySelector('[data-feito-falta]')).toBeNull();
    expect(fibra.getAttribute('title')).toMatch(/Palmilha · Fibra/);
    expect(fibra.getAttribute('aria-pressed')).toBe('true');
    expect(fibra.textContent).toMatch(/Fibra/);
    expect(fibra.textContent).not.toMatch(/feito|falta/i);
    const cabedal = document.querySelector('[data-setor-corte="Corte Cabedal"]') as HTMLButtonElement;
    expect(cabedal.disabled).toBe(true);
    fireEvent.click(within(grupo).getByRole('button', { name: /Costura Cabedal/ }));
    expect(onOutrosSetores).not.toHaveBeenCalled();
    expect(within(grupo).getByRole('button', { name: /Costura Cabedal/ }).getAttribute('aria-pressed')).toBe('true');
  });

  it('no iPad/desktop com onOutrosSetores mostra todos os setores como ícones coloridos com o nome, sem o atalho Outros setores', () => {
    stubLargura(true);
    const onOutrosSetores = vi.fn();
    render(<ModoCorte ops={opsPrevia()} onLancarLote={vi.fn()} facaPadrao={PADRAO} onOutrosSetores={onOutrosSetores} />);
    expect(screen.queryByRole('button', { name: /Outros setores/ })).toBeNull();
    const grupo = screen.getByRole('group', { name: 'Setores' });
    expect(grupo.getAttribute('data-seletor-setores')).toBe('icones');
    expect(within(grupo).getByRole('button', { name: /Palmilha · Fibra/ })).toBeTruthy();
    expect(within(grupo).getByRole('button', { name: /Acabamento Palmilha/ })).toBeTruthy();
    expect(within(grupo).getByRole('button', { name: /Costura Cabedal/ })).toBeTruthy();
    const cabedal = document.querySelector('[data-setor-corte="Corte Cabedal"]') as HTMLButtonElement;
    expect(cabedal.disabled).toBe(true);
    expect(cabedal.querySelector('svg')).toBeTruthy();
    expect(cabedal.getAttribute('title')).toMatch(/fora do roteiro/i);
    expect(cabedal.textContent).not.toMatch(/fora do roteiro/i);
    const tiras = document.querySelector('[data-setor-corte="Corte de Tiras"]') as HTMLButtonElement;
    expect(tiras.getAttribute('title')).toMatch(/por faca/i);
    expect(tiras.textContent).not.toMatch(/por faca/i);
    const chip = document.querySelector('[data-setor-corte="Palmilha · Fibra"]') as HTMLButtonElement;
    expect(chip.querySelector('svg')).toBeTruthy();
    expect(chip.textContent).toMatch(/Fibra/);
    expect(chip.querySelector('[data-feito-falta]')!.textContent).toMatch(/\d+\/\d+/);
    expect(chip.getAttribute('title')).toMatch(/feito|falta/i);
    fireEvent.click(within(grupo).getByRole('button', { name: /Costura Cabedal/ }));
    expect(onOutrosSetores).not.toHaveBeenCalled();
    expect(within(grupo).getByRole('button', { name: /Costura Cabedal/ }).getAttribute('aria-pressed')).toBe('true');
  });

  it('marca Costura + Aviamento + Silk e o resumo cobre os três setores', () => {
    render(<ModoCorte ops={opsPrevia()} onLancarLote={vi.fn()} facaPadrao={PADRAO} />);
    const grupo = screen.getByRole('group', { name: 'Setores' });
    fireEvent.click(document.querySelector('[data-setor-corte="Palmilha · Fibra"]') as HTMLElement);
    fireEvent.click(within(grupo).getByRole('button', { name: /Costura Cabedal/ }));
    fireEvent.click(within(grupo).getByRole('button', { name: /Aviamento/ }));
    fireEvent.click(within(grupo).getByRole('button', { name: /Silk/ }));
    fireEvent.click(document.querySelector('[data-refcor="SP143|OFF WHITE|PV-00255"]') as HTMLElement);
    const campo = screen.getByLabelText('Fichas') as HTMLInputElement;
    expect(campo.tagName).toBe('INPUT');
    expect(campo.inputMode).toBe('numeric');
    expect(campo.getAttribute('pattern')).toBe('[0-9]*');
    expect(campo.readOnly).toBe(false);
    fireEvent.change(campo, { target: { value: '1' } });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelector('[data-teclado]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Lançar .* 3 setores/ }));
    const resumo = screen.getByRole('region', { name: 'Resumo antes de gravar' });
    expect(resumo.querySelectorAll('[data-resumo-setor]')).toHaveLength(3);
    expect(resumo.querySelector('[data-resumo-setor="Costura Cabedal"]')).toBeTruthy();
    expect(resumo.querySelector('[data-resumo-setor="Aviamento"]')).toBeTruthy();
    expect(resumo.querySelector('[data-resumo-setor="Silk"]')).toBeTruthy();
    expect(resumo.querySelector('[data-resumo-pulado]')).toBeNull();
  });

  it('no setor de corte o rótulo continua Fichas cortadas e o campo é um input numérico, sem overlay', () => {
    render(<ModoCorte ops={opsPrevia()} onLancarLote={vi.fn()} facaPadrao={PADRAO} />);
    fireEvent.click(document.querySelector('[data-refcor="INL01|ROSADO|PV-00252"]') as HTMLElement);
    const campo = screen.getByLabelText('Fichas cortadas') as HTMLInputElement;
    expect(campo.tagName).toBe('INPUT');
    expect(campo.inputMode).toBe('numeric');
    expect(campo.getAttribute('pattern')).toBe('[0-9]*');
    fireEvent.focus(campo);
    fireEvent.change(campo, { target: { value: '2' } });
    expect(campo.value).toBe('2');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelector('[data-teclado]')).toBeNull();
  });

  it('operador com setores permitidos não vê os outros setores', () => {
    render(
      <ModoCorte
        ops={opsPrevia()}
        onLancarLote={vi.fn()}
        facaPadrao={PADRAO}
        onOutrosSetores={vi.fn()}
        setoresPermitidos={['Palmilha · Fibra', 'Palmilha · Forração']}
      />,
    );
    const grupo = screen.getByRole('group', { name: 'Setores de corte' });
    expect(within(grupo).getAllByRole('button')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /Costura Cabedal/ })).toBeNull();
  });


  it('Costura Cabedal tem Fichas, Número a número e Por faixa, com a coluna Costurei', () => {
    render(<ModoCorte ops={opsPrevia()} onLancarLote={vi.fn()} facaPadrao={PADRAO} />);
    const grupo = screen.getByRole('group', { name: 'Setores' });
    fireEvent.click(document.querySelector('[data-setor-corte="Palmilha · Fibra"]') as HTMLElement);
    fireEvent.click(within(grupo).getByRole('button', { name: /Costura Cabedal/ }));
    fireEvent.click(document.querySelector('[data-refcor="SP143|OFF WHITE|PV-00255"]') as HTMLElement);
    expect(screen.getByRole('tab', { name: 'Fichas' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Por faixa (P/M/G)' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Por faixa (P/M/G)' }));
    expect(screen.getByText('Costurei')).toBeTruthy();
    expect(screen.queryByText('Cortei')).toBeNull();
    expect(document.querySelector('[data-faca="P"]')).toBeTruthy();
    expect(document.querySelector('[data-faca="M"]')).toBeTruthy();
    expect(document.querySelector('[data-faca="G"]')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Número a número' }));
    expect(document.querySelector('[data-modo-numeros]')).toBeTruthy();
    expect(screen.getByText('Costurei')).toBeTruthy();
    expect(screen.queryByText('Cortei')).toBeNull();
  });

  it('Costura Cabedal + Aviamento some o alternador e fica só fichas', () => {
    render(<ModoCorte ops={opsPrevia()} onLancarLote={vi.fn()} facaPadrao={PADRAO} />);
    const grupo = screen.getByRole('group', { name: 'Setores' });
    fireEvent.click(document.querySelector('[data-setor-corte="Palmilha · Fibra"]') as HTMLElement);
    fireEvent.click(within(grupo).getByRole('button', { name: /Costura Cabedal/ }));
    fireEvent.click(within(grupo).getByRole('button', { name: /Aviamento/ }));
    fireEvent.click(document.querySelector('[data-refcor="SP143|OFF WHITE|PV-00255"]') as HTMLElement);
    expect(screen.queryByRole('tab', { name: 'Número a número' })).toBeNull();
    expect(document.querySelector('[data-modo-fichas]')).toBeTruthy();
  });

  it('Acabamento Palmilha mantém número a número, mas a coluna é Lancei (não Cortei)', () => {
    render(<ModoCorte ops={opsPrevia()} onLancarLote={vi.fn()} facaPadrao={PADRAO} />);
    const grupo = screen.getByRole('group', { name: 'Setores' });
    fireEvent.click(document.querySelector('[data-setor-corte="Palmilha · Fibra"]') as HTMLElement);
    fireEvent.click(within(grupo).getByRole('button', { name: /Acabamento Palmilha/ }));
    fireEvent.click(document.querySelector('[data-refcor="INL01|ROSADO|PV-00252"]') as HTMLElement);
    fireEvent.click(screen.getByRole('tab', { name: 'Número a número' }));
    expect(screen.getByText('Lancei')).toBeTruthy();
    expect(screen.queryByText('Cortei')).toBeNull();
    expect(document.querySelector('[data-modo-numeros]')).toBeTruthy();
  });

  it('setor de corte continua com Número a número e a coluna Cortei', () => {
    render(<ModoCorte ops={opsPrevia()} onLancarLote={vi.fn()} facaPadrao={PADRAO} />);
    fireEvent.click(document.querySelector('[data-refcor="INL01|ROSADO|PV-00252"]') as HTMLElement);
    fireEvent.click(screen.getByRole('tab', { name: 'Número a número' }));
    expect(screen.getByText('Cortei')).toBeTruthy();
    expect(document.querySelector('[data-modo-numeros]')).toBeTruthy();
  });

  const ultimoVariosSetores = {
    quando: '20:00',
    refLabel: 'INL01 · OFF WHITE',
    itens: [
      { lotId: 'a', codigo: '06199-T01', setor: 'Palmilha · Fibra', sizes: { '27': 10 } },
      { lotId: 'b', codigo: '06199-T01', setor: 'Palmilha · Forração', sizes: { '27': 10 } },
      { lotId: 'c', codigo: '06199-T01', setor: 'Expedição', sizes: { '27': 10 } },
    ],
  };

  it('a confirmação do último lançamento é uma linha, sem o texto cru dos setores', () => {
    const onDesfazer = vi.fn();
    render(<ModoCorte ops={opsPrevia()} onLancarLote={vi.fn()} onDesfazer={onDesfazer} ultimo={ultimoVariosSetores} />);
    const box = document.querySelector('[data-ultimo-lancamento]') as HTMLElement;
    expect(box.textContent).toMatch(/Lançado:\s*INL01 · OFF WHITE/);
    expect(box.textContent).toMatch(/20:00/);
    expect(box.textContent).not.toMatch(/agora \(já salvo\)/);
    expect(box.querySelector('span.font-mono')).toBeNull();
    const detalhe = box.querySelector('details[data-ultimo-por-setor]') as HTMLDetailsElement;
    expect(detalhe).toBeTruthy();
    expect(detalhe.open).toBe(false);
    expect(screen.getByRole('button', { name: /Desfazer/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Fechar confirmação' }));
    expect(document.querySelector('[data-ultimo-lancamento]')).toBeNull();
  });

  it('no preenchimento o rodapé mostra o botão Lançar e não despeja o texto dos setores', () => {
    render(<ModoCorte ops={opsPrevia()} onLancarLote={vi.fn()} onDesfazer={vi.fn()} ultimo={ultimoVariosSetores} facaPadrao={PADRAO} />);
    fireEvent.click(document.querySelector('[data-refcor="INL01|ROSADO|PV-00252"]') as HTMLElement);
    expect(screen.getByRole('button', { name: /Lançar/ })).toBeTruthy();
    expect(document.querySelector('[data-ultimo-lancamento]')).toBeNull();
    expect(document.body.textContent).not.toMatch(/agora \(já salvo\)/);
    expect(document.querySelector('[data-rodape-corte] span.font-mono')).toBeNull();
  });

  it('no iPhone o resumo antes de gravar esconde a lista longa de talões', () => {
    render(<ModoCorte ops={opsPrevia()} onLancarLote={vi.fn()} facaPadrao={PADRAO} />);
    fireEvent.click(document.querySelector('[data-setor-corte="Palmilha · Forração"]') as HTMLElement);
    fireEvent.click(document.querySelector('[data-refcor="INL01|ROSADO|PV-00252"]') as HTMLElement);
    fireEvent.click(screen.getByRole('tab', { name: 'Número a número' }));
    fireEvent.change(screen.getByLabelText('Nº 34 · pares') as HTMLInputElement, { target: { value: '60' } });
    fireEvent.click(screen.getByRole('button', { name: /Lançar 60 pares/ }));
    const resumo = screen.getByRole('region', { name: 'Resumo antes de gravar' });
    expect(resumo.querySelectorAll('[data-resumo-setor]').length).toBeGreaterThan(0);
    const detalhe = resumo.querySelector('[data-resumo-taloes]') as HTMLDetailsElement;
    expect(detalhe).toBeTruthy();
    expect(detalhe.open).toBe(false);
  });

  it('no iPad o resumo lista os talões abertos, sem recolhê-los', () => {
    stubLargura(true);
    render(<ModoCorte ops={opsPrevia()} onLancarLote={vi.fn()} facaPadrao={PADRAO} />);
    fireEvent.click(document.querySelector('[data-setor-corte="Palmilha · Forração"]') as HTMLElement);
    fireEvent.click(document.querySelector('[data-refcor="INL01|ROSADO|PV-00252"]') as HTMLElement);
    fireEvent.click(screen.getByRole('tab', { name: 'Número a número' }));
    fireEvent.change(screen.getByLabelText('Nº 34 · pares') as HTMLInputElement, { target: { value: '60' } });
    fireEvent.click(screen.getByRole('button', { name: /Lançar 60 pares/ }));
    const resumo = screen.getByRole('region', { name: 'Resumo antes de gravar' });
    expect(resumo.querySelector('[data-resumo-taloes]')).toBeNull();
    expect(resumo.textContent).toMatch(/T0/);
  });

  it('se o banco recusa, o motivo aparece no resumo (não falha em silêncio) e o resumo continua aberto', async () => {
    const onLancarLote = vi.fn().mockRejectedValue(new Error('Este lançamento (120 pares) passa o saldo do setor (60).'));
    render(<ModoCorte ops={opsPrevia()} onLancarLote={onLancarLote} facaPadrao={PADRAO} />);
    fireEvent.click(document.querySelector('[data-setor-corte="Palmilha · Forração"]') as HTMLElement);
    fireEvent.click(document.querySelector('[data-refcor="INL01|ROSADO|PV-00252"]') as HTMLElement);
    fireEvent.click(screen.getByRole('tab', { name: 'Número a número' }));
    fireEvent.change(screen.getByLabelText('Nº 34 · pares') as HTMLInputElement, { target: { value: '60' } });
    fireEvent.click(screen.getByRole('button', { name: /Lançar 60 pares/ }));
    const resumo = screen.getByRole('region', { name: 'Resumo antes de gravar' });
    fireEvent.click(within(resumo).getByRole('button', { name: 'Confirmar e lançar' }));
    const alerta = await screen.findByRole('alert');
    expect(alerta.textContent).toMatch(/Não lançou\. Este lançamento \(120 pares\) passa o saldo do setor \(60\)\./);
    expect(alerta.textContent).toMatch(/Nada foi gravado/);
    expect(screen.getByRole('region', { name: 'Resumo antes de gravar' })).toBeTruthy();
  });

  it('quando os talões passam do saldo do setor, o resumo avisa e o lançamento pede limite ao saldo', async () => {
    const ops = opsPrevia().map((op) => (op.ref === 'INL01' && op.color === 'ROSADO'
      ? { ...op, stages: op.stages.map((st) => (st.name === 'Palmilha · Fibra' ? { ...st, processed: st.processed + 100 } : st)) }
      : op));
    const onLancarLote = vi.fn();
    render(<ModoCorte ops={ops} onLancarLote={onLancarLote} facaPadrao={PADRAO} />);
    // Fibra já vem marcada; marca a Forração também.
    fireEvent.click(document.querySelector('[data-setor-corte="Palmilha · Forração"]') as HTMLElement);
    fireEvent.click(document.querySelector('[data-refcor="INL01|ROSADO|PV-00252"]') as HTMLElement);
    fireEvent.click(screen.getByRole('tab', { name: 'Fichas' }));
    const campo = document.querySelector('input[inputmode="numeric"]') as HTMLInputElement;
    fireEvent.change(campo, { target: { value: '75' } });
    fireEvent.click(screen.getByRole('button', { name: /^Lançar / }));
    const resumo = screen.getByRole('region', { name: 'Resumo antes de gravar' });
    const aviso = resumo.querySelector('[data-resumo-limitado]') as HTMLElement;
    expect(aviso.textContent).toMatch(/Palmilha · Fibra: lança \d+ pares e fecha 100 pares \(100 pares já lançados antes dos talões/);
    // Lista por talão: o que lança e o que só fecha.
    expect(resumo.textContent).toMatch(/lança \d+ pares · fecha \d+ pares/);
    fireEvent.click(within(resumo).getByRole('button', { name: 'Confirmar e lançar' }));
    expect(onLancarLote).toHaveBeenCalledTimes(1);
    expect(onLancarLote.mock.calls[0][3]).toEqual({ limitarAoSaldo: true, fecharJaLancado: true });
  });

  it('setor sem saldo (já lançado antes dos talões): "Confirmar e lançar" fica ativo e fecha as fichas', async () => {
    const ops = opsPrevia().map((op) => (op.ref === 'INL01' && op.color === 'ROSADO'
      ? { ...op, stages: op.stages.map((st) => (st.name === 'Palmilha · Fibra' ? { ...st, processed: st.total } : st)) }
      : op));
    const onLancarLote = vi.fn();
    render(<ModoCorte ops={ops} onLancarLote={onLancarLote} facaPadrao={PADRAO} />);
    fireEvent.click(document.querySelector('[data-refcor="INL01|ROSADO|PV-00252"]') as HTMLElement);
    fireEvent.click(screen.getByRole('tab', { name: 'Fichas' }));
    const campo = document.querySelector('input[inputmode="numeric"]') as HTMLInputElement;
    fireEvent.change(campo, { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: /^Lançar / }));
    const resumo = screen.getByRole('region', { name: 'Resumo antes de gravar' });
    const aviso = resumo.querySelector('[data-resumo-limitado]') as HTMLElement;
    expect(aviso.textContent).toBe('Palmilha · Fibra: 10 fichas fechadas — pares já lançados antes dos talões. Nenhum par é somado ao setor.');
    expect(resumo.textContent).not.toMatch(/sem saldo para lançar/);
    const botao = within(resumo).getByRole('button', { name: 'Confirmar e lançar' }) as HTMLButtonElement;
    expect(botao.disabled).toBe(false);
    fireEvent.click(botao);
    expect(onLancarLote).toHaveBeenCalledTimes(1);
    expect(onLancarLote.mock.calls[0][0][0].limitado).toMatchObject({ lanca: 0, fecha: 120 });
    expect(onLancarLote.mock.calls[0][3]).toEqual({ limitarAoSaldo: true, fecharJaLancado: true });
  });

});

  it('mostra a razão social no cartão e inclui o cliente na busca', () => {
    render(<ModoCorte ops={opsPrevia()} onLancarLote={vi.fn()} facaPadrao={PADRAO} />);
    const card = document.querySelector('[data-refcor="INL01|ROSADO|PV-00252"]') as HTMLElement;
    const linha = card.querySelector('[data-razao-social]') as HTMLElement;
    expect(linha).toBeTruthy();
    expect(linha.textContent).toBe('LNG 10 CONFECCOES LTDA');
    expect(linha.className).toContain('truncate');
    fireEvent.change(screen.getByLabelText('Buscar ref, cor, OP, pedido ou cliente'), { target: { value: 'DAKOTOON' } });
    expect(document.querySelector('[data-refcor="I90|OFF WHITE|PV-00250"]')).toBeTruthy();
    expect(document.querySelector('[data-refcor="INL01|ROSADO|PV-00252"]')).toBeNull();
  });

function clonarOp(op: TalaoOp, patch: Partial<TalaoOp> & { order_id: string; op: string; pv: string }): TalaoOp {
  return {
    ...op,
    ...patch,
    grade: op.grade ? { ...op.grade } : null,
    stages: op.stages.map((s) => ({ ...s })),
    lots: op.lots.map((l) => ({ ...l, id: `${patch.order_id}-T${l.n}`, grade: { ...l.grade }, done: {} })),
  };
}

describe('Modo corte no iPhone · um cartão por pedido', () => {
  beforeEach(() => { localStorage.clear(); stubLargura(false); });

  it('NL02 de dois clientes vira dois cartões e +10/Lançar não alcança a OP do outro', () => {
    const base = opsPrevia().find((o) => o.op === 'OP-2026-06199')!;
    const outro = clonarOp(base, {
      order_id: 'op-06292',
      op: 'OP-2026-06292',
      pv: 'PV-00269',
      client: 'DAKOTOON CD',
      pedido_cliente: '1',
    });
    const onLancarLote = vi.fn();
    render(<ModoCorte ops={[base, outro]} onLancarLote={onLancarLote} facaPadrao={PADRAO} />);

    const cards = [...document.querySelectorAll('[data-refcor^="INL01|ROSADO|"]')];
    expect(cards).toHaveLength(2);
    const textos = cards.map((el) => el.textContent ?? '');
    expect(textos.some((t) => t.includes('LNG 10 CONFECCOES LTDA') && t.includes('PV-00252') && !t.includes('DAKOTOON'))).toBe(true);
    expect(textos.some((t) => t.includes('DAKOTOON CD') && t.includes('PV-00269') && !t.includes('LNG'))).toBe(true);

    fireEvent.click(document.querySelector('[data-setor-corte="Palmilha · Forração"]') as HTMLElement);
    fireEvent.click(document.querySelector('[data-refcor="INL01|ROSADO|PV-00252"]') as HTMLElement);
    const painel = document.querySelector('[data-painel-ref="INL01|ROSADO|PV-00252"]') as HTMLElement;
    expect(painel.textContent).toContain('LNG 10 CONFECCOES LTDA');
    expect(painel.textContent).toContain('PV-00252');
    expect(painel.textContent).toContain('OP 06199');
    expect(painel.textContent).toContain('faltam 75 fichas');
    expect(painel.textContent).toContain('faltam 900 pares');
    expect(painel.textContent).not.toContain('DAKOTOON');
    expect(painel.textContent).not.toContain('PV-00269');

    fireEvent.click(within(painel).getByRole('button', { name: '+10 (1 talão)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Lançar 120 pares · 2 setores' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar e lançar' }));

    expect(onLancarLote).toHaveBeenCalledTimes(1);
    const [planos, rotulo, , opcoes] = onLancarLote.mock.calls[0];
    expect(rotulo).toContain('INL01 · ROSADO');
    expect(rotulo).toContain('PV-00252');
    expect(rotulo).toContain('LNG 10 CONFECCOES LTDA');
    expect(rotulo).not.toContain('DAKOTOON');
    expect(rotulo).not.toContain('PV-00269');
    expect(opcoes).toEqual({ limitarAoSaldo: true, fecharJaLancado: true });
    const idsOutro = new Set(outro.lots.map((l) => l.id));
    expect(planos).toHaveLength(2);
    for (const plano of planos) {
      expect(plano.erro).toBeNull();
      expect(plano.partes.length).toBeGreaterThan(0);
      for (const parte of plano.partes) {
        expect(parte.op.op).toBe('OP-2026-06199');
        expect(parte.op.pv).toBe('PV-00252');
        expect(idsOutro.has(parte.talao.id)).toBe(false);
      }
    }
  });
});
