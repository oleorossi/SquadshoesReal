import { rotuloDinamica, type DinamicaModoOperador, type PapelModoOperador } from '@/lib/modoOperador';

interface Props {
  papel: PapelModoOperador;
  dinamicas: DinamicaModoOperador[];
  atual: DinamicaModoOperador;
  onEscolher: (d: DinamicaModoOperador) => void;
}

/** Some quando o papel só tem uma dinâmica (encarregado = lançamento do setor). */
export function AlternadorDinamica({ papel, dinamicas, atual, onEscolher }: Props) {
  if (dinamicas.length < 2) return null;
  return (
    <div
      role="radiogroup"
      aria-label="Dinâmica"
      data-alternador-dinamica={papel}
      className={`mb-3 grid gap-1 rounded-lg border border-border bg-muted/40 p-1 ${dinamicas.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}
    >
      {dinamicas.map((d) => {
        const rot = rotuloDinamica(papel, d);
        const on = d === atual;
        return (
          <button
            key={d}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={rot.longo}
            data-dinamica-opcao={d}
            onClick={() => onEscolher(d)}
            className={`min-h-11 rounded-md px-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${on ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground'}`}
          >
            <span className="sm:hidden">{rot.curto}</span>
            <span className="hidden sm:inline">{rot.longo}</span>
          </button>
        );
      })}
    </div>
  );
}
