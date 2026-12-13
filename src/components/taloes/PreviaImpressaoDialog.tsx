import { useEffect, useMemo, useState } from 'react';
import { CircleNotch, FilePdf, Printer, X } from '@phosphor-icons/react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { codigoTalao, fotoTalao, type TalaoOp } from '@/lib/taloes';
import { urlFotoImpressao } from '@/lib/fotoImpressao';
import { AvancoResumoElgin } from '@/components/taloes/EtiquetaResumoElginPrintWork';
import {
  ETIQUETA_RESUMO_PAGINA_MM, gerarPdfResumoElgin, nomeArquivoResumoElgin, planejarEtiquetasElgin,
} from '@/lib/etiquetaResumoTalaoElgin';
import { paresDeEtiquetas } from '@/lib/etiquetaTalaoElgin';
import { resumoFichasDoTalao } from '@/lib/talaoCorrugados';
import type { TalaoParaImprimir } from '@/lib/taloesImpressao';
import {
  FORMATOS, ORDENS, folhasPorFormato, formatoA4, lerOrdem, ordenarItens, totalPares,
  type FormatoImpressao, type OrdemImpressao,
} from '@/lib/taloesResumo';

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
  /** Só os formatos em A4 (a Elgin gera o PDF das etiquetas aqui mesmo). */
  onConfirmar: (codigos: string[], formato: Exclude<FormatoImpressao, 'elgin'>, ordem: OrdemImpressao) => void;
}

/**
 * Prévia antes de abrir a impressão: quantos talões, pares e folhas; o que imprimir
 * (folha de cada talão, resumo do lote ou os dois), a ordem dos talões no papel e a
 * lista por OP para tirar o que não vai. A escolha de formato e ordem fica lembrada.
 */
