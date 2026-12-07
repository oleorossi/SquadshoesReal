/**
 * Prévia DEV do Controle de Tiras — fixtures, sem login e sem Supabase.
 * Só existe em import.meta.env.DEV (DESIGN_PREVIEW_ROUTES em App.tsx).
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { House, ListChecks, Factory, ShoppingCart, ChartBar } from '@phosphor-icons/react';
import { ArtisanalStrapNeedsBoard } from '@/components/artisanal-straps/ArtisanalStrapNeedsBoard';
import {
  StrapDeskKpis,
  StrapDeskNav,
  StrapFocusLine,
  StrapPhoneOperate,
} from '@/components/artisanal-straps/StrapOperateChrome';
import { EditorialPageHeader } from '@/components/layout/EditorialPageHeader';
import { Button } from '@/components/ui/button';
import type { ArtisanalStrapNeedLine, ArtisanalStrapNeedsBoard as NeedsData, ArtisanalStrapNeedTotal } from '@/lib/artisanalStrapNeeds';
import { summarizeStrapOperate } from '@/lib/strapOperateView';

const PHONE_NAV = [
  { icon: ChartBar, label: 'Gestão' },
  { icon: ListChecks, label: 'Talões' },
  { icon: House, label: 'Painel' },
  { icon: ShoppingCart, label: 'Vendas' },
  { icon: Factory, label: 'Produção' },
];

function line(overrides: Partial<ArtisanalStrapNeedLine>): ArtisanalStrapNeedLine {
  return {
    key: 'k',
    saleOrderId: 'so-1',
    saleOrderItemId: 'item-1',
    orderNumber: 'PV-00240',
    clientName: 'AGITO NITEROI',
    deliveryDeadline: '2026-12-18',
    orderStatus: 'Aprovado',
    referenceName: 'SR01',
    referenceCode: 'SR01',
    itemColor: 'CHAMPAGNE',
    pairs: 36,
    fichas: 3,
    technicalStrapLineId: null,
    strapVariantId: null,
    finishedProductId: null,
    demandId: null,
    demandStatus: 'pending',
    strapName: 'TIRA CHATA 20MM',
    strapCode: 'TC20',
    measureName: '20 mm',
    neededM: 42.5,
    stockOrProducedM: 0,
    sentM: 0,
    onTheStreetM: 0,
    returnedM: 0,
    missingM: 42.5,
    coverageStatus: 'falta',
    contractors: [],
    serviceOrders: [],
    productStockM: 0,
    strapTypeId: 'chata',
    strapTypeName: 'TIRA CHATA',
    strapTypeDerived: false,
    baseColor: 'CHAMPAGNE',
    baseMaterialName: 'GLOW METALIC',
    baseProductId: null,
    baseUnit: 'm',
    yieldPerM: 4,
    baseNeededM: 10.63,
    baseConsumptionSource: 'yield',
    ...overrides,
  };
}

const LINES: ArtisanalStrapNeedLine[] = [
  line({ key: 'a', saleOrderId: 'so-1', saleOrderItemId: 'i1', orderNumber: 'PV-00240', clientName: 'AGITO NITEROI', missingM: 42.5, neededM: 42.5, baseNeededM: 10.63 }),
  line({ key: 'b', saleOrderId: 'so-2', saleOrderItemId: 'i2', orderNumber: 'PV-00241', clientName: 'PONTO MIX', missingM: 30, neededM: 30, baseNeededM: 7.5, pairs: 24 }),
  line({
    key: 'f',
    saleOrderId: 'so-6',
    saleOrderItemId: 'i6',
    orderNumber: 'PV-00242',
    clientName: 'LOJA SUL',
    strapName: 'TIRA CHATA 8MM',
    strapCode: 'TC8',
    measureName: '8 mm',
    neededM: 11,
    missingM: 11,
    baseNeededM: 2.75,
    pairs: 12,
  }),
  line({
    key: 'c',
    saleOrderId: 'so-3',
    saleOrderItemId: 'i3',
    orderNumber: 'PV-00218',
    clientName: 'CALCADOS RUBIA',
    strapName: 'TIRA CHATA 20MM PRETO',
    strapCode: 'TC20P',
    itemColor: 'PRETO',
    baseColor: 'PRETO',
    missingM: 12,
    neededM: 20,
    sentM: 8,
    onTheStreetM: 8,
    baseNeededM: 5,
    contractors: ['Ateliê Luz'],
    serviceOrders: [{ osNumber: 'OS-441', osId: 'os-441', contractorName: 'Ateliê Luz', sentM: 8, returnedM: 0, onTheStreetM: 8 }],
  }),
  line({
    key: 'd',
    saleOrderId: 'so-4',
    saleOrderItemId: 'i4',
    orderNumber: 'PV-00220',
    clientName: 'DISTRIBUIDORA SUL',
    strapName: 'TIRA STRASS 6MM',
    strapCode: 'TS6',
    strapTypeId: 'strass',
    strapTypeName: 'TIRA STRASS',
    measureName: '6 mm',
    itemColor: 'CRISTAL',
    baseColor: 'CRISTAL',
    baseMaterialName: 'NAPA SOFT',
    missingM: 9.2,
    neededM: 9.2,
    baseNeededM: null,
    yieldPerM: null,
    baseConsumptionSource: 'missing',
    referenceName: 'NL02',
    referenceCode: 'NL02',
  }),
  line({
    key: 'e',
    saleOrderId: 'so-5',
    saleOrderItemId: 'i5',
    orderNumber: 'PV-00190',
    clientName: 'LOJA CENTRO',
    missingM: 0,
    neededM: 16,
    stockOrProducedM: 16,
    coverageStatus: 'completo',
    baseNeededM: 4,
  }),
];

function total(partial: ArtisanalStrapNeedTotal): ArtisanalStrapNeedTotal {
  return partial;
}

const FIXTURE: NeedsData = {
  lines: LINES,
  totals: [
    total({
      key: 'TIRA CHATA 20MM|20 mm|TC20',
      strapName: 'TIRA CHATA 20MM',
      strapCode: 'TC20',
      measureName: '20 mm',
      orderCount: 3,
      pairs: 96,
      neededM: 76.5,
      stockOrProducedM: 16,
      sentM: 0,
      onTheStreetM: 0,
      returnedM: 0,
      missingM: 60.5,
      productStockM: 0,
      coverageStatus: 'falta',
    }),
    total({
      key: 'TIRA CHATA 8MM|8 mm|TC8',
      strapName: 'TIRA CHATA 8MM',
      strapCode: 'TC8',
      measureName: '8 mm',
      orderCount: 1,
      pairs: 12,
      neededM: 11,
      stockOrProducedM: 0,
      sentM: 0,
      onTheStreetM: 0,
      returnedM: 0,
      missingM: 11,
      productStockM: 0,
      coverageStatus: 'falta',
    }),
    total({
      key: 'TIRA CHATA 20MM PRETO|20 mm|TC20P',
      strapName: 'TIRA CHATA 20MM PRETO',
      strapCode: 'TC20P',
      measureName: '20 mm',
      orderCount: 1,
      pairs: 36,
      neededM: 20,
      stockOrProducedM: 0,
      sentM: 8,
      onTheStreetM: 8,
      returnedM: 0,
      missingM: 12,
      productStockM: 0,
      coverageStatus: 'falta',
    }),
    total({
      key: 'TIRA STRASS 6MM|6 mm|TS6',
      strapName: 'TIRA STRASS 6MM',
      strapCode: 'TS6',
      measureName: '6 mm',
      orderCount: 1,
      pairs: 36,
      neededM: 9.2,
      stockOrProducedM: 0,
      sentM: 0,
      onTheStreetM: 0,
      returnedM: 0,
      missingM: 9.2,
      productStockM: 0,
      coverageStatus: 'falta',
    }),
  ],
  baseTotals: [],
};

const FOCUS = 'TIRA CHATA · 20 mm · GLOW METALIC · CHAMPAGNE';

export default function TirasLayoutPreview() {
  const [tab, setTab] = useState('necessidade');
  const operate = summarizeStrapOperate(FIXTURE.lines);
  const deskKpis: Array<[string, number | string]> = [
    ['Demandas abertas', 24],
    ['Variantes ativas', 48],
  ];

  return (
    <div className="flex min-h-screen bg-background text-foreground" data-tiras-preview="ficticio">
      <aside className="sticky top-0 hidden h-screen w-[272px] shrink-0 box-border p-3 md:flex">
        <div className="sidebar-panel flex h-full w-full flex-col bg-sidebar text-sidebar-foreground shadow-[0_8px_30px_-14px_rgba(0,0,0,0.45)]">
          <div className="border-b border-sidebar-border/60 px-4 pb-3 pt-4">
            <p className="ed-display text-[22px] uppercase leading-none tracking-tight">Squad·Shoes</p>
            <p className="mt-2 text-[10px] font-medium uppercase tracking-[0.14em] text-sidebar-muted">Gestão Industrial</p>
          </div>
          <nav className="space-y-0.5 p-2 text-[13px]">
            {['Painel', 'Engenharia', 'Central de Tiras', 'Estoque'].map((label) => (
              <div
                key={label}
                className={
                  label === 'Central de Tiras'
                    ? 'border-l-[3px] border-primary py-2.5 pl-[13px] pr-3 font-medium text-sidebar-foreground'
                    : 'border-l-[3px] border-transparent py-2.5 pl-[13px] pr-3 text-sidebar-muted'
                }
              >
                {label}
              </div>
            ))}
          </nav>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-12 items-center gap-2 border-b border-border/50 bg-background px-3 md:hidden">
          <div className="min-w-0 flex-1">
            <p className="ed-display truncate text-lg uppercase leading-none tracking-tight">Central de Tiras</p>
            <p className="font-mono text-[9px] uppercase tracking-[0.12em] text-muted-foreground">Prévia · dados fictícios</p>
          </div>
        </header>
        <div className="hidden h-9 items-center border-b border-border/50 bg-background px-4 text-xs text-muted-foreground md:flex lg:px-6">
          Engenharia · Central de Tiras · prévia com dados fictícios
        </div>

        <main className="w-full flex-1 overflow-auto px-4 py-4 pb-24 md:px-4 md:pb-4 lg:px-6 xl:px-8">
          <div className="space-y-5">
            <EditorialPageHeader
              sectionLabel="CENTRAL DE TIRAS"
              title="Tiras"
              description="Da necessidade do pedido à tira pronta: rendimento, estoque, produção e terceirização no mesmo fluxo."
              meta={(
                <span className="hidden md:inline">
                  <strong>48</strong> variantes ativas · <strong>12</strong> conversões canônicas
                </span>
              )}
              actions={(
                <>
                  <Button type="button" variant="outline" size="sm" className="hidden md:inline-flex">Atualizar</Button>
                  <Button type="button" size="sm" className="hidden md:inline-flex">Configurar tira</Button>
                </>
              )}
              kpis={<StrapDeskKpis items={deskKpis} />}
            />

            <StrapPhoneOperate
              missingM={operate.missingM}
              orderCount={operate.orderCount}
              loading={false}
              kind={operate.kind}
              focusLine={FOCUS}
              reviewCount={0}
              pendingRecipes={0}
              onProduce={() => setTab('producao')}
              onReview={() => setTab('variantes')}
              onRecipes={() => setTab('receitas')}
              canConfigure
              onConfigure={() => setTab('cadastro')}
              onCadastro={() => setTab('cadastro')}
              onSimulacao={() => setTab('receitas')}
              onCorrecao={() => setTab('correcao')}
              onRefresh={() => undefined}
              segment={tab}
              onSegment={setTab}
            />
            <div className="hidden items-center justify-between gap-3 md:flex">
              <StrapFocusLine text={FOCUS} />
              <Button asChild variant="outline" size="sm" className="shrink-0">
                <Link to="/terceirizados?tab=tiras">Reserva de napa e OC</Link>
              </Button>
            </div>
            <StrapDeskNav
              value={tab}
              items={[
                { value: 'necessidade', label: 'Necessidade', badge: operate.orderCount },
                { value: 'producao', label: 'Produzir' },
                { value: 'variantes', label: 'Estoque' },
                { value: 'demandas', label: 'Reposição', badge: 24 },
                { value: 'cadastro', label: 'Cadastro' },
                { value: 'receitas', label: 'Histórico e simulação' },
                { value: 'desempenho', label: 'Desempenho' },
                { value: 'historico-estoque', label: 'Histórico de estoque' },
                { value: 'diagnostico', label: 'Diagnóstico' },
                { value: 'correcao', label: 'Correção' },
              ]}
              onChange={setTab}
            />

            {tab === 'necessidade' ? (
              <ArtisanalStrapNeedsBoard embedded fixture={FIXTURE} initialQuickFilter={{ color: 'CHAMPAGNE' }} />
            ) : (
              <p className="rounded-lg border border-border bg-card px-4 py-6 text-sm text-muted-foreground">
                A prévia mostra a necessidade, que é a tela de operar. No app, esta aba abre a função correspondente com os dados reais.
              </p>
            )}
          </div>
        </main>

        <nav className="fixed bottom-0 left-0 right-0 z-40 flex h-16 items-stretch justify-around border-t border-border bg-background px-1 md:hidden">
          {PHONE_NAV.map((item) => (
            <span key={item.label} className="flex min-h-11 flex-1 flex-col items-center justify-center gap-1 text-muted-foreground">
              <item.icon className="h-5 w-5" />
              <span className="text-xs font-medium leading-none">{item.label}</span>
            </span>
          ))}
        </nav>
      </div>
    </div>
  );
}
