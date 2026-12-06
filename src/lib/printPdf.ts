import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { encodedBodyBytes, mergePdfBytes } from '@/lib/pdfParts';
import { setPdfDeliveryProgress } from '@/lib/pdfDeliveryStore';
import {
  beginPdfDelivery,
  downloadPdfFile,
  isIosBrowser,
  isPdfDeliveryCancelled,
  renderPdfBytesClient,
  setPdfDeliveryError,
  setPdfDeliveryReady,
} from '@/lib/pdfDelivery';

/**
 * Impressão via PDF gerado no servidor — caminho ÚNICO de etiquetas e fichas.
 *
 * Substitui o `window.open` + `print()` do navegador, que produzia resultado
 * DIFERENTE em cada aparelho. No celular o Chrome ignora o `@page{margin:0}` do
 * CSS: as etiquetas (288mm de conteúdo em folha de 297mm) transbordavam ~11mm e
 * geravam uma folha EM BRANCO depois de cada folha boa, além de carimbar URL e
 * "Página N de M" no papel. As fichas têm a mesma folga de 9mm
 * (`PaginatedSheet.PAGE_HEIGHT_MM = 288`) e o mesmo destino.
 *
 * Agora o desenho é sempre do mesmo Chromium (Browserless ou @sparticuz), no
 * servidor: o arquivo sai idêntico no celular e no desktop.
 *
 * ⚠ NÃO existe plano B (decisão do dono, 10/08/2026): se a geração falhar, o app
 * avisa e NÃO imprime, em vez de cair no caminho antigo.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * FILA ASSÍNCRONA (pdf speed overhaul)
 * ────────────────────────────────────────────────────────────────────────────
 * O POST grava o HTML no Storage (`pdf-queue`) e devolve HTML de espera com
 * poll em `GET /api/render-pdf?job=…`. A aba mostra estágios vivos
 * (preparando → enviando → na fila → renderizando) até o PDF abrir inline.
 *
 * Continua sendo POST de FORMULÁRIO (não `fetch` da origem): no iPhone o Safari
 * suspende a aba de origem, e um `fetch` pendurado nunca resolvia.
 */

/** Nome da aba de destino. O formulário mira nele — ver openPrintTab. */
const PRINT_TAB_NAME = 'squad-pdf';

export type PrintWaitStage = 'preparing' | 'sending' | 'queued' | 'rendering';

const WAIT_STAGE_TEXT: Record<PrintWaitStage, string> = {
  preparing: 'Preparando o documento…',
  sending: 'Enviando para o servidor…',
  queued: 'Na fila…',
  rendering: 'Renderizando…',
};

const PRINT_CSS_HINT =
  /print-area|pagi-|page-break|keep-together|keep-with-next|cartao-|caixa-|worksheet-|section-label|eyebrow|font-display|font-mono|@page/i;

const WORKSHEET_FONT_HREF =
  'https://fonts.googleapis.com/css2?family=Anton&family=Fira+Sans:wght@400;600;700&family=Fira+Code:wght@400;600;700&display=swap';

/**
 * Tela de espera da aba `about:blank`. Inline de propósito: a aba não herda
 * o CSS do app. Cores = Industrial Editorial Pro (PAPER / INK / Squad red).
 * Sem Google Fonts — a espera tem que pintar no primeiro frame.
 */
