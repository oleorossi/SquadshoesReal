/**
 * Prévia das três direções de UX da Gestão. Só existe em desenvolvimento.
 * ?previa=ux-a|ux-b|ux-c e ?papel=operador|encarregado|admin. Nada é gravado.
 */
import { useSearchParams } from 'react-router-dom';
import { GestaoUxPrevia } from '@/components/taloes/ux/GestaoUxPrevia';
import { opcaoUxFromParam, papelUxFromParam } from '@/lib/gestaoUxPrevia';
import { SETOR_CORTE_EXEMPLO } from '@/lib/modoOperadorExemplo';

export default function GestaoUxPreview() {
  const [params] = useSearchParams();
  const opcao = opcaoUxFromParam(params.get('previa')) ?? 'a';
  const papel = papelUxFromParam(params.get('papel')) ?? 'operador';
  return (
    <div className="min-h-screen bg-background px-3 py-3 text-foreground md:px-6 md:py-5">
      <div className="mx-auto max-w-[1600px]">
        <GestaoUxPrevia
          opcao={opcao}
          papel={papel}
          mostrarSeletor={params.get('limpo') !== '1'}
          setores={papel === 'operador' ? [SETOR_CORTE_EXEMPLO] : undefined}
        />
      </div>
    </div>
  );
}
