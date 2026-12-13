import { useState } from 'react';
import { fichasQueCabemNaOp, faltaLinha, rotuloAtraso, tetoRascunho, type CorteOp } from '@/lib/modoOperador';
import { cortadoDoNumero, filaDeOps, filaDeTaloes, numeroQueTrava, type ColunaFila, type ItemFilaOp, type ModoUx } from '@/lib/gestaoUxPrevia';
import { AlternarModo, PassoFichas, PassoPares } from '@/components/taloes/ux/controles';

const COLUNAS: { id: ColunaFila; titulo: string }[] = [
  { id: 'cortando', titulo: 'Cortando' },
  { id: 'fila', titulo: 'Na fila' },
  { id: 'parado', titulo: 'Ainda não' },
];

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

/** B — um trabalho agora, o resto é fila. No iPad, três colunas. */
export function UxFila({ ops, modo, alterna, podeCortar, hoje, onModo, onCorte, onLancar }: Props) {
  const taloes = filaDeTaloes(ops, hoje);
  const pedidos = filaDeOps(ops, hoje);
  const [escolha, setEscolha] = useState<string | null>(null);
  const [fichas, setFichas] = useState(1);

  const agoraTalao = taloes.find((t) => t.lotId === escolha) ?? taloes[0] ?? null;
  const agoraOp = pedidos.find((o) => o.orderId === escolha) ?? pedidos[0] ?? null;
  const corteAgora = modo === 'cortar' && podeCortar;

  return (
    <div data-ux-fila>
      {alterna && <AlternarModo modo={modo} onModo={onModo} />}
      <FaixaFila ops={ops} hoje={hoje} orderId={corteAgora ? agoraTalao?.orderId : agoraOp?.orderId} />

      <div className="md:hidden">
        {corteAgora && agoraTalao && (
          <AgoraTalao item={agoraTalao} ops={ops} onCorte={onCorte} />
        )}
        {!corteAgora && agoraOp && (
          <AgoraFichas item={agoraOp} ops={ops} fichas={fichas} onFichas={setFichas} onLancar={onLancar} />
        )}
        <h2 className="mb-1 mt-4 text-sm font-semibold text-muted-foreground">Depois</h2>
        <ul className="flex flex-col gap-1">
          {corteAgora
            ? taloes.filter((t) => t.lotId !== agoraTalao?.lotId).map((t) => (
              <li key={t.lotId}>
                <button type="button" className="flex h-12 w-full items-baseline gap-2 rounded-md border border-border bg-card px-3 text-left" onClick={() => setEscolha(t.lotId)}>
                  <span className="font-display text-xl leading-none">OP {t.numeroOp}</span>
                  <span className="text-sm">Talão {t.n}</span>
                  <span className="ml-auto font-mono text-sm tabular-nums">{t.falta} falta</span>
                </button>
              </li>
            ))
            : pedidos.filter((o) => o.orderId !== agoraOp?.orderId).map((o) => (
              <li key={o.orderId}>
                <button type="button" className="flex h-12 w-full items-baseline gap-2 rounded-md border border-border bg-card px-3 text-left" onClick={() => setEscolha(o.orderId)}>
                  <span className="font-display text-xl leading-none">OP {o.numeroOp}</span>
                  <span className="text-sm">{o.ref} {o.color}</span>
                  <span className="ml-auto font-mono text-sm tabular-nums">faltam {o.faltaFichas}</span>
                </button>
              </li>
            ))}
        </ul>
      </div>

      <div className="hidden gap-3 md:grid md:grid-cols-3" data-fila-colunas>
        {COLUNAS.map((col) => {
          const itens = corteAgora
            ? taloes.filter((t) => t.coluna === col.id)
            : pedidos.filter((o) => colunaDoPedido(o) === col.id);
          return (
            <section key={col.id} aria-label={col.titulo} className="min-w-0">
              <h2 className="mb-2 text-sm font-semibold text-muted-foreground">{col.titulo}</h2>
              <div className="flex flex-col gap-2">
                {itens.length === 0 && <p className="rounded-md border border-dashed border-border p-3 text-sm text-muted-foreground">Nada aqui.</p>}
                {itens.map((item) => {
                  const ehAgora = corteAgora
                    ? 'lotId' in item && item.lotId === agoraTalao?.lotId
                    : 'faltaFichas' in item && item.orderId === agoraOp?.orderId;
                  if (ehAgora && corteAgora && agoraTalao) return <AgoraTalao key={agoraTalao.lotId} item={agoraTalao} ops={ops} onCorte={onCorte} />;
                  if (ehAgora && !corteAgora && agoraOp) return <AgoraFichas key={agoraOp.orderId} item={agoraOp} ops={ops} fichas={fichas} onFichas={setFichas} onLancar={onLancar} />;
                  if (corteAgora && 'lotId' in item) {
                    return (
                      <button key={item.lotId} type="button" className="rounded-md border border-border bg-card p-3 text-left" onClick={() => setEscolha(item.lotId)}>
                        <div className="font-display text-xl leading-none">OP {item.numeroOp}</div>
                        <div className="mt-1 text-sm">Talão {item.n} · {item.ref} {item.color}</div>
                        <div className="mt-1 font-mono text-sm tabular-nums">{item.falta} pares faltam</div>
                      </button>
                    );
                  }
                  if (!corteAgora && 'faltaFichas' in item) {
                    return (
                      <button key={item.orderId} type="button" className="rounded-md border border-border bg-card p-3 text-left" onClick={() => setEscolha(item.orderId)}>
                        <div className="font-display text-xl leading-none">OP {item.numeroOp}</div>
                        <div className="mt-1 text-sm">{item.ref} {item.color}</div>
                        <div className="mt-1 font-mono text-sm tabular-nums">faltam {item.faltaFichas} fichas</div>
                      </button>
                    );
                  }
                  return null;
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

function colunaDoPedido(o: ItemFilaOp): ColunaFila {
  if (o.rascunhoPares > 0) return 'cortando';
  if (o.atraso) return 'fila';
  return 'parado';
}

function FaixaFila({ ops, hoje, orderId }: { ops: CorteOp[]; hoje?: Date; orderId?: string }) {
  const op = ops.find((o) => o.orderId === orderId) ?? null;
  if (!op) return null;
  const atraso = rotuloAtraso(op.prazo, hoje);
  return (
    <div className="mb-3 hidden md:block" data-analise>
      <p className="text-sm text-muted-foreground">
        <span className="font-semibold text-foreground">{op.ref} {op.color}</span>
        {' · '}{op.pv}
        {op.client ? ` · ${op.client}` : ''}
        {atraso && <span className="font-semibold text-amber-600" data-atraso={op.numeroOp}> · {atraso}</span>}
      </p>
    </div>
  );
}

function AgoraTalao({
  item, ops, onCorte,
}: {
  item: ReturnType<typeof filaDeTaloes>[number];
  ops: CorteOp[];
  onCorte: Props['onCorte'];
}) {
  const op = ops.find((o) => o.orderId === item.orderId);
  const talao = op?.taloes.find((t) => t.id === item.lotId);
  const foco = talao?.numeros.find((n) => n.numero === numeroQueTrava(talao)) ?? talao?.numeros[0];
  if (!foco || !talao) return null;
  return (
    <div className="rounded-lg bg-foreground p-4 text-background" data-fila-agora={item.numeroOp} data-talao-agora={item.n}>
      <div className="text-sm text-background/80">Agora · talão {item.n} · OP {item.numeroOp}</div>
      <div className="mt-1 text-base font-semibold">{item.ref} {item.color}</div>
      <div className="mt-3 text-sm text-background/80">nº {foco.numero}</div>
      <div className="mt-3">
        <PassoPares
          grande
          invert
          numero={foco.numero}
          valor={foco.rascunho}
          falta={faltaLinha(foco)}
          cortado={cortadoDoNumero(foco)}
          total={foco.noTalao}
          teto={tetoRascunho(foco)}
          onChange={(pares) => onCorte(talao.id, foco.numero, pares, tetoRascunho(foco))}
        />
      </div>
    </div>
  );
}

function AgoraFichas({
  item, ops, fichas, onFichas, onLancar,
}: {
  item: ReturnType<typeof filaDeOps>[number];
  ops: CorteOp[];
  fichas: number;
  onFichas: (n: number) => void;
  onLancar: Props['onLancar'];
}) {
  const op = ops.find((o) => o.orderId === item.orderId);
  const max = op ? fichasQueCabemNaOp(op) : 0;
  const n = Math.min(fichas, Math.max(1, max));
  return (
    <div data-fila-agora={item.numeroOp}>
      <div className="rounded-lg bg-foreground p-4 text-background">
        <div className="text-sm text-background/80">Agora · OP {item.numeroOp}</div>
        <div className="mt-1 text-base font-semibold">{item.ref} {item.color}</div>
        <div className="mt-2 font-display text-6xl leading-none">{item.faltaFichas}</div>
        <div className="text-sm text-background/80">fichas faltam</div>
      </div>
      <div className="mt-2">
        <PassoFichas valor={n} max={max} onChange={onFichas} onLancar={() => onLancar(item.orderId, n)} />
      </div>
    </div>
  );
}
