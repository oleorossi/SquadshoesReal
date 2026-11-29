import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { useMemo } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { technicalStrapLineId } from '@/lib/technicalStrapLines';

export interface SaleOrderStrapResolutionLine {
  technical_strap_line_id: string | null;
  label?: string | null;
  status: string;
  stock_available_m: number | null;
  uses_stock_m: number | null;
  shortage_m: number | null;
  needs_confirmation?: boolean;
  uses_napa?: boolean;
  product_id?: string | null;
  product_name?: string | null;
  sku_match?: string | null;
  origin?: string | null;
  message?: string | null;
  required_m?: number | null;
}

type RpcResult = Promise<{ data: unknown; error: { message?: string } | null }>;
const rpc = (fn: string, args: Record<string, unknown>): RpcResult =>
  (supabase as unknown as { rpc: (f: string, a: Record<string, unknown>) => RpcResult }).rpc(fn, args);

const numOrNull = (value: unknown): number | null =>
  value != null && Number.isFinite(Number(value)) ? Number(value) : null;

function parseLine(raw: unknown): SaleOrderStrapResolutionLine | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  const lineId = row.technical_strap_line_id == null ? null : String(row.technical_strap_line_id);
  return {
    technical_strap_line_id: lineId,
    label: row.label == null ? null : String(row.label),
    status: String(row.status || ''),
    stock_available_m: numOrNull(row.stock_available_m),
    uses_stock_m: numOrNull(row.uses_stock_m),
    shortage_m: numOrNull(row.shortage_m),
    needs_confirmation: row.needs_confirmation === true,
    uses_napa: typeof row.uses_napa === 'boolean' ? row.uses_napa : undefined,
    product_id: row.product_id == null ? null : String(row.product_id),
    product_name: row.product_name == null ? null : String(row.product_name),
    sku_match: row.sku_match == null ? null : String(row.sku_match),
    origin: row.origin == null ? null : String(row.origin),
    message: row.message == null ? null : String(row.message),
    required_m: numOrNull(row.required_m),
  };
}

export interface SaleOrderStrapResolutionInput {
  referenceId?: string | null;
  materialVariantId?: string | null;
  itemColor?: string | null;
  quantity?: number | null;
  grade?: Record<string, number> | null;
  strapColors?: unknown;
}

export function useSaleOrderStrapResolution(
  input: SaleOrderStrapResolutionInput,
  enabled = true,
) {
  const payload = useMemo(() => {
    const straps = Array.isArray(input.strapColors) ? input.strapColors : [];
    return {
      reference_id: input.referenceId || null,
      material_variant_id: input.materialVariantId || null,
      color: input.itemColor || null,
      quantity: Number(input.quantity) || 0,
      grade: input.grade || {},
      strap_colors: straps,
    };
  }, [
    input.referenceId,
    input.materialVariantId,
    input.itemColor,
    input.quantity,
    input.grade,
    input.strapColors,
  ]);

  const hasLines = (payload.strap_colors as unknown[]).some(
    (line) => !!technicalStrapLineId(line as object),
  );

  return useQuery<SaleOrderStrapResolutionLine[]>({
    queryKey: ['sale_order_strap_resolution', payload],
    enabled: enabled && !!input.referenceId && hasLines,
    staleTime: 15_000,
    gcTime: 5 * 60_000,
    placeholderData: keepPreviousData,
    meta: { silentError: true },
    queryFn: async () => {
      const { data, error } = await rpc('preview_sale_order_strap_resolution', {
        p_items: [payload],
      });
      if (error) throw new Error(error.message || 'Falha ao conferir o estoque das tiras');
      const rows = Array.isArray(data) ? data : [];
      const first = rows[0] as { lines?: unknown; error?: string } | undefined;
      if (first?.error) throw new Error(first.error);
      const lines = Array.isArray(first?.lines) ? first.lines : [];
      return lines.map(parseLine).filter((line): line is SaleOrderStrapResolutionLine => !!line);
    },
  });
}

export function resolutionLineForStrap(
  lines: SaleOrderStrapResolutionLine[] | undefined,
  strap: { technical_strap_line_id?: string | null; id?: string | null },
): SaleOrderStrapResolutionLine | undefined {
  const lineId = technicalStrapLineId(strap);
  if (!lineId || !lines) return undefined;
  return lines.find((line) => line.technical_strap_line_id === lineId);
}
