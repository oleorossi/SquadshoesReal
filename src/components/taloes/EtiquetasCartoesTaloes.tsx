import { useMemo, useState } from 'react';
import { ClipboardText, DownloadSimple, Package, Printer, Tag } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { SearchInput } from '@/components/ui/search-input';
import { codigoTalao, type Talao, type TalaoOp } from '@/lib/taloes';
import { abrirJanelaImpressao, filtrarOpsPorBusca, urlImpressao, type SelecaoImpressao } from '@/lib/taloesImpressao';
import { corrugadoDaOp, corrugadosDoTalaoDaOp, opTemPalmilha, setoresCartaoA4 } from '@/lib/talaoCorrugados';
import { EtiquetasTalaoElginDialog } from '@/components/taloes/EtiquetasTalaoElgin';
import { urlFichaAcompanhamento } from '@/lib/fichaAcompanhamento';

interface Props {
  ops: TalaoOp[];
  previa?: boolean;
  aviso?: string | null;
}

/**
 * Aba "Etiquetas e cartões" dos Talões — modelo só-talão.
 *  · Palmilha: etiquetas Elgin dos corrugados, com o código do talão.
 *  · Costura Cabedal e Aviamento: cartão A4 do talão (6 por folha) para a caixa.
 *  · Pacote do talão: folha do talão + cartões A4 dele.
 * Só leitura: não cria registro, código nem bipe.
 */
