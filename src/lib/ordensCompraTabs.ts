/**
 * Abas do menu único "Ordens de compra" (/purchase-orders/per-pv?aba=…) e o
 * mapa das rotas antigas para a aba equivalente. Usado pelo App (redirects),
 * pela página e pelo teste de contrato.
 */
export const ORDENS_COMPRA_PATH = '/purchase-orders/per-pv';

export const ORDENS_COMPRA_TABS = ['por-pedido', 'por-tipo', 'itens', 'todas', 'faltas', 'envio'] as const;
export type OrdensCompraTab = (typeof ORDENS_COMPRA_TABS)[number];

/** Nomes antigos de aba aceitos na URL (?aba=…). */
export const ORDENS_COMPRA_TAB_ALIASES: Record<string, OrdensCompraTab> = {
  pedido: 'por-pedido',
  'per-pv': 'por-pedido',
  tipo: 'por-tipo',
  grupo: 'por-tipo',
  item: 'itens',
  all: 'todas',
  geral: 'todas',
  pendencia: 'faltas',
  'pendencias-material': 'faltas',
  'fila-envio': 'envio',
  'gerar-oc': 'faltas',
};

/** Link para uma aba, preservando os parâmetros dados (ex.: filtros da aba Itens). */
export function ordensCompraHref(tab: OrdensCompraTab, params?: URLSearchParams | Record<string, string>): string {
  const p = new URLSearchParams(params instanceof URLSearchParams ? params : params ?? {});
  p.delete('aba');
  const rest = p.toString();
  return `${ORDENS_COMPRA_PATH}?aba=${tab}${rest ? `&${rest}` : ''}`;
}

/**
 * Rota antiga → aba. `search` é a query string original (com "?"), preservada
 * menos o parâmetro de aba antigo; assim /purchase-orders?open=<id> abre a OC
 * na aba Todas e /purchase-orders/itens?pv=PV-00268 chega filtrado.
 */
export function legacyOrdensCompraRedirect(pathname: string, search: string): string | null {
  const params = new URLSearchParams(search);
  const take = (tab: OrdensCompraTab, drop: string[] = []) => {
    drop.forEach((k) => params.delete(k));
    return ordensCompraHref(tab, params);
  };
  switch (pathname) {
    case '/purchase-orders': {
      // ?tab=automaticas|solados continua valendo dentro da aba Todas.
      return take('todas');
    }
    case '/purchase-orders/itens':
      return take('itens');
    case '/compras/pendencias-material':
      return take('faltas');
    case '/purchase-planning': {
      const tab = params.get('tab');
      if (tab === 'fila-envio') return take('envio', ['tab', 'view']);
      if (tab === 'gerar-oc') return take('faltas', ['tab', 'view']);
      return null;
    }
    default:
      return null;
  }
}
