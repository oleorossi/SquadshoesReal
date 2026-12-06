import { Link } from 'react-router-dom';
import { HubLanding } from '@/components/layout/HubLanding';

export default function MateriaisHub() {
  return (
    <div className="space-y-3">
    <p className="px-1 text-sm">
      Para dar entrada pelo XML da nota, use <Link to="/estoque?tab=entrada" className="underline font-medium">Estoque › Entrada</Link>.
    </p>
    <HubLanding
      hubPath="/materiais"
      sectionLabel="Estoque"
      description="Saldos, grupos, ajustes e inventário do almoxarifado."
      hints={{
        '/estoque': 'Saldo, entrada, contagem, ajuste, histórico e análises',
      }}
    />
    </div>
  );
}
