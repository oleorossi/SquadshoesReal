import { HubLanding } from '@/components/layout/HubLanding';

export default function ProducaoHub() {
  return (
    <HubLanding
      hubPath="/producao"
      sectionLabel="Produção"
      description="Motor, talões, gestão (lançar, quadro e apontar por setor), ateliê e ferramentas do chão."
      hints={{
        '/motor': 'Ponto único: plano, sequência, compras, prazos, capacidade e equipe',
        '/producao/corte-lookahead': 'Liberar Corte e fechar PV',
        '/producao/estouro': 'OPs acima da capacidade',
        '/producao/gestao': 'Lançar, quadro por setor e apontar',
        '/producao/calculadora-grade': 'Montar grade de pares',
        '/producao/analises': 'Lead time, OEE e qualidade',
      }}
    />
  );
}
