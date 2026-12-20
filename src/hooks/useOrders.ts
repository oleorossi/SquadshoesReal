import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { searchNormOrFilter } from '@/lib/searchUtils';
import { categoryOrFilter, classifyStockMovement, type StockMovementCategory } from '@/lib/stockMovementCategory';
import { warnPackagingDebit } from '@/lib/packagingDebitWarnings';

/**
 * Teto do recorte de `useOrders`. Exportado de propósito: quem renderiza a
 * lista compara `orders.length >= ORDERS_QUERY_LIMIT` pra AVISAR o usuário de
 * que o recorte mordeu — antes o único sinal era um console.warn em DEV, então
 * a pill "Todas" mentia em silêncio em produção (filtros, contagens e pills são
 * calculados sobre este recorte, não sobre a tabela inteira).
 */
export const ORDERS_QUERY_LIMIT = 1000;

type CreateOrderData = {
  reference_id: string;
  quantity: number;
  notes: string;
  color?: string;
  planned_start?: string;
  planned_delivery?: string;
  production_line?: string;
  responsible?: string;
  status_override?: string;
  grade?: Record<string, number>;
  /** OBRIGATÓRIO: `orders.sale_order_id` é NOT NULL sem default e nenhum
   *  trigger BEFORE INSERT o preenche. Sem este campo no payload o INSERT
   *  estoura 23502 e a criação manual de OP nunca completa. */
  sale_order_id?: string;
};

type ProductionOrderCommand = 'create' | 'ensure_stages' | 'transition' | 'cancel' | 'delete';

interface ProductionOrderCommandResponse {
  ok: boolean;
  order_id?: string;
  order?: Record<string, unknown> & { order_number?: string | null };
  materialization?: { packaging?: unknown };
  result?: Record<string, unknown>;
  error?: { message?: string };
}

async function executeProductionOrderCommand(
  command: ProductionOrderCommand,
  orderId: string | null,
  payload: Record<string, unknown> = {},
) {
  // Um UUID nasce uma vez por gesto do usuário e é reaproveitado pelo
  // Postgres caso a resposta da mesma chamada seja reentregue/reexecutada.
  const requestId = crypto.randomUUID();
  const { data, error } = await supabase.rpc('execute_production_order_command' as never, {
    p_command: command,
    p_order_id: orderId,
    p_client_request_id: requestId,
    p_payload: payload,
  } as never);
  if (error) throw error;
  const response = data as unknown as ProductionOrderCommandResponse;
  if (!response?.ok) throw new Error(response?.error?.message || 'Comando de OP recusado pelo servidor.');
  return response;
}

export function useOrders(opts?: { search?: string }) {
  const search = (opts?.search ?? '').trim();
  return useQuery({
    queryKey: ['orders', search],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      // Busca SERVER-SIDE (spec melhorias-busca-sistema R6): sem termo, teto de
      // 1000 OPs recentes; com termo, o banco filtra via search_norm (nº/cor/
      // status) OU por PV/ficha cujo search_norm casa — senão OPs além do teto
      // ficavam invisíveis na busca local.
      let q = supabase
        .from('orders')
        .select('*, technical_sheets(name, code, image_url, reference_color_variants(color, image_url))')
        .order('created_at', { ascending: false })
        .limit(ORDERS_QUERY_LIMIT);
      const norm = searchNormOrFilter(search);
      if (norm) {
        const orParts = [norm];
        const [{ data: soMatches }, { data: sheetMatches }] = await Promise.all([
          supabase.from('sale_orders').select('id').or(norm).limit(200),
          supabase.from('technical_sheets').select('id').or(norm).limit(200),
        ]);
        const soIds = (soMatches ?? []).map((row: { id: string }) => row.id);
        if (soIds.length > 0) orParts.push(`sale_order_id.in.(${soIds.join(',')})`);
        const sheetIds = (sheetMatches ?? []).map((row: { id: string }) => row.id);
        if (sheetIds.length > 0) orParts.push(`reference_id.in.(${sheetIds.join(',')})`);
        q = q.or(orParts.join(',')) as typeof q;
      }
      const { data, error } = await q;
      if (error) throw error;
      if (!norm && data && data.length >= ORDERS_QUERY_LIMIT && import.meta.env.DEV) {
        console.warn(`useOrders: hit ${ORDERS_QUERY_LIMIT}-row ceiling — some orders may be missing`);
      }
      return data;
    },
    staleTime: 2 * 60 * 1000,
    gcTime: 5 * 60 * 1000,
  });
}

