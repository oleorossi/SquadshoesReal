import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useFichasAcompanhamento, type SelecaoFichas } from '@/hooks/useFichaAcompanhamento';
import { montarFichaAcompanhamento, paginarFicha } from '@/lib/fichaAcompanhamento';
import { CSS_FICHA_ACOMPANHAMENTO, FolhaFichaAcompanhamento } from '@/components/taloes/FichaAcompanhamentoPrintWork';
import {
  baixarArquivo,
  compartilharArquivo,
  ehIOS,
  gerarPdfDasFolhas,
  nomePdfFicha,
  podeCompartilharArquivo,
} from '@/lib/pdfFichaAcompanhamento';

/**
 * Ficha de acompanhamento do pedido (A4 paisagem) — janela própria de impressão,
 * sem a UI do app. `?pv=PV-00255`, `?pv=PV-00255,PV-00257` (em sequência) ou
 * `?todos=1` (Relatório do encarregado: todos os pedidos com talões em produção).
 * `&auto=1` abre o diálogo de impressão; `&baixar=1` gera o arquivo .pdf
 * (A4 paisagem, mesmo layout) para salvar e imprimir depois.
 * Só leitura: abrir, imprimir ou baixar o PDF não grava nada.
 */
export default function ImprimirAcompanhamentoPedido() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const pvParam = params.get('pv') ?? '';
  const todos = params.get('todos') === '1';
  const pvs = useMemo(() => pvParam.split(',').map((p) => p.trim().toUpperCase()).filter(Boolean), [pvParam]);
  const pv = todos ? 'todos em produção' : pvs.join(', ');
  const sel = useMemo<SelecaoFichas | null>(() => (todos ? { todos: true } : pvs.length ? { pvs } : null), [todos, pvs]);
  const auto = params.get('auto') === '1';
  const baixarAuto = params.get('baixar') === '1';
  const { data, isLoading, error, dataUpdatedAt } = useFichasAcompanhamento(sel);
  // "Situação em" = hora em que os dados foram lidos.
  const agora = useMemo(() => new Date(dataUpdatedAt || Date.now()).toISOString(), [dataUpdatedAt]);
  const fichas = useMemo(() => (data ?? [])
    .filter((d) => d.pedido)
    .map((d) => {
      const ficha = montarFichaAcompanhamento({ pedido: d.pedido!, ops: d.ops, jobs: d.jobs, kitPendente: d.kitPendente, itens: d.itens, vinculos: d.vinculos, agora });
      return { ficha, folhas: paginarFicha(ficha) };
    }), [data, agora]);
  const folhas = useMemo(() => fichas.flatMap((f) => f.folhas), [fichas]);
  // Só depois de ler: enquanto carrega, `data` ainda não existe e todos os PVs
  // pareciam "não encontrados".
  const naoAchados = useMemo(
    () => (todos || !data ? [] : pvs.filter((p) => !data.some((d) => d.pedido?.order_number === p))),
    [todos, pvs, data],
  );

  const [escala, setEscala] = useState(1);
  useEffect(() => {
    const medir = () => setEscala(Math.min(1, (window.innerWidth - 16) / 1150));
    medir();
    window.addEventListener('resize', medir);
    return () => window.removeEventListener('resize', medir);
  }, []);

  useEffect(() => {
    const antes = document.title;
    document.title = `${todos || pvs.length > 1 ? 'Relatório do encarregado' : 'Ficha de acompanhamento'} · ${pv || 'pedido'}`;
    return () => { document.title = antes; };
  }, [pv, todos, pvs.length]);

  const [pronto, setPronto] = useState(false);
  useEffect(() => {
    if (!folhas.length) return;
    let vivo = true;
    setPronto(false);
    const imgs = [...document.querySelectorAll<HTMLImageElement>('.ficha-acomp-folhas img')];
    void Promise.all(imgs.map((img) => (img.complete ? Promise.resolve() : new Promise<void>((r) => { img.onload = () => r(); img.onerror = () => r(); }))))
      .then(() => { if (vivo) setPronto(true); });
    return () => { vivo = false; };
  }, [folhas]);
  const [autoFeito, setAutoFeito] = useState(false);
  useEffect(() => {
    if (!auto || !pronto || autoFeito) return;
    setAutoFeito(true);
    setTimeout(() => window.print(), 150);
  }, [auto, pronto, autoFeito]);

  const voltar = useCallback(() => {
    if (window.opener && !window.opener.closed) { window.close(); return; }
    if (window.history.length > 1) navigate(-1);
    else navigate('/producao/taloes');
  }, [navigate]);

  const [gerandoPdf, setGerandoPdf] = useState<string | null>(null);
  const [pdfPronto, setPdfPronto] = useState<{ blob: Blob; nome: string; url: string } | null>(null);
  useEffect(() => () => { if (pdfPronto) URL.revokeObjectURL(pdfPronto.url); }, [pdfPronto]);
  const ios = useMemo(() => ehIOS(), []);
  const baixarPdf = useCallback(async () => {
    const els = [...document.querySelectorAll<HTMLElement>('.ficha-acomp-folhas .folha-acomp')];
    if (!els.length || !sel) return;
    try {
      const blob = await gerarPdfDasFolhas(els, (f, t) => setGerandoPdf(`Gerando PDF… ${f}/${t}`));
      const nome = nomePdfFicha(sel, agora);
      setPdfPronto({ blob, nome, url: URL.createObjectURL(blob) });
      // No Mac/desktop o download sai direto; no iPhone o toque já expirou,
      // então a barra "PDF pronto" pede um toque para salvar/compartilhar.
      if (!ios) baixarArquivo(blob, nome);
    } catch (e) {
      window.alert(`Não foi possível gerar o PDF: ${(e as Error).message}. Use "Imprimir" e escolha "Salvar como PDF".`);
    } finally {
      setGerandoPdf(null);
    }
  }, [sel, agora, ios]);
  const [baixarFeito, setBaixarFeito] = useState(false);
  useEffect(() => {
    if (!baixarAuto || !pronto || baixarFeito) return;
    setBaixarFeito(true);
    setTimeout(() => void baixarPdf(), 150);
  }, [baixarAuto, pronto, baixarFeito, baixarPdf]);
  const salvarOuCompartilhar = useCallback(async () => {
    if (!pdfPronto) return;
    try {
      if (podeCompartilharArquivo(pdfPronto.blob, pdfPronto.nome)) await compartilharArquivo(pdfPronto.blob, pdfPronto.nome);
      else baixarArquivo(pdfPronto.blob, pdfPronto.nome);
    } catch {
      baixarArquivo(pdfPronto.blob, pdfPronto.nome);
    }
  }, [pdfPronto]);

  const carregando = isLoading && !!sel;
  const vazio = !carregando && !error && fichas.length === 0;
  const ops = fichas.reduce((s, f) => s + f.ficha.blocos.length, 0);
  const taloes = fichas.reduce((s, f) => s + f.ficha.totalTaloes, 0);
  const pares = fichas.reduce((s, f) => s + f.ficha.totalPares, 0);
  const resumo = fichas.length
    ? `${fichas.length} pedido(s) · ${ops} OP(s) · ${taloes} talões · ${pares.toLocaleString('pt-BR')} pares · ${folhas.length} folha(s) A4 paisagem`
    : '';

  return (
    <div className="ficha-acomp-raiz min-h-screen bg-white text-black">
      <style>{CSS_FICHA_ACOMPANHAMENTO}</style>
      <div
        className="impressao-barra sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b border-neutral-300 bg-white px-3 py-2"
        style={{ paddingTop: 'max(0.5rem, env(safe-area-inset-top))' }}
      >
        <button type="button" onClick={voltar} className="min-h-11 rounded-md border border-neutral-400 px-3 text-sm font-medium">
          ← Voltar
        </button>
        <div className="min-w-0 flex-1 text-sm">
          <div className="font-semibold">{todos || pvs.length > 1 ? 'Relatório do encarregado' : 'Ficha de acompanhamento'} · {pv || '—'}</div>
          <div className="text-xs leading-tight text-neutral-600">
            {carregando ? (todos ? 'Carregando os pedidos em produção…' : pvs.length > 1 ? `Carregando ${pvs.length} pedidos…` : 'Carregando o pedido…') : vazio ? 'Nada para imprimir' : resumo}
          </div>
        </div>
        <button
          type="button"
          disabled={carregando || vazio || !!gerandoPdf}
          onClick={() => window.print()}
          className="min-h-11 rounded-md bg-black px-4 text-sm font-semibold text-white disabled:opacity-40"
          data-acao="imprimir"
        >
          Imprimir
        </button>
        <button
          type="button"
          disabled={carregando || vazio || !!gerandoPdf}
          onClick={() => void baixarPdf()}
          className="min-h-11 rounded-md border border-black px-4 text-sm font-semibold disabled:opacity-40"
          data-acao="baixar-pdf"
        >
          {gerandoPdf ?? 'Baixar PDF'}
        </button>
      </div>
      {pdfPronto && (
        <div
          role="status"
          className="impressao-barra flex flex-wrap items-center gap-2 border-b border-neutral-300 bg-neutral-100 px-3 py-2 text-sm"
          data-pdf-pronto={pdfPronto.nome}
        >
          <div className="min-w-0 flex-1">
            <div className="font-semibold">PDF pronto: {pdfPronto.nome}</div>
            <div className="text-xs leading-tight text-neutral-600">
              {ios
                ? 'Toque em "Salvar / Compartilhar" e escolha "Salvar em Arquivos" (ou "Imprimir"). Depois é só abrir o arquivo e imprimir.'
                : `Salvo em Downloads (${pdfPronto.nome}). Abra o arquivo e imprima direto na impressora (A4 paisagem).`}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void salvarOuCompartilhar()}
            className="min-h-11 rounded-md bg-black px-4 text-sm font-semibold text-white"
            data-acao="salvar-pdf"
          >
            {ios ? 'Salvar / Compartilhar' : 'Baixar de novo'}
          </button>
          <a
            href={pdfPronto.url}
            download={pdfPronto.nome}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center rounded-md border border-black px-4 text-sm font-semibold"
            data-acao="abrir-pdf"
          >
            Abrir PDF
          </a>
        </div>
      )}
      {error && (
        <div role="alert" className="impressao-barra m-3 rounded-md bg-red-100 p-3 text-sm text-red-700">
          Não foi possível carregar o pedido: {(error as Error).message}
        </div>
      )}
      {!sel && (
        <div className="impressao-barra m-3 rounded-md border border-neutral-300 p-4 text-sm">
          Abra a ficha a partir do pedido (Imprimir / Documentos › Ficha de acompanhamento) ou dos Talões.
        </div>
      )}
      {sel && vazio && !error && (
        <div className="impressao-barra m-3 rounded-md border border-neutral-300 p-4 text-sm">
          {todos ? 'Nenhum pedido com talões em produção.' : `Pedido ${pv} não encontrado.`}
        </div>
      )}
      {!vazio && naoAchados.length > 0 && (
        <div className="impressao-barra m-3 rounded-md border border-neutral-300 p-3 text-sm">
          Não encontrado: {naoAchados.join(', ')}.
        </div>
      )}
      {fichas.length > 0 && (
        <div className="ficha-acomp-folhas" style={{ '--escala-folha': escala } as CSSProperties}>
          {fichas.map(({ ficha, folhas: fl }) => fl.map((f) => (
            <FolhaFichaAcompanhamento key={`${ficha.pedido.order_number}-${f.numero}`} ficha={ficha} folha={f} totalFolhas={fl.length} />
          )))}
        </div>
      )}
    </div>
  );
}
