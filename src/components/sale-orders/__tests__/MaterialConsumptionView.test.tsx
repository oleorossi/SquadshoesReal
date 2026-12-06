import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import MaterialConsumptionView from '@/components/sale-orders/MaterialConsumptionView';
import type { ConsumptionRow } from '@/lib/consumptionRows';
import { openPrintTab } from '@/lib/printPdf';
import {
  canonicalStrapCutRows,
  parseCanonicalStrapDemandPreview,
  replaceWithCanonicalStrapRows,
} from '@/lib/canonicalStrapDemandPreview';
import { PV00195_ROWS, PV00195_STRAP_CUT_ROWS } from '@/lib/__tests__/fixtures/pv00195Consumption';

const printTab = {
  document: { write: vi.fn(), close: vi.fn() },
  focus: vi.fn(),
  print: vi.fn(),
};

vi.mock('@/lib/printPdf', () => ({
  openPrintTab: vi.fn(() => printTab),
}));

/**
 * Smoke da tela de Consumo reformulada (buy-first, 05/08/2026).
 *
 * O typecheck não pega nada disto: se a coluna "Falta" mostrar o consumo em vez
 * da subtração, se o filtro trouxer só parte das linhas de um item, ou se a
 * grade do solado abrir sem o estoque, o app compila igual. Estes testes travam
 * o comportamento que a reformulação prometeu.
 */
const row = (o: Partial<ConsumptionRow>): ConsumptionRow => ({
  componentType: 'Palmilha',
  groupName: 'PALMILHA',
  materialName: 'EVA 3MM',
  color: 'PRETO',
  productUnit: 'm',
  totalQuantity: 5.08,
  available: 0,
  ...o,
} as ConsumptionRow);

/** Linhas do print do PV-00151 + um solado com falta concentrada em 2 números. */
const ROWS: ConsumptionRow[] = [
  row({}),
  row({ materialName: 'PALMILHA: OURO LIGHT', color: 'OURO LIGHT', totalQuantity: 10.16 }),
  row({ componentType: 'Forração Palmilha', groupName: 'NAPA SOFT', materialName: 'Forração Palmilha', color: 'OFF WHITE', totalQuantity: 1, available: 0 }),
  row({ componentType: 'Forração Palmilha', groupName: 'NAPA SOFT', materialName: 'Forração Palmilha', color: 'PRETO', totalQuantity: 1, available: 5.01 }),
  row({
    componentType: 'Solado', groupName: 'SOLADO 01', materialName: 'Solado', color: 'PRETO',
    productUnit: 'par', totalQuantity: 198, soleProductId: 'p-solado-01',
    sizeBreakdown: { '35': 90, '36': 108 },
    soleSizeStock: { '35': 12, '36': 0 },
  }),
];

const renderView = (props: Partial<Parameters<typeof MaterialConsumptionView>[0]> = {}) =>
  render(
    <MemoryRouter>
      <MaterialConsumptionView
        rows={ROWS}
        artisanalStrapRows={[]}
        title="Consumo de Materiais — PV-00151"
        {...props}
      />
    </MemoryRouter>,
  );