export function useCheckStockAvailability() {
  return async (
    referenceId: string,
    quantity: number,
    color?: string,
    grade?: Record<string, number> | null,
    strapColors?: any[] | null,
    packagingMode?: string | null,
    materialVariantId?: string | null,
  ) => {
    // strapColors vem de sale_order_items (com cor real escolhida pelo cliente),
    // não da ficha (que tem template sem cor). Sem isso a RPC não conseguia
    // detectar shortage de tiras → MaterialPurchaseConfirmDialog não abria pra
    // tiras → OS pra terceiro nunca era criada automaticamente.
    // Bug histórico até 2026-05-17.
    // packagingMode (auditoria 2026-07-01): sem ele a RPC contava as DUAS
    // caixas (colmeia + individual) quando a ficha tem ambas no BOM — mesma
    // regra de filter_caixa_by_packaging_mode usada no custeio.
    // materialVariantId (auditoria 2026-07-19, CONS-4): sem ele a RPC resolvia
    // os materiais com variante NULL — o badge avaliava o material da FICHA,
    // não o da variante escolhida no item do PV.
    const { data, error } = await supabase.rpc('check_stock_availability', {
      p_reference_id: referenceId,
      p_order_quantity: quantity,
      p_color: color || '',
      p_order_grade: grade ?? null,
      p_strap_colors: strapColors ?? null,
      p_packaging_mode: packagingMode ?? null,
      p_material_variant_id: materialVariantId ?? null,
    } as any);
    if (error) throw error;
    return data as Array<{
      product_id: string;
      product_name: string;
      required: number;
      available: number;
      sufficient: boolean;
    }>;
  };
}

export function useCreateOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (form: CreateOrderData) => {
      if (!Number.isFinite(form.quantity) || form.quantity <= 0) throw new Error('Quantidade deve ser um número positivo.');
      // `orders.sale_order_id` é NOT NULL no banco: OP avulsa não existe por
      // schema. Validar aqui troca o erro cru do Postgres (23502) por uma
      // mensagem acionável antes de qualquer débito de estoque.
      if (!form.sale_order_id) throw new Error('Selecione o Pedido de Venda — toda OP precisa estar vinculada a um PV.');
      const status = form.status_override || 'Reservado';
      const result = await executeProductionOrderCommand('create', null, {
        reference_id: form.reference_id,
        sale_order_id: form.sale_order_id,
        quantity: form.quantity,
        notes: form.notes || '',
        status,
        color: form.color || '',
        grade: form.grade || null,
        planned_start: form.planned_start || null,
        planned_delivery: form.planned_delivery || null,
        production_line: form.production_line || '',
        responsible: form.responsible || '',
      });
      if (status === 'Reservado') {
        warnPackagingDebit(
          result.materialization?.packaging,
          `OP ${result.order?.order_number || String(result.order_id).slice(0, 8)}`,
        );
      }
      return result.order;
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['stock_movements'] });
      qc.invalidateQueries({ queryKey: ['order_stages'] });
      const msg = vars.status_override === 'Rascunho'
        ? 'OP salva como rascunho (sem baixa de estoque)'
        : 'OP criada e estoque debitado!';
      toast.success(msg);
    },
    onError: (err: Error) => toast.error(`Erro ao lançar OP: ${err.message}`),
  });
}

export function useUpdateOrderStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, status, expectedStatus }: { id: string; status: string; expectedStatus?: string }) => {
      const command = status === 'Cancelada' ? 'cancel' : 'transition';
      return executeProductionOrderCommand(command, id, command === 'cancel'
        ? { expected_status: expectedStatus }
        : { target_status: status, expected_status: expectedStatus });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['order_stages'] });
      qc.invalidateQueries({ queryKey: ['sale_orders'] });
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['stock_movements'] });
      qc.invalidateQueries({ queryKey: ['production_consumptions'] });
      qc.invalidateQueries({ queryKey: ['production_waves'] });
      qc.invalidateQueries({ queryKey: ['accounts_receivable'] });
      // Cancelar OP libera as reservas no servidor; sem invalidar isto as telas
      // de reserva seguiam mostrando material reservado por OP já cancelada.
      qc.invalidateQueries({ queryKey: ['material_reservations'] });
      toast.success('Status da OP atualizado!');
    },
    onError: (err: Error) => toast.error(`Erro: ${err.message}`),
  });
}

