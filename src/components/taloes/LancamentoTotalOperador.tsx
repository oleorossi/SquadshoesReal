import { useState } from 'react';
import { CaretLeft, Minus, Plus } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { CampoQuantidade } from '@/components/taloes/CampoQuantidade';
import { ListaOpsOperador } from '@/components/taloes/ListaOpsOperador';
import { useMinWidth } from '@/hooks/useMinWidth';
import { sortSizes } from '@/lib/taloes';
import {
  fichasQueCabemNaOp,
  planejarLancamentoTotal,
  previsaoPorNumero,
  somarPares,
  type CorteOp,
  type RascunhoCorte,
} from '@/lib/modoOperador';

interface Props {
  ops: CorteOp[];
  rascunho: RascunhoCorte;
  setor: string;
  abertaId: string | null;
  onAbrir: (orderId: string | null) => void;
  onLancar: (orderId: string, fichas: number) => void;
  confirmacao: string | null;
}

export function LancamentoTotalOperador({ ops, rascunho, setor, abertaId, onAbrir, onLancar, confirmacao }: Props) {
  const lado = useMinWidth(1024);
  const tablet = useMinWidth(768);
  const empilhado = tablet && !lado;
  const [busca, setBusca] = useState('');
  const op = ops.find((o) => o.orderId === abertaId) ?? null;
  const mostraLista = !op || lado || empilhado;

  return (
    <section aria-label="Lançamento do operador" data-lancamento-operador="1" className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        {setor} · quando o corte já está feito, lance as fichas da OP de uma vez.
      </p>
      {confirmacao && (
        <div role="status" data-confirmacao className="rounded-md border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm text-foreground">
          {confirmacao}
        </div>
      )}
      <div className={lado ? 'grid grid-cols-[minmax(16rem,22rem)_minmax(0,1fr)] items-start gap-4' : 'flex flex-col gap-3'}>
        {mostraLista && (
          <ListaOpsOperador
            ops={ops}
            abertaId={abertaId}
            busca={busca}
            onBusca={setBusca}
            onAbrir={onAbrir}
            compacta={!!op && empilhado && !lado}
          />
        )}
        {op && (
          <TotalAberto op={op} rascunho={rascunho} setor={setor} voltar={lado ? null : () => onAbrir(null)} onLancar={onLancar} />
        )}
        {!op && lado && (
          <div className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
            Escolha a OP para lançar o total.
          </div>
        )}
      </div>
    </section>
  );
}

function TotalAberto({
  op, rascunho, setor, voltar, onLancar,
}: {
  op: CorteOp;
  rascunho: RascunhoCorte;
  setor: string;
  voltar: (() => void) | null;
  onLancar: (orderId: string, fichas: number) => void;
}) {
  const cabem = fichasQueCabemNaOp(op);
  const [fichas, setFichas] = useState(cabem);
  const pedido = Math.max(0, Math.min(fichas, cabem));
  const preview = previsaoPorNumero(op, pedido);
  const numeros = sortSizes(Object.keys(preview));
  let consumidos = 0;
  try {
    consumidos = pedido > 0 ? planejarLancamentoTotal(op, rascunho, pedido).paresRascunhoConsumidos : 0;
  } catch {
    consumidos = 0;
  }
  const pares = somarPares(preview);

  return (
    <div className="flex flex-col gap-3 pb-28 lg:pb-0" data-total-op={op.numeroOp}>
      <div className="flex items-start gap-2">
        {voltar && (
          <Button type="button" variant="outline" className="h-11 shrink-0 px-3 lg:hidden" onClick={voltar}>
            <CaretLeft className="h-4 w-4" aria-hidden />
            OPs
          </Button>
        )}
        <div>
          <h2 className="font-display text-3xl uppercase leading-none text-foreground">OP {op.numeroOp}</h2>
          <p className="mt-1 text-sm font-semibold">{op.ref} · {op.color}</p>
          <p className="text-xs text-muted-foreground">{op.pv} · {setor} · faltam {cabem.toLocaleString('pt-BR')} fichas</p>
        </div>
      </div>

      <div className="rounded-lg border border-border bg-card p-4">
        <div className="text-xs text-muted-foreground">Fichas a lançar agora</div>
        <div className="mt-2 flex items-center gap-2">
          <Button type="button" variant="outline" className="h-16 w-16 shrink-0" aria-label="Diminuir fichas" disabled={pedido <= 0} onClick={() => setFichas(pedido - 1)}>
            <Minus className="h-6 w-6" aria-hidden />
          </Button>
          <CampoQuantidade
            value={pedido}
            max={cabem}
            unidade="fichas"
            aria-label="Fichas a lançar"
            onValue={setFichas}
            className="h-16 w-full rounded-md border border-border bg-background text-center font-display text-5xl text-foreground"
          />
          <Button type="button" variant="outline" className="h-16 w-16 shrink-0" aria-label="Aumentar fichas" disabled={pedido >= cabem} onClick={() => setFichas(pedido + 1)}>
            <Plus className="h-6 w-6" aria-hidden />
          </Button>
        </div>
        <button type="button" className="mt-2 min-h-11 w-full text-sm font-semibold text-foreground underline-offset-2 hover:underline" onClick={() => setFichas(cabem)}>
          Todas as {cabem.toLocaleString('pt-BR')} fichas
        </button>
      </div>

      <div className="rounded-lg border border-border bg-card p-3" data-previa-total={pares}>
        <div className="mb-2 flex items-baseline justify-between">
          <span className="text-sm font-semibold">Entra no setor</span>
          <span className="font-mono text-sm text-muted-foreground">{pares.toLocaleString('pt-BR')} pares</span>
        </div>
        <ul className="grid grid-cols-2 gap-2 min-[820px]:grid-cols-3">
          {numeros.map((n) => (
            <li key={n} className="flex items-baseline justify-between rounded-md bg-muted/40 px-2 py-2" data-previa-numero={n}>
              <span className="font-display text-2xl leading-none">{n}</span>
              <span className="font-mono text-sm">{preview[n].toLocaleString('pt-BR')}</span>
            </li>
          ))}
        </ul>
        {consumidos > 0 && (
          <p className="mt-2 text-xs text-muted-foreground" data-rascunho-consumido={consumidos}>
            {consumidos.toLocaleString('pt-BR')} pares já digitados no talão entram nestas fichas e não são somados de novo.
          </p>
        )}
      </div>

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/95 p-3 backdrop-blur lg:static lg:border-0 lg:bg-transparent lg:p-0">
        <Button
          type="button"
          className="h-12 w-full text-base font-semibold"
          disabled={pedido <= 0}
          onClick={() => onLancar(op.orderId, pedido)}
        >
          Lançar {pedido.toLocaleString('pt-BR')} {pedido === 1 ? 'ficha' : 'fichas'}
        </Button>
      </div>
    </div>
  );
}
