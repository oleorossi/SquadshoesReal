import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useFichaAcompanhamento } from '@/hooks/useFichaAcompanhamento';
import { montarFichaAcompanhamento, paginarFicha } from '@/lib/fichaAcompanhamento';
import { CSS_FICHA_ACOMPANHAMENTO, FolhaFichaAcompanhamento } from '@/components/taloes/FichaAcompanhamentoPrintWork';

/**
 * Ficha de acompanhamento do pedido (A4 paisagem) — janela própria de impressão,
 * sem a UI do app. `?pv=PV-00255`. Só leitura: abrir, imprimir ou baixar o PDF
 * não grava nada.
 */
export default function ImprimirAcompanhamentoPedido() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const pv = (params.get('pv') ?? '').trim().toUpperCase();
  const auto = params.get('auto') === '1';
  const { data, isLoading, error, dataUpdatedAt } = useFichaAcompanhamento(pv);
  // "Situação em" = hora em que os dados foram lidos.
  const agora = useMemo(() => new Date(dataUpdatedAt || Date.now()).toISOString(), [dataUpdatedAt]);
  const ficha = useMemo(() => (data?.pedido
    ? montarFichaAcompanhamento({ pedido: data.pedido, ops: data.ops, jobs: data.jobs, kitPendente: data.kitPendente, agora })
    : null), [data, agora]);
  const folhas = useMemo(() => (ficha ? paginarFicha(ficha) : []), [ficha]);

  const [escala, setEscala] = useState(1);
  useEffect(() => {
    const medir = () => setEscala(Math.min(1, (window.innerWidth - 16) / 1150));
    medir();
    window.addEventListener('resize', medir);
    return () => window.removeEventListener('resize', medir);
  }, []);

  useEffect(() => {
    const antes = document.title;
    document.title = `Ficha de acompanhamento · ${pv || 'pedido'}`;
    return () => { document.title = antes; };
  }, [pv]);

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
  const baixarPdf = useCallback(async () => {
    const els = [...document.querySelectorAll<HTMLElement>('.ficha-acomp-folhas .folha-acomp')];
    if (!els.length) return;
    let fix: HTMLStyleElement | null = null;
    try {
      setGerandoPdf(`Gerando PDF… 0/${els.length}`);
      const [{ default: html2canvas }, { default: jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
      const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape', compress: true });
      const ios = /iPad|iPhone|iPod/.test(navigator.userAgent);
      // Mesmo ajuste da impressão de talões: o preflight (img block) desloca a linha de base no html2canvas.
      fix = document.createElement('style');
      fix.textContent = 'img { display: inline-block; }';
      document.head.appendChild(fix);
      for (let i = 0; i < els.length; i += 1) {
        setGerandoPdf(`Gerando PDF… ${i + 1}/${els.length}`);
        const canvas = await html2canvas(els[i], {
          scale: ios ? 1.5 : 2,
          useCORS: true,
          backgroundColor: '#ffffff',
          logging: false,
          onclone: (doc) => {
            const st = doc.createElement('style');
            st.textContent = '.ficha-acomp-folhas { zoom: 1 !important; }';
            doc.head.appendChild(st);
          },
        });
        if (i > 0) pdf.addPage('a4', 'landscape');
        const h = Math.min(210, (canvas.height / canvas.width) * 297);
        pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, 297, h);
      }
      pdf.save(`ficha-acompanhamento-${pv}.pdf`);
    } catch (e) {
      window.alert(`Não foi possível gerar o PDF: ${(e as Error).message}. Use "Imprimir" e escolha "Salvar como PDF".`);
    } finally {
      fix?.remove();
      setGerandoPdf(null);
    }
  }, [pv]);

  const carregando = isLoading && !!pv;
  const vazio = !carregando && !ficha;
  const resumo = ficha
    ? `${ficha.blocos.length} OP(s) · ${ficha.totalTaloes} talões · ${ficha.totalPares.toLocaleString('pt-BR')} pares · ${folhas.length} folha(s) A4 paisagem`
    : '';

  return (
    <div className="min-h-screen bg-white text-black">
      <style>{CSS_FICHA_ACOMPANHAMENTO}</style>
      <div
        className="impressao-barra sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b border-neutral-300 bg-white px-3 py-2"
        style={{ paddingTop: 'max(0.5rem, env(safe-area-inset-top))' }}
      >
        <button type="button" onClick={voltar} className="min-h-11 rounded-md border border-neutral-400 px-3 text-sm font-medium">
          ← Voltar
        </button>
        <div className="min-w-0 flex-1 text-sm">
          <div className="font-semibold">Ficha de acompanhamento · {pv || '—'}</div>
          <div className="text-xs leading-tight text-neutral-600">
            {carregando ? 'Carregando o pedido…' : vazio ? 'Nada para imprimir' : resumo}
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
      {error && (
        <div role="alert" className="impressao-barra m-3 rounded-md bg-red-100 p-3 text-sm text-red-700">
          Não foi possível carregar o pedido: {(error as Error).message}
        </div>
      )}
      {!pv && (
        <div className="impressao-barra m-3 rounded-md border border-neutral-300 p-4 text-sm">
          Abra a ficha a partir do pedido (Imprimir / Documentos › Ficha de acompanhamento) ou dos Talões.
        </div>
      )}
      {pv && vazio && !error && (
        <div className="impressao-barra m-3 rounded-md border border-neutral-300 p-4 text-sm">
          Pedido {pv} não encontrado.
        </div>
      )}
      {ficha && (
        <div className="ficha-acomp-folhas" style={{ '--escala-folha': escala } as CSSProperties}>
          {folhas.map((f) => <FolhaFichaAcompanhamento key={f.numero} ficha={ficha} folha={f} totalFolhas={folhas.length} />)}
        </div>
      )}
    </div>
  );
}
