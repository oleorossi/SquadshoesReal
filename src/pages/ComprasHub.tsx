import { HubLanding } from '@/components/layout/HubLanding';

export default function ComprasHub() {
  return (
    <HubLanding
      hubPath="/compras"
      sectionLabel="Compras"
      description="Planejamento de compras, cotações, pedidos, entrada por NF, fornecedores e alçadas."
      hints={{
        '/purchase-orders/per-pv': 'Por pedido, itens, todas, faltas e envio — tudo de OC num lugar',
        '/purchase-planning': 'Projeção semanal, cronograma e saldo',
        '/quotations': 'RFQ e comparação de propostas',
        '/compras/entrada-nf': 'Entrada de XML da NF no estoque, pela OC',
        '/compras/inspecao': 'Recebimento e qualidade de entrada',
        '/suppliers': 'Cadastro de fornecedores',
        '/custos-insumos': 'Histórico de custo por material',
        '/compras/alcadas': 'Limites de aprovação',
      }}
    />
  );
}
