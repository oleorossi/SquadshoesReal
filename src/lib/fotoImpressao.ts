/**
 * Foto da sandália para a ficha impressa. A foto original do cadastro costuma ter ~1 MB (PNG
 * grande) e vai 1× por folha; a ficha mostra 30 mm, então pedimos ao Storage do Supabase uma
 * versão reduzida (webp, caixa 420 × 420 px, `resize=contain` para não distorcer). Cada referência
 * vira uma URL só, então o navegador baixa e decodifica a foto uma vez para todas as folhas.
 * URL que não é do Storage público (ou já transformada) passa direto. Se a versão reduzida falhar,
 * quem usa deve cair na original (`onError` na tela, `data-foto-original` no PDF).
 */
const PADRAO_STORAGE = '/storage/v1/object/public/';

export function urlFotoImpressao(url: string | null | undefined, px = 420): string | null {
  if (!url) return null;
  if (!url.includes(PADRAO_STORAGE) || url.startsWith('data:')) return url;
  try {
    const u = new URL(url);
    u.pathname = u.pathname.replace('/storage/v1/object/public/', '/storage/v1/render/image/public/');
    u.search = `?width=${px}&height=${px}&resize=contain&quality=80`;
    return u.toString();
  } catch {
    return url;
  }
}