export function printWaitHtml(stage: PrintWaitStage = 'preparing', error?: string): string {
  const heading = error ? 'Não foi possível gerar o PDF' : 'Gerando PDF…';
  const stageText = error || WAIT_STAGE_TEXT[stage];
  const stageColor = error ? '#B00020' : '#0A0A0A';
  const spinner = error ? '' : `
    <div class="spin" aria-hidden="true"></div>`;
  const hint = error
    ? '<p class="hint">Feche esta aba e tente de novo.</p>'
    : '<p class="hint">Não feche esta aba. O arquivo abre aqui quando ficar pronto.</p>';
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">` +
    `<title>Gerando PDF…</title>` +
    `<meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<style>
      :root { color-scheme: light; }
      html,body { height:100%; margin:0; background:#FAFAF7; color:#0A0A0A; }
      body { font-family: "Fira Sans", "Segoe UI", system-ui, sans-serif;
        display:flex; align-items:center; justify-content:center; padding:32px 20px; }
      .card { width:min(420px,100%); text-align:center; }
      .mark { width:36px; height:36px; margin:0 auto 20px; background:#D9264E;
        display:grid; place-items:center; }
      .mark span { font-family: Anton, Impact, sans-serif; color:#FAFAF7;
        font-size:22px; line-height:1; letter-spacing:.02em; }
      .kicker { font-family: "Fira Code", ui-monospace, monospace; font-size:10px;
        letter-spacing:.16em; text-transform:uppercase; color:#6B6560; margin:0 0 8px; }
      h1 { font-family: Anton, Impact, sans-serif; font-size:28px; line-height:1;
        text-transform:uppercase; letter-spacing:.02em; margin:0 0 12px; font-weight:400; }
      #pdf-wait-stage { font-size:15px; line-height:1.4; margin:0 0 8px; color:${stageColor}; }
      .hint { font-size:13px; line-height:1.45; color:#6B6560; margin:16px 0 0; }
      .spin { width:28px; height:28px; margin:20px auto 0; border:2.5px solid #E6E1DA;
        border-top-color:#D9264E; border-radius:50%; animation:spin .7s linear infinite; }
      @keyframes spin { to { transform: rotate(360deg); } }
    </style></head><body>
    <div class="card">
      <div class="mark" aria-hidden="true"><span>S</span></div>
      <p class="kicker">Squad Shoes</p>
      <h1>${heading}</h1>
      <p id="pdf-wait-stage">${stageText}</p>
      ${hint}${spinner}
    </div></body></html>`;
}

/**
 * HTML de espera COM script de poll. A API devolve isto no POST async; a aba
 * pergunta o status em JSON e, quando ready, navega uma vez pro PDF inline.
 */
export function printJobWaitHtml(jobId: string, accessToken: string): string {
  const safeJob = JSON.stringify(jobId);
  const safeToken = JSON.stringify(accessToken);
  const shell = printWaitHtml('queued');
  const script = `<script>(function(){
  var job=${safeJob}, token=${safeToken};
  var stageEl=document.getElementById('pdf-wait-stage');
  function setStage(t){ if(stageEl) stageEl.textContent=t; }
  function showError(msg){
    var safe=String(msg||'erro').replace(/[<>&]/g,'');
    document.open();
    document.write('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
      +'<body style="font-family:system-ui,sans-serif;padding:24px;color:#111;line-height:1.5">'
      +'<h2 style="color:#b00;margin:0 0 8px">Não foi possível gerar o PDF</h2>'
      +'<p>'+safe+'</p><p style="color:#666">Feche esta aba e tente de novo.</p></body>');
    document.close();
  }
  function poll(){
    var statusUrl='/api/render-pdf?job='+encodeURIComponent(job)
      +'&access_token='+encodeURIComponent(token);
    setStage(${JSON.stringify(WAIT_STAGE_TEXT.rendering)});
    fetch(statusUrl,{
      headers:{
        'Accept':'application/json',
        'Authorization':'Bearer '+token
      },
      credentials:'same-origin'
    }).then(function(r){
      return r.json().then(function(data){
        if(!r.ok && !(r.status===202 && data && data.status)){
          showError((data && data.error) || ('HTTP '+r.status));
          return;
        }
        var st=data && data.status;
        if(st==='pending'){ setStage(${JSON.stringify(WAIT_STAGE_TEXT.queued)}); setTimeout(poll,700); return; }
        if(st==='rendering'){ setStage(${JSON.stringify(WAIT_STAGE_TEXT.rendering)}); setTimeout(poll,900); return; }
        if(st==='ready'){
          setStage('Pronto — abrindo…');
          window.location.replace(statusUrl);
          return;
        }
        if(st==='failed'){ showError((data && data.error) || 'Falha ao gerar o PDF.'); return; }
        showError('Resposta inesperada do servidor.');
      });
    }).catch(function(err){
      showError(err && err.message ? err.message : 'Falha de rede ao consultar o job.');
    });
  }
  setTimeout(poll,120);
})();</script>`;
  return shell.replace('</body></html>', `${script}</body></html>`);
}

/**
 * Teto de bytes do documento.
 *
 * O corpo de uma requisição na Vercel é limitado a ~4,5MB e é medido JÁ
 * CODIFICADO (form-urlencoded, ~1,4× o HTML cru — por isso o guard usa
 * `encodedBodyBytes`, não o tamanho do HTML). A ficha é densa (tabelas com estilo
 * embutido em cada elemento) e um lote grande de etiquetas também passa disso:
 * 948 rótulos de caixa = 4,3MB crus / 6MB no corpo (02/12/2026). Etiquetas vão em
 * PARTES (`printHtmlPartsAsPdf`); o resto precisa avisar ANTES, dizendo o que fazer.
 */
