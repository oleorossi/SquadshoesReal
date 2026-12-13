import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import puppeteer, { type Page } from 'puppeteer-core';

const chrome = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'].find((p) => existsSync(p));
const base = process.env.GESTAO_UX_URL;

/**
 * Digitação na grade, nos três viewports. Roda quando o Chrome e a prévia
 * DEV estão no ar (GESTAO_UX_URL). No CI, sem Chrome, o mesmo fluxo fica
 * coberto por GestaoUxPrevia.test.tsx e ModoOperador.test.tsx.
 */
describe.skipIf(!chrome || !base)('Grade · digitação nos viewports', () => {
  const vistas = [
    { nome: 'iphone', width: 390, height: 844 },
    { nome: 'ipad', width: 1180, height: 820 },
    { nome: 'desktop', width: 1440, height: 900 },
  ];

  for (const vista of vistas) {
    it(`${vista.nome}: foca, digita, Tab e Tudo`, async () => {
      const browser = await puppeteer.launch({
        executablePath: chrome,
        headless: true,
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
      });
      try {
        const page = await browser.newPage();
        await page.setViewport({ width: vista.width, height: vista.height, deviceScaleFactor: 1 });
        await page.goto(`${base}?papel=operador&limpo=1`, { waitUntil: 'networkidle0' });
        const campo = await campoVisivel(page, 'Pares cortados no 36');
        await campo.click({ clickCount: 3 });
        await page.keyboard.type('7');
        await page.keyboard.press('Tab');
        await page.waitForFunction(() => document.querySelector('[data-numero="36"]')?.getAttribute('data-cortado') === '7');
        const tudo = await botaoVisivel(page, 'Tudo no 38');
        await tudo.click();
        await page.waitForFunction(() => document.querySelector('[data-numero="38"]')?.getAttribute('data-completo') === '1');
        const cortado = await page.$eval('[data-numero="38"]', (el) => el.getAttribute('data-cortado'));
        expect(cortado).toBe('20');
      } finally {
        await browser.close();
      }
    }, 60_000);
  }
});

async function campoVisivel(page: Page, label: string) {
  const handles = await page.$$(`input[aria-label="${label}"]`);
  for (const input of handles) {
    const box = await input.boundingBox();
    if (box && box.width > 0 && box.height > 0) return input;
  }
  throw new Error(`Campo invisível: ${label}`);
}

async function botaoVisivel(page: Page, name: string) {
  const handles = await page.$$('button');
  for (const button of handles) {
    const texto = await button.evaluate((el) => el.getAttribute('aria-label') || el.textContent || '');
    if (!texto.includes(name)) continue;
    const box = await button.boundingBox();
    if (box && box.width > 0 && box.height > 0) return button;
  }
  throw new Error(`Botão invisível: ${name}`);
}
