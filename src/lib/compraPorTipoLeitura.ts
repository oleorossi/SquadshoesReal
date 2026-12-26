/**
 * Leitura do cabeçalho de um tipo de compra.
 *
 * A lista e o detalhe da aba Por tipo mostram estes quatro números.
 * Não recalcula necessidade, OC nem compra: formata os campos que o
 * agrupamento já gravou em `CompraGrupo`, com a mesma unidade que o
 * detalhe usava no resumo (Todos).
 */

import type { CompraGrupo } from '@/lib/compraPorTipo';
import { formatShortageQuantity } from '@/hooks/useSaleOrderMaterialShortages';

/** Abaixo disto a tela trata o saldo como zero. O mesmo limiar do painel. */
const EPS = 0.0001;

export interface FigurasCompra {
  necessaria: string;
  emOc: string;
  aComprar: string;
  estoque: string;
  /** Saldo a comprar zerado: a lista diz "coberto" em vez do zero. */
  coberto: boolean;
  /** Estoque só entra na lista quando há saldo. O detalhe sempre mostra o número. */
  temEstoque: boolean;
}

export function figurasCompraGrupo(group: Pick<
  CompraGrupo,
  'modo' | 'unit' | 'buyUnit' | 'neededQty' | 'emOcQty' | 'aComprarQty' | 'stockOnHand'
>): FigurasCompra {
  const interna = group.modo === 'tira_interna';
  return {
    necessaria: formatShortageQuantity(group.neededQty, group.unit),
    emOc: formatShortageQuantity(group.emOcQty, interna ? group.buyUnit : group.unit),
    aComprar: formatShortageQuantity(group.aComprarQty, group.buyUnit || group.unit),
    estoque: formatShortageQuantity(group.stockOnHand, group.unit),
    coberto: group.aComprarQty <= EPS,
    temEstoque: group.stockOnHand > EPS,
  };
}
