import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { encodedBodyBytes, mergePdfBytes, PART_TARGET_BYTES, splitHtmlParts } from '../pdfParts';
import { buildBoxIdentificationHtml, type BoxIdentificationData } from '../printLabels';

/** Um rótulo de caixa do PV-00250 (I90, 1 par), com URL de foto assinada longa. */
const caixa = (n: number, op: string, color: string): BoxIdentificationData => ({
  orderNumber: op, refCode: 'I90', refName: 'I90 SANDÁLIA INFANTIL', color, mainMaterial: 'NAPA SOFT',
  boxNumber: n, totalBoxes: 588, senderName: 'SQUAD SHOES INDÚSTRIA DE CALÇADOS LTDA',
  senderCnpj: '12.345.678/0001-90', recipientName: 'Patrícia', recipientRazaoSocial: 'PATRICIA CALÇADOS LTDA',
  recipientCnpj: '12.345.678/0001-90', recipientAddress: 'AV. BRASIL 1234', recipientCity: 'SÃO PAULO', recipientUf: 'SP',
  grade: [{ size: String(25 + (n % 10)), qty: 1 }], barcode: op, saleOrderNumber: 'PV-00250',
  imageUrl: `https://x.supabase.co/storage/v1/object/sign/product-images/ref/${color}.jpg?token=${'x'.repeat(340)}`,
} as BoxIdentificationData);

const PV250 = [
  ...Array.from({ length: 588 }, (_, i) => caixa(i + 1, 'OP-2026-06226', 'OFF WHITE')),
  ...Array.from({ length: 360 }, (_, i) => caixa(i + 1, 'OP-2026-06228', 'ROSADO')),
];

describe('encodedBodyBytes', () => {
  it('é uma cota superior fiel ao form-urlencoded real (só difere nas quebras de linha)', () => {
    const amostra = '<div class="a b">Calçado & "sandália" → 😀 100%*._-</div>';
    const real = new URLSearchParams({ html: amostra }).toString().length;
    expect(encodedBodyBytes(amostra) - 8 * 1024).toBe(real);
    const comQuebra = 'a\nb';
    expect(encodedBodyBytes(comQuebra) - 8 * 1024).toBe(
      new URLSearchParams({ html: 'a\r\nb' }).toString().length,
    );
  });

  it('mede o corpo codificado, não o HTML cru (form-urlencoded infla ~1,4×)', () => {
    const html = buildBoxIdentificationHtml(PV250.slice(0, 40));
    expect(encodedBodyBytes(html)).toBeGreaterThan(new Blob([html]).size * 1.2);
  });
});

describe('splitHtmlParts — o caso do PV-00250 (948 rótulos de caixa)', { timeout: 60_000 }, () => {
  it('o envio único estoura o teto da Vercel e a divisão cabe com folga', () => {
    const inteiro = buildBoxIdentificationHtml(PV250);
    expect(encodedBodyBytes(inteiro)).toBeGreaterThan(4.5 * 1024 * 1024);

    const parts = splitHtmlParts(PV250, (p) => buildBoxIdentificationHtml(p), { align: 2 });
    expect(parts.length).toBeGreaterThanOrEqual(2);
    for (const p of parts) expect(encodedBodyBytes(p)).toBeLessThanOrEqual(PART_TARGET_BYTES);
  });

  it('preserva todos os rótulos e a ordem, e fecha folha cheia (2 por A4) em toda parte menos a última', () => {
    const parts = splitHtmlParts(PV250, (p) => buildBoxIdentificationHtml(p), { align: 2 });
    const counts = parts.map((p) => (p.match(/<section class="page/g) || []).length);
    // número de folhas = ceil(rótulos/2) somando as partes
    expect(counts.reduce((a, b) => a + b, 0)).toBe(Math.ceil(PV250.length / 2));
    const volumes = parts.flatMap((p) => [...p.matchAll(/OP-2026-0622[68]/g)].map((m) => m[0]));
    expect(volumes.length).toBeGreaterThan(0);
    // a primeira parte só tem OFF WHITE (06226) e a última termina em ROSADO (06228)
    expect(parts[0]).toContain('OP-2026-06226');
    expect(parts[0]).not.toContain('OP-2026-06228');
    expect(parts[parts.length - 1]).toContain('OP-2026-06228');
  });

  it('lote pequeno continua num envio só', () => {
    const parts = splitHtmlParts(PV250.slice(0, 40), (p) => buildBoxIdentificationHtml(p), { align: 2 });
    expect(parts).toHaveLength(1);
  });

  it('respeita o alinhamento e divide recursivamente quando uma parte ainda passa do teto', () => {
    const items = Array.from({ length: 101 }, (_, i) => i);
    const build = (s: number[]) => `<p>${s.map((n) => `${n}`.padStart(1000, '0')).join('')}</p>`;
    const parts = splitHtmlParts(items, build, { align: 2, maxBytes: 20_000 });
    expect(parts.length).toBeGreaterThan(2);
    for (const p of parts) expect(encodedBodyBytes(p)).toBeLessThanOrEqual(20_000 + 1);
    // soma de itens = 101 (cada item tem 1000 chars)
    expect(parts.reduce((n, p) => n + (p.length - 7) / 1000, 0)).toBe(101);
  });

  it('um item maior que o teto não entra em laço infinito', () => {
    const parts = splitHtmlParts([1, 2, 3], (s) => `<p>${'x'.repeat(50_000 * s.length)}</p>`, { maxBytes: 10_000 });
    expect(parts).toHaveLength(3);
  });
});

describe('mergePdfBytes', () => {
  const pdfCom = async (paginas: number) => {
    const d = await PDFDocument.create();
    for (let i = 0; i < paginas; i++) d.addPage([200, 200]);
    return d.save();
  };

  it('junta as partes num PDF só, na ordem, com todas as páginas', async () => {
    const out = await mergePdfBytes([await pdfCom(2), await pdfCom(3), await pdfCom(1)]);
    const doc = await PDFDocument.load(out);
    expect(doc.getPageCount()).toBe(6);
  });

  it('com uma parte devolve os mesmos bytes', async () => {
    const um = await pdfCom(2);
    expect(await mergePdfBytes([um])).toBe(um);
  });
});
