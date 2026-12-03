/**
 * Saldo de solado por numeração + pedidos aprovados que empenham.
 *
 * Spec: specs/solado-empenho-pedidos-aprovados.md (substitui o R1/R2 de
 * specs/estoque-solado-por-numeracao.md).
 *
 * Regra do dono (03/12/2026): Saldo = Físico − Empenhado de TODOS os pedidos
 * aprovados, e PODE ficar negativo. Negativo é a resposta que ele quer ler:
 * "−2.000 pares · dar entrada de 2.000 pares", por número e no total, sem
 * depender de pedido novo. Entrada de solado abate o negativo sozinha.
 *
 * Decisão de desenho herdada (14/10/2026): a COLUNA é a unidade de falha. Número
 * com saldo negativo é marcado de ponta a ponta.
 *
 * ⚠ Vermelho não é sinal sozinho: `--destructive` é a MESMA cor que `--primary`
 *   neste projeto. O negativo leva o sinal "−" (U+2212), peso e a frase
 *   "dar entrada"; o vermelho só acompanha.
 *
 * Layout: iPhone (< md) lista por número; iPad/desktop (≥ md) matriz.
 */
import { useMemo, useState } from 'react';
import { Panel } from '@/components/ui/panel';
import { Button } from '@/components/ui/button';
import { Stack as Boxes, X } from '@phosphor-icons/react';
import { useSaleOrderDisplayStatus } from '@/hooks/useSaleOrderDisplayStatus';
import { useSoleBalance, useSoleCommitmentOrders } from '@/hooks/useSoleBalance';
import {
  balanceTotals,
  dropSupersededZeroRows,
  fmtPares,
  groupCommitmentOrders,
  mapBalanceRow,
  type SoleBalanceRow,
} from '@/lib/soleBalance';

const fmt = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 0 });
/** Sinal menos tipográfico (U+2212) — o hífen some em fonte condensada. */
const fmtNeg = (v: number) => (v < 0 ? `−${fmt(Math.abs(v))}` : fmt(v));
const NEG = 'text-red-600 dark:text-red-400';

const fmtData = (iso: string | null) => {
  if (!iso) return null;
  const [y, m, d] = iso.split('-');
  return y && m && d ? `${d}/${m}` : iso;
};

interface Props {
  productId: string;
  /** Mantido por compatibilidade com a aba; a carteira agora vem por solado. */
  siblingProductIds?: string[];
  /** Numerações do cadastro, usadas quando ainda não há nenhum dado. */
  fallbackSizeKeys: string[];
  /** Slot do header — fica à esquerda do chip de filtro. */
  actions?: React.ReactNode;
}

