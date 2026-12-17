import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PDFDocument } from 'pdf-lib';

// Regressão 17/12/2026: Rótulos Caixa do PV-00268 (490 rótulos) foi dividido em
// 2 partes e a aba ficou presa em "Gerando o PDF — parte 1 de 2". No desktop o
// overlay do iOS nunca abre, e isPdfDeliveryCancelled() devolvia true por
// "!state.open": o cliente abortava logo depois de enfileirar a parte 1.

vi.mock('@/lib/iosDevice', () => ({ isIosBrowser: vi.fn(() => false) }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: { access_token: 'tok' } }, error: null }),
    },
  },
}));
vi.mock('sonner', () => {
  const toast = Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() });
  return { toast };
});

import { printHtmlPartsAsPdf } from '../printPdf';
import { beginPdfDelivery, cancelPdfDelivery, isPdfDeliveryCancelled } from '../pdfDeliveryStore';

const pdfCom = async (paginas: number) => {
  const d = await PDFDocument.create();
  for (let i = 0; i < paginas; i++) d.addPage([200, 200]);
  return d.save();
};

const abaFalsa = () => {
  const stage = { textContent: '' };
  const replace = vi.fn();
  const aba = {
    closed: false,
    location: { replace },
    document: { getElementById: () => stage, open: vi.fn(), write: vi.fn(), close: vi.fn() },
  } as unknown as Window;
  return { aba, stage, replace };
};

describe('PDF em partes no desktop (overlay iOS nunca aberto)', () => {
  let posts: string[];
  beforeEach(async () => {
    posts = [];
    URL.createObjectURL = vi.fn(() => 'blob:pdf-unico');
    URL.revokeObjectURL = vi.fn();
    const pdf = await pdfCom(1);
    vi.stubGlobal('fetch', vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const accept = String((init?.headers as Record<string, string> | undefined)?.Accept || '');
      if (init?.method === 'POST') {
        const body = new URLSearchParams(String(init.body));
        posts.push(body.get('filename') || '');
        return new Response(JSON.stringify({ job: 'job-' + posts.length, status: 'pending' }), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }
      if (accept.includes('application/json')) {
        return new Response(JSON.stringify({ status: 'ready' }), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(pdf, { status: 200, headers: { 'Content-Type': 'application/pdf' } });
    }));
  });

  it('estado inicial (overlay nunca aberto) não é cancelamento', () => {
    expect(isPdfDeliveryCancelled()).toBe(false);
  });

  it('renderiza as 2 partes, consulta cada job e mostra o PDF único na aba', async () => {
    const { aba, replace } = abaFalsa();
    const ok = await printHtmlPartsAsPdf(['<p>A</p>', '<p>B</p>'], {
      filename: 'etiquetas-2026-12-17', target: aba,
    });
    expect(ok).toBe(true);
    expect(posts).toEqual(['etiquetas-2026-12-17-parte-1', 'etiquetas-2026-12-17-parte-2']);
    expect(replace).toHaveBeenCalledWith('blob:pdf-unico');
  });

  it('cancelar o overlay do iOS continua contando como cancelado', () => {
    beginPdfDelivery({ title: 'Etiquetas', filename: 'e' });
    cancelPdfDelivery();
    expect(isPdfDeliveryCancelled()).toBe(true);
    beginPdfDelivery({ title: 'Etiquetas', filename: 'e' });
    expect(isPdfDeliveryCancelled()).toBe(false);
  });
});
