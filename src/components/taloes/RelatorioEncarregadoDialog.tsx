import { useMemo, useState } from 'react';
import { DownloadSimple, Printer } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { SearchInput } from '@/components/ui/search-input';
import { abrirJanelaImpressao } from '@/lib/taloesImpressao';
import {
  dataBR,
  filtrarPedidosRelatorio,
  pedidosParaRelatorio,
  urlFichaAcompanhamento,
} from '@/lib/fichaAcompanhamento';
import type { TalaoOp } from '@/lib/taloes';

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** OPs com talões em produção (o painel inteiro, sem o filtro da tela). */
  ops: TalaoOp[];
}

/**
 * Relatório do encarregado: escolhe um, vários ou todos os pedidos em produção
 * pela busca DIGITADA (PV, cliente, referência ou cor — o iPhone não tem câmera
 * no Safari) e abre a Ficha de acompanhamento de cada um, em sequência, para
 * imprimir ou baixar o arquivo PDF (A4 paisagem) para salvar e imprimir
 * depois — no iPhone, "Salvar em Arquivos". Só leitura.
 */
export function RelatorioEncarregadoDialog({ open, onOpenChange, ops }: Props) {
  const [busca, setBusca] = useState('');
  const [marcados, setMarcados] = useState<Set<string>>(() => new Set());
  const todos = useMemo(() => pedidosParaRelatorio(ops), [ops]);
  const lista = useMemo(() => filtrarPedidosRelatorio(todos, busca), [todos, busca]);
  const ordem = todos.map((p) => p.pv).filter((pv) => marcados.has(pv));

  const alternar = (pv: string) => setMarcados((s) => {
    const n = new Set(s);
    if (n.has(pv)) n.delete(pv); else n.add(pv);
    return n;
  });
  const marcarListados = () => setMarcados((s) => new Set([...s, ...lista.map((p) => p.pv)]));
  const tudoMarcado = todos.length > 0 && ordem.length === todos.length;
  const marcarTodos = () => setMarcados(tudoMarcado ? new Set() : new Set(todos.map((p) => p.pv)));
  /** Imprimir (diálogo do navegador) ou Baixar PDF (arquivo .pdf), na mesma janela de impressão. */
  const gerar = (modo: 'imprimir' | 'pdf') => {
    if (!ordem.length) return;
    const alvo: string[] | 'todos' = tudoMarcado ? 'todos' : ordem;
    abrirJanelaImpressao(urlFichaAcompanhamento(alvo, modo === 'pdf' ? { baixar: '1' } : {}));
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92dvh] w-[calc(100vw-1rem)] max-w-xl flex-col gap-3 p-4">
        <DialogHeader>
          <DialogTitle>Relatório do encarregado</DialogTitle>
          <DialogDescription>
            Ficha de acompanhamento em A4 paisagem, um pedido atrás do outro. Digite o pedido, o cliente ou a referência e marque.
          </DialogDescription>
        </DialogHeader>
        <SearchInput
          value={busca}
          onChange={setBusca}
          placeholder="Digite PV, cliente ou referência (ex.: 255, LNG, SP143)"
          aria-label="Buscar pedido por PV, cliente ou referência"
          resultCount={lista.length}
          totalCount={todos.length}
          inputClassName="h-11"
        />
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Button type="button" variant="outline" className="min-h-11" onClick={marcarListados} disabled={!lista.length}>
            Marcar os {lista.length} listados
          </Button>
          <Button type="button" variant="ghost" className="min-h-11" onClick={() => setMarcados(new Set())} disabled={!marcados.size}>
            Limpar
          </Button>
          <span className="ml-auto text-muted-foreground">{marcados.size} marcado(s)</span>
        </div>
        <ul className="min-h-0 flex-1 divide-y divide-border overflow-y-auto rounded-md border border-border" aria-label="Pedidos em produção">
          {lista.length === 0 && <li className="p-4 text-sm text-muted-foreground">Nenhum pedido em produção para essa busca.</li>}
          {lista.map((p) => {
            const id = `rel-enc-${p.pv}`;
            return (
              <li key={p.pv}>
                <label htmlFor={id} className="flex min-h-14 cursor-pointer items-center gap-3 px-3 py-2">
                  <Checkbox id={id} checked={marcados.has(p.pv)} onCheckedChange={() => alternar(p.pv)} className="h-5 w-5" />
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold">{p.pv} <span className="font-normal text-muted-foreground">· entrega {dataBR(p.deadline)}</span></div>
                    <div className="truncate text-xs text-muted-foreground">
                      {[p.client?.trim(), p.refs.join(', ')].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                  <div className="shrink-0 text-right text-xs text-muted-foreground">
                    <div className="font-medium text-foreground">{p.pares.toLocaleString('pt-BR')} pares</div>
                    <div>{p.ops} OP · {p.taloes} talões</div>
                  </div>
                </label>
              </li>
            );
          })}
        </ul>
        <DialogFooter className="flex-col gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" className="min-h-11" onClick={marcarTodos} disabled={!todos.length} aria-pressed={tudoMarcado}>
            {tudoMarcado ? 'Desmarcar todos' : `Todos em produção (${todos.length})`}
          </Button>
          <Button
            type="button"
            variant="outline"
            className="min-h-11 gap-1.5"
            onClick={() => gerar('pdf')}
            disabled={!ordem.length}
            data-acao="relatorio-baixar-pdf"
          >
            <DownloadSimple className="h-4 w-4" aria-hidden /> Baixar PDF ({ordem.length})
          </Button>
          <Button type="button" className="min-h-11 gap-1.5" onClick={() => gerar('imprimir')} disabled={!ordem.length} data-acao="relatorio-imprimir">
            <Printer className="h-4 w-4" aria-hidden /> Imprimir ficha{ordem.length > 1 ? 's' : ''} ({ordem.length})
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
