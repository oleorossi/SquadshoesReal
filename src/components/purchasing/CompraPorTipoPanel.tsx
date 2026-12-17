import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowClockwise as RefreshCw,
  ArrowLeft,
  CircleNotch as Loader2,
  Stack,
  Warning as AlertTriangle,
} from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Panel } from '@/components/ui/panel';
import { SearchInput } from '@/components/ui/search-input';
import { gruposCompraPorTipo, useCompraPorTipo } from '@/hooks/useCompraPorTipo';
import { useBuscaAvancadaOc } from '@/hooks/useBuscaAvancadaOc';
import { grupoPassaNaBusca } from '@/lib/buscaAvancadaOc';
import { filtrarGrupoPorUso, type CompraGrupo, type CompraOcVista, type CompraPvLinha } from '@/lib/compraPorTipo';
import { figurasCompraGrupo, type FigurasCompra } from '@/lib/compraPorTipoLeitura';
import { COMPRA_USOS, type CompraUsoFiltro } from '@/lib/compraUso';
import { formatShortageQuantity } from '@/hooks/useSaleOrderMaterialShortages';
import { statusLabelOf } from '@/lib/purchaseItemLines';
import { cn } from '@/lib/utils';

function todayIso(): string {
  const d = new Date();
  const z = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return 'sem data';
  const [y, m, day] = iso.slice(0, 10).split('-');
  if (!y || !m || !day) return iso;
  return `${day}/${m}/${y}`;
}

function qty(value: number, unit: string | null): string {
  return formatShortageQuantity(value, unit);
}

function DateText({ iso, alert = true }: { iso: string | null; alert?: boolean }) {
  const late = alert && !!iso && iso < todayIso();
  return (
    <span className={cn('tabular-nums', late ? 'text-destructive' : 'text-muted-foreground')}>
      {formatDate(iso)}
    </span>
  );
}

function BuyFigure({ group, prominent = false }: { group: CompraGrupo; prominent?: boolean }) {
  const leitura = figurasCompraGrupo(group);
  return (
    <span
      data-field="a-comprar"
      className={cn(
        'tabular-nums',
        leitura.coberto
          ? 'font-sans text-xl font-medium text-muted-foreground'
          : prominent
            ? 'font-display text-3xl leading-none text-foreground md:text-4xl'
            : 'font-display text-2xl leading-none text-foreground',
      )}
    >
      {leitura.aComprar}
    </span>
  );
}

function ListaDoTipo({ group }: { group: CompraGrupo }) {
  const leitura = figurasCompraGrupo(group);
  const cores = group.colors.length;
  return (
    <>
      <span className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4 lg:flex-col lg:gap-2">
        <span className="min-w-0">
          <span className="block break-words font-display text-xl leading-none text-foreground">
            {group.groupName}
          </span>
          <span className="mt-1 block text-sm text-muted-foreground">
            {cores === 1 ? '1 cor' : `${cores} cores`}
            {', '}
            <DateText iso={group.urgency === '9999-99-99' ? null : group.urgency} />
          </span>
        </span>
        {/* A lista cabe em 16rem. O número encolhe com a coluna pra não cortar. */}
        <span className="block w-full min-w-0 [container-type:inline-size] sm:w-auto sm:shrink-0 sm:text-right sm:[container-type:normal] lg:w-full lg:shrink lg:text-left lg:[container-type:inline-size]">
          <span
            data-field="necessaria"
            className="block max-w-full whitespace-nowrap font-display leading-none tabular-nums text-foreground [font-size:min(1.375rem,calc(100cqi_/_13))] sm:[font-size:1.375rem] lg:[font-size:min(1.375rem,calc(100cqi_/_13))]"
          >
            {leitura.necessaria}
          </span>
          <span className="mt-1 block text-sm text-muted-foreground">Necessária</span>
        </span>
      </span>
      <span className="mt-2 block w-full min-w-0 [container-type:inline-size]">
        <Cobertura leitura={leitura} />
      </span>
    </>
  );
}

