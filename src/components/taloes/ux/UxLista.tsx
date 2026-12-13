import { useState } from 'react';
import { fichasDaOp, fichasQueCabemNaOp, faltaLinha, paresDoTalao, tetoRascunho, type CorteOp } from '@/lib/modoOperador';
import { cortadoDoNumero, numeroQueTrava, talaoEmCurso, type ModoUx } from '@/lib/gestaoUxPrevia';
import { AlternarModo, FaixaAnalise, PassoFichas, PassoPares } from '@/components/taloes/ux/controles';

interface Props {
  ops: CorteOp[];
  modo: ModoUx;
  alterna: boolean;
  podeCortar: boolean;
  hoje?: Date;
  onModo: (m: ModoUx) => void;
  onCorte: (lotId: string, numero: string, pares: number, teto: number) => void;
  onLancar: (orderId: string, fichas: number) => void;
}

/** A — uma linha por OP. A ação fica na linha aberta, sem outra tela. */
export function UxLista({ ops, modo, alterna, podeCortar, hoje, onModo, onCorte, onLancar }: Props) {
  const inicial = ops.find((o) => o.taloes.some((t) => paresDoTalao(t).rascunho > 0))?.orderId ?? ops[0]?.orderId ?? null;
  const [aberta, setAberta] = useState<string | null>(inicial);
  const [fichas, setFichas] = useState(1);
  const op = ops.find((o) => o.orderId === aberta) ?? null;

  return (
    <div data-ux-lista>
      {alterna && <AlternarModo modo={modo} onModo={onModo} />}
      <div className="md:grid md:grid-cols-[minmax(0,1fr)_18rem] md:items-start md:gap-4">
      <div className="flex flex-col gap-2">
        {ops.map((item) => {
          const f = fichasDaOp(item);
          const on = item.orderId === aberta;
          return (
            <div key={item.orderId} className={`rounded-lg border bg-card ${on ? 'border-foreground' : 'border-border'}`} data-op-linha={item.numeroOp}>
              <button
                type="button"
                className="flex min-h-12 w-full items-baseline gap-2 px-3 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-expanded={on}
                onClick={() => setAberta(on ? null : item.orderId)}
              >
                <span className="font-display text-2xl uppercase leading-none">OP {item.numeroOp}</span>
                <span className="min-w-0 truncate text-sm font-semibold">{item.ref} {item.color}</span>
                <span className="ml-auto shrink-0 font-mono text-sm tabular-nums">faltam {f.falta}</span>
              </button>
              {on && (
                <div className="border-t border-border px-3 py-3">
                  {modo === 'cortar' && podeCortar && <CorteNaLinha op={item} onCorte={onCorte} />}
                  {modo === 'cortar' && !podeCortar && (
                    <p className="text-sm text-muted-foreground">O corte de exemplo está em Corte Cabedal.</p>
                  )}
                  {modo === 'lancar' && (
                    <PassoFichas
                      valor={Math.min(fichas, Math.max(1, fichasQueCabemNaOp(item)))}
                      max={fichasQueCabemNaOp(item)}
                      onChange={setFichas}
                      onLancar={() => onLancar(item.orderId, Math.min(fichas, fichasQueCabemNaOp(item)))}
                    />
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <FaixaAnalise op={op} hoje={hoje} coluna />
      </div>
    </div>
  );
}

function CorteNaLinha({ op, onCorte }: { op: CorteOp; onCorte: Props['onCorte'] }) {
  const [talaoId, setTalaoId] = useState<string | null>(null);
  const base = talaoEmCurso(op);
  const talao = op.taloes.find((t) => t.id === talaoId) ?? base;
  const [numero, setNumero] = useState<string | null>(null);
  if (!talao) return null;
  const foco = talao.numeros.find((n) => n.numero === numero) ?? talao.numeros.find((n) => n.numero === numeroQueTrava(talao)) ?? talao.numeros[0];
  if (!foco) return null;
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-3 gap-1" role="tablist" aria-label="Talão">
        {op.taloes.map((t) => {
          const on = t.id === talao.id;
          const p = paresDoTalao(t);
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={on}
              className={`h-11 rounded-md text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${on ? 'bg-foreground text-background' : 'bg-muted/50 text-foreground'}`}
              onClick={() => { setTalaoId(t.id); setNumero(null); }}
            >
              Talão {t.n}
              <span className="mt-0.5 block font-mono text-[10px] font-normal tabular-nums opacity-80">{p.falta} falta</span>
            </button>
          );
        })}
      </div>
      <div className="grid grid-cols-6 gap-1">
        {talao.numeros.map((n) => {
          const on = n.numero === foco.numero;
          return (
            <button
              key={n.numero}
              type="button"
              aria-pressed={on}
              className={`h-11 rounded-md font-mono text-sm font-semibold tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${on ? 'bg-foreground text-background' : 'border border-border'}`}
              onClick={() => setNumero(n.numero)}
            >
              {n.numero}
            </button>
          );
        })}
      </div>
      <PassoPares
        numero={foco.numero}
        valor={foco.rascunho}
        falta={faltaLinha(foco)}
        cortado={cortadoDoNumero(foco)}
        total={foco.noTalao}
        teto={tetoRascunho(foco)}
        onChange={(pares) => onCorte(talao.id, foco.numero, pares, tetoRascunho(foco))}
      />
    </div>
  );
}
