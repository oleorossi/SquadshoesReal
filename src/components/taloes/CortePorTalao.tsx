import { useMemo, useState } from 'react';
import { CaretLeft, Minus, Plus } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { CampoQuantidade } from '@/components/taloes/CampoQuantidade';
import { ListaOpsOperador } from '@/components/taloes/ListaOpsOperador';
import { useMinWidth } from '@/hooks/useMinWidth';
import {
  fichasDoTalao,
  fichasInteirasNoRascunho,
  faltaLinha,
  paresDaOp,
  paresDoTalao,
  type CorteOp,
} from '@/lib/modoOperador';

interface Props {
  ops: CorteOp[];
  setor: string;
  abertaId: string | null;
  onAbrir: (orderId: string | null) => void;
  onCorte: (lotId: string, numero: string, pares: number, teto: number) => void;
  onGuardar: (lotId: string) => void;
  confirmacao: string | null;
}

export function CortePorTalao({ ops, setor, abertaId, onAbrir, onCorte, onGuardar, confirmacao }: Props) {
  const lado = useMinWidth(1024);
  const tablet = useMinWidth(768);
  const empilhado = tablet && !lado;
  const [busca, setBusca] = useState('');
  const [talaoId, setTalaoId] = useState<string | null>(null);
  const op = ops.find((o) => o.orderId === abertaId) ?? null;
  const talao = useMemo(() => {
    if (!op) return null;
    return op.taloes.find((t) => t.id === talaoId) ?? op.taloes.find((t) => t.numeros.some((n) => n.rascunho > 0)) ?? op.taloes[0] ?? null;
  }, [op, talaoId]);

  const mostraLista = !op || lado || empilhado;
  const listaCompacta = !!op && empilhado && !lado;

  return (
    <section aria-label="Corte por talão" data-corte-por-talao="1" className="flex flex-col gap-3">
      <p className="hidden text-sm text-muted-foreground sm:block">
        {setor} · talão de 10 fichas. Digite os pares cortados em cada número.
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
            onAbrir={(id) => { setTalaoId(null); onAbrir(id); }}
            compacta={listaCompacta}
          />
        )}
        {op && talao && (
          <TalaoAberto
            op={op}
            talaoId={talao.id}
            setor={setor}
            voltar={lado ? null : () => onAbrir(null)}
            onTalao={setTalaoId}
            onCorte={onCorte}
            onGuardar={onGuardar}
          />
        )}
        {!op && lado && (
          <div className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
            Escolha a OP para cortar número a número.
          </div>
        )}
      </div>
    </section>
  );
}

