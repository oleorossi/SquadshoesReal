/**
 * Prévia do Modo Operador, sem login e sem banco. Só existe em desenvolvimento.
 */
import { useSearchParams } from 'react-router-dom';
import { ModoOperadorPainel } from '@/components/taloes/ModoOperadorPainel';
import { papelFromParam, type DinamicaModoOperador } from '@/lib/modoOperador';

function dinamicaFromParam(value: string | null): DinamicaModoOperador | null {
  if (value === 'setor' || value === 'corte' || value === 'total') return value;
  return null;
}

export default function ModoOperadorPreview() {
  const [params] = useSearchParams();
  const papel = papelFromParam(params.get('papel')) ?? 'admin';
  const dinamica = dinamicaFromParam(params.get('dinamica'));
  const aberto = params.get('aberto') === '1';

  const kicker = papel === 'admin'
    ? 'Prévia · administrador'
    : papel === 'operador'
      ? 'Prévia · operador'
      : 'Prévia · encarregado';

  return (
    <div className="min-h-screen bg-background px-3 py-3 text-foreground md:px-6 md:py-5">
      <header className="mb-3">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{kicker}</p>
        <h1 className="font-display text-3xl uppercase leading-none text-foreground">Gestão</h1>
      </header>
      <ModoOperadorPainel papel={papel} dinamicaInicial={dinamica} aberto={aberto} />
    </div>
  );
}
