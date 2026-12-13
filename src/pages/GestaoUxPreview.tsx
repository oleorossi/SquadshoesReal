/**
 * Grade da Gestão com dados de exemplo. Só existe em desenvolvimento.
 * A tela de produção usa a mesma grade, com o banco, em /producao/gestao.
 */
import { useSearchParams } from 'react-router-dom';
import { GestaoUxPrevia } from '@/components/taloes/ux/GestaoUxPrevia';
import { papelUxFromParam } from '@/lib/gestaoUxPrevia';
import { SETOR_CORTE_EXEMPLO } from '@/lib/modoOperadorExemplo';

export default function GestaoUxPreview() {
  const [params] = useSearchParams();
  const papel = papelUxFromParam(params.get('papel')) ?? 'operador';
  return (
    <div className="min-h-screen bg-background px-3 py-3 text-foreground md:px-6 md:py-5">
      <div className="mx-auto max-w-[1600px]">
        <GestaoUxPrevia
          papel={papel}
          setores={papel === 'operador' ? [SETOR_CORTE_EXEMPLO] : undefined}
        />
      </div>
    </div>
  );
}