/**
 * Cancela em lote todas as OPs em produção avançada de um PV.
 * Usado pelo CancelOpsAndEditDialog quando o usuário confirma "cancelar todas
 * e editar" — libera o guard de useUpdateSaleOrder pra que o save prossiga.
 *
 * Cada OP é processada sequencialmente (não em paralelo) porque os RPCs de
 * estorno tocam tabelas compartilhadas (sole_size_grade buckets, products.stock).
 */
export function useCancelOrdersBatch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (orderIds: string[]) => {
      const { data: currentOrders, error: currentError } = await supabase
        .from('orders')
        .select('id, status')
        .in('id', orderIds);
      if (currentError) throw new Error(`Falha ao carregar OPs: ${currentError.message}`);
      const statusById = new Map((currentOrders || []).map(order => [order.id, order.status]));
      const errors: Array<{ id: string; message: string }> = [];
      for (const id of orderIds) {
        try {
          const currentStatus = statusById.get(id);
          if (!currentStatus) throw new Error('OP não encontrada no recorte atual.');
          if (['Cancelada', 'Cancelado'].includes(currentStatus)) continue;
          await executeProductionOrderCommand('cancel', id, { expected_status: currentStatus });
        } catch (e: any) {
          errors.push({ id, message: e?.message || String(e) });
        }
      }
      if (errors.length > 0) {
        throw new Error(
          `Falha ao cancelar ${errors.length}/${orderIds.length} OPs: ` +
          errors.map(e => `${e.id.slice(0, 8)}: ${e.message}`).join(' | '),
        );
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['order_stages'] });
      qc.invalidateQueries({ queryKey: ['sale_orders'] });
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['stock_movements'] });
      qc.invalidateQueries({ queryKey: ['production_consumptions'] });
      qc.invalidateQueries({ queryKey: ['production_waves'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });
}

export function useDeleteOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { data: opRow, error: opErr } = await supabase
        .from('orders')
        .select('status')
        .eq('id', id)
        .single();
      if (opErr) throw new Error(`Falha ao carregar OP: ${opErr.message}`);
      return executeProductionOrderCommand('delete', id, { expected_status: opRow.status });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['order_stages'] });
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['stock_movements'] });
      qc.invalidateQueries({ queryKey: ['material_reservations'] });
      qc.invalidateQueries({ queryKey: ['production_consumptions'] });
      qc.invalidateQueries({ queryKey: ['production_waves'] });
      toast.success('OP excluída com estorno de estoque!');
    },
    onError: (err: Error) => toast.error(`Erro: ${err.message}`),
  });
}

export function useEnsureOrderStages() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (orderIds: string[]) => {
      const results = [];
      for (const id of orderIds) {
        results.push(await executeProductionOrderCommand('ensure_stages', id));
      }
      return results;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['order_stages'] });
    },
    onError: (err: Error) => toast.error(`Erro ao criar etapas: ${err.message}`),
  });
}

 export interface StockMovementWithProduct {
   id: string;
   product_id: string;
   movement_type: string;
   quantity: number;
   previous_stock: number;
   new_stock: number;
   description: string | null;
   created_at: string;
   user_email: string | null;
   order_id: string | null;
   lot_number: string | null;
   responsible: string | null;
   previous_grade: Record<string, unknown> | null;
   new_grade: Record<string, unknown> | null;
   /** Categoria gravada ou, em movimento antigo, deduzida (mesma regra do banco). */
   category: StockMovementCategory;
   products: {
     name: string;
     sku: string;
     unit: string;
   } | null;
 }
 
export type StockMovementsPage = {
  items: StockMovementWithProduct[];
  total: number;
};

