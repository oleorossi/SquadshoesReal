import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ResumoTaloesPrint } from '@/components/taloes/ResumoTaloesPrintWork';
import {
  FORMATOS, ORDENS, folhasPorFormato, lerFormato, lerOrdem, ordenarItens, type FormatoImpressao, type OrdemImpressao,
} from '@/lib/taloesResumo';
import { FichaCorteSemanaPrint, FolhaTalaoA4 } from '@/components/taloes/FichasTalaoPrintWork';
import { useTaloesPainel } from '@/hooks/useTaloes';
import { useTaloesTirasCorte } from '@/hooks/useCorteTiras';
import { useTaloesNavalhas } from '@/hooks/useTaloesNavalhas';
import { previaCompleta } from '@/lib/taloesPrevia';
import { cssImpressaoTaloes, lerSelecaoDaUrl, resolverSelecao, type TalaoParaImprimir } from '@/lib/taloesImpressao';
import { canonicalStage, type TalaoOp } from '@/lib/taloes';
import { FolhaCartoesA4 } from '@/components/taloes/CartaoTalaoA4PrintWork';
import { cartoesA4, folhasDeCartoes } from '@/lib/talaoCorrugados';
import { folhasDoTalao } from '@/lib/taloesLayout';
import { FolhasMarcacaoFichas } from '@/components/taloes/MarcacaoFichasPrintWork';
import { documentosMarcacao, setorPreferido, setoresDaSelecao } from '@/lib/marcacaoFichas';


function nomeArquivo(params: URLSearchParams, itens: TalaoParaImprimir[]): string {
  const tipo = params.get('tipo');
  const base = nomeArquivoTaloes(params, itens);
  if (tipo === 'marcacao') {
    const ops = [...new Set(itens.map((i) => i.op.op.replace(/^OP-\d{4}-/, '')))];
    return `marcacao-fichas-${ops.join('_') || 'op'}.pdf`.slice(0, 120);
  }
  if (tipo === 'cartoes') return base.replace(/^talao|^taloes/, 'cartoes-a4');
  if (tipo === 'pacote') return base.replace(/^talao|^taloes/, 'pacote-talao');
  const formato = lerFormato(params.get('formato'));
  if (formato === 'resumo') return base.replace(/^talao|^taloes/, 'resumo-taloes');
  if (formato === 'ambos') return base.replace(/^talao|^taloes/, 'resumo-e-taloes');
  return base;
}

function nomeArquivoTaloes(params: URLSearchParams, itens: TalaoParaImprimir[]): string {
  const pvs = params.get('pv');
  if (pvs) return `taloes-${pvs.replace(/,/g, '_')}.pdf`;
  if (itens.length === 1) return `talao-${itens[0].codigo}.pdf`;
  const ops = [...new Set(itens.map((i) => i.op.op.replace(/^OP-\d{4}-/, '')))];
  return `taloes-OP-${ops.join('_')}.pdf`.slice(0, 120);
}

/** Tempo máximo esperando as fotos: passou disso, imprime mesmo assim (a folha mostra o quadro "sem foto"). */
const ESPERA_FOTOS_MS = 6000;

/**
 * Espera as fotos das sandálias carregarem e decodificarem (senão a folha sai sem imagem).
 * Se a versão reduzida falhar, a própria <img> troca para a foto original (onError) e aqui
 * esperamos essa 2ª tentativa também. Devolve quantas fotos não carregaram (para avisar).
 */
