import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import {
  FILTROS_VAZIOS,
  FORNECEDOR_A_DEFINIR,
  alvoMatches,
  buscaTemRecorte,
  escreverBusca,
  lerBusca,
  montarAlvo,
  resumoBusca,
  type BuscaFiltros,
  type OcBuscaAlvo,
} from '@/lib/buscaAvancadaOc';
import { gruposCompraPorTipo, useCompraPorTipo } from '@/hooks/useCompraPorTipo';
import {
  usePurchaseOrderItemSummaries,
  usePurchaseOrders,
  type PurchaseOrder,
} from '@/hooks/usePurchaseOrders';
import type { CompraUso } from '@/lib/compraUso';

interface PvBuscaRow {
  id: string;
  order_number: string | null;
  status: string | null;
  deleted_at: string | null;
  client_name: string | null;
}

export interface BuscaAvancadaOcValor {
  filtros: BuscaFiltros;
  recorte: boolean;
  pronta: boolean;
  resumo: { quantidade: number; total: number } | null;
  fornecedores: string[];
  alvoPorId: ReadonlyMap<string, OcBuscaAlvo>;
  passaOc: (id: string, mostrarAntigas?: boolean) => boolean;
  passaAlvo: (alvo: OcBuscaAlvo) => boolean;
  definir: (filtros: BuscaFiltros) => void;
  limpar: () => void;
}

const VAZIO: BuscaAvancadaOcValor = {
  filtros: FILTROS_VAZIOS,
  recorte: false,
  pronta: true,
  resumo: null,
  fornecedores: [FORNECEDOR_A_DEFINIR],
  alvoPorId: new Map(),
  passaOc: () => true,
  passaAlvo: () => true,
  definir: () => {},
  limpar: () => {},
};

const BuscaAvancadaOcContext = createContext<BuscaAvancadaOcValor>(VAZIO);

const LISTA_VAZIA: PurchaseOrder[] = [];

function idsDePedido(order: PurchaseOrder): string[] {
  if (order.source_type === 'per_pv') return order.source_pv_ids ?? [];
  return order.linked_sale_order_ids ?? order.source_pv_ids ?? [];
}

function ordenarFornecedores(nomes: Iterable<string>): string[] {
  return [...nomes].sort((a, b) => {
    if (a === FORNECEDOR_A_DEFINIR) return -1;
    if (b === FORNECEDOR_A_DEFINIR) return 1;
    return a.localeCompare(b, 'pt-BR');
  });
}

function usePvBusca(ids: string[]) {
  const chave = ids.join(',');
  return useQuery({
    queryKey: ['sale_order_busca_oc', chave],
    enabled: ids.length > 0,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('sale_orders')
        .select('id, order_number, status, deleted_at, client_name')
        .in('id', ids);
      if (error) throw error;
      return (data ?? []) as PvBuscaRow[];
    },
  });
}