function TalaoAberto({
  op, talaoId, setor, voltar, onTalao, onCorte, onGuardar,
}: {
  op: CorteOp;
  talaoId: string;
  setor: string;
  voltar: (() => void) | null;
  onTalao: (id: string) => void;
  onCorte: Props['onCorte'];
  onGuardar: Props['onGuardar'];
}) {
  const talao = op.taloes.find((t) => t.id === talaoId) ?? op.taloes[0];
  const pares = paresDoTalao(talao);
  const fichas = fichasDoTalao(talao);
  const opPares = paresDaOp(op);
  const fecham = fichasInteirasNoRascunho(talao);
  const pct = pares.total > 0 ? Math.min(100, Math.round((pares.cortados / pares.total) * 100)) : 0;

  return (
    <div className="flex flex-col gap-3 pb-28 lg:pb-0" data-talao-aberto={talao.n}>
      <div className="flex items-start gap-2">
        {voltar && (
          <Button type="button" variant="outline" className="h-11 shrink-0 px-3 lg:hidden" onClick={voltar}>
            <CaretLeft className="h-4 w-4" aria-hidden />
            OPs
          </Button>
        )}
        <div className="min-w-0">
          <h2 className="font-display text-3xl uppercase leading-none text-foreground">OP {op.numeroOp}</h2>
          <p className="mt-1 text-sm font-semibold text-foreground">{op.ref} · {op.color}</p>
          <p className="text-xs text-muted-foreground">{op.pv} · {setor}</p>
        </div>
      </div>

      <div role="tablist" aria-label="Talão" className="grid grid-cols-3 gap-1">
        {op.taloes.map((t) => {
          const on = t.id === talao.id;
          const pr = paresDoTalao(t);
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => onTalao(t.id)}
              className={`min-h-11 rounded-md border px-2 py-1 text-left ${on ? 'border-foreground bg-foreground text-background' : 'border-border bg-card text-foreground'}`}
            >
              <span className="block text-sm font-semibold">Talão {t.n}</span>
              <span className={`block font-mono text-[11px] ${on ? 'opacity-80' : 'text-muted-foreground'}`}>
                falta {pr.falta.toLocaleString('pt-BR')}
              </span>
            </button>
          );
        })}
      </div>

      <div
        className="rounded-lg border border-border bg-card p-2 sm:p-3"
        data-falta-talao={pares.falta}
        data-falta-op={opPares.falta}
      >
        <div className="flex items-end justify-between gap-3">
          <div>
            <div className="text-xs text-muted-foreground">Falta neste talão</div>
            <div className="font-display text-3xl leading-none text-foreground sm:text-4xl">{pares.falta.toLocaleString('pt-BR')}</div>
            <div className="text-sm text-muted-foreground">pares · {fichas.total - fichas.cortadas} fichas</div>
          </div>
          <div className="text-right text-xs text-muted-foreground">
            <div>de {pares.total.toLocaleString('pt-BR')} pares</div>
            <div>na OP, falta {opPares.falta.toLocaleString('pt-BR')} pares</div>
          </div>
        </div>
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={pares.total} aria-valuenow={pares.cortados} aria-label="Pares já cortados neste talão">
          <div className="h-full rounded-full bg-emerald-500" style={{ width: `${pct}%` }} />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 sm:gap-2">
        {talao.numeros.map((n) => {
          const falta = faltaLinha(n);
          const teto = n.noTalao - n.lancado;
          return (
            <div key={n.numero} className="flex items-center gap-2 rounded-lg border border-border bg-card px-2 py-1.5 sm:block sm:p-2.5" data-numero={n.numero} data-falta-numero={falta}>
              <div className="flex w-[4.5rem] shrink-0 flex-col leading-none sm:mb-2 sm:w-full sm:flex-row sm:items-end sm:justify-between">
                <span className="font-display text-3xl text-foreground sm:text-4xl">{n.numero}</span>
                <span className="mt-1 text-[11px] text-muted-foreground sm:hidden">falta {falta.toLocaleString('pt-BR')}</span>
                <span className="hidden text-right sm:block">
                  <span className="block text-[11px] text-muted-foreground">falta</span>
                  <span className="font-display text-3xl leading-none text-foreground">{falta.toLocaleString('pt-BR')}</span>
                </span>
              </div>
              <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="h-12 w-12 shrink-0"
                  aria-label={`Diminuir pares do ${n.numero}`}
                  disabled={n.rascunho <= 0}
                  onClick={() => onCorte(talao.id, n.numero, n.rascunho - 1, teto)}
                >
                  <Minus className="h-5 w-5" aria-hidden />
                </Button>
                <CampoQuantidade
                  value={n.rascunho}
                  max={teto}
                  unidade="pares"
                  aria-label={`Pares cortados no ${n.numero}`}
                  onValue={(v) => onCorte(talao.id, n.numero, v, teto)}
                  className="h-12 w-full rounded-md border border-border bg-background text-center font-display text-2xl text-foreground"
                />
                <Button
                  type="button"
                  variant="outline"
                  className="h-12 w-12 shrink-0"
                  aria-label={`Aumentar pares do ${n.numero}`}
                  disabled={n.rascunho >= teto}
                  onClick={() => onCorte(talao.id, n.numero, n.rascunho + 1, teto)}
                >
                  <Plus className="h-5 w-5" aria-hidden />
                </Button>
              </div>
              <p className="mt-1 hidden text-center text-xs text-muted-foreground sm:block">de {n.noTalao.toLocaleString('pt-BR')} pares neste talão</p>
            </div>
          );
        })}
      </div>

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/95 px-3 py-2 backdrop-blur lg:static lg:rounded-lg lg:border lg:bg-card lg:p-3">
        <Button type="button" className="h-12 w-full text-base font-semibold" onClick={() => onGuardar(talao.id)}>
          {fecham > 0 ? `Lançar ${fecham.toLocaleString('pt-BR')} ${fecham === 1 ? 'ficha' : 'fichas'} no setor` : 'Guardar corte'}
        </Button>
        <p className="mt-1 hidden text-center text-[11px] text-muted-foreground sm:block">
          {fecham > 0
            ? 'A ficha entra no lançamento do setor. O que já foi lançado não entra outra vez.'
            : 'Enquanto a ficha não fecha, o setor não recebe este corte.'}
        </p>
      </div>
    </div>
  );
}