async function esperarImagens(root: HTMLElement | null): Promise<number> {
  if (!root) return 0;
  const imgs = [...root.querySelectorAll('img')];
  const falhas = await Promise.all(imgs.map((img) => new Promise<boolean>((resolve) => {
    let tentativas = 0;
    const fim = (falhou: boolean) => { clearTimeout(t); resolve(falhou); };
    const t = setTimeout(() => resolve(!(img.complete && img.naturalWidth > 0)), ESPERA_FOTOS_MS);
    const ok = () => { void img.decode().catch(() => undefined).finally(() => fim(false)); };
    const erro = () => {
      tentativas += 1;
      // 1ª falha: o onError da ficha já trocou o src pela foto original; espera a nova tentativa.
      if (tentativas < 2 && img.dataset.fotoOriginal && img.dataset.foto === 'original') return;
      fim(true);
    };
    if (img.complete) { if (img.naturalWidth > 0) ok(); else erro(); return; }
    img.addEventListener('load', ok, { once: true });
    img.addEventListener('error', erro);
  })));
  return falhas.filter(Boolean).length;
}

/** Troca a URL das fotos por data: URL (o render em foreignObject não busca imagem externa). */
async function embutirFotos(folhas: HTMLElement[]): Promise<void> {
  const cache = new Map<string, Promise<string | null>>();
  const toData = (url: string) => {
    if (!cache.has(url)) {
      cache.set(url, fetch(url, { mode: 'cors' })
        .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
        .then((b) => new Promise<string>((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.onerror = rej; fr.readAsDataURL(b); }))
        .catch(() => null));
    }
    return cache.get(url)!;
  };
  const imgs = folhas.flatMap((f) => [...f.querySelectorAll('img')]).filter((i) => i.src && !i.src.startsWith('data:'));
  await Promise.all(imgs.map(async (img) => {
    // Versão reduzida falhou → tenta a foto original antes de desistir.
    const d = (await toData(img.src)) ?? (img.dataset.fotoOriginal ? await toData(img.dataset.fotoOriginal) : null);
    if (d) {
      img.src = d;
      await img.decode().catch(() => undefined);
    }
  }));
}

/** Pacote do talão: a folha do talão e, logo atrás, os cartões A4 dele. */
function PacoteDoTalao({ item }: { item: TalaoParaImprimir }) {
  const cartoes = cartoesA4([item]);
  return (
    <>
      <FolhaTalaoA4 op={item.op} talao={item.talao} />
      {folhasDeCartoes(cartoes).map((f, i) => <FolhaCartoesA4 key={`${item.codigo}-c${i}`} cartoes={f} />)}
    </>
  );
}

/**
 * Janela dedicada de impressão dos talões — fora do layout do app (sem sidebar,
 * sem barra inferior do celular). Só lê: não grava nada no banco.
 *
 *   /producao/taloes/imprimir?pv=PV-00250          → pedido inteiro
 *   /producao/taloes/imprimir?op=OP-2026-06199      → OP inteira
 *   /producao/taloes/imprimir?talao=06199-T02,…     → talões escolhidos
 *   &tipo=corte → ficha de corte da semana · &auto=1 → abre o diálogo de impressão
 *   &tipo=cartoes → cartões A4 do talão (Costura Cabedal/Aviamento), 6 por folha
 *   &tipo=pacote → pacote do talão: folha do talão + cartões A4 dele
 *   &tipo=marcacao → folha A4 para riscar ficha a ficha (não lança produção)
 */
