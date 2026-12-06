import { useEffect, useMemo, useState } from 'react';
import { Printer, X } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { codigoTalao, type TalaoOp } from '@/lib/taloes';
import type { TalaoParaImprimir } from '@/lib/taloesImpressao';
import {
  FORMATOS, ORDENS, folhasPorFormato, lerFormato, lerOrdem, ordenarItens, totalPares,
  type FormatoImpressao, type OrdemImpressao,
} from '@/lib/taloesResumo';

const CHAVE_FORMATO = 'taloes.impressao.formato';
const CHAVE_ORDEM = 'taloes.impressao.ordem';

function lerPreferencia<T>(chave: string, ler: (v: string | null) => T): T {
  try {
    return ler(typeof localStorage !== 'undefined' ? localStorage.getItem(chave) : null);
  } catch {
    return ler(null);
  }
}
function gravarPreferencia(chave: string, v: string) {
  try {
    localStorage.setItem(chave, v);
  } catch {
    /* modo privado: segue sem lembrar */
  }
}

export interface PreviaImpressaoDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  ops: TalaoOp[];
  /** códigos dos talões que vão para o papel (06199-T01…) */
  codigos: string[];
  /** tira talões da impressão (desmarca) */
  onRemover: (codigos: string[]) => void;
  onConfirmar: (codigos: string[], formato: FormatoImpressao, ordem: OrdemImpressao) => void;
}

/**
 * Prévia antes de abrir a impressão: quantos talões, pares e folhas; o que imprimir
 * (folha de cada talão, resumo do lote ou os dois), a ordem dos talões no papel e a
 * lista por OP para tirar o que não vai. A escolha de formato e ordem fica lembrada.
 */