describe('MaterialConsumptionView — tela buy-first', () => {
  it('mostra o setor configurado de cada contribuição do mesmo componente', () => {
    renderView({ rows: [
      row({ componentType: 'Componente Direto', groupName: 'COMPONENTES DIVERSOS',
        materialName: 'BINÓCULO 6MM', productUnit: 'un', totalQuantity: 150,
        consumptionSector: 'Aviamento' }),
      row({ componentType: 'Componente Direto', groupName: 'COMPONENTES DIVERSOS',
        materialName: 'BINÓCULO 6MM', productUnit: 'un', totalQuantity: 250,
        consumptionSector: 'Solagem' }),
    ] });
    expect(screen.getByText('Setor: Aviamento')).toBeInTheDocument();
    expect(screen.getByText('Setor: Solagem')).toBeInTheDocument();
  });

  it('lidera com o material base a comprar e a contagem de faltas', () => {
    renderView();
    // NAPA SOFT: 1,00 (OFF WHITE) + 1,00 (PRETO) = 2,00 m de napa. Palmilha/EVA
    // e solado não são material base e ficam fora do herói.
    const heroes = screen.getAllByText('Necessidade de napa');
    const hero = heroes[0].closest('div')!;
    expect(hero).toHaveTextContent('2,00');
    expect(hero).toHaveTextContent('NAPA SOFT');
    // 4 itens em falta: EVA, OURO LIGHT, NAPA SOFT OFF WHITE e o solado.
    const faltaCard = screen.getByRole('button', { name: 'Ver itens em falta' });
    expect(within(faltaCard).getByText('4')).toBeInTheDocument();
  });

  it('mostra QUANTO falta, não só o selo — inclusive no solado por numeração', () => {
    renderView();
    // Antes existia só "falta" sem número; a coluna Falta é a novidade.
    expect(screen.getByRole('columnheader', { name: 'Falta' })).toBeInTheDocument();
    // (90−12) + (108−0) = 186 pares, ignorando sobra de outros números.
    const soles = screen.getByRole('region', { name: 'Solados por numeração' });
    expect(within(soles).getByText(/186 par/)).toBeInTheDocument();
    expect(within(soles).getByText(/Falta em 2 números/i)).toBeInTheDocument();
  });

  it('mantém a grade do solado aberta no topo com necessidade, estoque e falta por número', () => {
    renderView();
    const soles = screen.getByRole('region', { name: 'Solados por numeração' });
    expect(within(soles).getByText(/Mapa de solados/i)).toBeInTheDocument();
    const grade = within(soles).getByText('Numeração').closest('table')!;
    // O estoque por número era invisível antes (só no `title` da célula).
    expect(within(grade).getByText('Necessidade')).toBeInTheDocument();
    expect(within(grade).getByText('Estoque útil')).toBeInTheDocument();
    expect(within(grade).getByText('Falta')).toBeInTheDocument();
    // 90 necessários, 12 em estoque, 78 faltando no 35.
    expect(within(grade).getByText('78')).toBeInTheDocument();
  });

  it('destaca solado não resolvido como cadastro incompleto, nunca como grade coberta', () => {
    renderView({
      rows: [row({
        componentType: 'Solado',
        groupName: 'Solado Ricardo Tratorado',
        materialName: 'Solado',
        productUnit: 'par',
        totalQuantity: 80,
        sizeBreakdown: { '34': 20, '35': 20, '36': 20, '37': 20 },
        soleProductId: null,
        warning: 'Solado não resolve produto ativo no estoque — não será reservado nem debitado.',
      })],
    });

    const soles = screen.getByRole('region', { name: 'Solados por numeração' });
    expect(within(soles).getByText('Cadastro incompleto')).toBeInTheDocument();
    expect(within(soles).getByText(/não será reservado nem debitado/i)).toBeInTheDocument();
    expect(within(soles).queryByText('Grade coberta')).not.toBeInTheDocument();
    expect(within(soles).queryByText(/Comprar 80/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ver itens em falta' })).toHaveTextContent('0');
  });

  it('o filtro "Em falta" esconde o que está coberto', async () => {
    const user = userEvent.setup();
    renderView();
    expect(screen.getByText('OURO LIGHT')).toBeInTheDocument();
    expect(screen.getAllByText('PRETO').length).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: /^Em falta/i }));
    // NAPA SOFT PRETO tem 5,01 em estoque pra 1,00 de consumo → sai da lista.
    expect(screen.getByText(/mostrando 4 de 5/)).toBeInTheDocument();
    expect(screen.getByText('OURO LIGHT')).toBeInTheDocument();
  });

  it('a busca filtra por material, aplicação ou cor', async () => {
    const user = userEvent.setup();
    renderView();
    await user.type(screen.getByLabelText(/Buscar material/i), 'ouro');
    expect(screen.getByText(/mostrando 1 de 5/)).toBeInTheDocument();
  });

  it('a busca também encontra o componente (Cabedal, Solado…)', async () => {
    const user = userEvent.setup();
    renderView();
    await user.type(screen.getByLabelText(/Buscar material/i), 'solado');
    expect(screen.getByText(/mostrando 1 de 5/)).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Solados por numeração' })).getByText('SOLADO 01')).toBeInTheDocument();
    expect(screen.queryByText('OURO LIGHT')).not.toBeInTheDocument();
  });

  it('os totais da barra acompanham o filtro — Napa esconde par e palmilha', async () => {
    const user = userEvent.setup();
    renderView();
    // Sem filtro a barra soma tudo, inclusive o solado em pares.
    expect(screen.getByText('5 itens')).toBeInTheDocument();
    expect(screen.getAllByText('198').length).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: /^Napa \d/i }));
    expect(screen.getByRole('button', { name: /mostrando 2 de 5 · de napa/i })).toBeInTheDocument();
    expect(screen.getByText('2 itens de 5')).toBeInTheDocument();
    // O recorte vale para a tabela/totais. O mapa prioritário de solados não
    // pode desaparecer por causa de um filtro de materiais gerais.
    expect(screen.getByRole('region', { name: 'Solados por numeração' })).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Materiais gerais' });
    expect(within(table).queryByText('OURO LIGHT')).not.toBeInTheDocument();
    expect(within(table).queryByText('SOLADO 01')).not.toBeInTheDocument();
    expect(within(table).getByText('OFF WHITE')).toBeInTheDocument();
  });

  it('Napa combina com Em falta — não desliga o recorte de status', async () => {
    const user = userEvent.setup();
    renderView();
    await user.click(screen.getByRole('button', { name: /^Em falta/i }));
    await user.click(screen.getByRole('button', { name: /^Napa \d/i }));
    // Das 2 napas, só OFF WHITE está em falta (PRETO tem 5,01 p/ 1,00).
    expect(screen.getByRole('button', { name: /mostrando 1 de 5 · em falta · de napa/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Em falta/i })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /^Napa \d/i })).toHaveAttribute('aria-pressed', 'true');
  });

  it('estoque compartilhado não pinta de verde uma linha de item em falta', async () => {
    const user = userEvent.setup();
    const shared: ConsumptionRow[] = [
      row({
        componentType: 'Forração', groupName: 'NAPA SOFT', materialName: 'Forração',
        color: 'PRETO', totalQuantity: 2, available: 5, productUnit: 'm',
      }),
      row({
        componentType: 'Forração Palmilha', groupName: 'NAPA SOFT', materialName: 'Forração Palmilha',
        color: 'PRETO', totalQuantity: 4, available: 5, productUnit: 'm',
      }),
    ];
    renderView({ rows: shared });
    // Linha a linha as duas cabem em 5; juntas pedem 6 → 1 item em falta.
    await user.click(screen.getByRole('button', { name: /^Em falta/i }));
    expect(screen.getByText(/mostrando 2 de 2/)).toBeInTheDocument();
    expect(screen.getAllByText('Forração Palmilha').length).toBeGreaterThan(0);
    expect(screen.queryByLabelText('em estoque')).not.toBeInTheDocument();
  });

  it('“Ver ordens de compra” só aparece quando o escopo sabe abrir as OCs', async () => {
    const onGerarOC = vi.fn();
    const { unmount } = renderView();
    expect(screen.queryByRole('button', { name: /Ver ordens de compra/i })).not.toBeInTheDocument();
    unmount();

    renderView({ onGerarOC });
    await userEvent.setup().click(screen.getByRole('button', { name: /Ver ordens de compra/i }));
    expect(onGerarOC).toHaveBeenCalledOnce();
    expect(onGerarOC).toHaveBeenCalledWith({ grossNeed: false });
  });

  it('oferece multi-seleção de itens do PV com o valor selecionado', async () => {
    const onSelectedItemIdsChange = vi.fn();
    const user = userEvent.setup();
    const { rerender } = renderView({
      itemOptions: [
        { id: 'item-1', label: 'Item 1 · I90 · PRETO' },
        { id: 'item-2', label: 'Item 2 · I90 · OFF WHITE' },
      ],
      selectedItemIds: [],
      onSelectedItemIdsChange,
    });

    expect(screen.getByRole('combobox', { name: /Filtrar consumo por item/i }))
      .toHaveTextContent('Todos os itens');

    await user.click(screen.getByRole('combobox', { name: /Filtrar consumo por item/i }));
    expect(screen.getByText(/Marque um ou mais itens/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Item 1 · I90 · PRETO/i }));
    expect(onSelectedItemIdsChange).toHaveBeenCalledWith(['item-1']);

    rerender(
      <MemoryRouter>
        <MaterialConsumptionView
          rows={ROWS}
          artisanalStrapRows={[]}
          title="Consumo de Materiais — PV-00151"
          itemOptions={[
            { id: 'item-1', label: 'Item 1 · I90 · PRETO' },
            { id: 'item-2', label: 'Item 2 · I90 · OFF WHITE' },
          ]}
          selectedItemIds={['item-1', 'item-2']}
          onSelectedItemIdsChange={onSelectedItemIdsChange}
        />
      </MemoryRouter>,
    );

    expect(screen.getByRole('combobox', { name: /Filtrar consumo por item/i }))
      .toHaveTextContent('2 itens selecionados');
  });

  it('mantém o rótulo legível nos itens marcados (sem bg-accent preto)', async () => {
    const user = userEvent.setup();
    renderView({
      itemOptions: [
        { id: 'item-1', label: 'Item 1 · I90 · PRETO' },
        { id: 'item-2', label: 'Item 2 · I90 · OFF WHITE' },
      ],
      selectedItemIds: ['item-1', 'item-2'],
      onSelectedItemIdsChange: vi.fn(),
    });

    await user.click(screen.getByRole('combobox', { name: /Filtrar consumo por item/i }));
    const selectedRow = screen.getByRole('button', { name: /Item 1 · I90 · PRETO/i });
    expect(selectedRow).toHaveTextContent('Item 1 · I90 · PRETO');
    expect(selectedRow).toHaveClass('bg-muted');
    expect(selectedRow).not.toHaveClass('bg-accent');
  });

  it('esconde o seletor de item quando não há opções', () => {
    renderView();
    expect(screen.queryByRole('combobox', { name: /Filtrar consumo por item/i })).not.toBeInTheDocument();
  });

  it('mantém o seletor de item no empty state pra voltar a Todos', async () => {
    const onSelectedItemIdsChange = vi.fn();
    const user = userEvent.setup();
    renderView({
      rows: [],
      itemOptions: [
        { id: 'item-1', label: 'Item 1 · I90 · PRETO' },
        { id: 'item-2', label: 'Item 2 · I90 · OFF WHITE' },
      ],
      selectedItemIds: ['item-2'],
      onSelectedItemIdsChange,
      emptyMessage: 'Nenhum consumo neste item.',
    });
    expect(screen.getByRole('combobox', { name: /Filtrar consumo por item/i }))
      .toHaveTextContent('Item 2 · I90 · OFF WHITE');
    expect(screen.getByText('Nenhum consumo neste item.')).toBeInTheDocument();

    await user.click(screen.getByRole('combobox', { name: /Filtrar consumo por item/i }));
    await user.click(screen.getByRole('button', { name: /^Todos os itens$/i }));
    expect(onSelectedItemIdsChange).toHaveBeenCalledWith([]);
  });

  it('mantém Ver ordens de compra visível no modo Consumo total', async () => {
    const onGerarOC = vi.fn();
    const user = userEvent.setup();
    renderView({ onGerarOC });
    await user.click(screen.getAllByRole('button', { name: 'Consumo total' })[0]);
    expect(screen.getByRole('button', { name: /Ver ordens de compra/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Ver ordens de compra/i }));
    expect(onGerarOC).toHaveBeenCalledOnce();
    expect(onGerarOC).toHaveBeenCalledWith({ grossNeed: true });
  });

  it('abre o HTML do relatório na aba de impressão (print no cliente, sem servidor)', async () => {
    vi.mocked(openPrintTab).mockClear();
    printTab.document.write.mockClear();
    printTab.document.close.mockClear();

    renderView();
    await userEvent.setup().click(screen.getByRole('button', { name: /Gerar PDF/i }));
    expect(openPrintTab).toHaveBeenCalledOnce();
    expect(printTab.document.write).toHaveBeenCalledWith(
      expect.stringContaining('Consumo de Materiais — PV-00151'),
    );
    expect(printTab.document.write).toHaveBeenCalledWith(
      expect.stringContaining('window.print()'),
    );
    expect(printTab.document.close).toHaveBeenCalledOnce();
  });

  it('cadastro incompleto vira UM cartão recolhido, não três banners de prosa', () => {
    renderView({
      rows: [...ROWS, row({ groupName: 'TIRA STRASS 6MM', totalQuantity: 508, widthMissing: true })],
    });
    expect(screen.getByText('Cadastro incompleto')).toBeInTheDocument();
    // O texto explicativo existe, mas RECOLHIDO — não ocupa a dobra.
    expect(screen.queryByText(/Sem largura cadastrada/)).not.toBeInTheDocument();
    expect(screen.getByText(/Por que ficam fora do total/)).toBeInTheDocument();
  });

  it('mostra a quantidade prevista da tira sem tratá-la como falta', () => {
    renderView({
      rows: [row({
        componentType: 'Tiras',
        groupName: 'TIRA CHATA 8MM',
        materialName: 'Tira 1',
        color: 'CAPUCCINO',
        totalQuantity: 0,
        previewQuantity: 17.25,
        warning: 'Quantidade ainda não liberada para estoque.',
      })],
    });

    expect(screen.getByText('≈ 17,25')).toBeInTheDocument();
    expect(screen.getByText('prévia calculada pela ficha')).toBeInTheDocument();
    expect(screen.queryByText(/faltam 17,25/i)).not.toBeInTheDocument();
  });

  it('tira artesanal conferida fica visível com metros de tira, mas não entra como falta — o motor compra napa', () => {
    renderView({
      rows: [
        row({
          componentType: 'Forração Palmilha',
          groupName: 'NAPA SOFT',
          materialName: 'Forração Palmilha',
          color: 'NEW WHISKY',
          totalQuantity: 20.21,
          available: 0,
          productIds: ['napa-new-whisky'],
        }),
        row({
          componentType: 'Tiras',
          groupName: 'TIRA OVERLOCK 5 mm · NAPA SOFT · NEW WHISKY',
          materialName: 'Produção interna',
          color: 'NEW WHISKY',
          totalQuantity: 1402.8,
          available: 0,
          productIds: ['tira-overlock-new-whisky'],
          baseProductId: 'napa-new-whisky',
          artisanal: { baseName: 'NAPA SOFT', baseQty: 20.04, yieldPerMeter: 70 },
        }),
      ],
    });

    // D8 (spec tiras-redesenho): a linha da tira NÃO some — mostra os metros
    // de TIRA. Desde 11/10/2026 o metro de NAPA não aparece aqui: ele mora só
    // no bloco Setor de Tiras.
    const materials = screen.getByRole('table', { name: 'Materiais gerais' });
    expect(within(materials).getByText('TIRA OVERLOCK 5 mm · NAPA SOFT · NEW WHISKY')).toBeInTheDocument();
    expect(within(materials).getAllByText('1.402,80').length).toBeGreaterThan(0);
    expect(within(materials).queryByText(/enviar ao prestador/)).not.toBeInTheDocument();
    expect(within(materials).queryByText(/≈ 20,04 m NAPA SOFT/)).not.toBeInTheDocument();
    expect(screen.queryByText(/faltam 1\.402,80/)).not.toBeInTheDocument();
    const faltaCard = screen.getByRole('button', { name: 'Ver itens em falta' });
    expect(within(faltaCard).getByText('1')).toBeInTheDocument();
    // Decisão do dono (11/10/2026): a napa da tira (20,04) não soma em total
    // nenhum da tela — herói, painel e falta ficam só com a forração (20,21).
    const hero = screen.getAllByText('Necessidade de napa')[0].closest('dl')!;
    expect(hero).toHaveTextContent('20,21 m');
    expect(hero).toHaveTextContent('cabedal + forração');
    expect(hero).not.toHaveTextContent('tiras');
    expect(screen.queryByText(/40,25/)).not.toBeInTheDocument();
  });

  it('tira com cadastro pendente permanece na tabela como cadastro incompleto (PV-00169)', () => {
    renderView({
      rows: [
        row({
          componentType: 'Forração Palmilha',
          groupName: 'NAPA SOFT',
          materialName: 'Forração Palmilha',
          color: 'CARAMELO',
          totalQuantity: 10,
          available: 100,
          productIds: ['napa-caramelo'],
        }),
        row({
          componentType: 'Tiras',
          groupName: 'TIRA CHATA 8 mm · NAPA SOFT · CARAMELO',
          materialName: 'Produção interna',
          color: 'CARAMELO',
          productUnit: 'm',
          totalQuantity: 184.8,
          available: 0,
          warning: 'Receita exata nao encontrada para a base da ficha',
          artisanal: {
            baseName: 'NAPA SOFT',
            baseQty: 0,
            yieldPerMeter: 0,
            pending: true,
          },
        }),
      ],
    });

    // Demanda da ficha não pode sumir da conferência só porque o rendimento falta.
    const materials = screen.getByRole('table', { name: 'Materiais gerais' });
    expect(within(materials).getByText('TIRA CHATA 8 mm · NAPA SOFT · CARAMELO')).toBeInTheDocument();
    expect(within(materials).getAllByText('184,80').length).toBeGreaterThan(0);
    expect(screen.getByText(/Tira com cadastro pendente/i)).toBeInTheDocument();
    // Strip de totais (fora da tabela) não inclui os metros brutos de tira.
    const totalsLabel = screen.getByText((content, el) =>
      el?.tagName === 'SPAN' && /^\d+ itens?$/.test(content.trim()),
    );
    const totalsStrip = totalsLabel.parentElement;
    expect(totalsStrip?.textContent || '').toMatch(/10,00/);
    expect(totalsStrip?.textContent || '').not.toMatch(/184,80/);
  });

  it('separa tira Strass numa aba própria, fora das demais tiras', async () => {
    const user = userEvent.setup();
    renderView({
      rows: [
        row({
          componentType: 'Tiras',
          groupName: 'TIRA OVERLOCK 5MM · NAPA SOFT',
          materialName: 'Produção interna',
          color: 'PRETO',
          totalQuantity: 100,
          available: 50,
          artisanal: { baseName: 'NAPA SOFT', baseQty: 2, yieldPerMeter: 50, pending: true },
          warning: 'pendente',
        }),
        row({
          componentType: 'Tiras',
          groupName: 'TIRA STRASS 6MM',
          materialName: 'Comprada pronta',
          color: 'PRETO',
          totalQuantity: 80,
          available: 10,
          strapSourceMode: 'buy_ready',
        }),
      ],
    });

    const materiais = screen.getByRole('table', { name: 'Materiais gerais' });
    expect(within(materiais).getByText(/OVERLOCK/i)).toBeInTheDocument();
    expect(within(materiais).queryByText(/STRASS/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /Tira Strass/i }));
    const strass = await screen.findByRole('table', { name: 'Tira Strass' });
    // Desde 12/10/2026 a aba agrupa por TIPO de tira: o nome aparece na faixa
    // da seção (que carrega o subtotal) e de novo na linha do material.
    expect(within(strass).getAllByText('TIRA STRASS 6MM').length).toBe(2);
    expect(within(strass).queryByText(/OVERLOCK/i)).not.toBeInTheDocument();
  });

  it('a aba Strass agrupa por TIPO de tira, com subtotal em metros e valor', async () => {
    const user = userEvent.setup();
    renderView({
      rows: [
        row({
          componentType: 'Tiras', groupName: 'TIRA STRASS 6MM · CRISTAL', materialName: 'Comprada pronta',
          color: 'CRISTAL', totalQuantity: 100, available: 0, unitPrice: 2, strapSourceMode: 'buy_ready',
        }),
        row({
          componentType: 'Tiras', groupName: 'TIRA STRASS 6MM · PRETO', materialName: 'Comprada pronta',
          color: 'PRETO', totalQuantity: 50, available: 0, unitPrice: 2, strapSourceMode: 'buy_ready',
        }),
        row({
          componentType: 'Tiras', groupName: 'TIRA STRASS 15MM · ROSADO', materialName: 'Comprada pronta',
          color: 'ROSADO', totalQuantity: 20, available: 0, unitPrice: 3, strapSourceMode: 'buy_ready',
        }),
      ],
    });
    await user.click(screen.getByRole('tab', { name: /Tira Strass/i }));
    const strass = await screen.findByRole('table', { name: 'Tira Strass' });
    // Dois tipos ⇒ duas faixas, cada uma com o seu subtotal em metros E valor.
    // 6MM: 100 + 50 = 150 m e R$ 300,00. 15MM: 20 m e R$ 60,00. O texto é lido
    // da tabela inteira porque metros e valor vivem em elementos irmãos.
    // ⚠ A unidade é "m de tira", não "m": metro de tira nunca soma com metro
    // de napa (`subtotalUnitKey`).
    const text = (strass.textContent || '').replace(/\s+/g, ' ');
    expect(text).toContain('150,00 m de tira · R$ 300,00');
    expect(text).toContain('20,00 m de tira · R$ 60,00');
    expect(text).toContain('TIRA STRASS 6MM');
    expect(text).toContain('TIRA STRASS 15MM');
  });

  it('no diálogo não repete o título do chrome no herói', () => {
    renderView({ embedded: true });
    expect(screen.queryByRole('heading', { name: /Consumo de Materiais — PV-00151/i })).not.toBeInTheDocument();
    expect(screen.getAllByText('Necessidade de napa').length).toBeGreaterThan(0);
  });

  it('filtra por material base e agrupa a cor em cabedal/forração — napa da tira só no Setor de Tiras', async () => {
    const user = userEvent.setup();
    renderView({
      rows: [
        row({
          componentType: 'Cabedal',
          groupName: 'NAPA SOFT',
          materialName: 'Cabedal',
          color: 'NEW WHISKY',
          totalQuantity: 10,
          available: 0,
          productIds: ['napa-new-whisky'],
        }),
        row({
          componentType: 'Forração Palmilha',
          groupName: 'NAPA SOFT',
          materialName: 'Forração Palmilha',
          color: 'NEW WHISKY',
          totalQuantity: 20.21,
          available: 0,
          productIds: ['napa-new-whisky'],
        }),
        row({
          componentType: 'Tiras',
          groupName: 'TIRA OVERLOCK 5 mm · NAPA SOFT · NEW WHISKY',
          materialName: 'Produção interna',
          color: 'NEW WHISKY',
          totalQuantity: 1402.8,
          available: 0,
          productIds: ['tira-overlock-new-whisky'],
          baseProductId: 'napa-new-whisky',
          artisanal: { baseName: 'NAPA SOFT', baseQty: 20.04, yieldPerMeter: 70 },
        }),
        row({
          componentType: 'Palmilha',
          groupName: 'PALMILHA',
          materialName: 'EVA 3MM',
          color: 'PRETO',
          totalQuantity: 5.08,
          available: 0,
        }),
      ],
      artisanalStrapRows: [{
        key: 'tira-1',
        groupName: 'TIRA OVERLOCK 5 mm · NAPA SOFT · NEW WHISKY',
        color: 'NEW WHISKY',
        baseName: 'NAPA SOFT',
        largura_mm: 5,
        metros_necessarios: 1402.8,
        cut: {
          largura_mm: 5, metros_uteis_por_banda: 40, n_bandas: 36, cm_a_cortar: 18,
          rolos: 0.13, n_rolos_completos: 0, cm_no_ultimo_rolo: 18, valid: true, widthMissing: false,
        },
        canonical: {
          recipeId: 'recipe-1',
          baseRequiredM: 20.04,
          confirmedYieldMPerM: 70,
          usableBaseWidthMm: 1370,
          theoreticalYieldMPerM: 70,
          transformationCostPerM: null,
          blockingReasons: [],
        },
      }],
    });

    // O chip da família já mostra só cabedal + forração (10,00 + 20,21).
    const familyChip = within(screen.getByRole('group', { name: 'Filtrar por material base' }))
      .getByRole('button', { name: /NAPA SOFT/i });
    expect(familyChip).toHaveTextContent('30,21 m');
    await user.click(familyChip);
    const breakdown = screen.getByLabelText(/Consumo por aplicação em NEW WHISKY/i);
    expect(within(breakdown).getByText('Cabedal')).toBeInTheDocument();
    expect(within(breakdown).getByText('Forração')).toBeInTheDocument();
    expect(within(breakdown).queryByText('Tira')).not.toBeInTheDocument();
    expect(within(breakdown).getByText('10,00 m')).toBeInTheDocument();
    expect(within(breakdown).getByText('20,21 m')).toBeInTheDocument();
    // O total da cor fecha com as duas parcelas visíveis (antes: 50,25 com a tira).
    expect(within(breakdown).getByText('30,21 m')).toBeInTheDocument();
    expect(within(breakdown).queryByText('20,04 m')).not.toBeInTheDocument();
    expect(screen.queryByText('50,25 m')).not.toBeInTheDocument();
    // A tira não pertence à família de napa: some do recorte da família…
    const materials = screen.getByRole('table', { name: 'Materiais gerais' });
    expect(within(materials).queryByText('TIRA OVERLOCK 5 mm · NAPA SOFT · NEW WHISKY')).not.toBeInTheDocument();
    // …e a napa dela continua no Setor de Tiras.
    expect(screen.getByText('Setor de Tiras')).toBeInTheDocument();
    expect(screen.getAllByText(/20[,.]04/).length).toBeGreaterThan(0);
    expect(screen.queryByText('EVA 3MM')).not.toBeInTheDocument();
  });

  it('PV-00195: herói e painel de napa mostram 55,57 m (era 78,09) — tiras seguem na tabela', () => {
    renderView({ rows: PV00195_ROWS, artisanalStrapRows: PV00195_STRAP_CUT_ROWS });
    const hero = screen.getAllByText('Necessidade de napa')[0].closest('dl')!;
    expect(hero).toHaveTextContent('55,57 m');
    expect(screen.queryByText(/78,09/)).not.toBeInTheDocument();
    expect(screen.getAllByText(/cabedal · forração · soma por família e cor — napa das tiras no Setor de Tiras/).length)
      .toBeGreaterThan(0);
    // As linhas de tira continuam na tabela (D8) e o Setor de Tiras traz a napa.
    const materials = screen.getByRole('table', { name: 'Materiais gerais' });
    expect(within(materials).getAllByText('TIRA OVERLOCK 5 mm · GLOW METALIC · CHAMPAGNE')).toHaveLength(4);
    expect(screen.getByText('Setor de Tiras')).toBeInTheDocument();
    expect(screen.getAllByText(/22[,.]52/).length).toBeGreaterThan(0);
    // 12/10/2026: o Setor de Tiras agrupa por TIPO, com subtotal da família.
    // OVERLOCK GLOW METALIC junta CHAMPAGNE (856,80) e COBRE (184,80) =
    // 1.041,60 m de tira e 12,24 + 2,64 = 14,88 m de napa.
    expect(screen.getAllByText(/1\.041,6/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/14,88/).length).toBeGreaterThan(0);
  });

  it('Consumo total esconde estoque e falta e mantém a necessidade do pedido', async () => {
    const user = userEvent.setup();
    renderView();
    expect(screen.getByRole('columnheader', { name: 'Falta' })).toBeInTheDocument();

    await user.click(screen.getAllByRole('button', { name: 'Consumo total' })[0]);
    expect(screen.queryByRole('columnheader', { name: 'Falta' })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Em estoque' })).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Necessidade' })).toBeInTheDocument();
    expect(screen.getAllByText(/Estoque ignorado/i).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Ver itens em falta' })).not.toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Solados por numeração' })).queryByText('Estoque útil')).not.toBeInTheDocument();
    expect(screen.getByText('OURO LIGHT')).toBeInTheDocument();
  });

  it('PV-00224: tira Fazer mostra metros de tira, pares e numeração; bloqueada mostra napa “—” com motivo (D8/D9/D10)', () => {
    const grade = { 34: 1, 35: 1, 36: 2, 37: 3, 38: 2, 39: 2, 40: 1 };
    const ok = parseCanonicalStrapDemandPreview({
      scope_key: 'item-dalia', sale_order_id: 'pv-224', sale_order_item_id: 'item-dalia', line_ordinal: 1,
      technical_strap_line_id: 'linha-tira-1', strap_variant_id: 'v-chata', source_mode: 'internal',
      gross_required_m: 6, recipe_id: 'r-chata', base_product_id: 'napa-soft', finished_product_id: 'f-chata',
      blocking_reasons: [],
      resolved: { color_id: 'c-dalia', strap_color_name: 'DÁLIA', measure_name: '8 mm',
        strap_product_name: 'TIRA CHATA 8 mm · NAPA SOFT · DÁLIA', base_group_name: 'NAPA SOFT',
        confirmed_yield_m_per_m: 70, base_required_m: 6 / 70 },
    });
    const blocked = parseCanonicalStrapDemandPreview({
      scope_key: 'item-dalia', sale_order_id: 'pv-224', sale_order_item_id: 'item-dalia', line_ordinal: 2,
      technical_strap_line_id: 'linha-overlock', strap_variant_id: 'v-overlock', source_mode: 'internal',
      gross_required_m: 6.88, recipe_id: null, base_product_id: 'glow', finished_product_id: 'f-overlock',
      blocking_reasons: [{ code: 'overlay_recipe_missing', message: 'Não há receita aprovada para este tipo×napa.' }],
      resolved: { color_id: 'c-cobre', strap_color_name: 'COBRE', measure_name: 'Overlock Redonda 6 mm',
        strap_product_name: 'TIRA OVERLOCK 5 mm · GLOW METALIC · COBRE', base_group_name: 'GLOW METALIC',
        confirmed_yield_m_per_m: 70, base_required_m: null },
    });
    const strapRows = replaceWithCanonicalStrapRows([], { allProducts: [], productGroups: [] } as unknown as Parameters<typeof replaceWithCanonicalStrapRows>[1], [ok, blocked], {
      scopeByKey: new Map([['item-dalia', { saleOrderId: 'pv-224', referenceId: 'ref-g01', pairs: 12, grade }]]),
      lineSpecs: new Map([['linha-tira-1', { label: 'TIRA 1', consumptionPerSize: {}, consumption: 50 }]]),
      allocateFinishedStock: true,
    }) as ConsumptionRow[];
    renderView({ rows: strapRows, artisanalStrapRows: canonicalStrapCutRows([ok, blocked]) });

    const materials = screen.getByRole('table', { name: 'Materiais gerais' });
    expect(within(materials).getByText('TIRA CHATA 8 mm · NAPA SOFT · DÁLIA')).toBeInTheDocument();
    expect(within(materials).getByText('Prestador · TIRA 1')).toBeInTheDocument();
    expect(within(materials).getByText('6,00')).toBeInTheDocument();
    expect(within(materials).getAllByText(/12 pares/)).toHaveLength(2);
    expect(within(materials).getByLabelText('Metros de tira por numeração'))
      .toHaveTextContent('34: 0,50 m · 35: 0,50 m · 36: 1,00 m · 37: 1,50 m');
    // O metro de napa saiu da tabela (fica no Setor de Tiras); o aviso de
    // cadastro bloqueado continua, porque não é quantidade.
    expect(within(materials).queryByText(/≈ 0,0857 m NAPA SOFT/)).not.toBeInTheDocument();

    expect(within(materials).getByText('TIRA OVERLOCK 5 mm · GLOW METALIC · COBRE')).toBeInTheDocument();
    expect(within(materials).getByText('6,88')).toBeInTheDocument();
    expect(within(materials).getByText(/napa GLOW METALIC: — · Não há receita aprovada/)).toBeInTheDocument();
    // Nada de tira vira falta: nem a convertida, nem a bloqueada (D9).
    expect(screen.queryByText(/faltam 6,88/)).not.toBeInTheDocument();
    expect(screen.getByText('Setor de Tiras')).toBeInTheDocument();
    expect(screen.getByText('Não há receita aprovada para este tipo×napa.')).toBeInTheDocument();
  });
});