export function PreviaImpressaoDialog({ open, onOpenChange, ops, codigos, onRemover, onConfirmar }: PreviaImpressaoDialogProps) {
  // O formato NÃO fica lembrado: todo começo é "folha de cada talão" (1 talão por folha, com a foto
  // da referência). Só a ordem é lembrada.
  const [formato, setFormato] = useState<FormatoImpressao>('folhas');
  const [gerandoElgin, setGerandoElgin] = useState(false);
  const [ordem, setOrdem] = useState<OrdemImpressao>(() => lerPreferencia(CHAVE_ORDEM, lerOrdem));
  useEffect(() => { if (open) setFormato('folhas'); }, [open]);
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
  const fichas = useMemo(() => itens.reduce((s, i) => s + resumoFichasDoTalao(i.op, i.talao).fichas, 0), [itens]);

  const grupos = useMemo(() => {
    const out: { op: TalaoOp; itens: TalaoParaImprimir[] }[] = [];
    for (const it of itens) {
      const ultimo = out[out.length - 1];
      if (ultimo && ultimo.op.order_id === it.op.order_id) ultimo.itens.push(it);
      else out.push({ op: it.op, itens: [it] });
    }
    return out;
  }, [itens]);

  // Aquece o cache das fotos das referências enquanto a prévia está aberta: a janela de
  // impressão (mesma origem) reaproveita e a folha não espera a foto baixar.
  const urlsFotos = useMemo(() => [...new Set(
    grupos.map((g) => urlFotoImpressao(fotoTalao(g.op).url)).filter((u): u is string => !!u),
  )], [grupos]);
  useEffect(() => {
    if (!open) return;
    for (const u of urlsFotos) {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.src = u;
    }
  }, [open, urlsFotos]);

  const planoElgin = useMemo(() => planejarEtiquetasElgin(itens), [itens]);
  const etiquetas = planoElgin.etiquetas;
  const avancos = useMemo(() => paresDeEtiquetas(etiquetas), [etiquetas]);
  const gerarElgin = async () => {
    if (!etiquetas.length) return;
    setGerandoElgin(true);
    try {
      const doc = await gerarPdfResumoElgin(etiquetas);
      const { deliverJsPdf } = await import('@/lib/pdfDelivery');
      deliverJsPdf(doc, nomeArquivoResumoElgin(itens), 'Resumo do lote · Elgin');
      toast.success(`${etiquetas.length} etiqueta(s) · ${avancos.length} avanço(s) de ${ETIQUETA_RESUMO_PAGINA_MM.largura} × ${ETIQUETA_RESUMO_PAGINA_MM.altura} mm`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível gerar o PDF da Elgin.');
    } finally {
      setGerandoElgin(false);
    }
  };

  const vazio = itens.length === 0;
  const naElgin = formato === 'elgin';
  const unidade = (f: FormatoImpressao) => (f === 'elgin'
    ? `${folhas.elgin} ${folhas.elgin === 1 ? 'etiqueta' : 'etiquetas'}`
    : `${folhas[f]} ${folhas[f] === 1 ? 'folha' : 'folhas'}`);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92dvh] w-[calc(100vw-1rem)] max-w-3xl flex-col gap-3 p-4 sm:p-5" data-previa-impressao>
        <DialogHeader className="text-left">
          <DialogTitle>Prévia da impressão</DialogTitle>
          <DialogDescription>
            {vazio
              ? 'Nenhum talão na impressão. Feche e marque os talões na lista.'
              : `${fichas} ${fichas === 1 ? 'ficha' : 'fichas'}, ${itens.length} ${itens.length === 1 ? 'talão' : 'talões'} de ${grupos.length} ${grupos.length === 1 ? 'OP' : 'OPs'}, ${pares.toLocaleString('pt-BR')} pares.`}
          </DialogDescription>
        </DialogHeader>

        {!vazio && (
          <div className="grid grid-cols-3 gap-2" data-resumo-previa>
            {[
              [String(fichas), fichas === 1 ? 'ficha' : 'fichas'],
              [String(itens.length), itens.length === 1 ? 'talão' : 'talões'],
              [String(naElgin ? folhas.elgin : folhas[formato]), naElgin ? (folhas.elgin === 1 ? 'etiqueta' : 'etiquetas') : (folhas[formato] === 1 ? 'página' : 'páginas')],
            ].map(([n, rotulo]) => (
              <div key={rotulo} className="rounded-md border border-border bg-muted/40 px-2 py-1.5 text-center">
                <div className="font-mono text-2xl font-extrabold leading-none tabular-nums">{n}</div>
                <div className="mt-0.5 text-xs text-muted-foreground">{rotulo}</div>
              </div>
            ))}
          </div>
        )}

        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 text-sm font-semibold">O que imprimir</legend>
          <div role="radiogroup" aria-label="O que imprimir" className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {FORMATOS.map((f) => (
              <button
                key={f.id}
                type="button"
                role="radio"
                aria-checked={formato === f.id}
                onClick={() => setFormato(f.id)}
                data-formato={f.id}
                className={`min-h-12 rounded-md border px-3 py-2 text-left ${formato === f.id ? 'border-foreground bg-foreground text-background' : 'border-border bg-background'}`}
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className="font-semibold">{f.label}</span>
                  <span className="font-mono text-sm">{unidade(f.id)}</span>
                </span>
                <span className={`text-xs ${formato === f.id ? 'opacity-80' : 'text-muted-foreground'}`}>{f.detalhe}</span>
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

        {naElgin && !vazio && (
          <div className="flex flex-col gap-2 rounded-md border border-border bg-muted/40 p-2" data-previa-elgin>
            {planoElgin.avisos.length > 0 && (
              <div role="alert" data-aviso-elgin className="rounded-md bg-amber-500/10 px-2 py-1.5 text-xs leading-relaxed text-amber-600">
                {planoElgin.avisos.map((a) => <p key={a.op}>{a.texto}</p>)}
              </div>
            )}
            {etiquetas.length > 0 && (
            <div className="flex flex-col items-center gap-1.5 overflow-x-auto rounded-md bg-muted p-2">
              {avancos.slice(0, 2).map((par) => (
                <div key={`${par[0].op}-${par[0].ficha}`}>
                  <div className="sm:hidden"><AvancoResumoElgin par={par} px={2.7} /></div>
                  <div className="hidden sm:block"><AvancoResumoElgin par={par} px={3.6} /></div>
                </div>
              ))}
              {avancos.length > 2 && <p className="text-xs text-muted-foreground">… e mais {avancos.length - 2} avanço(s) no arquivo.</p>}
            </div>
            )}
            <p className="hidden text-xs leading-relaxed text-muted-foreground sm:block">
              PDF de {ETIQUETA_RESUMO_PAGINA_MM.largura} × {ETIQUETA_RESUMO_PAGINA_MM.altura} mm (2 etiquetas 50 × 30 lado a lado), o mesmo padrão das etiquetas do talão.
              No Mac: abra o PDF › Imprimir › Elgin L42 Pro › papel {ETIQUETA_RESUMO_PAGINA_MM.largura} × {ETIQUETA_RESUMO_PAGINA_MM.altura} mm › escala 100%.
            </p>
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto rounded-md border border-border" aria-label="Talões na impressão">
          {grupos.map((g) => (
            <div key={g.op.order_id} className="border-b border-border p-2 last:border-b-0" data-previa-op={g.op.op}>
              <div className="flex items-start justify-between gap-2">
                <MiniaturaFoto op={g.op} />
                <div className="min-w-0 flex-1 text-sm">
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
            disabled={vazio || gerandoElgin || (naElgin && etiquetas.length === 0)}
            autoFocus
            onClick={() => (naElgin ? void gerarElgin() : onConfirmar(itens.map((i) => i.codigo), formatoA4(formato), ordem))}
            data-acao={naElgin ? 'gerar-elgin' : 'abrir-impressao'}
          >
            {naElgin ? (gerandoElgin ? <CircleNotch className="h-4 w-4 animate-spin" aria-hidden /> : <FilePdf className="h-4 w-4" aria-hidden />) : <Printer className="h-4 w-4" aria-hidden />}
            {naElgin ? `Gerar ${unidade('elgin')} (PDF)` : `Imprimir ${unidade(formato)}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Foto da referência (cor exata, senão a da referência) em miniatura; sem foto, um quadro discreto. */
function MiniaturaFoto({ op }: { op: TalaoOp }) {
  const foto = fotoTalao(op);
  const url = urlFotoImpressao(foto.url, 120);
  return (
    <div
      className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-card"
      data-previa-foto={foto.match}
      title={foto.match === 'fallback' ? 'Foto da referência (a cor não tem foto própria)' : foto.match === 'missing' ? 'Sem foto cadastrada' : undefined}
    >
      {url ? (
        <img src={url} alt={`${op.ref ?? ''} ${op.color ?? ''}`.trim()} loading="lazy" decoding="async" className="h-full w-full object-contain" />
      ) : (
        <span className="px-0.5 text-center text-[9px] leading-tight text-muted-foreground">sem foto</span>
      )}
    </div>
  );
}