export function useStockMovements(opts?: {
  search?: string;
  productId?: string;
  movementType?: string;
  user?: string;
  dateFrom?: string;
  dateTo?: string;
  /** Categoria (perda, amostra, inventário…) — inclui movimentos antigos sem categoria gravada. */
  category?: StockMovementCategory | 'all';
  page?: number;
  pageSize?: number;
}) {
  const search = (opts?.search ?? '').trim();
  const productId = opts?.productId;
  const movementType = opts?.movementType && opts.movementType !== 'all' ? opts.movementType : undefined;
  const user = (opts?.user ?? '').trim();
  const dateFrom = opts?.dateFrom || undefined;
  const dateTo = opts?.dateTo || undefined;
  const category = opts?.category && opts.category !== 'all' ? opts.category : undefined;
  const page = Math.max(1, opts?.page ?? 1);
  const pageSize = Math.max(1, opts?.pageSize ?? 500);
  return useQuery({
    queryKey: ['stock_movements', productId ?? 'all', search, movementType ?? 'all', user, dateFrom ?? '', dateTo ?? '', page, pageSize, category ?? 'all'],
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<StockMovementsPage> => {
      // FK stock_movements.product_id → products.id NÃO existe no DB, então
      // o embed `products(...)` retorna erro "Could not find a relationship".
      // Fazemos 2 queries: 1) movements, 2) products dos product_ids únicos,
      // e fazemos o merge no client.
      //
      // Filtros e paginação SERVER-SIDE: tipo, período, responsável e a
      // página vão pro banco. Antes o limit(500) + filtro local escondia
      // movimentação antiga (já há mais de 500 linhas) e baixava 500 pra
      // mostrar 10.
      let q = supabase
        .from('stock_movements')
        .select('*', { count: 'exact' })
        .order('created_at', { ascending: false })
        .range((page - 1) * pageSize, page * pageSize - 1);
      if (productId) q = q.eq('product_id', productId) as typeof q;
      if (movementType) q = q.eq('movement_type', movementType) as typeof q;
      if (dateFrom) q = q.gte('created_at', new Date(dateFrom).toISOString()) as typeof q;
      if (dateTo) {
        const toDate = new Date(dateTo);
        toDate.setHours(23, 59, 59, 999);
        q = q.lte('created_at', toDate.toISOString()) as typeof q;
      }
      if (category) q = q.or(categoryOrFilter(category)) as typeof q;
      if (user) {
        for (const part of user.split(';')) {
          const safe = part.replace(/[,()%\\]/g, ' ').trim();
          if (safe) q = q.or(`user_email.ilike.%${safe}%,responsible.ilike.%${safe}%`) as typeof q;
        }
      }
      // Termo que normaliza pra vazio (só pontuação) ⇒ sem filtro — .or('')
      // viraria `or=()` = 400 no PostgREST (contrato do searchNormOrFilter).
      const norm = searchNormOrFilter(search);
      if (norm) {
        const orParts = [norm];
        const { data: prodMatches } = await supabase
          .from('products')
          .select('id')
          .or(norm)
          .limit(200);
        const matchedIds = (prodMatches ?? []).map((p) => p.id);
        if (matchedIds.length > 0) orParts.push(`product_id.in.(${matchedIds.join(',')})`);
        q = q.or(orParts.join(',')) as typeof q;
      }
      const { data, error, count } = await q;
      if (error) throw error;

      const productIds = [...new Set((data || []).map((m) => m.product_id).filter(Boolean))];
      const productsMap = new Map<string, { name: string; sku: string; unit: string }>();
      if (productIds.length > 0) {
        const { data: prods } = await supabase
          .from('products')
          .select('id, name, sku, unit')
          .in('id', productIds);
        (prods || []).forEach((p) => productsMap.set(p.id, { name: p.name, sku: p.sku, unit: p.unit }));
      }

      const items: StockMovementWithProduct[] = (data || []).map((raw) => {
        const m = raw as Record<string, unknown>;
        const previousGrade = m.previous_grade;
        const newGrade = m.new_grade;
        return {
          id: String(m.id),
          product_id: String(m.product_id),
          movement_type: String(m.movement_type),
          quantity: Number(m.quantity),
          previous_stock: Number(m.previous_stock),
          new_stock: Number(m.new_stock),
          created_at: String(m.created_at),
          description: (m.description as string | null) || null,
          user_email: (m.user_email as string | null) || null,
          order_id: (m.order_id as string | null) || null,
          lot_number: (m.lot_number as string | null) || null,
          responsible: (m.responsible as string | null) || null,
          previous_grade: previousGrade && typeof previousGrade === 'object' ? previousGrade as Record<string, unknown> : null,
          new_grade: newGrade && typeof newGrade === 'object' ? newGrade as Record<string, unknown> : null,
          category: classifyStockMovement({
            movement_category: m.movement_category as string | null,
            movement_reason: m.movement_reason as string | null,
            description: m.description as string | null,
          }),
          products: productsMap.get(String(m.product_id)) || null,
        };
      });
      return { items, total: count ?? 0 };
    },
    staleTime: 2 * 60 * 1000,
    gcTime: 5 * 60 * 1000,
  });
}