export const MAX_DOCUMENT_BYTES = 4 * 1024 * 1024;

/** Mensagem acionável quando o HTML estoura o teto da Vercel (~4MB). */
export function documentTooLargeMessage(bytes: number): string {
  const mb = (bytes / 1024 / 1024).toFixed(1);
  return (
    `Documento grande demais pra gerar de uma vez (${mb}MB). ` +
    `Imprima em partes: desmarque setores na barra, ou use a faixa De/Até de folhas.`
  );
}

export interface PrintPdfOptions {
  /** Nome do arquivo, sem extensão (ex.: 'etiquetas-PV-00151'). */
  filename: string;
  /**
   * Título de contexto no overlay iOS (ex.: 'Etiquetas', 'Fichas').
   * Se omitido, deriva do filename.
   */
  title?: string;
  /** Documentos em paisagem (cartões de lote 12/A4). */
  landscape?: boolean;
  /** Aba aberta ANTES de gerar — ver openPrintTab. Desktop only; no iOS é ignorada. */
  target?: Window | null;
  /** Job de etiqueta (`print_jobs`) criado antes do envio. Aceita Promise. */
  jobId?: string | Promise<string>;
}

type SessionResult = Awaited<ReturnType<typeof supabase.auth.getSession>>;
let sessionPrefetch: Promise<SessionResult> | null = null;

function prefetchPrintSession() {
  sessionPrefetch = supabase.auth.getSession();
  return sessionPrefetch;
}

/**
 * Atualiza o estágio da aba de espera. Só funciona enquanto ela ainda é HTML
 * (antes do POST). Depois do submit o navegador conduz a navegação.
 */
export function setPrintTabStage(tab: Window | null, stage: PrintWaitStage, error?: string) {
  if (!tab || tab.closed) return;
  try {
    if (error) {
      tab.document.open();
      tab.document.write(printWaitHtml(stage, error));
      tab.document.close();
      return;
    }
    const el = tab.document.getElementById('pdf-wait-stage');
    if (el) {
      el.textContent = WAIT_STAGE_TEXT[stage];
      return;
    }
    tab.document.open();
    tab.document.write(printWaitHtml(stage));
    tab.document.close();
  } catch { /* aba já exibindo um PDF ou navegou */ }
}

/**
 * Abre a aba de destino, JÁ NOMEADA. Tem que ser chamado DENTRO do clique, de
 * forma síncrona: abrir depois de um `await` faz o celular tratar como pop-up.
 *
 * Já dispara `getSession()` — o HTML ainda vai ser montado, e a sessão fica
 * pronta quando `printHtmlAsPdf` precisar dela.
 */
export function openPrintTab(): Window | null {
  prefetchPrintSession();
  // No iOS o PDF vai pro overlay in-app — abrir aba só atrapalha o PWA/Safari.
  if (isIosBrowser()) return null;
  const w = window.open('', PRINT_TAB_NAME);
  // ⚠ O try/catch NÃO é decorativo. Na SEGUNDA geração, `window.open` com o mesmo
  // nome devolve a aba que já existe — e ela está exibindo um PDF. Escrever num
  // documento PDF lança, e sem proteção o erro subia até a primeira linha do
  // handler de impressão, abortando tudo ANTES do primeiro await: sem toast, sem
  // erro na tela, sem arquivo. Era o "depois eu não consigo gerar o PDF".
  //
  // A aba segue sendo REUSADA (nome fixo) pra não multiplicar abas no celular.
  // Quando ela já tem um PDF, o usuário vê o arquivo antigo até o novo chegar —
  // melhor que a tela travar.
  try {
    w?.document.write(printWaitHtml('preparing'));
    w?.document.close();
  } catch { /* aba já exibindo um PDF — segue com ela mesmo assim */ }
  return w;
}