export function PreviaImpressaoDialog({ open, onOpenChange, ops, codigos, onRemover, onConfirmar }: PreviaImpressaoDialogProps) {
  const [formato, setFormato] = useState<FormatoImpressao>(() => lerPreferencia(CHAVE_FORMATO, lerFormato));
  const [ordem, setOrdem] = useState<OrdemImpressao>(() => lerPreferencia(CHAVE_ORDEM, lerOrdem));
  useEffect(() => gravarPreferencia(CHAVE_FORMATO, formato), [formato]);
  useEffect(() => gravarPreferencia(CHAVE_ORDEM, ordem), [ordem]);

  const itens = useMemo(() => {
    const set = new Set(codigos);
    const out: TalaoParaImprimir[] = [];
    for (const op of ops) {
      for (const l of op.lots.slice().sort((a, b) => a.n - b.n)) {
        const codigo = codigoTalao(op.op, l.n);
        if (set.has(codigo)) out.push({ op, talao: l, codigo });
      }
    }
    return ordenarItens(out, ordem);
  }, [ops, codigos, ordem]);
  const folhas = useMemo(() => folhasPorFormato(itens), [itens]);
  const pares = totalPares(itens);

  const grupos = useMemo(() => {
    const out: { op: TalaoOp; itens: TalaoParaImprimir[] }[] = [];
    for (const it of itens) {
      const ultimo = out[out.length - 1];
      if (ultimo && ultimo.op.order_id === it.op.order_id) ultimo.itens.push(it);
      else out.push({ op: it.op, itens: [it] });
    }
    return out;
  }, [itens]);

  const vazio = itens.length === 0;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92dvh] w-[calc(100vw-1rem)] max-w-3xl flex-col gap-3 p-4 sm:p-5" data-previa-impressao>
        <DialogHeader className="text-left">
          <DialogTitle>Prévia da impressão</DialogTitle>
          <DialogDescription>
            {vazio
              ? 'Nenhum talão na impressão. Feche e marque os talões na lista.'
              : `${itens.length} ${itens.length === 1 ? 'talão' : 'talões'} de ${grupos.length} ${grupos.length === 1 ? 'OP' : 'OPs'}, ${pares.toLocaleString('pt-BR')} pares.`}
          </DialogDescription>
        </DialogHeader>

        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 text-sm font-semibold">O que imprimir</legend>
          <div role="radiogroup" aria-label="O que imprimir" className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
            {FORMATOS.map((f) => (
              <button
                key={f.id}
                type="button"
                role="radio"
                aria-checked={formato === f.id}
                onClick={() => setFormato(f.id)}
                data-formato={f.id}
                className={`min-h-14 rounded-md border px-3 py-2 text-left ${formato === f.id ? 'border-foreground bg-foreground text-background' : 'border-border bg-background'}`}
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className="font-semibold">{f.label}</span>
                  <span className="font-mono text-sm">{folhas[f.id]} {folhas[f.id] === 1 ? 'folha' : 'folhas'}</span>
                </span>
                <span className={`block text-xs ${formato === f.id ? 'opacity-80' : 'text-muted-foreground'}`}>{f.detalhe}</span>
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="flex flex-wrap items-center gap-1.5">
          <legend className="mb-1 text-sm font-semibold">Ordem dos talões no papel</legend>
          <div role="radiogroup" aria-label="Ordem dos talões" className="flex flex-wrap gap-1.5">
            {ORDENS.map((o) => (
              <button
                key={o.id}
                type="button"
                role="radio"
                aria-checked={ordem === o.id}
                onClick={() => setOrdem(o.id)}
                data-ordem={o.id}
                className={`min-h-11 rounded-md border px-3 text-sm font-medium ${ordem === o.id ? 'border-foreground bg-foreground text-background' : 'border-border bg-background'}`}
              >
                {o.label}
              </button>
            ))}
          </div>
        </fieldset>

        <div className="min-h-0 flex-1 overflow-y-auto rounded-md border border-border" aria-label="Talões na impressão">
          {grupos.map((g) => (
            <div key={g.op.order_id} className="border-b border-border p-2 last:border-b-0" data-previa-op={g.op.op}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 text-sm">
                  <span className="font-mono font-bold">{g.op.op.replace(/^OP-\d{4}-/, 'OP ')}</span>{' '}
                  <span className="font-semibold">{g.op.ref} {g.op.color}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {g.op.pv}
                    {g.op.client ? `, ${g.op.client}` : ''}. {g.itens.length} de {g.op.lots.length} talões,{' '}
                    {g.itens.reduce((s, i) => s + i.talao.quantity, 0).toLocaleString('pt-BR')} pares
                  </span>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  className="h-11 shrink-0 px-2 text-xs"
                  onClick={() => onRemover(g.itens.map((i) => i.codigo))}
                  aria-label={`Tirar a ${g.op.op} da impressão`}
                >
                  Tirar OP
                </Button>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {g.itens.map((i) => (
                  <span key={i.codigo} className="inline-flex min-h-9 items-center gap-1 rounded-md border border-border bg-background pl-2 font-mono text-xs font-bold">
                    {i.codigo}
                    <span className="font-sans font-normal text-muted-foreground">{i.talao.quantity} p</span>
                    <button
                      type="button"
                      className="flex h-9 w-9 items-center justify-center rounded-md hover:bg-muted"
                      onClick={() => onRemover([i.codigo])}
                      aria-label={`Tirar o talão ${i.codigo} da impressão`}
                      data-tirar-talao={i.codigo}
                    >
                      <X className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>

        <DialogFooter className="flex-row gap-2 sm:justify-end">
          <Button type="button" variant="outline" className="h-12 flex-1 sm:h-10 sm:flex-none" onClick={() => onOpenChange(false)}>
            Voltar à lista
          </Button>
          <Button
            type="button"
            className="h-12 flex-1 gap-1.5 sm:h-10 sm:flex-none"
            disabled={vazio}
            autoFocus
            onClick={() => onConfirmar(itens.map((i) => i.codigo), formato, ordem)}
            data-acao="abrir-impressao"
          >
            <Printer className="h-4 w-4" aria-hidden />
            Imprimir {folhas[formato]} {folhas[formato] === 1 ? 'folha' : 'folhas'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