export function BuscaAvancadaOcProvider({ children }: { children: ReactNode }) {
  const [params, setParams] = useSearchParams();
  const filtros = useMemo(() => lerBusca(params), [params]);
  const recorte = buscaTemRecorte(filtros);
  const precisaItens = !!(filtros.texto.trim() || filtros.material.trim() || filtros.usos.length);
  const precisaUsos = filtros.usos.length > 0;

  const ordersQuery = usePurchaseOrders();
  const orders = ordersQuery.data ?? LISTA_VAZIA;
  const ocIds = useMemo(() => orders.map((order) => order.id), [orders]);
  const pvIds = useMemo(() => {
    const ids = new Set<string>();
    for (const order of orders) {
      for (const id of idsDePedido(order)) if (id) ids.add(id);
    }
    return [...ids].sort();
  }, [orders]);

  const pvQuery = usePvBusca(pvIds);
  const itensQuery = usePurchaseOrderItemSummaries(precisaItens ? ocIds : []);
  const compra = useCompraPorTipo();

  const pvPorId = useMemo(() => {
    const mapa = new Map<string, PvBuscaRow>();
    for (const pv of pvQuery.data ?? []) mapa.set(pv.id, pv);
    return mapa;
  }, [pvQuery.data]);

  const usosPorOc = useMemo(() => {
    const mapa = new Map<string, CompraUso[]>();
    if (!precisaUsos) return mapa;
    for (const grupo of gruposCompraPorTipo(compra.data, '', compra.pesos)) {
      for (const oc of grupo.ocs) {
        const prev = mapa.get(oc.purchaseOrderId) ?? [];
        if (!prev.includes(oc.uso)) prev.push(oc.uso);
        mapa.set(oc.purchaseOrderId, prev);
      }
    }
    return mapa;
  }, [precisaUsos, compra.data, compra.pesos]);

  const alvos = useMemo(() => orders.map((order) => {
    const ids = idsDePedido(order);
    const resumo = itensQuery.data?.get(order.id);
    const usos = usosPorOc.get(order.id);
    return montarAlvo({
      id: order.id,
      numero: order.order_number,
      supplierId: order.supplier_id,
      supplierName: order.supplier_name,
      notes: order.notes,
      status: order.status,
      total: Number(order.total_value) || 0,
      createdAt: order.created_at,
      promisedDate: order.promised_date,
      sourceType: order.source_type,
      pvs: ids.map((id) => {
        const pv = pvPorId.get(id);
        const inativo = !pv || !!pv.deleted_at || (pv.status || '').toLowerCase().includes('cancel');
        return {
          numero: pv?.order_number || id,
          cliente: pv?.client_name || '',
          status: pv?.status || '',
          inativo,
        };
      }),
      itens: (resumo?.items ?? []).map((item) => ({
        name: item.name,
        sku: item.sku,
        category: item.category,
        color: item.color,
      })),
      usos: usos?.length ? usos : undefined,
    });
  }), [orders, pvPorId, itensQuery.data, usosPorOc]);

  const alvoPorId = useMemo(() => {
    const mapa = new Map<string, OcBuscaAlvo>();
    for (const alvo of alvos) mapa.set(alvo.id, alvo);
    return mapa;
  }, [alvos]);

  const basePronta = ordersQuery.isFetched && (pvIds.length === 0 || pvQuery.isFetched);
  const itensProntos = !precisaItens || ocIds.length === 0 || itensQuery.isFetched;
  const usosProntos = !precisaUsos || (compra.isFetched && compra.pesosProntos);
  const pronta = basePronta && itensProntos && usosProntos;

  const resumo = (recorte ? pronta : basePronta) ? resumoBusca(alvos, filtros) : null;
  const fornecedores = useMemo(
    () => ordenarFornecedores(new Set([FORNECEDOR_A_DEFINIR, ...alvos.map((alvo) => alvo.fornecedor).filter(Boolean) as string[]])),
    [alvos],
  );

  const definir = useCallback((proximos: BuscaFiltros) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      escreverBusca(next, proximos);
      return next;
    }, { replace: true });
  }, [setParams]);

  const limpar = useCallback(() => definir(FILTROS_VAZIOS), [definir]);

  const passaOc = useCallback((id: string, mostrarAntigas = false) => {
    if (!recorte) return true;
    if (!pronta) return false;
    const alvo = alvoPorId.get(id);
    if (!alvo) return false;
    return alvoMatches(alvo, filtros, { pularAntigas: mostrarAntigas });
  }, [recorte, pronta, alvoPorId, filtros]);

  const passaAlvo = useCallback((alvo: OcBuscaAlvo) => {
    if (!recorte) return true;
    if (!pronta) return false;
    return alvoMatches(alvo, filtros);
  }, [recorte, pronta, filtros]);

  const valor = useMemo<BuscaAvancadaOcValor>(() => ({
    filtros,
    recorte,
    pronta,
    resumo,
    fornecedores,
    alvoPorId,
    passaOc,
    passaAlvo,
    definir,
    limpar,
  }), [filtros, recorte, pronta, resumo, fornecedores, alvoPorId, passaOc, passaAlvo, definir, limpar]);

  return (
    <BuscaAvancadaOcContext.Provider value={valor}>
      {children}
    </BuscaAvancadaOcContext.Provider>
  );
}

// O provider e o hook moram juntos: o contexto não sai deste arquivo.
// eslint-disable-next-line react-refresh/only-export-components
export function useBuscaAvancadaOc(): BuscaAvancadaOcValor {
  return useContext(BuscaAvancadaOcContext);
}