function escapeCssIdent(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/([ !"#$%&'()*+,./:;<=>?@[\\\]^`{|}~])/g, '\\$1');
}

function collectUsedClasses(root: HTMLElement): Set<string> {
  const classes = new Set<string>();
  const add = (el: Element) => {
    if (!(el instanceof HTMLElement) && !(el instanceof SVGElement)) return;
    el.classList.forEach((c) => classes.add(c));
  };
  add(root);
  root.querySelectorAll('*').forEach(add);
  return classes;
}

function selectorTouchesUsed(selectorText: string, classes: Set<string>): boolean {
  if (!selectorText) return false;
  if (PRINT_CSS_HINT.test(selectorText)) return true;
  for (const cls of classes) {
    if (selectorText.includes(`.${escapeCssIdent(cls)}`)) return true;
  }
  return false;
}

function filterCssRules(rules: CSSRuleList, classes: Set<string>): string[] {
  const out: string[] = [];
  for (const rule of Array.from(rules)) {
    if (rule instanceof CSSStyleRule) {
      if (selectorTouchesUsed(rule.selectorText || '', classes)) out.push(rule.cssText);
      continue;
    }
    if (typeof CSSPageRule !== 'undefined' && rule instanceof CSSPageRule) {
      out.push(rule.cssText);
      continue;
    }
    // CSSRule.PAGE_RULE = 6 — alguns ambientes tipam @page sem CSSPageRule.
    if ((rule as CSSRule).type === 6) {
      out.push(rule.cssText);
      continue;
    }
    if (rule instanceof CSSMediaRule) {
      const inner = filterCssRules(rule.cssRules, classes);
      if (inner.length > 0) {
        out.push(`@media ${rule.conditionText}{\n${inner.join('\n')}\n}`);
      }
      continue;
    }
    if (rule instanceof CSSSupportsRule) {
      const inner = filterCssRules(rule.cssRules, classes);
      if (inner.length > 0) {
        out.push(`@supports ${rule.conditionText}{\n${inner.join('\n')}\n}`);
      }
    }
  }
  return out;
}

/**
 * Bundle mínimo de print: fontes Anton/Fira + regras usadas pelo subtree
 * (utilities Tailwind presentes + estilos de ficha). Sem `<link>` do app —
 * isso elimina `networkIdle` por CSS remoto e enxuga o POST.
 */
export function collectWorksheetPrintCss(root: HTMLElement): string {
  const classes = collectUsedClasses(root);
  const chunks: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // folha cross-origin
    }
    chunks.push(...filterCssRules(rules, classes));
  }
  return chunks.join('\n');
}

/**
 * Monta um documento HTML completo a partir de um pedaço da tela já renderizado.
 *
 * É assim que as FICHAS vão pro PDF sem reescrever layout nenhum: o
 * `PaginatedSheet` já mediu os blocos e o auto-ajuste de fonte já rodou no
 * navegador do usuário — aqui só empacotamos o resultado com o CSS de print
 * necessário e mandamos o servidor imprimir.
 *
 * ⚠ `<base>` é obrigatório: as fotos dos produtos vêm por caminho relativo,
 * e do lado do servidor não existe "mesma origem" pra resolver.
 */
export function serializeForPdf(el: HTMLElement, title = 'Documento'): string {
  const origin = window.location.origin;
  const css = collectWorksheetPrintCss(el);
  return `<!doctype html><html><head><meta charset="utf-8">` +
    `<base href="${origin}/"><title>${title}</title>` +
    `<link rel="stylesheet" href="${WORKSHEET_FONT_HREF}">` +
    `<style>
      html,body{margin:0;padding:0;background:#fff;color:#000;}
      body{font-family:'Fira Sans',system-ui,sans-serif;}
      img,svg{max-width:100%;}
    </style>` +
    `<style>${css}</style>` +
    `</head><body>${el.outerHTML}</body></html>`;
}

/** Escreve uma mensagem legível na aba de destino (erro antes de submeter). */
function avisarNaAba(tab: Window | null, msg: string) {
  setPrintTabStage(tab, 'preparing', msg);
}

function titleFromFilename(filename: string): string {
  const raw = String(filename || 'PDF').replace(/\.pdf$/i, '');
  if (/etiqueta/i.test(raw)) return 'Etiquetas';
  if (/ficha/i.test(raw)) return 'Fichas';
  if (/cartao|cartões|cartoes/i.test(raw)) return 'Cartões';
  if (/foto/i.test(raw)) return 'Fotos';
  if (/estoque/i.test(raw)) return 'Estoque';
  if (/consumo/i.test(raw)) return 'Consumo';
  return 'PDF';
}

/**
 * Caminho iOS: overlay in-app + fetch/poll (sem aba). A origem permanece ativa,
 * então o fetch resolve — diferente do bug antigo em que a aba nova suspendia
 * a origem.
 */
