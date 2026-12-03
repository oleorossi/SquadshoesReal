import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { PDFDocument } from 'pdf-lib';

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), loading: vi.fn() }),
}));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: { access_token: 'tok' } }, error: null }),
    },
  },
}));
vi.mock('@/lib/iosDevice', () => ({ isIosBrowser: () => false }));
const renderMock = vi.fn();
vi.mock('@/lib/pdfDelivery', async (orig) => ({
  ...(await orig<typeof import('@/lib/pdfDelivery')>()),
  renderPdfBytesClient: (...a: unknown[]) => renderMock(...a),
}));
import { toast } from 'sonner';
import { printHtmlPartsAsPdf } from '../printPdf';

const pdfCom = async (paginas: number) => {
  const d = await PDFDocument.create();
  for (let i = 0; i < paginas; i++) d.addPage([200, 200]);
  return new Uint8Array(await d.save());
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

describe('printHtmlPartsAsPdf — PDF único a partir de várias partes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    URL.createObjectURL = vi.fn(() => 'blob:pdf-unico');
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => { vi.useRealTimers(); });

  it('renderiza as partes em ordem, junta num PDF só e mostra na aba', async () => {
    renderMock
      .mockResolvedValueOnce({ bytes: await pdfCom(2) })
      .mockResolvedValueOnce({ bytes: await pdfCom(3) })
      .mockResolvedValueOnce({ bytes: await pdfCom(1) });
    const { aba, replace } = abaFalsa();

    const ok = await printHtmlPartsAsPdf(['<p>A</p>', '<p>B</p>', '<p>C</p>'], {
      filename: 'etiquetas-2026-12-02', target: aba, jobId: 'job-123',
    });

    expect(ok).toBe(true);
    expect(renderMock.mock.calls.map((c) => (c[0] as { html: string }).html)).toEqual(['<p>A</p>', '<p>B</p>', '<p>C</p>']);
    // auditoria (print_jobs) só na ÚLTIMA parte; nenhuma parte preservada no Storage
    expect(renderMock.mock.calls.map((c) => (c[0] as { jobId?: string }).jobId)).toEqual([undefined, undefined, 'job-123']);
    expect(renderMock.mock.calls.every((c) => (c[0] as { preserve?: boolean }).preserve === false)).toBe(true);

    expect(replace).toHaveBeenCalledWith('blob:pdf-unico');
    const blob = (URL.createObjectURL as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as Blob;
    const buf = await new Promise<ArrayBuffer>((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result as ArrayBuffer);
      r.readAsArrayBuffer(blob);
    });
    const doc = await PDFDocument.load(buf);
    expect(doc.getPageCount()).toBe(6);
  });

  it('mostra o andamento "parte i de n" na aba', async () => {
    renderMock.mockImplementation(async () => ({ bytes: await pdfCom(1) }));
    const { aba, stage } = abaFalsa();
    const vistos: string[] = [];
    Object.defineProperty(stage, 'textContent', {
      get: () => vistos[vistos.length - 1] ?? '',
      set: (v: string) => { vistos.push(v); },
    });
    await printHtmlPartsAsPdf(['<p>A</p>', '<p>B</p>'], { filename: 'x', target: aba });
    expect(vistos.some((t) => /parte 1 de 2/i.test(t))).toBe(true);
    expect(vistos.some((t) => /parte 2 de 2/i.test(t))).toBe(true);
    expect(vistos.some((t) => /juntando/i.test(t))).toBe(true);
  });

  it('servidor ocupado (429): espera e repete a MESMA parte', async () => {
    vi.useFakeTimers();
    renderMock
      .mockRejectedValueOnce(Object.assign(new Error('Muitos envios'), { status: 429 }))
      .mockResolvedValueOnce({ bytes: await pdfCom(1) })
      .mockResolvedValueOnce({ bytes: await pdfCom(1) });
    const { aba } = abaFalsa();
    const p = printHtmlPartsAsPdf(['<p>A</p>', '<p>B</p>'], { filename: 'x', target: aba });
    await vi.advanceTimersByTimeAsync(16_000);
    expect(await p).toBe(true);
    expect(renderMock).toHaveBeenCalledTimes(3);
    expect((renderMock.mock.calls[1][0] as { html: string }).html).toBe('<p>A</p>');
  });

  it('falha numa parte: avisa, não entrega PDF incompleto e devolve false', async () => {
    renderMock
      .mockResolvedValueOnce({ bytes: await pdfCom(1) })
      .mockRejectedValueOnce(new Error('Falha ao gerar o PDF.'));
    const { aba, replace } = abaFalsa();
    const ok = await printHtmlPartsAsPdf(['<p>A</p>', '<p>B</p>'], { filename: 'x', target: aba, jobId: 'j' });
    expect(ok).toBe(false);
    expect(replace).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/Falha ao gerar o PDF/), expect.anything());
  });

  it('parte que sozinha passa do teto é recusada antes de qualquer envio', async () => {
    const { aba } = abaFalsa();
    const ok = await printHtmlPartsAsPdf(['<p>A</p>', `<p>${'x'.repeat(5 * 1024 * 1024)}</p>`], { filename: 'x', target: aba });
    expect(ok).toBe(false);
    expect(renderMock).not.toHaveBeenCalled();
  });
});