export default function ImprimirTaloes() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const previa = params.get('previa') === '1';
  const tipoUrl = params.get('tipo');
  const tipo = tipoUrl === 'corte' || tipoUrl === 'cartoes' || tipoUrl === 'pacote' || tipoUrl === 'marcacao' ? tipoUrl : 'taloes';
  const auto = params.get('auto') === '1';
  const formato = lerFormato(params.get('formato'));
  const ordem = lerOrdem(params.get('ordem'));
  const escolherSetor = useCallback((nome: string) => {
    setParams((prev) => {
      const n = new URLSearchParams(prev);
      n.set('setor', nome);
      return n;
    }, { replace: true });
  }, [setParams]);
  const mudarParam = useCallback((chave: 'formato' | 'ordem', valor: string, padrao: string) => {
    setParams((prev) => {
      const n = new URLSearchParams(prev);
      if (valor === padrao) n.delete(chave);
      else n.set(chave, valor);
      return n;
    }, { replace: true });
  }, [setParams]);

  const { data, isLoading, error } = useTaloesPainel(!previa);
  const base = useMemo<TalaoOp[]>(() => (previa ? previaCompleta().ops : (data ?? [])), [previa, data]);
  const comTiras = useTaloesTirasCorte(base, !previa);
  const ops = useTaloesNavalhas(comTiras, !previa);
  const sel = useMemo(() => lerSelecaoDaUrl(params), [params]);
  const itens = useMemo(() => ordenarItens(resolverSelecao(ops, sel), ordem), [ops, sel, ordem]);
  const folhasFormato = useMemo(() => folhasPorFormato(itens), [itens]);
  const cartoes = useMemo(() => (tipo === 'cartoes' || tipo === 'pacote' ? cartoesA4(itens) : []), [tipo, itens]);
  const opsMarcacao = useMemo(() => {
    const vistas = new Map<string, TalaoOp>();
    for (const item of itens) vistas.set(item.op.order_id, item.op);
    return [...vistas.values()];
  }, [itens]);
  const setoresMarcacao = useMemo(() => setoresDaSelecao(opsMarcacao), [opsMarcacao]);
  const setorMarcacao = useMemo(() => {
    const preferido = setorPreferido(setoresMarcacao, params.get('setor'));
    return setoresMarcacao.find((s) => canonicalStage(s) === canonicalStage(preferido)) ?? preferido;
  }, [setoresMarcacao, params]);
  const docsMarcacao = useMemo(
    () => (tipo === 'marcacao' && setorMarcacao ? documentosMarcacao(itens, setorMarcacao) : []),
    [tipo, itens, setorMarcacao],
  );
  const opsCorte = useMemo(() => {
    if (!sel.pvs?.length && !sel.ops?.length && !sel.taloes?.length) return ops;
    const ids = new Set(itens.map((i) => i.op.order_id));
    return ops.filter((o) => ids.has(o.order_id));
  }, [ops, itens, sel]);

  // Celular/iPad: a folha A4 (794 px em pé, 1123 px deitada) é reduzida na TELA para caber na
  // largura; no papel é 100%. A ficha do talão é paisagem; cartões e ficha de corte, retrato.
  const temPaisagem = tipo === 'taloes' || tipo === 'pacote';
  const larguraFolhaPx = temPaisagem ? 1123 + 32 : 826;
  const [escala, setEscala] = useState(1);
  useEffect(() => {
    const medir = () => setEscala(Math.min(1, (window.innerWidth - 16) / larguraFolhaPx));
    medir();
    window.addEventListener('resize', medir);
    return () => window.removeEventListener('resize', medir);
  }, [larguraFolhaPx]);
  const [pronto, setPronto] = useState(false);
  const [fotosComFalha, setFotosComFalha] = useState(0);
  const [gerandoPdf, setGerandoPdf] = useState<string | null>(null);
  const [autoFeito, setAutoFeito] = useState(false);
  const carregando = !previa && isLoading;
  const vazio = !carregando && (tipo === 'corte' ? opsCorte.length === 0 : tipo === 'cartoes' ? cartoes.length === 0 : itens.length === 0);
  const semFolha = tipo === 'marcacao' && !carregando && !vazio && docsMarcacao.length === 0;

  useEffect(() => {
    const alvo = tipo === 'marcacao'
      ? `Marcação por ficha${setorMarcacao ? ` · ${setorMarcacao}` : ''}`
      : tipo === 'corte' ? 'Ficha de corte' : tipo === 'cartoes' ? 'Cartões A4' : (sel.pvs?.join(', ') || (itens.length === 1 ? itens[0].codigo : `${itens.length} talões`));
    const antes = document.title;
    document.title = tipo === 'marcacao' ? alvo : `Talões · ${alvo}`;
    return () => { document.title = antes; };
  }, [tipo, sel.pvs, itens, setorMarcacao, docsMarcacao]);

  useEffect(() => {
    if (carregando || vazio) return;
    let vivo = true;
    setPronto(false);
    void esperarImagens(document.querySelector('.impressao-folhas') as HTMLElement | null).then((falhas) => {
      if (!vivo) return;
      setFotosComFalha(falhas);
      setPronto(true);
    });
    return () => { vivo = false; };
  }, [carregando, vazio, itens, opsCorte]);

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

  const baixarPdf = useCallback(async () => {
    const folhas = [...document.querySelectorAll<HTMLElement>('.impressao-folhas .folha-talao, .impressao-folhas .folha-impressao')];
    if (!folhas.length) return;
    let fixBaseline: HTMLStyleElement | null = null;
    try {
      setGerandoPdf(`Gerando PDF… 0/${folhas.length}`);
      const [{ default: html2canvas }, { default: jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
      // Cada folha entra no PDF com a orientação que tem na tela/impressão: ficha do talão em
      // A4 paisagem (297 × 210), cartões A4 e ficha de corte em retrato (210 × 297).
      const paisagem = (el: HTMLElement) => el.classList.contains('folha-paisagem');
      const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: paisagem(folhas[0]) ? 'landscape' : 'portrait', compress: true });
      const ios = /iPad|iPhone|iPod/.test(navigator.userAgent);
      await embutirFotos(folhas);
      folhas.forEach((f, i) => f.setAttribute('data-pdf-i', String(i)));
      // html2canvas mede a linha de base do texto no documento REAL com um <img>; o
      // preflight do Tailwind (img { display: block }) quebra essa medida e o texto sai
      // deslocado para baixo. Só durante a captura.
      fixBaseline = document.createElement('style');
      fixBaseline.textContent = 'img { display: inline-block; }';
      document.head.appendChild(fixBaseline);
      for (let i = 0; i < folhas.length; i += 1) {
        setGerandoPdf(`Gerando PDF… ${i + 1}/${folhas.length}`);
        const canvas = await html2canvas(folhas[i], {
          scale: ios ? 1.5 : 2,
          useCORS: true,
          backgroundColor: '#ffffff',
          logging: false,
          // O html2canvas clona o documento INTEIRO a cada página (e lê o estilo de cada nó): com 59
          // folhas, cada captura reprocessava as outras 58 e o tempo crescia ao quadrado. Aqui as
          // outras folhas (e a barra) nem entram no clone: só a folha da vez.
          ignoreElements: (el) => (el.hasAttribute('data-pdf-i')
            ? el.getAttribute('data-pdf-i') !== String(i)
            : el.classList.contains('impressao-barra')),
          onclone: (doc) => {
            // A redução de tela do celular não pode ir para o PDF.
            const st = doc.createElement('style');
            st.textContent = '.impressao-folhas { zoom: 1 !important; }';
            doc.head.appendChild(st);
          },
        });
        const img = canvas.toDataURL('image/jpeg', 0.85);
        const deitada = paisagem(folhas[i]);
        if (i > 0) pdf.addPage('a4', deitada ? 'landscape' : 'portrait');
        const largura = deitada ? 297 : 210;
        const h = Math.min(deitada ? 210 : 297, (canvas.height / canvas.width) * largura);
        pdf.addImage(img, 'JPEG', 0, 0, largura, h);
      }
      pdf.save(nomeArquivo(params, itens));
    } catch (e) {
      window.alert(`Não foi possível gerar o PDF: ${(e as Error).message}. Use "Imprimir" e escolha "Salvar como PDF".`);
    } finally {
      fixBaseline?.remove();
      document.querySelectorAll('[data-pdf-i]').forEach((el) => el.removeAttribute('data-pdf-i'));
      setGerandoPdf(null);
    }
  }, [params, itens]);

  const folhasCartoes = folhasDeCartoes(cartoes).length;
  // 1 talão = 1 folha A4 paisagem (só roteiros acima de 15 setores passam de uma).
  const folhasTaloes = itens.reduce((s, i) => s + folhasDoTalao(i.op.stages.length), 0);
  const folhasImpressao = folhasFormato[formato];
  const rotuloFolhas = formato === 'folhas' ? 'folha(s) A4 paisagem' : formato === 'resumo' ? 'folha(s) de resumo A4 paisagem' : 'folha(s) A4 paisagem (resumo + talões)';
  const pares = itens.reduce((s, i) => s + i.talao.quantity, 0).toLocaleString('pt-BR');
  const resumo = tipo === 'marcacao'
    ? (docsMarcacao.length
      ? `${docsMarcacao.reduce((s, d) => s + d.linhas.length, 0).toLocaleString('pt-BR')} fichas · ${setorMarcacao} · papel para riscar, sem lançar`
      : `Nenhuma OP desta seleção passa por ${setorMarcacao ?? 'este setor'}`)
    : tipo === 'corte'
    ? `Ficha de corte · ${opsCorte.length} OP(s)`
    : tipo === 'cartoes'
      ? `${cartoes.length} cartão(ões) A4 · ${folhasCartoes} folha(s) · 6 por folha`
      : tipo === 'pacote'
        ? `Pacote · ${itens.length} talão(ões) · ${folhasTaloes + folhasCartoes} folha(s) A4 · ${pares} pares`
        : `${itens.length} talão(ões) · ${folhasImpressao} ${rotuloFolhas} · ${pares} pares`;

  return (
    <div className="min-h-screen bg-white text-black">
      <style>{cssImpressaoTaloes(tipo === 'taloes' ? 'paisagem' : tipo === 'pacote' ? 'misto-paisagem' : 'retrato')}</style>
      <div
        className="impressao-barra sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b border-neutral-300 bg-white px-3 py-2"
        style={{ paddingTop: 'max(0.5rem, env(safe-area-inset-top))' }}
      >
        <button type="button" onClick={voltar} className="min-h-11 rounded-md border border-neutral-400 px-3 text-sm font-medium">
          ← Voltar
        </button>
        <div className="min-w-0 flex-1 text-sm">
          <div className="font-semibold">Impressão de talões{previa ? ' · prévia' : ''}</div>
          <div className="text-xs leading-tight text-neutral-600">
            {carregando ? 'Carregando talões…' : vazio ? 'Nada para imprimir' : resumo}
            {sel.pvs?.length ? ` · ${sel.pvs.join(', ')}` : ''}
            {pronto && fotosComFalha > 0 ? ` · ${fotosComFalha} foto(s) não carregaram` : ''}
          </div>
        </div>
        <button
          type="button"
          disabled={carregando || vazio || semFolha || !!gerandoPdf || !pronto}
          onClick={() => window.print()}
          className="min-h-11 rounded-md bg-black px-4 text-sm font-semibold text-white disabled:opacity-40"
          data-acao="imprimir"
        >
          {!carregando && !vazio && !pronto ? 'Carregando fotos…' : 'Imprimir'}
        </button>
        <button
          type="button"
          disabled={carregando || vazio || semFolha || !!gerandoPdf || !pronto}
          onClick={() => void baixarPdf()}
          className="min-h-11 rounded-md border border-black px-4 text-sm font-semibold disabled:opacity-40"
          data-acao="baixar-pdf"
        >
          {gerandoPdf ?? 'Baixar PDF'}
        </button>
      </div>
      {tipo === 'marcacao' && !carregando && !vazio && (
        <div className="impressao-barra flex flex-wrap items-center gap-1.5 border-b border-neutral-300 bg-neutral-50 px-3 py-2" role="group" aria-label="Setor da folha">
          {setoresMarcacao.map((nome) => {
            const ativo = canonicalStage(nome) === canonicalStage(setorMarcacao);
            return (
              <button
                key={nome}
                type="button"
                aria-pressed={ativo}
                onClick={() => escolherSetor(nome)}
                className={`min-h-11 rounded-md border px-3 text-sm font-semibold ${ativo ? 'border-black bg-black text-white' : 'border-neutral-400 bg-white'}`}
                data-setor-marcacao={nome}
              >
                {nome}
              </button>
            );
          })}
        </div>
      )}
      {tipo === 'taloes' && !carregando && !vazio && (
        <div className="impressao-barra flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-neutral-300 bg-neutral-50 px-3 py-2 text-sm" data-opcoes-impressao>
          <div role="radiogroup" aria-label="O que imprimir" className="flex flex-wrap gap-1.5">
            {FORMATOS.filter((f) => f.id !== 'elgin').map((f) => (
              <button
                key={f.id}
                type="button"
                role="radio"
                aria-checked={formato === f.id}
                onClick={() => mudarParam('formato', f.id, 'folhas' satisfies FormatoImpressao)}
                className={`min-h-11 rounded-md border px-3 text-left leading-tight ${formato === f.id ? 'border-black bg-black text-white' : 'border-neutral-400 bg-white'}`}
                data-formato={f.id}
              >
                <span className="block font-semibold">{f.label}</span>
                <span className={`block text-xs ${formato === f.id ? 'text-neutral-200' : 'text-neutral-600'}`}>
                  {folhasFormato[f.id]} {folhasFormato[f.id] === 1 ? 'folha' : 'folhas'}
                </span>
              </button>
            ))}
          </div>
          <div role="radiogroup" aria-label="Ordem dos talões" className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-medium text-neutral-600">Ordem</span>
            {ORDENS.map((o) => (
              <button
                key={o.id}
                type="button"
                role="radio"
                aria-checked={ordem === o.id}
                onClick={() => mudarParam('ordem', o.id, 'fila' satisfies OrdemImpressao)}
                className={`min-h-11 rounded-md border px-3 font-medium ${ordem === o.id ? 'border-black bg-black text-white' : 'border-neutral-400 bg-white'}`}
                data-ordem={o.id}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>
      )}
      {error && !previa && (
        <div role="alert" className="impressao-barra m-3 rounded-md bg-red-100 p-3 text-sm text-red-700">
          Não foi possível carregar os talões: {(error as Error).message}
        </div>
      )}
      {vazio && !error && (
        <div className="impressao-barra m-3 rounded-md border border-neutral-300 p-4 text-sm">
          Nenhum talão encontrado para esta seleção. Volte para a lista e marque os pedidos, OPs ou talões.
        </div>
      )}
      {!carregando && !vazio && (
        <div className="impressao-folhas" style={{ '--escala-folha': escala } as CSSProperties}>
          {tipo === 'marcacao' && semFolha && (
            <div className="folha-impressao" style={{ width: '194mm', padding: '12mm', fontFamily: 'Inter, Arial, sans-serif' }}>
              Nenhuma OP desta seleção passa por {setorMarcacao}. Escolha outro setor acima.
            </div>
          )}
          {tipo === 'marcacao' && !semFolha && <FolhasMarcacaoFichas docs={docsMarcacao} />}
          {tipo === 'corte' && <div className="folha-impressao"><FichaCorteSemanaPrint ops={opsCorte} titulo="Corte · talões abertos" /></div>}
          {tipo === 'cartoes' && folhasDeCartoes(cartoes).map((f, i) => <FolhaCartoesA4 key={`cartoes-${i}`} cartoes={f} />)}
          {tipo === 'pacote' && itens.map((i) => (
            <PacoteDoTalao key={i.talao.id} item={i} />
          ))}
          {tipo === 'taloes' && formato !== 'folhas' && <ResumoTaloesPrint itens={itens} />}
          {tipo === 'taloes' && formato !== 'resumo' && itens.map((i) => <FolhaTalaoA4 key={i.talao.id} op={i.op} talao={i.talao} />)}
        </div>
      )}
    </div>
  );
}