async function printHtmlAsPdfIos(html: string, opts: PrintPdfOptions): Promise<boolean> {
  const { filename, landscape = false } = opts;
  const title = opts.title || titleFromFilename(filename);
  const sessionPromise = sessionPrefetch ?? supabase.auth.getSession();
  sessionPrefetch = null;
  const jobPromise = Promise.resolve(opts.jobId);

  const size = encodedBodyBytes(html);
  if (size > MAX_DOCUMENT_BYTES) {
    const msg = documentTooLargeMessage(size);
    toast.error(msg, { duration: 12_000 });
    return false;
  }

  beginPdfDelivery({ title, filename });

  try {
    const [{ data: { session }, error: sessionError }, printJobId] = await Promise.all([
      sessionPromise,
      jobPromise,
    ]);
    if (sessionError || !session?.access_token) {
      const msg = 'Sua sessão expirou. Entre novamente antes de gerar o PDF.';
      setPdfDeliveryError(msg);
      toast.error(msg, { duration: 10_000 });
      return false;
    }
    if (isPdfDeliveryCancelled()) return false;

    const result = await renderPdfBytesClient({
      html,
      filename,
      title,
      accessToken: session.access_token,
      landscape,
      jobId: printJobId || undefined,
    });
    if (isPdfDeliveryCancelled()) return false;
    setPdfDeliveryReady({
      bytes: result.bytes,
      safariUrl: result.safariUrl,
      filename: result.filename,
    });
    return true;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return false;
    if (isPdfDeliveryCancelled()) return false;
    const msg = err instanceof Error ? err.message : 'erro desconhecido';
    setPdfDeliveryError(msg);
    toast.error(`Não foi possível gerar o PDF: ${msg}`, { duration: 10_000 });
    return false;
  }
}

/** Texto livre na aba de espera (andamento por parte). Só enquanto ela é HTML. */
function setPrintTabText(tab: Window | null, text: string) {
  if (!tab || tab.closed) return;
  try {
    const el = tab.document.getElementById('pdf-wait-stage');
    if (el) el.textContent = text;
    else setPrintTabStage(tab, 'preparing');
  } catch { /* aba já exibindo um PDF ou navegou */ }
}

const PART_RETRY_WAIT_MS = 15_000;
const PART_MAX_RETRIES = 4;

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Gera UM PDF a partir de várias partes de HTML (cada uma cabe no limite da
 * Vercel): renderiza as partes em sequência no `/api/render-pdf`, junta os PDFs
 * no navegador, na ordem, e entrega um arquivo só — na aba (desktop) ou no
 * overlay (iOS). Mostra "Parte i de n" enquanto trabalha.
 *
 * Com uma parte só, é exatamente `printHtmlAsPdf`.
 *
 * O `jobId` (auditoria de impressão) vai SÓ na última parte: o servidor marca o
 * lote como gerado quando ela termina; qualquer falha devolve `false` e o
 * chamador marca como falho, como no envio único.
 */
