import { FeitoFalta } from '@/components/taloes/FeitoFalta';
import { matchesAllTerms } from '@/lib/search';
import { SearchInput } from '@/components/ui/search-input';
import { fichasDaOp, paresDaOp, rotuloAtraso, type CorteOp } from '@/lib/modoOperador';

interface Props {
  ops: CorteOp[];
  abertaId: string | null;
  busca: string;
  onBusca: (v: string) => void;
  onAbrir: (orderId: string) => void;
  compacta?: boolean;
  hoje?: Date;
}

export function filtrarOps(ops: CorteOp[], busca: string): CorteOp[] {
  if (!busca.trim()) return ops;
  return ops.filter((o) => matchesAllTerms(
    [o.numeroOp, o.op, o.ref, o.color, o.pv, o.client ?? ''],
    busca,
  ));
}

export function ListaOpsOperador({ ops, abertaId, busca, onBusca, onAbrir, compacta, hoje }: Props) {
  const visiveis = filtrarOps(ops, busca);
  return (
    <div data-lista-ops-operador>
      {!compacta && (
        <SearchInput
          className="mb-2"
          inputClassName="h-12 text-base"
          value={busca}
          onChange={onBusca}
          placeholder="Buscar OP, ref, cor ou pedido"
          aria-label="Buscar OP"
          hideHint
        />
      )}
      {visiveis.length === 0 && (
        <p className="rounded-md border border-border bg-card p-4 text-sm text-muted-foreground">
          {busca.trim() ? `Nada para “${busca.trim()}”.` : 'Nenhuma OP neste setor.'}
        </p>
      )}
      <div className={compacta ? 'flex gap-2 overflow-x-auto pb-1' : 'flex flex-col gap-2'}>
        {visiveis.map((op) => {
          const f = fichasDaOp(op);
          const p = paresDaOp(op);
          const atraso = rotuloAtraso(op.prazo, hoje);
          const on = op.orderId === abertaId;
          return (
            <button
              key={op.orderId}
              type="button"
              onClick={() => onAbrir(op.orderId)}
              aria-pressed={on}
              data-op-operador={op.numeroOp}
              className={`min-h-11 rounded-lg border bg-card text-left ${compacta ? 'w-52 shrink-0 p-2' : 'p-3'} ${on ? 'border-primary' : 'border-border'}`}
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-display text-2xl uppercase leading-none text-foreground">OP {op.numeroOp}</span>
                <span className="font-mono text-xs text-muted-foreground">{op.pv}</span>
              </div>
              <div className="mt-1 text-sm font-semibold text-foreground">{op.ref} · {op.color}</div>
              {!compacta && op.client && (
                <div className="truncate text-xs text-muted-foreground">{op.client}</div>
              )}
              <FeitoFalta className="mt-2" size={compacta ? 'xs' : 'sm'} prog={{ total: f.total, feito: f.cortadas, falta: f.falta }} />
              {atraso && (
                <div className="mt-1 text-xs font-semibold text-amber-600" data-atraso={op.numeroOp}>{atraso}</div>
              )}
              {!compacta && p.rascunho > 0 && (
                <div className="mt-1 text-xs text-muted-foreground" data-rascunho-op={op.numeroOp}>
                  {p.rascunho.toLocaleString('pt-BR')} pares digitados, ainda fora do setor
                </div>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