function Cobertura({ leitura }: { leitura: FigurasCompra }) {
  return (
    <span className="flex w-full min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5 leading-snug [font-size:clamp(0.6875rem,2.8cqi,0.75rem)]">
      <span className="max-w-full whitespace-nowrap text-muted-foreground">
        Em OC <span data-field="em-oc" className="tabular-nums text-foreground">{leitura.emOc}</span>
      </span>
      {leitura.coberto ? (
        <span data-field="a-comprar" className="max-w-full whitespace-nowrap text-muted-foreground">coberto</span>
      ) : (
        <span className="max-w-full whitespace-nowrap font-medium text-primary">
          A comprar <span data-field="a-comprar" className="tabular-nums">{leitura.aComprar}</span>
        </span>
      )}
      {leitura.temEstoque && (
        <span className="max-w-full whitespace-nowrap text-muted-foreground">
          Estoque <span data-field="estoque" className="tabular-nums text-foreground">{leitura.estoque}</span>
        </span>
      )}
    </span>
  );
}

function PvList({ pvs, showColor }: { pvs: Array<CompraPvLinha & { color?: string | null }>; showColor?: boolean }) {
  if (pvs.length === 0) return null;
  return (
    <ul>
      {pvs.map((pv) => (
        <li key={`${pv.saleOrderId}|${pv.uso}|${pv.color ?? ''}|${pv.usoDetalhe}`} className="border-b border-border py-3 last:border-b-0 lg:flex lg:items-baseline lg:justify-between lg:gap-4">
          <div className="min-w-0">
            <Link
              to={`/sales?pv=${pv.saleOrderId}`}
              className="font-medium text-foreground underline-offset-2 hover:underline"
            >
              {pv.pvNumber || 'Pedido'}
            </Link>
            <p className="break-words text-sm text-muted-foreground">
              {pv.clientName || 'Sem cliente'}
              {' '}
              <span className="text-foreground/80">{pv.pvStatus}</span>
              {showColor && pv.color ? ` ${pv.color}` : ''}
              {` · ${pv.uso}`}
            </p>
            <p className="text-sm">
              <DateText iso={pv.neededAt || pv.deliveryDate} />
              {pv.deliveryDate && pv.neededAt && pv.deliveryDate !== pv.neededAt && (
                <span className="text-muted-foreground"> entrega {formatDate(pv.deliveryDate)}</span>
              )}
            </p>
          </div>
          <p className="mt-1 whitespace-nowrap text-base tabular-nums text-foreground lg:mt-0 lg:shrink-0 lg:text-right">
            {qty(pv.neededQty, pv.unit)}
          </p>
        </li>
      ))}
    </ul>
  );
}

function OcList({ ocs }: { ocs: CompraOcVista[] }) {
  if (ocs.length === 0) {
    return <p className="py-2 text-sm text-muted-foreground">Nenhuma OC aberta deste item.</p>;
  }
  return (
    <ul>
      {ocs.map((oc) => (
        <li key={`${oc.purchaseOrderId}:${oc.productId}`} className="border-b border-border py-3 last:border-b-0 lg:flex lg:items-baseline lg:justify-between lg:gap-4">
          <div className="min-w-0">
            <Link
              to={`/purchase-orders/per-pv?aba=todas&open=${oc.purchaseOrderId}`}
              className="font-medium text-foreground underline-offset-2 hover:underline"
            >
              {oc.poNumber || 'OC'}
            </Link>
            <p className="break-words text-sm text-muted-foreground">
              {statusLabelOf(oc.status)}
              {` · ${oc.uso}`}
              {oc.supplierName ? ` ${oc.supplierName}` : ''}
              {oc.color ? ` ${oc.color}` : ''}
            </p>
            <p className="text-sm">
              <DateText iso={oc.needDate} alert={false} />
              {!oc.countsAsCover && (
                <span className="text-muted-foreground"> não entra no saldo</span>
              )}
            </p>
          </div>
          <p className="mt-1 whitespace-nowrap text-base tabular-nums text-foreground lg:mt-0 lg:shrink-0 lg:text-right">
            {qty(oc.openQty, oc.unit)}
          </p>
        </li>
      ))}
    </ul>
  );
}