export async function printHtmlPartsAsPdf(parts: string[], opts: PrintPdfOptions): Promise<boolean> {
  if (parts.length <= 1) return printHtmlAsPdf(parts[0] ?? '', opts);

  const ios = isIosBrowser();
  const { filename, landscape = false } = opts;
  const title = opts.title || titleFromFilename(filename);
  const tab = ios ? null : (opts.target ?? null);
  const sessionPromise = sessionPrefetch ?? supabase.auth.getSession();
  sessionPrefetch = null;
  const total = parts.length;

  const progress = (text: string) => {
    if (ios) setPdfDeliveryProgress(text);
    else setPrintTabText(tab, text);
  };
  const fail = (msg: string) => {
    if (ios) setPdfDeliveryError(msg);
    else avisarNaAba(tab, msg);
    toast.error(msg, { duration: 12_000 });
    return false;
  };

  const tooBig = parts.find((p) => encodedBodyBytes(p) > MAX_DOCUMENT_BYTES);
  if (tooBig !== undefined) {
    const msg = documentTooLargeMessage(encodedBodyBytes(tooBig));
    toast.error(msg, { duration: 12_000 });
    if (!ios) avisarNaAba(tab, msg);
    return false;
  }

  if (ios) beginPdfDelivery({ title, filename });
  else setPrintTabStage(tab, 'sending');

  try {
    const [{ data: { session }, error: sessionError }, printJobId] = await Promise.all([
      sessionPromise,
      Promise.resolve(opts.jobId),
    ]);
    if (sessionError || !session?.access_token) {
      return fail('Sua sessão expirou. Entre novamente antes de gerar o PDF.');
    }

    const pdfs: Uint8Array[] = [];
    for (let i = 0; i < total; i++) {
      if (ios ? isPdfDeliveryCancelled() : !!tab?.closed) return false;
      progress(`Gerando o PDF — parte ${i + 1} de ${total}…`);
      for (let attempt = 0; ; attempt++) {
        try {
          const result = await renderPdfBytesClient({
            html: parts[i],
            filename: `${filename}-parte-${i + 1}`,
            title,
            accessToken: session.access_token,
            landscape,
            jobId: i === total - 1 ? (printJobId || undefined) : undefined,
            preserve: false,
          });
          pdfs.push(result.bytes);
          break;
        } catch (err) {
          const status = (err as { status?: number }).status;
          // Limite de ritmo do servidor (12 envios/min): espera e tenta a mesma parte.
          if (status === 429 && attempt < PART_MAX_RETRIES) {
            progress(`Servidor ocupado — aguardando para a parte ${i + 1} de ${total}…`);
            await waitMs(PART_RETRY_WAIT_MS);
            continue;
          }
          throw err;
        }
      }
    }

    if (ios ? isPdfDeliveryCancelled() : !!tab?.closed) return false;
    progress(`Juntando as ${total} partes num PDF só…`);
    const merged = await mergePdfBytes(pdfs);
    const outName = filename.replace(/\.pdf$/i, '');

    if (ios) {
      setPdfDeliveryReady({ bytes: merged, safariUrl: null, filename: outName });
      return true;
    }
    const copy = merged.buffer.slice(merged.byteOffset, merged.byteOffset + merged.byteLength) as ArrayBuffer;
    const url = URL.createObjectURL(new Blob([copy], { type: 'application/pdf' }));
    let shown = false;
    if (tab && !tab.closed) {
      try { tab.location.replace(url); shown = true; } catch { /* cai no download */ }
    }
    if (!shown) downloadPdfFile(merged, outName);
    setTimeout(() => URL.revokeObjectURL(url), 10 * 60_000);
    return true;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return false;
    const msg = err instanceof Error ? err.message : 'erro desconhecido';
    return fail(`Não foi possível gerar o PDF: ${msg}`);
  }
}

/**
 * Manda o HTML pro servidor (fila async) e deixa o NAVEGADOR exibir a espera
 * + PDF na aba (desktop). No iOS usa overlay in-app com Compartilhar/Salvar.
 *
 * Devolve `true` quando o envio foi disparado / o PDF ficou pronto no overlay.
 */
export async function printHtmlAsPdf(html: string, opts: PrintPdfOptions): Promise<boolean> {
  if (isIosBrowser()) {
    return printHtmlAsPdfIos(html, opts);
  }

  const { filename, landscape = false } = opts;
  const tab = opts.target ?? null;
  const sessionPromise = sessionPrefetch ?? supabase.auth.getSession();
  sessionPrefetch = null;
  const jobPromise = Promise.resolve(opts.jobId);

  const bytes = encodedBodyBytes(html);
  if (bytes > MAX_DOCUMENT_BYTES) {
    const msg = documentTooLargeMessage(bytes);
    toast.error(msg, { duration: 12_000 });
    avisarNaAba(tab, msg);
    return false;
  }

  setPrintTabStage(tab, 'sending');

  const [{ data: { session }, error: sessionError }, printJobId] = await Promise.all([
    sessionPromise,
    jobPromise,
  ]);
  if (sessionError || !session?.access_token) {
    const msg = 'Sua sessão expirou. Entre novamente antes de gerar o PDF.';
    toast.error(msg, { duration: 10_000 });
    avisarNaAba(tab, msg);
    return false;
  }

  const form = document.createElement('form');
  form.method = 'POST';
  form.action = '/api/render-pdf';
  form.target = PRINT_TAB_NAME;   // a aba já existe e é nossa: sem bloqueio de pop-up
  form.style.display = 'none';
  form.acceptCharset = 'UTF-8';

  const campo = (nome: string, valor: string) => {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = nome;
    input.value = valor;
    form.appendChild(input);
  };
  campo('html', html);
  campo('filename', filename);
  campo('access_token', session.access_token);
  campo('async', '1');
  if (printJobId) campo('job_id', printJobId);
  if (landscape) campo('landscape', '1');

  document.body.appendChild(form);
  try {
    form.submit();
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'erro desconhecido';
    toast.error(`Não foi possível enviar o documento: ${msg}`, { duration: 10_000 });
    avisarNaAba(tab, `Falha ao enviar o documento: ${msg}`);
    return false;
  } finally {
    form.remove();
  }
  toast('O PDF abre na outra aba.', { duration: 4_000 });
  return true;
}