export default function SoleStockMatrix({ productId, fallbackSizeKeys, actions }: Props) {
  const [filtro, setFiltro] = useState<string | null>(null);
  const balanceQ = useSoleBalance(productId);
  const ordersQ = useSoleCommitmentOrders(productId);

  const linhas = useMemo<SoleBalanceRow[]>(() => {
    const vindas = dropSupersededZeroRows(balanceQ.data ?? []);
    if (vindas.length > 0) return vindas;
    return fallbackSizeKeys.map(k => mapBalanceRow({ product_id: productId, size_key: k }));
  }, [balanceQ.data, fallbackSizeKeys, productId]);

  const pedidos = useMemo(() => groupCommitmentOrders(ordersQ.data ?? []), [ordersQ.data]);
  const pvStatusRows = useMemo(
    () => pedidos.map(p => ({ id: p.saleOrderId, status: p.pvStatus })),
    [pedidos],
  );
  const displayPvStatus = useSaleOrderDisplayStatus(pvStatusRows);

  const totais = useMemo(() => balanceTotals(linhas), [linhas]);
  const negativos = useMemo(() => new Set(linhas.filter(l => l.saldo < 0).map(l => l.size_key)), [linhas]);
  const temCompra = totais.em_compra > 0;
  const carregando = balanceQ.isLoading || ordersQ.isLoading;
  const erro = balanceQ.isError || ordersQ.isError;

  if (erro) {
    return (
      <Panel title="Saldo por numeração">
        <p className={`text-sm ${NEG}`}>
          Não foi possível carregar o saldo por numeração. Recarregue a página — o
          estoque não foi alterado.
        </p>
      </Panel>
    );
  }

  const colClass = (k: string) =>
    negativos.has(k)
      ? 'bg-red-500/[0.055] dark:bg-red-500/10 border-x border-red-500/30 dark:border-red-500/40'
      : '';

  const Cell = ({ k, children, className = '' }: { k: string; children: React.ReactNode; className?: string }) => (
    <td className={`px-2.5 py-1.5 text-right tabular-nums ${colClass(k)} ${className}`}>{children}</td>
  );

  const Linha = ({
    rotulo, valor, destaque, mudo, negativoRuim = true, travessao, vermelho,
  }: {
    rotulo: React.ReactNode;
    valor: (l: SoleBalanceRow) => number;
    destaque?: boolean;
    mudo?: boolean;
    negativoRuim?: boolean;
    travessao?: (l: SoleBalanceRow) => boolean;
    /** Linha que é falta por definição (Dar entrada): positivo em vermelho. */
    vermelho?: boolean;
  }) => {
    const total = linhas.reduce((s, l) => s + valor(l), 0);
    const cor = (v: number) =>
      (vermelho && v > 0) || (negativoRuim && v < 0) ? `${NEG} font-bold`
        : mudo ? 'text-muted-foreground' : 'text-foreground';
    return (
      <tr className={destaque ? 'border-t border-border' : ''}>
        <th scope="row" className={`px-4 py-1.5 text-left text-xs whitespace-nowrap
          ${destaque ? 'text-foreground font-bold' : 'text-muted-foreground font-medium'}`}>
          {rotulo}
        </th>
        {linhas.map(l => {
          const v = valor(l);
          return (
            <Cell key={l.size_key} k={l.size_key}
              className={destaque ? 'font-display text-xl leading-none py-2.5' : 'font-mono text-sm'}>
              {travessao?.(l)
                ? <span className="text-muted-foreground/50">—</span>
                : <span className={cor(v)}>{fmtNeg(v)}</span>}
            </Cell>
          );
        })}
        <td className={`px-3 py-1.5 text-right border-l border-border font-bold tabular-nums
          ${destaque ? 'font-display text-xl leading-none' : 'font-mono text-sm'} ${cor(total)}`}>
          {fmtNeg(total)}
        </td>
      </tr>
    );
  };

  const pedidosVisiveis = filtro
    ? pedidos.filter(p => (p.porNumero[filtro]?.empenhado ?? 0) > 0)
    : pedidos;

  return (
    <div className="space-y-4" data-sole-balance>
      {/* ── Saldo geral ─────────────────────────────────────────────── */}
      <section
        aria-label="Saldo geral do solado"
        data-saldo-geral
        className={`rounded-lg border px-4 py-3 sm:px-5 sm:py-4 grid gap-3 xl:grid-cols-[auto_1fr] xl:items-center
          ${totais.dar_entrada > 0 ? 'border-red-500/40 bg-red-500/[0.04]' : 'border-border bg-card'}`}
      >
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Saldo geral</p>
          <p className={`font-display text-4xl sm:text-5xl leading-none tabular-nums mt-1 ${totais.saldo < 0 ? NEG : 'text-foreground'}`}>
            {carregando ? '…' : fmtNeg(totais.saldo)}
            <span className="ml-2 font-sans text-sm font-medium text-muted-foreground align-middle">pares</span>
          </p>
          {totais.dar_entrada > 0 ? (
            <p className={`mt-1.5 text-sm font-bold ${NEG}`}>
              Dar entrada de {fmtPares(totais.dar_entrada)}
              <span className="font-normal text-muted-foreground"> para produzir os pedidos aprovados</span>
            </p>
          ) : (
            <p className="mt-1.5 text-sm text-muted-foreground">
              Estoque cobre todos os pedidos aprovados.
            </p>
          )}
        </div>
        <dl className="flex flex-wrap gap-2 xl:justify-self-end xl:min-w-[360px]">
          {[
            { t: 'Físico', v: fmtPares(totais.fisico) },
            { t: 'Empenhado', v: fmtPares(totais.empenhado), s: `${pedidos.length} ${pedidos.length === 1 ? 'pedido' : 'pedidos'}` },
            { t: 'Em compra', v: fmtPares(totais.em_compra) },
          ].map(x => (
            <div key={x.t} className="flex-1 min-w-[96px] rounded-md bg-muted/40 px-2.5 py-2">
              <dt className="text-[10.5px] font-bold uppercase tracking-wider text-muted-foreground">{x.t}</dt>
              <dd className="font-mono text-sm font-semibold text-foreground tabular-nums">{x.v}</dd>
              {x.s && <dd className="text-[11px] text-muted-foreground">{x.s}</dd>}
            </div>
          ))}
        </dl>
      </section>

      {/* ── Saldo por numeração ────────────────────────────────────── */}
      <Panel
        eyebrow="Estoque"
        title="Saldo por numeração"
        subtitle={carregando ? 'Carregando…' : 'Saldo = Físico − Empenhado dos pedidos aprovados'}
        actions={
          <>
            {filtro && (
              <Button size="sm" variant="outline" className="h-7 gap-1.5" onClick={() => setFiltro(null)}>
                <X className="h-3 w-3" /> nº {filtro}
              </Button>
            )}
            {actions}
          </>
        }
        flush
      >
        {/* iPhone: um cartão por número */}
        <ul className="md:hidden divide-y divide-border" data-saldo-lista>
          {linhas.map(l => (
            <li key={l.size_key}>
              <button
                type="button"
                onClick={() => setFiltro(f => (f === l.size_key ? null : l.size_key))}
                aria-pressed={filtro === l.size_key}
                className={`w-full min-h-[56px] px-4 py-2.5 grid grid-cols-[3rem_1fr_auto] items-center gap-3 text-left
                  ${negativos.has(l.size_key) ? 'bg-red-500/[0.05]' : ''} ${filtro === l.size_key ? 'ring-2 ring-inset ring-ring' : ''}`}
              >
                <span className={`font-display text-2xl leading-none ${negativos.has(l.size_key) ? NEG : 'text-foreground'}`}>{l.size_key}</span>
                <span className="text-xs text-muted-foreground leading-snug">
                  Físico <b className="font-mono text-foreground">{fmt(l.fisico)}</b>
                  {' · '}Empenhado <b className="font-mono text-foreground">{fmt(l.empenhado)}</b>
                  {l.em_compra > 0 && <> · Em compra <b className="font-mono text-foreground">{fmt(l.em_compra)}</b></>}
                </span>
                <span className="text-right">
                  <span className={`block font-display text-xl leading-none tabular-nums ${l.saldo < 0 ? NEG : 'text-foreground'}`}>
                    {fmtNeg(l.saldo)}
                  </span>
                  <span className={`block text-[11px] font-bold ${l.dar_entrada > 0 ? NEG : 'text-muted-foreground font-normal'}`}>
                    {l.dar_entrada > 0 ? `dar entrada ${fmt(l.dar_entrada)} pares` : 'pares livres'}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>

        {/* iPad / desktop: matriz */}
        <div className="hidden md:block overflow-x-auto" data-saldo-matriz>
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b border-border">
                <th className="px-4 py-2.5 text-left text-[11px] font-medium text-muted-foreground">pares por nº</th>
                {linhas.map(l => (
                  <th key={l.size_key} scope="col"
                      className={`px-2.5 py-2.5 text-right text-xs font-medium ${colClass(l.size_key)}
                        ${negativos.has(l.size_key) ? `${NEG} font-bold` : 'text-muted-foreground'}`}>
                    <button type="button"
                      onClick={() => setFiltro(f => (f === l.size_key ? null : l.size_key))}
                      aria-pressed={filtro === l.size_key}
                      aria-label={`Filtrar pedidos do tamanho ${l.size_key}`}
                      className="font-mono hover:underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded px-1 min-h-[32px]">
                      {l.size_key}
                    </button>
                  </th>
                ))}
                <th scope="col" className="px-3 py-2.5 text-right text-xs font-medium text-muted-foreground border-l border-border">
                  Total
                </th>
              </tr>
            </thead>
            <tbody>
              <Linha rotulo="Estoque físico" valor={l => l.fisico} negativoRuim={false} />
              <Linha rotulo="Empenhado (pedidos aprovados)" valor={l => l.empenhado} negativoRuim={false} />
              <Linha rotulo="Saldo" valor={l => l.saldo} destaque />
              <Linha rotulo="Dar entrada" valor={l => l.dar_entrada} vermelho travessao={l => l.dar_entrada === 0} />
              <Linha rotulo="Em compra (OC aberta)" valor={l => l.em_compra} mudo negativoRuim={false} travessao={l => l.em_compra === 0} />
              {temCompra && <Linha rotulo="Saldo após compras" valor={l => l.saldo_com_compra} />}
              {totais.a_pedir > 0 && (
                <Linha rotulo="A pedir (múltiplo de 10)" valor={l => l.a_pedir} mudo negativoRuim={false} travessao={l => l.a_pedir === 0} />
              )}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-1 px-4 py-2.5 border-t border-border text-xs text-muted-foreground font-mono">
          <span>Saldo = Físico &minus; Empenhado</span>
          <span>negativo = pares a dar entrada</span>
          <span>entrada de solado abate o negativo</span>
          <span>baixa física: na Solagem</span>
        </div>
      </Panel>

      {/* ── Pedidos que empenham ───────────────────────────────────── */}
      <Panel
        eyebrow="Empenho"
        title="Pedidos aprovados que empenham este solado"
        subtitle={
          pedidos.length === 0
            ? 'Nenhum pedido aprovado usa este solado.'
            : `${pedidos.length} ${pedidos.length === 1 ? 'pedido' : 'pedidos'} · ${fmtPares(totais.empenhado)} · ordem da semana de faturamento`
        }
        flush
      >
        {pedidos.length === 0 ? (
          <div className="px-4 py-10 text-center text-muted-foreground">
            <Boxes className="h-8 w-8 mx-auto mb-2 opacity-30" />
            <p className="text-sm">Estoque livre por inteiro</p>
            <p className="text-xs mt-1">Quando um pedido for aprovado, ele aparece aqui por numeração.</p>
          </div>
        ) : (
          <>
            {/* iPhone: cartão por pedido */}
            <ul className="md:hidden divide-y divide-border" data-pedidos-lista>
              {pedidosVisiveis.map(p => (
                <li key={p.saleOrderId} className="px-4 py-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-mono text-sm font-medium text-foreground">{p.orderNumber}</span>
                    <span className="font-mono text-sm font-bold tabular-nums">{fmtPares(p.empenhadoTotal)}</span>
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[11.5px] text-muted-foreground truncate">
                      {p.clientName} · {displayPvStatus(p.saleOrderId, p.pvStatus)}
                      {p.billingMonday && ` · sem. ${fmtData(p.billingMonday)}`}
                    </span>
                    {p.semEstoqueTotal > 0 && (
                      <span className={`text-[11px] font-bold whitespace-nowrap ${NEG}`}>sem estoque {fmt(p.semEstoqueTotal)}</span>
                    )}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {linhas.filter(l => (p.porNumero[l.size_key]?.empenhado ?? 0) > 0).map(l => {
                      const c = p.porNumero[l.size_key];
                      return (
                        <span key={l.size_key}
                          className={`rounded border px-1.5 py-0.5 font-mono text-[11.5px] tabular-nums
                            ${c.semEstoque > 0 ? 'border-red-500/40 bg-red-500/[0.05]' : 'border-border'}`}>
                          <b>{l.size_key}</b>: {fmt(c.empenhado)}
                          {c.semEstoque > 0 && <span className={`ml-1 ${NEG}`}>({fmtNeg(-c.semEstoque)})</span>}
                        </span>
                      );
                    })}
                  </div>
                </li>
              ))}
            </ul>

            {/* iPad / desktop */}
            <div className="hidden md:block overflow-x-auto" data-pedidos-matriz>
              <table className="w-full border-collapse">
                <thead>
                  <tr className="border-b border-border">
                    <th className="px-4 py-2 text-left text-[11px] font-medium text-muted-foreground">pedido</th>
                    {linhas.map(l => (
                      <th key={l.size_key} className={`px-2.5 py-2 text-right text-xs font-mono font-medium text-muted-foreground ${colClass(l.size_key)}`}>
                        {l.size_key}
                      </th>
                    ))}
                    <th className="px-3 py-2 text-right text-xs font-medium text-muted-foreground border-l border-border">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {pedidosVisiveis.map(p => (
                    <tr key={p.saleOrderId} className="border-b border-muted">
                      <th scope="row" className="px-4 py-2 text-left align-baseline">
                        <span className="block font-mono text-[13px] font-medium text-foreground">{p.orderNumber}</span>
                        <span className="block text-[11.5px] text-muted-foreground">{p.clientName}</span>
                        <span className="block font-mono text-[11px] text-muted-foreground">
                          {displayPvStatus(p.saleOrderId, p.pvStatus)}
                          {p.billingMonday && ` · sem. ${fmtData(p.billingMonday)}`}
                          {p.origem === 'pedido' && ' · sem OP ainda'}
                        </span>
                      </th>
                      {linhas.map(l => {
                        const c = p.porNumero[l.size_key];
                        const apagado = filtro && filtro !== l.size_key;
                        return (
                          <Cell key={l.size_key} k={l.size_key} className={apagado ? 'opacity-30' : ''}>
                            {c && c.empenhado > 0 ? (
                              <>
                                <span className="font-mono text-sm text-foreground">{fmt(c.empenhado)}</span>
                                {c.semEstoque > 0 && (
                                  <span className={`block font-mono text-[11px] font-bold leading-tight ${NEG}`}>
                                    {fmtNeg(-c.semEstoque)}
                                  </span>
                                )}
                              </>
                            ) : (
                              <span className="text-muted-foreground/50">—</span>
                            )}
                          </Cell>
                        );
                      })}
                      <td className="px-3 py-2 text-right align-baseline border-l border-border font-mono text-sm font-bold tabular-nums">
                        {fmt(p.empenhadoTotal)}
                        {p.semEstoqueTotal > 0 && (
                          <span className={`block text-[11px] font-bold leading-tight ${NEG}`}>
                            {fmtNeg(-p.semEstoqueTotal)}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                  <tr className="border-t border-border">
                    <th scope="row" className="px-4 py-2 text-left text-xs font-bold text-foreground whitespace-nowrap">Empenhado total</th>
                    {linhas.map(l => (
                      <Cell key={l.size_key} k={l.size_key} className="font-mono text-sm font-bold text-foreground">{fmt(l.empenhado)}</Cell>
                    ))}
                    <td className="px-3 py-2 text-right border-l border-border font-mono text-sm font-bold tabular-nums">{fmt(totais.empenhado)}</td>
                  </tr>
                  <tr>
                    <th scope="row" className="px-4 py-1.5 text-left text-xs font-medium text-muted-foreground whitespace-nowrap">Estoque físico</th>
                    {linhas.map(l => (
                      <Cell key={l.size_key} k={l.size_key} className="font-mono text-sm text-muted-foreground">{fmt(l.fisico)}</Cell>
                    ))}
                    <td className="px-3 py-1.5 text-right border-l border-border font-mono text-sm text-muted-foreground tabular-nums">{fmt(totais.fisico)}</td>
                  </tr>
                  <tr className="border-t border-border">
                    <th scope="row" className="px-4 py-2.5 text-left text-xs font-bold text-foreground whitespace-nowrap">Saldo</th>
                    {linhas.map(l => (
                      <Cell key={l.size_key} k={l.size_key}
                        className={`font-display text-xl leading-none py-2.5 ${l.saldo < 0 ? NEG : 'text-foreground'}`}>
                        {fmtNeg(l.saldo)}
                      </Cell>
                    ))}
                    <td className={`px-3 py-2.5 text-right border-l border-border font-display text-xl leading-none tabular-nums ${totais.saldo < 0 ? NEG : 'text-foreground'}`}>
                      {fmtNeg(totais.saldo)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div className="px-4 py-2.5 border-t border-border text-xs text-muted-foreground font-mono">
              número menor em vermelho = pares do pedido sem estoque físico (o estoque cobre primeiro quem fatura antes)
            </div>
          </>
        )}
      </Panel>
    </div>
  );
}