function GroupDetail({ group, onBack }: { group: CompraGrupo; onBack: () => void }) {
  const [filtro, setFiltro] = useState<CompraUsoFiltro>('Todos');
  const visivel = filtrarGrupoPorUso(group, filtro);
  const leitura = figurasCompraGrupo(visivel);
  const interna = visivel.modo === 'tira_interna';
  const pvs = visivel.colors.flatMap((c) => c.pvs.map((pv) => ({ ...pv, color: c.color })))
    .filter((pv) => filtro === 'Todos' || pv.uso === filtro)
    .sort((a, b) => (a.urgency < b.urgency ? -1 : a.urgency > b.urgency ? 1 : 0));
  const filtros: CompraUsoFiltro[] = ['Todos', 'Forração', 'Tiras', 'Cabedal', ...COMPRA_USOS.filter((uso) => (
    uso !== 'Forração' && uso !== 'Tiras' && uso !== 'Cabedal'
    && group.usos.some((fatia) => fatia.uso === uso && (fatia.neededQty > 0.0001 || fatia.emOcQty > 0.0001))
  ))];
  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <Button type="button" variant="ghost" size="sm" className="mb-2 -ml-2 lg:hidden" onClick={onBack}>
            <ArrowLeft className="h-4 w-4" /> Tipos
          </Button>
          <h2 className="break-words font-display text-3xl leading-none text-foreground lg:text-4xl">
            {group.groupName}
          </h2>
          {group.tirasQty > 0.0001 && (
            <p className="mt-2 text-sm text-muted-foreground">
              {`Inclui tiras ${qty(group.tirasQty, group.unit)}. O a comprar de cada uso é separado: a OC de tira não cobre a forração.`}
            </p>
          )}
          {interna && group.baseLabel && (
            <p className="mt-2 max-w-prose text-sm text-muted-foreground">
              {`A compra desta tira é ${group.baseLabel}, na ordem de tira. Essa ordem não cobre o cabedal, que continua no grupo do material.`}
            </p>
          )}
        </div>
      </div>

      <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Filtrar por uso">
        {filtros.map((item) => (
          <button
            key={item}
            type="button"
            aria-pressed={filtro === item}
            onClick={() => setFiltro(item)}
            className={cn(
              'shrink-0 rounded-full border px-3 py-2 text-sm',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              filtro === item ? 'border-foreground bg-foreground text-background' : 'border-border bg-card text-foreground',
            )}
          >
            {item}
          </button>
        ))}
      </div>

      <section>
        <h3 className="mb-2 text-sm text-muted-foreground">Por uso</h3>
        <ul className="border-y border-border md:hidden">
          {group.usos.map((fatia) => {
            const escolhido = filtro === 'Todos' || fatia.uso === filtro;
            return (
            <li key={`${fatia.uso}|${fatia.detalhe}`} className={cn('border-b border-border py-3 last:border-b-0', !escolhido && 'opacity-40')} aria-current={filtro !== 'Todos' && escolhido ? 'true' : undefined}>
              <p className={cn('text-foreground', escolhido ? 'font-medium' : 'font-normal')}>{fatia.uso}</p>
              {fatia.detalhe && fatia.detalhe !== fatia.uso && (
                <p className="text-sm text-muted-foreground">{fatia.detalhe}</p>
              )}
              <p className="mt-1 whitespace-nowrap text-sm text-foreground">Necessária {qty(fatia.neededQty, group.unit)}</p>
              <p className="whitespace-nowrap text-sm text-foreground">A comprar {qty(fatia.aComprarQty, interna ? group.buyUnit : group.unit)}</p>
              {fatia.emOcQty > fatia.neededQty + 0.0001 && (
                <p className="whitespace-nowrap text-sm text-muted-foreground">Sobra {qty(fatia.emOcQty - fatia.neededQty, group.unit)}</p>
              )}
            </li>
            );
          })}
        </ul>
        <table className="hidden w-full text-sm md:table">
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th className="py-2 pr-3 font-normal">Uso</th>
              <th className="py-2 pr-3 font-normal">Na ficha</th>
              <th className="whitespace-nowrap py-2 pr-3 text-right font-normal">Necessária</th>
              <th className="whitespace-nowrap py-2 pr-3 text-right font-normal">Em OC</th>
              <th className="whitespace-nowrap py-2 text-right font-normal">A comprar</th>
            </tr>
          </thead>
          <tbody>
            {group.usos.map((fatia) => {
              const escolhido = filtro === 'Todos' || fatia.uso === filtro;
              return (
              <tr key={`${fatia.uso}|${fatia.detalhe}`} className={cn('border-b border-border', !escolhido && 'opacity-40')} aria-current={filtro !== 'Todos' && escolhido ? 'true' : undefined}>
                <td className={cn('py-2 pr-3 text-foreground', escolhido && 'font-medium')}>{fatia.uso}</td>
                <td className="py-2 pr-3 text-muted-foreground">{fatia.detalhe || fatia.uso}</td>
                <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{qty(fatia.neededQty, group.unit)}</td>
                <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{qty(fatia.emOcQty, interna ? group.buyUnit : group.unit)}</td>
                <td className="whitespace-nowrap py-2 text-right tabular-nums font-medium">{qty(fatia.aComprarQty, interna ? group.buyUnit : group.unit)}</td>
              </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <div role="group" aria-label="Resumo do tipo" className="border-y border-border py-4 lg:hidden">
        <p className="text-sm text-muted-foreground">A comprar</p>
        <div className="mt-1"><BuyFigure group={visivel} prominent /></div>
        <p className="mt-3 break-words text-sm text-muted-foreground">
          Necessária <span data-field="necessaria">{leitura.necessaria}</span>.
          <span className="hidden md:inline"> Estoque <span data-field="estoque">{leitura.estoque}</span>. Em OC <span data-field="em-oc">{leitura.emOc}</span>.</span>
        </p>
      </div>
      <dl role="group" aria-label="Resumo do tipo" className="hidden grid-cols-4 gap-x-6 border-y border-border py-4 lg:grid">
        <div>
          <dt className="text-sm text-muted-foreground">A comprar</dt>
          <dd className="mt-1"><BuyFigure group={visivel} prominent /></dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">Necessária</dt>
          <dd data-field="necessaria" className="mt-1 whitespace-nowrap tabular-nums text-xl text-foreground">{leitura.necessaria}</dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">Estoque</dt>
          <dd data-field="estoque" className="mt-1 whitespace-nowrap tabular-nums text-xl text-foreground">{leitura.estoque}</dd>
          {visivel.stockCoverQty > 0.0001 && (
            <p className="text-sm text-muted-foreground">cobre {qty(visivel.stockCoverQty, visivel.unit)}</p>
          )}
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">Em OC</dt>
          <dd data-field="em-oc" className="mt-1 whitespace-nowrap tabular-nums text-xl text-foreground">{leitura.emOc}</dd>
          {filtro === 'Todos' && visivel.emOcRascunhoQty > 0.0001 && (
            <p className="text-sm text-muted-foreground">rascunho {qty(visivel.emOcRascunhoQty, visivel.unit)}</p>
          )}
        </div>
      </dl>

      <section>
        <h3 className="mb-2 text-sm text-muted-foreground">Cores</h3>
        <ul className="border-y border-border lg:hidden">
          {visivel.colors.map((color) => (
            <li key={color.productId} className="border-b border-border py-3 last:border-b-0">
              <p className="break-words font-medium text-foreground">{color.color || color.productName}</p>
              <p className="mt-1 whitespace-nowrap tabular-nums text-foreground">
                {qty(color.aComprarQty, interna ? group.buyUnit : color.unit)}
              </p>
              <p className="mt-1 break-words text-sm text-muted-foreground">
                {`Necessária ${qty(color.neededQty, color.unit)}. Estoque ${qty(color.stockOnHand, color.unit)}. Em OC ${qty(color.emOcQty, interna ? group.buyUnit : color.unit)}.`}
              </p>
            </li>
          ))}
        </ul>
        <div className="hidden lg:block">
        <table className="mt-3 w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th className="py-2 pr-3 font-normal">Cor</th>
              <th className="py-2 pr-3 text-right font-normal">Necessária</th>
              <th className="py-2 pr-3 text-right font-normal">Estoque</th>
              <th className="py-2 pr-3 text-right font-normal">Em OC</th>
              <th className="py-2 text-right font-normal">A comprar</th>
            </tr>
          </thead>
          <tbody>
            {visivel.colors.map((color) => (
              <tr key={color.productId} className="border-b border-border">
                <td className="py-2 pr-3 text-foreground">
                  {color.color || color.productName}
                  <span className="mt-1 block text-muted-foreground">
                    {color.usos.map((fatia) => fatia.uso).join(', ')}
                  </span>
                </td>
                <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{qty(color.neededQty, color.unit)}</td>
                <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{qty(color.stockOnHand, color.unit)}</td>
                <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{qty(color.emOcQty, color.unit)}</td>
                <td className="whitespace-nowrap py-2 text-right tabular-nums font-medium">
                  {qty(color.aComprarQty, interna ? group.buyUnit : color.unit)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section>
          <h3 className="mb-1 text-sm text-muted-foreground">Pedidos</h3>
          <PvList pvs={pvs} showColor={visivel.colors.length > 1} />
        </section>
        <section>
          <h3 className="mb-1 text-sm text-muted-foreground">Ordens de compra</h3>
          <OcList ocs={visivel.ocs} />
        </section>
      </div>
    </div>
  );
}

export default function CompraPorTipoPanel() {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const tipo = params.get('grupo') ?? '';
  const query = useCompraPorTipo();

  const busca = useBuscaAvancadaOc();
  const allGroups = useMemo(() => gruposCompraPorTipo(query.data, '', query.pesos), [query.data, query.pesos]);
  const groups = useMemo(() => gruposCompraPorTipo(query.data, q, query.pesos), [query.data, q, query.pesos]);
  const visiveis = useMemo(
    () => groups.filter((grupo) => grupoPassaNaBusca(grupo, busca.filtros, busca.pronta ? busca.alvoPorId : null)),
    [groups, busca],
  );
  const selected = visiveis.find((g) => g.groupKey === tipo) ?? null;

  const patch = (mutate: (next: URLSearchParams) => void) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      mutate(next);
      return next;
    }, { replace: true });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <SearchInput
          className="w-full sm:flex-1"
          value={q}
          onChange={(value) => patch((next) => {
            if (value) next.set('q', value);
            else next.delete('q');
          })}
          placeholder="Buscar tipo ou cor — strass, off white, solado"
          resultCount={visiveis.length}
          totalCount={allGroups.length}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="gap-1.5"
          onClick={() => { void query.refetch(); void query.refetchPesos(); }}
          disabled={query.isFetching}
        >
          <RefreshCw className={cn('h-3.5 w-3.5', query.isFetching && 'animate-spin')} />
          Atualizar
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        Só pedidos aprovados e em produção. Faturado, expedido, cancelado, rascunho e pendente ficam de fora.
      </p>

      {query.isLoading || (busca.recorte && !busca.pronta) ? (
        <div className="flex items-center justify-center gap-2 py-16 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" /> Carregando tipos…
        </div>
      ) : query.isError ? (
        <EmptyState
          icon={AlertTriangle}
          title="Não foi possível carregar a compra por tipo"
          description="Tente atualizar. Se persistir, confira a conexão com o banco."
          action={(
            <Button type="button" size="sm" variant="outline" onClick={() => { void query.refetch(); void query.refetchPesos(); }}>
              Tentar de novo
            </Button>
          )}
        />
      ) : allGroups.length === 0 ? (
        <EmptyState
          icon={Stack}
          title="Nada a comprar nesses pedidos"
          description="Pedidos aprovados e em produção não têm demanda aberta de material, tira, solado ou palmilha."
        />
      ) : groups.length === 0 || visiveis.length === 0 ? (
        <EmptyState
          icon={Stack}
          title={groups.length === 0 ? 'Nenhum tipo com esse nome ou cor' : 'Nenhum tipo neste filtro'}
          description={groups.length === 0
            ? 'Tente o nome do grupo, como tira strass, ou a cor, como off white.'
            : 'A busca avançada não deixou nenhum tipo. Ajuste os filtros ou limpe a busca.'}
        />
      ) : (
        <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(16rem,22rem)_minmax(0,1fr)]">
          <Panel flush className={cn('min-w-0', selected && 'max-lg:hidden')}>
            <ul aria-label="Tipos de item">
              {visiveis.map((group) => {
                const active = group.groupKey === tipo;
                return (
                  <li key={group.groupKey} className="min-w-0 border-b border-border last:border-b-0">
                    <button
                      type="button"
                      aria-current={active ? 'true' : undefined}
                      onClick={() => patch((next) => next.set('grupo', group.groupKey))}
                      className={cn(
                        'flex w-full min-w-0 flex-col px-3 py-3 text-left',
                        'hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                        active && 'bg-muted/50',
                      )}
                    >
                      <ListaDoTipo group={group} />
                    </button>
                  </li>
                );
              })}
            </ul>
          </Panel>

          <Panel className={cn('min-w-0 p-4 lg:p-5', !selected && 'max-lg:hidden')}>
            {selected ? (
              <GroupDetail key={selected.groupKey} group={selected} onBack={() => patch((next) => next.delete('grupo'))} />
            ) : (
              <p className="py-10 text-center text-sm text-muted-foreground">
                Escolha um tipo para ver cores, estoque, ordens e os pedidos que puxam a compra.
              </p>
            )}
          </Panel>
        </div>
      )}
    </div>
  );
}