export function EtiquetasCartoesTaloes({ ops, previa = false, aviso }: Props) {
  const [busca, setBusca] = useState('');
  const [elgin, setElgin] = useState<{ titulo: string; itens: Array<{ op: TalaoOp; talao: Talao }> } | null>(null);
  const lista = useMemo(() => filtrarOpsPorBusca(ops, busca), [ops, busca]);
  /** PVs da lista (na ordem em que aparecem), para a ficha de acompanhamento do pedido. */
  const pvs = useMemo(() => {
    const vistos = new Map<string, { pv: string; client: string | null; ops: number }>();
    for (const op of lista) {
      const atual = vistos.get(op.pv);
      if (atual) atual.ops += 1;
      else vistos.set(op.pv, { pv: op.pv, client: op.client, ops: 1 });
    }
    return [...vistos.values()];
  }, [lista]);

  const imprimir = (sel: SelecaoImpressao, tipo: 'cartoes' | 'pacote') =>
    abrirJanelaImpressao(urlImpressao(sel, { tipo, ...(previa ? { previa: '1' } : {}) }));

  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-lg border border-border bg-card p-3 text-sm text-muted-foreground">
        O talão é o único código. A Palmilha cola 1 etiqueta Elgin por corrugado (o número do corrugado é só texto);
        Costura Cabedal e Aviamento levam o cartão A4 do talão dentro da caixa. Nada é gravado ao imprimir.
        {aviso ? <span className="mt-1 block font-medium text-foreground">{aviso}</span> : null}
      </div>
      <SearchInput
        value={busca}
        onChange={setBusca}
        placeholder="Buscar pedido, OP, referência ou cor"
        aria-label="Buscar pedido, OP, referência ou cor"
        resultCount={lista.length}
        totalCount={ops.length}
        inputClassName="h-11"
      />
      {!previa && pvs.length > 0 && (
        <section aria-label="Ficha de acompanhamento do pedido" className="rounded-lg border border-border bg-card p-3">
          <div className="mb-2 text-sm">
            <span className="font-semibold">Ficha de acompanhamento do pedido</span>
            <span className="text-muted-foreground"> · A4 paisagem para o encarregado: todos os talões do PV × setores, para marcar à caneta.</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {pvs.map((p) => (
              <div key={p.pv} className="flex">
                <Button
                  variant="outline"
                  className="min-h-11 gap-1.5 rounded-r-none"
                  onClick={() => abrirJanelaImpressao(urlFichaAcompanhamento(p.pv))}
                  title={p.client ? `${p.pv} · ${p.client}` : p.pv}
                >
                  <ClipboardText className="h-4 w-4" aria-hidden /> {p.pv} ({p.ops} OP{p.ops > 1 ? 's' : ''})
                </Button>
                <Button
                  variant="outline"
                  className="min-h-11 gap-1 rounded-l-none border-l-0 px-3"
                  onClick={() => abrirJanelaImpressao(urlFichaAcompanhamento(p.pv, { baixar: '1' }))}
                  aria-label={`Baixar PDF da ficha de acompanhamento ${p.pv}`}
                  title={`Baixar PDF · ${p.pv}`}
                >
                  <DownloadSimple className="h-4 w-4" aria-hidden /> PDF
                </Button>
              </div>
            ))}
          </div>
        </section>
      )}
      {lista.length === 0 && (
        <div className="rounded-md border border-border bg-card p-4 text-sm text-muted-foreground">Nenhuma OP com talões para essa busca.</div>
      )}
      {lista.map((op) => {
        const lots = op.lots.slice().sort((a, b) => a.n - b.n);
        const palmilha = opTemPalmilha(op);
        const setores = setoresCartaoA4(op);
        const corr = corrugadoDaOp(op);
        const etiquetasOp = palmilha ? lots.reduce((s, l) => s + corrugadosDoTalaoDaOp(op, l).length, 0) : 0;
        const cartoesOp = setores.length * lots.length;
        return (
          <section key={op.order_id} aria-label={`Etiquetas e cartões da ${op.op}`} className="rounded-lg border border-border bg-card">
            <header className="flex flex-wrap items-center gap-2 border-b border-border p-3">
              <div className="min-w-0 basis-full sm:basis-0 sm:flex-1">
                <div className="font-semibold">{op.op} · {op.pv}</div>
                <div className="truncate text-xs text-muted-foreground">
                  {[op.ref, op.color, op.client].filter(Boolean).join(' · ')} · {lots.length} talões · corrugado de {corr}
                </div>
              </div>
              {palmilha && (
                <Button variant="outline" className="min-h-11 gap-1.5" onClick={() => setElgin({ titulo: op.op, itens: lots.map((talao) => ({ op, talao })) })}>
                  <Tag className="h-4 w-4" aria-hidden /> Elgin da OP ({etiquetasOp})
                </Button>
              )}
              {cartoesOp > 0 && (
                <Button variant="outline" className="min-h-11 gap-1.5" onClick={() => imprimir({ ops: [op.op] }, 'cartoes')}>
                  <Printer className="h-4 w-4" aria-hidden /> Cartões A4 da OP ({cartoesOp})
                </Button>
              )}
            </header>
            <ul className="divide-y divide-border">
              {lots.map((talao) => {
                const cod = codigoTalao(op.op, talao.n);
                const corrugados = palmilha ? corrugadosDoTalaoDaOp(op, talao) : [];
                const ultimo = corrugados[corrugados.length - 1];
                return (
                  <li key={talao.id} className="flex flex-wrap items-center gap-2 p-3" data-talao-linha={cod}>
                    <div className="min-w-[8.5rem] flex-1">
                      <div className="font-mono text-base font-bold tabular-nums">{cod}</div>
                      <div className="text-xs text-muted-foreground">
                        {talao.quantity} pares
                        {palmilha ? ` · ${corrugados.length} corrugados${ultimo?.sobra ? ` (último com ${ultimo.pares})` : ''}` : ''}
                        {setores.length ? ` · ${setores.join(' + ')}` : ''}
                      </div>
                    </div>
                    {palmilha && (
                      <Button className="min-h-11 gap-1.5" onClick={() => setElgin({ titulo: cod, itens: [{ op, talao }] })} aria-label={`Etiquetas Elgin do talão ${cod}`}>
                        <Tag className="h-4 w-4" aria-hidden /> Elgin ({corrugados.length})
                      </Button>
                    )}
                    {setores.length > 0 && (
                      <Button variant="outline" className="min-h-11 gap-1.5" onClick={() => imprimir({ taloes: [cod] }, 'cartoes')} aria-label={`Cartão A4 do talão ${cod}`}>
                        <Printer className="h-4 w-4" aria-hidden /> Cartão A4 ({setores.length})
                      </Button>
                    )}
                    <Button variant="outline" className="min-h-11 gap-1.5" onClick={() => imprimir({ taloes: [cod] }, 'pacote')} aria-label={`Pacote do talão ${cod}`}>
                      <Package className="h-4 w-4" aria-hidden /> Pacote do talão
                    </Button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      {elgin && (
        <EtiquetasTalaoElginDialog
          open
          onOpenChange={(o) => { if (!o) setElgin(null); }}
          itens={elgin.itens}
          titulo={elgin.titulo}
        />
      )}
    </div>
  );
}
