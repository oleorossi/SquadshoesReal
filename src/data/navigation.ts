import { Package, ShoppingCart, Gear as Settings, Truck, Factory, Kanban, SquaresFour as LayoutDashboard, Wallet, FileText, Users, UsersThree, Briefcase, Ruler, Compass, ShieldCheck, Lightning as Zap, ShoppingBag, Basket, ChartBar as BarChart3, Receipt, Footprints, Sparkle as Sparkles, ClipboardText as ClipboardCheck, CurrencyDollar as DollarSign, Calendar, Cube as Box, ListChecks, Stack as Boxes, HandHeart as HeartHandshake, FileXls as FileSpreadsheet, Scales as Scale, Warning as AlertTriangle, Path as RouteIcon, Pulse as Activity, Printer, Tag, Barcode, ChatText as MessageSquare, TrendUp as TrendingUp, Calculator, Lock, Monitor, Cpu, Buildings, Gavel, Gauge, FolderOpen, Scissors, Clock, Storefront, CheckCircle, Notebook, FileArrowUp, MagnifyingGlass } from '@phosphor-icons/react';

/**
 * Superfícies de descoberta.
 *
 * - `hub` — landing do setor (entrada da sidebar)
 * - `hub-child` — tela de trabalho dentro do hub
 * - `command` — achável no Cmd+K
 * - `quick-action` — FAB / ação rápida
 * - `hub-shortcut` — atalho dentro do hub (ferramentas)
 */
export type NavigationSurface = 'hub' | 'hub-child' | 'command' | 'quick-action' | 'hub-shortcut' | 'hidden';

/**
 * Recurso navegável canônico.
 *
 * O loader mora aqui porque path não revela com segurança qual chunk Vite deve
 * pré-carregar; manter os dois juntos impede que hover e navegação divirjam.
 */
export interface NavigationResource {
  path: string;
  label: string;
  group: string;
  icon: typeof Box;
  surfaces: NavigationSurface[];
  preload?: () => Promise<unknown>;
}

export interface NavigationGroup {
  label: string;
  icon: typeof Box;
  items: NavigationResource[];
}

export interface NavigationHub {
  path: string;
  label: string;
  icon: typeof Box;
  /** Labels de `group` no catálogo — usados pra puxar ferramentas secundárias. */
  groups: string[];
  children: NavigationResource[];
}

