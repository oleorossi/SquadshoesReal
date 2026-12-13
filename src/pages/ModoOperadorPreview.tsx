/**
 * Prévia do Modo Operador. Só existe em desenvolvimento.
 * Com dados no sessionStorage `modo-operador-real`, usa essas OPs (leitura).
 */
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ModoOperadorPainel } from '@/components/taloes/ModoOperadorPainel';
import { papelFromParam, type DinamicaModoOperador } from '@/lib/modoOperador';
import type { TalaoOp } from '@/lib/taloes';

function dinamicaFromParam(value: string | null): DinamicaModoOperador | null {
  if (value === 'setor' || value === 'corte' || value === 'total') return value;
  return null;
}

export default function ModoOperadorPreview() {
  const [params] = useSearchParams();
  const papel = papelFromParam(params.get('papel')) ?? 'admin';
  const dinamica = dinamicaFromParam(params.get('dinamica'));
  const aberto = params.get('aberto') === '1';
  const [snap, setSnap] = useState<TalaoOp[] | null>(null);
  const [pronto, setPronto] = useState(false);

  useEffect(() => {
    const raw = sessionStorage.getItem('modo-operador-real');
    if (raw) setSnap(JSON.parse(raw) as TalaoOp[]);
    setPronto(true);
  }, []);

  if (!pronto) return null;

  const kicker = papel === 'operador' ? 'Operador' : papel === 'encarregado' ? 'Encarregado' : 'Administrador';

  return (
    <div className="min-h-screen bg-background px-3 py-3 text-foreground md:px-6 md:py-5">
      <header className="mb-3">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{kicker}</p>
        <h1 className="font-display text-3xl uppercase leading-none text-foreground">Gestão</h1>
      </header>
      <ModoOperadorPainel
        papel={papel}
        dinamicaInicial={dinamica}
        aberto={aberto || !!snap}
        ops={snap ?? undefined}
        setores={papel === 'operador' ? ['Palmilha · Fibra'] : undefined}
      />
    </div>
  );
}