// ════════════════════════════════════════════════════════════════════════
// CATÁLOGO DE NAVEGAÇÃO
//
// Um recurso é descrito uma única vez. HUBS escolhe filhos; secondaryRoutes
// deriva do que NÃO é hub/hub-child.
// ════════════════════════════════════════════════════════════════════════
export const navigationCatalog: NavigationResource[] = [
  // Início
  { path: '/a-fazer', label: 'A fazer', group: 'Início', icon: ListChecks, surfaces: ['command'], preload: () => import('@/pages/AFazer') },
  { path: '/dashboard', label: 'Painel', group: 'Início', icon: LayoutDashboard, surfaces: ['command'], preload: () => import('@/pages/Dashboard') },

  // Comercial — hub landing = /comercial (ComercialDashboard)
  { path: '/comercial', label: 'Comercial', group: 'Comercial', icon: Storefront, surfaces: ['hub', 'command'], preload: () => import('@/pages/ComercialDashboard') },
  { path: '/sales', label: 'Pedidos', group: 'Comercial', icon: Notebook, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/SaleOrders') },
  { path: '/pronta-entrega', label: 'Pronta-Entrega', group: 'Comercial', icon: Box, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/ProntaEntrega') },
  { path: '/catalogo', label: 'Catálogo', group: 'Comercial', icon: Sparkles, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/Catalogo') },
  { path: '/clients', label: 'Clientes', group: 'Comercial', icon: Users, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/Clients') },
  { path: '/crm', label: 'CRM', group: 'Comercial', icon: HeartHandshake, surfaces: ['hidden'] /* CRM: 0 interações e 0 respostas de NPS registradas */, preload: () => import('@/pages/CRM') },
  { path: '/tarefas', label: 'Tarefas', group: 'Comercial', icon: ListChecks, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/Tarefas') },
  { path: '/price-lists', label: 'Tabelas de Preço', group: 'Comercial', icon: DollarSign, surfaces: ['hidden'], preload: () => import('@/pages/PriceLists') },
  { path: '/notas', label: 'Anotações', group: 'Comercial', icon: FileText, surfaces: ['hidden'] /* Anotações: 2 registros, último em 31/05 */, preload: () => import('@/pages/Notes') },
  { path: '/sac', label: 'SAC', group: 'Comercial', icon: MessageSquare, surfaces: ['hidden'], preload: () => import('@/pages/SAC') },
  { path: '/forecast', label: 'Forecast', group: 'Comercial', icon: TrendingUp, surfaces: ['command', 'hub-shortcut'], preload: () => import('@/pages/Forecast') },

  // Engenharia (absorve Tiras)
  { path: '/engenharia', label: 'Engenharia', group: 'Engenharia', icon: Compass, surfaces: ['hub', 'command'], preload: () => import('@/pages/EngenhariaHub') },
  { path: '/fichas-tecnicas', label: 'Fichas', group: 'Engenharia', icon: Ruler, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/TechnicalSheets') },
  { path: '/engenharia/corte-de-tiras', label: 'Corte de Tiras', group: 'Engenharia', icon: Scissors, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/CorteDeTirasConfig') },
  { path: '/engenharia/fichas-rascunho', label: 'Rascunhos', group: 'Engenharia', icon: FileText, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/FichasEmRascunhoPage') },
  { path: '/engenharia/materiais-base', label: 'Materiais base', group: 'Engenharia', icon: DollarSign, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/MateriaisBasePage') },
  { path: '/atelie', label: 'Ateliê', group: 'Produção', icon: Scissors, surfaces: ['command'], preload: () => import('@/pages/Atelie') },
  { path: '/escalonamento', label: 'Escalonamento', group: 'Engenharia', icon: Calculator, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/EscalonamentoCadPage') },
  { path: '/tiras-artesanais', label: 'Tiras', group: 'Engenharia', icon: Scissors, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/ArtisanalStraps') },
  { path: '/solados', label: 'Solados', group: 'Engenharia', icon: Footprints, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/SolesHub') },
  { path: '/silks', label: 'Silks', group: 'Engenharia', icon: Sparkles, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/Silks') },
  { path: '/fichas-tecnicas/padroes', label: 'Padrões por Cor', group: 'Engenharia', icon: Sparkles, surfaces: ['command'], preload: () => import('@/pages/ColorStandards') },

  // Produção
  { path: '/producao', label: 'Produção', group: 'Produção', icon: BarChart3, surfaces: ['hub', 'command'], preload: () => import('@/pages/ProducaoHub') },
  // Motor de produção: menu único (prazos, plano, sequência, compras, Ateliê,
  // capacidade, equipe e chaves). As abas entram na busca como ações rápidas
  // (GlobalSearch) com a permissão de /motor — sem destino concedível extra.
  { path: '/motor', label: 'Motor de produção', group: 'Produção', icon: Cpu, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/MotorProducao') },
  // /producao/sequencia, /producao/planejamento e /producao/setores saíram do
  // catálogo: são só redirect pra /motor?tab=… (não podem aparecer no menu).
  { path: '/producao/corte-lookahead', label: 'Corte', group: 'Produção', icon: Scissors, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/ProducaoCorteLookahead') },
  // Mantém o path concedível histórico para não invalidar permissões por item;
  // a rota redireciona imediatamente para a Central em Modo Gestão.
  // Central de Produção (Kanban) virou a aba "Quadro" da Gestão. Mesmo motivo do Apontamento: o path
  // continua concedível (portão do banco e permissões gravadas) mas sai da sidebar, do hub e do Cmd+K.
  { path: '/producao/kanban', label: 'Gestão › Quadro', group: 'Produção', icon: Kanban, surfaces: ['hidden'], preload: () => import('@/pages/ProducaoKanbanGestao') },
  { path: '/producao/estouro', label: 'Estouro', group: 'Produção', icon: AlertTriangle, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/ProducaoEstouro') },
  { path: '/producao/taloes', label: 'Talões', group: 'Produção', icon: ListChecks, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/Taloes') },
  { path: '/producao/gestao', label: 'Gestão', group: 'Produção', icon: BarChart3, surfaces: ['hub-child', 'command'] /* inclui Quadro (ex-Central) e Apontar por setor */, preload: () => import('@/pages/GestaoTaloes') },
  // Apontamento (ex-Chão de Fábrica) virou a aba "Apontar por setor" da Gestão. O path continua
  // concedível: o portão do banco (can_execute_production_pointing) e as permissões já gravadas
  // usam '/producao/apontamento'. Fora da sidebar, do hub e do Cmd+K (a Gestão tem os sinônimos).
  { path: '/producao/apontamento', label: 'Gestão › Apontar por setor', group: 'Produção', icon: ListChecks, surfaces: ['hidden'], preload: () => import('@/pages/GestaoTaloes') },
  { path: '/producao/calculadora-grade', label: 'Grade', group: 'Produção', icon: Calculator, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/CalculadoraGrade') },
  { path: '/producao/analises', label: 'Análises', group: 'Produção', icon: BarChart3, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/ProducaoAnalises') },
  { path: '/producao/produtividade', label: 'Produtividade por Modelo', group: 'Produção', icon: Gauge, surfaces: ['command', 'hub-shortcut'], preload: () => import('@/pages/ProdutividadeModelos') },
  // Ordens não ocupa a sidebar por decisão do dono, mas é aberta pela FAB e
  // por cards; o mesmo recurso governa ação rápida, busca e permissão granular.
  { path: '/orders', label: 'Ordens de Produção', group: 'Produção', icon: ClipboardCheck, surfaces: ['command', 'quick-action'], preload: () => import('@/pages/Orders') },

  // Materiais (ex-Estoque)
  { path: '/materiais', label: 'Materiais', group: 'Materiais', icon: Box, surfaces: ['hub', 'command'], preload: () => import('@/pages/MateriaisHub') },
  { path: '/estoque', label: 'Estoque', group: 'Materiais', icon: Package, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/Index') },
  // Menu único de Estoque (05/12/2026): as telas antigas viraram abas/vistas de
  // /estoque. Cmd+K e permissões apontam direto pro destino final (não pro redirect).
  { path: '/estoque?tab=entrada', label: 'Entrada no estoque', group: 'Materiais', icon: FileArrowUp, surfaces: ['command'], preload: () => import('@/pages/Index') },
  { path: '/estoque?tab=contagem', label: 'Contagem de estoque', group: 'Materiais', icon: Boxes, surfaces: ['command'], preload: () => import('@/pages/Index') },
  { path: '/estoque?tab=ajuste', label: 'Ajuste e saída de estoque', group: 'Materiais', icon: Scale, surfaces: ['command'], preload: () => import('@/pages/Index') },
  { path: '/estoque?tab=ajuste&vista=planilha', label: 'Planilha de contagem', group: 'Materiais', icon: Scale, surfaces: ['command'], preload: () => import('@/pages/StockAdjustmentPage') },
  { path: '/estoque?tab=saldo&vista=reservas', label: 'Reservas e em produção', group: 'Materiais', icon: Package, surfaces: ['command'], preload: () => import('@/components/inventory/ReservasEstoquePanel') },
  { path: '/estoque?tab=saldo&vista=zerados', label: 'Materiais zerados', group: 'Materiais', icon: AlertTriangle, surfaces: ['command'], preload: () => import('@/components/inventory/ZeradosPanel') },
  { path: '/estoque?tab=saldo&vista=organizar', label: 'Grupos de material', group: 'Materiais', icon: FolderOpen, surfaces: ['command'], preload: () => import('@/components/groups/GroupOrganizationPanel') },
  { path: '/estoque?tab=ajuste&vista=qualidade', label: 'Quarentena e bloqueio', group: 'Materiais', icon: ShieldCheck, surfaces: ['command'], preload: () => import('@/pages/EstoqueQualidade') },
  { path: '/estoque?tab=historico', label: 'Histórico do estoque', group: 'Materiais', icon: Clock, surfaces: ['command'], preload: () => import('@/pages/StockHistory') },
  { path: '/estoque?tab=analises', label: 'Valor do estoque', group: 'Materiais', icon: TrendingUp, surfaces: ['command'], preload: () => import('@/components/inventory/tabs/ReportTab') },
  { path: '/estoque?tab=analises&vista=abc', label: 'Curva ABC', group: 'Materiais', icon: BarChart3, surfaces: ['command'], preload: () => import('@/pages/InventarioABC') },
  { path: '/estoque?tab=analises&vista=unidades', label: 'Auditoria de unidades', group: 'Materiais', icon: Scale, surfaces: ['command'], preload: () => import('@/components/inventory/tabs/UnitConversionAuditTab') },
  { path: '/estoque?tab=analises&vista=onde-e-usado', label: 'Onde é usado', group: 'Materiais', icon: MagnifyingGlass, surfaces: ['command'], preload: () => import('@/pages/OndeEUsado') },

  // Compras
  { path: '/compras', label: 'Compras', group: 'Compras', icon: Basket, surfaces: ['hub', 'command'], preload: () => import('@/pages/ComprasHub') },
  { path: '/purchase-planning', label: 'Planejamento de compras', group: 'Compras', icon: Calendar, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/PurchasePlanning') },
  { path: '/quotations', label: 'Cotações (RFQ)', group: 'Compras', icon: FileSpreadsheet, surfaces: ['hidden'], preload: () => import('@/pages/Quotations') },
  // Menu único de OC (auditoria 05/12/2026). As antigas /purchase-orders,
  // /purchase-orders/itens e /compras/pendencias-material redirecionam para as abas.
  { path: '/purchase-orders/per-pv', label: 'Ordens de compra', group: 'Compras', icon: ShoppingBag, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/OrdensCompra') },
  { path: '/purchase-orders/per-pv?aba=por-tipo', label: 'Compra por tipo', group: 'Compras', icon: Boxes, surfaces: ['command'], preload: () => import('@/components/purchasing/CompraPorTipoPanel') },
  { path: '/purchase-orders/per-pv?aba=itens', label: 'Itens de compra', group: 'Compras', icon: ListChecks, surfaces: ['command'], preload: () => import('@/pages/PurchaseItems') },
  { path: '/purchase-orders/per-pv?aba=todas', label: 'Todas as OCs', group: 'Compras', icon: ShoppingCart, surfaces: ['command'], preload: () => import('@/pages/PurchaseOrders') },
  { path: '/purchase-orders/per-pv?aba=faltas', label: 'Faltas de material', group: 'Compras', icon: AlertTriangle, surfaces: ['command'], preload: () => import('@/pages/RelatorioPendenciaMaterial') },
  { path: '/purchase-orders/per-pv?aba=envio', label: 'Fila de envio de OC', group: 'Compras', icon: ShoppingBag, surfaces: ['command'], preload: () => import('@/components/financial/PurchaseDispatchQueuePanel') },
  { path: '/compras/entrada-nf', label: 'Entrada por NF', group: 'Compras', icon: FileArrowUp, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/EntradaNfPage') },
  { path: '/compras/inspecao', label: 'Inspeção', group: 'Compras', icon: ClipboardCheck, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/InspecaoRecebimento') },
  { path: '/suppliers', label: 'Fornecedores', group: 'Compras', icon: Briefcase, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/Suppliers') },
  { path: '/custos-insumos', label: 'Custos', group: 'Compras', icon: DollarSign, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/InputCostsPage') },
  { path: '/compras/alcadas', label: 'Alçadas', group: 'Compras', icon: Gavel, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/AlcadasCompras') },

  // Expedição (absorve Logística + Etiquetagem)
  { path: '/expedicao', label: 'Expedição', group: 'Expedição', icon: Truck, surfaces: ['hub', 'command'], preload: () => import('@/pages/ExpedicaoHub') },
  { path: '/embalagens', label: 'Embalagens', group: 'Expedição', icon: Box, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/PackagingManagement') },
  { path: '/transporte', label: 'Transporte', group: 'Expedição', icon: Truck, surfaces: ['hidden'] /* Transporte: 0 tarifas cadastradas */, preload: () => import('@/pages/Transport') },
  { path: '/picking', label: 'Separação de material', group: 'Expedição', icon: ClipboardCheck, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/PickingListPage') },
  { path: '/expedicao/ficha-conferencia', label: 'Ficha de conferência', group: 'Expedição', icon: Printer, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/FichaConferenciaPage') },
  { path: '/conferencia-saida', label: 'Conferência', group: 'Expedição', icon: ClipboardCheck, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/OrderPickingPage') },
  { path: '/manifests', label: 'Romaneios', group: 'Expedição', icon: FileText, surfaces: ['hidden'] /* Romaneios: 0 registros nas duas tabelas */, preload: () => import('@/pages/Manifests') },
  { path: '/entregas', label: 'Entregas', group: 'Expedição', icon: RouteIcon, surfaces: ['hidden'] /* Entregas: 0 rotas e 0 rastreamentos */, preload: () => import('@/pages/OwnDeliveriesPage') },
  { path: '/transporters', label: 'Transportadoras', group: 'Expedição', icon: Truck, surfaces: ['hidden'] /* Transportadoras: 0 registros */, preload: () => import('@/pages/Transporters') },
  { path: '/picking-sessions', label: 'Separação · Bipagem (EAN)', group: 'Expedição', icon: ClipboardCheck, surfaces: ['command', 'hub-shortcut'], preload: () => import('@/pages/Picking') },
  { path: '/delivery-tracking', label: 'Rastreamento', group: 'Expedição', icon: Activity, surfaces: ['hidden'], preload: () => import('@/pages/DeliveryTracking') },
  { path: '/label-system', label: 'Etiquetas', group: 'Expedição', icon: Tag, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/LabelSystem') },
  { path: '/etiquetagem-cliente', label: 'Etiquetas do cliente', group: 'Expedição', icon: Barcode, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/ClientLabeling') },

  // Financeiro
  { path: '/financeiro', label: 'Financeiro', group: 'Financeiro', icon: Wallet, surfaces: ['hub', 'command'], preload: () => import('@/pages/Finance') },
  { path: '/bank-reconciliation', label: 'Conciliação', group: 'Financeiro', icon: Scale, surfaces: ['hidden'], preload: () => import('@/pages/BankReconciliation') },
  { path: '/cnab', label: 'CNAB', group: 'Financeiro', icon: FileSpreadsheet, surfaces: ['hidden'], preload: () => import('@/pages/CNAB') },
  { path: '/pricing-calculator', label: 'Markup', group: 'Financeiro', icon: Calculator, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/PricingCalculator') },
  { path: '/patrimonio', label: 'Patrimônio', group: 'Financeiro', icon: Buildings, surfaces: ['hidden'], preload: () => import('@/pages/Patrimonio') },

  // Fiscal (hub próprio)
  { path: '/fiscal', label: 'Fiscal', group: 'Fiscal', icon: Receipt, surfaces: ['hub', 'command'], preload: () => import('@/pages/FiscalHub') },
  { path: '/nfe', label: 'NF-e', group: 'Fiscal', icon: Receipt, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/NfePage') },
  { path: '/cte', label: 'CT-e', group: 'Fiscal', icon: Truck, surfaces: ['hidden'], preload: () => import('@/pages/CTe') },
  { path: '/mdfe', label: 'MDF-e', group: 'Fiscal', icon: FileText, surfaces: ['hidden'], preload: () => import('@/pages/MDFe') },
  { path: '/sped', label: 'SPED', group: 'Fiscal', icon: FileText, surfaces: ['hidden'], preload: () => import('@/pages/SPED') },
  { path: '/apuracao-impostos', label: 'Impostos', group: 'Fiscal', icon: Calculator, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/ApuracaoImpostos') },
  { path: '/perfis-tributarios', label: 'Perfis Tributários', group: 'Fiscal', icon: Receipt, surfaces: ['hidden'], preload: () => import('@/pages/PerfisTributarios') },
  { path: '/sped/bloco-k', label: 'SPED Bloco K', group: 'Fiscal', icon: Factory, surfaces: ['hidden'], preload: () => import('@/pages/BlocoK') },

  // Pessoas
  { path: '/rh', label: 'Pessoas', group: 'RH', icon: UsersThree, surfaces: ['hub', 'command'], preload: () => import('@/pages/RHHub') },
  { path: '/fichas-montadores', label: 'Montadores', group: 'RH', icon: ClipboardCheck, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/FichaMontadoresPage') },
  { path: '/terceirizados', label: 'Ateliê', group: 'Produção', icon: Scissors, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/TerceirizadosHub') },
  { path: '/terceirizados?tab=os-ativas', label: 'OS ativas', group: 'Produção', icon: Kanban, surfaces: ['command'], preload: () => import('@/pages/TerceirizadosHub') },
  // Ajuste de batidas/ausências (workspace único do Ponto). Sem resolver,
  // o dia não desconta nem paga — risco de pagar quem ainda deve horas.
  // Destino final (não o redirect legado /rh/pendencias-ponto).
  { path: '/rh?tab=ponto&subtab=corrigir', label: 'Ponto', group: 'RH', icon: Clock, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/Timesheet') },

  // Sistema (admin)
  { path: '/admin/aprovacao-ordens-compra', label: 'Aprovar compras', group: 'Sistema', icon: CheckCircle, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/PurchaseOrderApprovals') },
  { path: '/settings', label: 'Configurações', group: 'Sistema', icon: Settings, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/Settings') },
  { path: '/automations', label: 'Automações', group: 'Sistema', icon: Zap, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/Automations') },
  { path: '/relatorios', label: 'Relatórios', group: 'Sistema', icon: FileText, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/RelatoriosHub') },
  { path: '/security', label: 'Segurança & Logs', group: 'Sistema', icon: ShieldCheck, surfaces: ['hub-child', 'command'], preload: () => import('@/pages/Security') },
  // Analytics tem filtros, gráficos e exportação próprios. Não o fundimos ao
  // hub A4 em homologação para não publicar aqueles documentos por associação.
  { path: '/reports', label: 'Analytics & Relatórios', group: 'Sistema', icon: BarChart3, surfaces: ['command'], preload: () => import('@/pages/Reports') },
  { path: '/cost-policies', label: 'Políticas de Custo', group: 'Sistema', icon: Settings, surfaces: ['command'], preload: () => import('@/pages/CostPolicies') },
  { path: '/audit-logs', label: 'Auditoria (Logs)', group: 'Sistema', icon: FileText, surfaces: ['command'], preload: () => import('@/pages/AuditLogs') },
  { path: '/lgpd', label: 'LGPD', group: 'Sistema', icon: Lock, surfaces: ['hidden'], preload: () => import('@/pages/LGPD') },
  { path: '/system-monitor', label: 'Monitoramento', group: 'Sistema', icon: Monitor, surfaces: ['command'], preload: () => import('@/pages/SystemMonitor') },
  { path: '/system-diagnostics', label: 'Diagnóstico', group: 'Sistema', icon: Cpu, surfaces: ['command'], preload: () => import('@/pages/SystemDiagnostics') },
];

const resourcesByPath = new Map(navigationCatalog.map((resource) => [resource.path, resource]));

function resource(path: string): NavigationResource {
  const item = resourcesByPath.get(path);
  if (!item) throw new Error(`Recurso de navegação ausente: ${path}`);
  return item;
}

/** Obtém o loader e metadados de um destino sem deduzir arquivo pelo path. */
export function getNavigationResource(path: string): NavigationResource | undefined {
  const exact = resourcesByPath.get(path);
  if (exact) return exact;
  const pathOnly = path.split('?')[0].split('#')[0];
  return pathOnly === path ? undefined : resourcesByPath.get(pathOnly);
}

/** Atalhos fixos no topo da sidebar: A fazer (com badge) e o Painel. */
export const topItems = [resource('/a-fazer'), resource('/dashboard')];

/** Compat: o Painel continua sendo o atalho principal de entrada. */
export const topItem = resource('/dashboard');

/**
 * Atalhos de sistema na faixa fixa da sidebar — filtrados por `canAccessRoute`
 * no chrome. Favoritos do usuário vêm via `useMenuFavorites`.
 */
/** Atalhos fixos saíram: repetiam Pedidos, Planejamento, Corte, Materiais, Expedição e NF-e. */
export const SYSTEM_SHORTCUT_PATHS = [] as const;

export const systemShortcuts: NavigationResource[] = SYSTEM_SHORTCUT_PATHS.map((path) => resource(path));

/**
 * Hubs canônicos da sidebar. Filhos = telas de trabalho; tools secundárias
 * vêm de `getSecondaryRoutesForGroup` pelos `groups`.
 */
const hubsDeclarados: NavigationHub[] = [
  {
    path: '/comercial',
    label: 'Comercial',
    icon: Storefront,
    groups: ['Comercial'],
    children: [
      resource('/sales'),
      resource('/pronta-entrega'),
      resource('/catalogo'),
      resource('/clients'),
      resource('/tarefas'),
    ],
  },
  {
    path: '/producao',
    label: 'Produção',
    icon: Factory,
    groups: ['Produção'],
    children: [
      resource('/motor'),
      resource('/producao/taloes'),
      resource('/producao/gestao'),
      resource('/terceirizados'),
      resource('/producao/corte-lookahead'),
      resource('/producao/calculadora-grade'),
      resource('/producao/analises'),
      resource('/producao/estouro'),
    ],
  },
  {
    path: '/engenharia',
    label: 'Engenharia',
    icon: Compass,
    groups: ['Engenharia'],
    children: [
      resource('/fichas-tecnicas'),
      resource('/engenharia/corte-de-tiras'),
      resource('/engenharia/fichas-rascunho'),
      resource('/engenharia/materiais-base'),
      resource('/escalonamento'),
      resource('/solados'),
      resource('/silks'),
      resource('/tiras-artesanais'),
    ],
  },
  {
    path: '/materiais',
    label: 'Estoque',
    icon: Package,
    groups: ['Materiais'],
    children: [
      // Fase 2 (29/11/2026): Estoque é UMA tela com 5 abas (Saldos, Movimentar,
      // Contagem, Histórico, Relatórios). Grupos, Ajuste, Qualidade e
      // Inventário ABC saíram do menu; seguem na busca (⌘K) e por link.
      resource('/estoque'),
    ],
  },
  {
    path: '/compras',
    label: 'Compras',
    icon: Basket,
    groups: ['Compras'],
    children: [
      resource('/purchase-orders/per-pv'),
      resource('/purchase-planning'),
      resource('/compras/entrada-nf'),
      resource('/compras/inspecao'),
      resource('/suppliers'),
      resource('/custos-insumos'),
      resource('/compras/alcadas'),
    ],
  },
  {
    path: '/expedicao',
    label: 'Expedição',
    icon: Truck,
    groups: ['Expedição'],
    children: [
      resource('/embalagens'),
      resource('/picking'),
      resource('/expedicao/ficha-conferencia'),
      resource('/conferencia-saida'),
      resource('/label-system'),
      resource('/etiquetagem-cliente'),
    ],
  },
  {
    path: '/fiscal',
    label: 'Faturamento',
    icon: Receipt,
    groups: ['Fiscal'],
    children: [
      resource('/nfe'),
      resource('/apuracao-impostos'),
    ],
  },
  {
    path: '/financeiro',
    label: 'Financeiro',
    icon: Wallet,
    groups: ['Financeiro'],
    children: [
      resource('/pricing-calculator'),
    ],
  },
  {
    path: '/rh',
    label: 'Pessoas',
    icon: UsersThree,
    groups: ['RH'],
    children: [
      resource('/rh?tab=ponto&subtab=corrigir'),
      resource('/fichas-montadores'),
    ],
  },
];

export const HUBS: NavigationHub[] = hubsDeclarados;

const hubsByPath = new Map(HUBS.map((hub) => [hub.path, hub]));

export function getNavigationHub(path: string): NavigationHub | undefined {
  const pathname = path.split('?')[0];
  return hubsByPath.get(pathname);
}

/** Itens da seção admin da sidebar; continuam recursos idênticos aos demais. */
export const systemItems: NavigationResource[] = [
  resource('/admin/aprovacao-ordens-compra'),
  resource('/settings'),
  resource('/automations'),
  resource('/relatorios'),
  resource('/security'),
];

const SYSTEM_PATHS = new Set(systemItems.map((item) => item.path));

/**
 * Destinos de Cmd+K / ferramentas dos hubs que não são hub nem hub-child.
 * Derivado do catálogo — sem lista paralela pra divergir.
 */
export const secondaryRoutes: NavigationResource[] = navigationCatalog.filter(
  (item) =>
    !item.surfaces.includes('hub')
    && !item.surfaces.includes('hub-child')
    && !SYSTEM_PATHS.has(item.path)
    && item.path !== '/dashboard'
    && item.path !== '/a-fazer'
    && !item.surfaces.includes('hidden')
    && item.surfaces.some((s) => s === 'command' || s === 'hub-shortcut' || s === 'quick-action'),
);

/** Filtra os atalhos de um hub sem promover a rota para a sidebar. */
export function getSecondaryRoutesForGroup(group: string): NavigationResource[] {
  return secondaryRoutes.filter((route) => route.group === group);
}

/**
 * Compat: grupos “achatados” a partir dos hubs — usados por auditoria,
 * GlobalSearch e testes que ainda esperam `menuGroups`. A sidebar NÃO
 * renderiza estes itens; só os hubs.
 */
export const menuGroups: NavigationGroup[] = HUBS.map((hub) => ({
  label: hub.label,
  icon: hub.icon,
  items: hub.children.filter((item) => item.surfaces.includes('hub-child')),
}));

/** Todos os itens de trabalho (filhos de hub) — base de favoritos. */
export function getAllMenuItems(): NavigationResource[] {
  return [
    ...HUBS.flatMap((hub) => hub.children),
    ...systemItems,
  ];
}

/** Compatibilidade para consumidores que distinguem ação rápida da busca. */
export const actionDestinations: NavigationResource[] = navigationCatalog.filter((item) =>
  item.surfaces.includes('quick-action'),
);

/**
 * Fonte única dos destinos concedíveis. O catálogo já é único por path, então
 * não há mais uma montagem manual que possa divergir das superfícies visuais.
 */
export const grantableDestinations: NavigationResource[] = navigationCatalog.filter((item) =>
  item.surfaces.length > 0,
);

/** Destinos concedíveis agrupados para a matriz de permissões. */
export function getMenuItemsGrouped(): Record<string, NavigationResource[]> {
  const out: Record<string, NavigationResource[]> = {};
  for (const item of grantableDestinations) {
    (out[item.group] ??= []).push(item);
  }
  return out;
}

// ════════════════════════════════════════════════════════════════════════
// APRESENTAÇÃO POR PERFIL
//
// ⚠ Só apresentação: home + ordem dos hubs. Visibilidade continua em
// ROLE_MODULES + user_permissions (useAccessControl).
// ════════════════════════════════════════════════════════════════════════

export interface RoleMenuPresentation {
  /** Tela onde a pessoa cai ao entrar. */
  home: string;
  /** Ordem dos hubs na sidebar — os sem acesso somem pelo filtro. */
  groupOrder: string[];
}

const ORDEM_COMPLETA = [
  'Comercial', 'Produção', 'Engenharia', 'Estoque', 'Compras',
  'Expedição', 'Faturamento', 'Financeiro', 'Pessoas',
];

export const ROLE_MENU_PRESENTATION: Record<string, RoleMenuPresentation> = {
  admin:   { home: '/dashboard', groupOrder: ORDEM_COMPLETA },
  gerente: { home: '/dashboard', groupOrder: ORDEM_COMPLETA },
  consulta:{ home: '/dashboard', groupOrder: ORDEM_COMPLETA },

  // Quem aponta produção começa na sequência oficial; apontamento fica no hub.
  producao:     { home: '/motor', groupOrder: ['Produção', 'Engenharia', 'Estoque', 'Expedição', 'Pessoas'] },
  comercial:    { home: '/comercial',            groupOrder: ['Comercial'] },
  nfe_operator: { home: '/fiscal',               groupOrder: ['Faturamento', 'Comercial'] },
  almoxarifado: { home: '/materiais',            groupOrder: ['Estoque'] },
  rh:           { home: '/rh',                   groupOrder: ['Pessoas', 'Produção'] },
};

/**
 * Tela inicial do perfil. Com múltiplos papéis vence o de MAIOR alcance —
 * nunca a ordem incidental das linhas no banco, que mudaria a experiência da
 * pessoa sem ninguém ter decidido nada.
 */
const PRIORIDADE_DE_PAPEL = ['admin', 'gerente', 'consulta', 'producao', 'comercial', 'nfe_operator', 'almoxarifado', 'rh'];

export function resolveRoleHome(roles: readonly string[]): string {
  const papel = PRIORIDADE_DE_PAPEL.find((r) => roles.includes(r));
  return (papel && ROLE_MENU_PRESENTATION[papel]?.home) || '/dashboard';
}

/** Ordena hubs/grupos conforme o perfil. Fora da lista vai pro fim, estável. */
export function orderGroupsForRoles<T extends { label: string }>(groups: T[], roles: readonly string[]): T[] {
  const papel = PRIORIDADE_DE_PAPEL.find((r) => roles.includes(r));
  const ordem = (papel && ROLE_MENU_PRESENTATION[papel]?.groupOrder) || ORDEM_COMPLETA;
  const rank = (label: string) => {
    const i = ordem.indexOf(label);
    return i === -1 ? Number.MAX_SAFE_INTEGER : i;
  };
  return [...groups]
    .map((g, i) => ({ g, i }))
    .sort((a, b) => rank(a.g.label) - rank(b.g.label) || a.i - b.i)
    .map(({ g }) => g);
}

/** Hub visível se ≥1 filho liberado (Modo 2+3). */
export function hubHasAccessibleChild(
  hub: NavigationHub,
  canAccess: (path: string) => boolean,
): boolean {
  return hub.children.some((child) => canAccess(child.path));
}
