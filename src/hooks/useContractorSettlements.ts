/**
 * Fechamento do prestador (E2): prévia, fechar, cancelar, listar e regras.
 * Todas as RPCs exigem admin/gerente (o banco recusa os demais).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import type {
  SettlementAdjustment,
  SettlementLine,
  SettlementPeriodKind,
  SettlementPreview,
} from '@/lib/contractorSettlement';

type RpcResult<T> = Promise<{ data: T | null; error: { message: string } | null }>;
const rpc = <T,>(fn: string, args?: Record<string, unknown>) =>
  (supabase.rpc as unknown as (f: string, a?: Record<string, unknown>) => RpcResult<T>)(fn, args);

export interface ContractorSettlementRow {
  id: string;
  settlement_number: string;
  contractor_id: string;
  contractor_name: string;
  period_kind: SettlementPeriodKind;
  period_start: string;
  period_end: string;
  good_pairs: number;
  lost_pairs: number;
  gross_amount: number;
  loss_discount: number;
  reversal_amount: number;
  adjustments_amount: number;
  net_amount: number;
  due_date: string;
  status: 'fechado' | 'cancelado';
  closed_at: string;
  cancel_reason: string | null;
  accounts_payable_id: string | null;
  payable_status: string | null;
  amount_paid: number;
  payment_date: string | null;
}

export interface ContractorSettlementDetail extends ContractorSettlementRow {
  notes: string | null;
  contractor: {
    id: string; name: string; trade_name: string | null; cnpj_cpf: string | null;
    phone: string | null; city: string | null; state: string | null;
    person_type?: 'pf' | 'mei' | 'pj' | null; pix_key?: string | null;
  };
  payable: { id: string; status: string; amount: number; amount_paid: number; payment_date: string | null; payment_method: string | null } | null;
  lines: (SettlementLine & { id: string })[];
}

const num = (v: unknown) => Number(v) || 0;

function normalizeLines(raw: unknown): SettlementLine[] {
  return (Array.isArray(raw) ? raw : []).map((l: Record<string, unknown>) => ({
    ...(l as unknown as SettlementLine),
    quantity: num(l.quantity),
    unit_price: num(l.unit_price),
    material_per_pair: num(l.material_per_pair),
    service_amount: num(l.service_amount),
    material_amount: num(l.material_amount),
    amount: num(l.amount),
    previous_period: Boolean(l.previous_period),
  }));
}

export function useSettlementPreview(contractorId: string | null, start: string, end: string, enabled = true) {
  return useQuery({
    queryKey: ['contractor_settlement_preview', contractorId, start, end],
    enabled: enabled && !!contractorId && !!start && !!end,
    staleTime: 15_000,
    queryFn: async () => {
      const { data, error } = await rpc<SettlementPreview>('preview_contractor_settlement', {
        p_contractor_id: contractorId, p_period_start: start, p_period_end: end,
      });
      if (error) throw error;
      const p = data as SettlementPreview;
      return {
        ...p,
        contractor: {
          ...p.contractor,
          loss_material_cost_per_pair: num(p.contractor?.loss_material_cost_per_pair),
        },
        lines: normalizeLines(p.lines),
        paid_outside: p.paid_outside ?? [],
      } as SettlementPreview;
    },
  });
}

export function useContractorSettlements(contractorId: string | null, enabled = true) {
  return useQuery({
    queryKey: ['contractor_settlements', contractorId ?? 'all'],
    enabled,
    staleTime: 15_000,
    queryFn: async () => {
      const { data, error } = await rpc<ContractorSettlementRow[]>('list_contractor_settlements', {
        p_contractor_id: contractorId, p_limit: 60,
      });
      if (error) throw error;
      return (data ?? []) as ContractorSettlementRow[];
    },
  });
}

export async function fetchContractorSettlement(id: string): Promise<ContractorSettlementDetail> {
  const { data, error } = await rpc<ContractorSettlementDetail>('get_contractor_settlement', { p_settlement_id: id });
  if (error) throw error;
  const d = data as ContractorSettlementDetail;
  return { ...d, lines: normalizeLines(d.lines) as ContractorSettlementDetail['lines'] };
}

function invalidateAll(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: ['contractor_settlement_preview'] });
  qc.invalidateQueries({ queryKey: ['contractor_settlements'] });
  qc.invalidateQueries({ queryKey: ['accounts_payable'] });
  qc.invalidateQueries({ queryKey: ['contractors'] });
}

export interface CloseSettlementInput {
  contractorId: string;
  start: string;
  end: string;
  adjustments: SettlementAdjustment[];
  materialOverrides: Record<string, number>;
  dueDate: string | null;
  notes: string | null;
  expectedNet: number;
}

export function useCloseSettlement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (i: CloseSettlementInput) => {
      const { data, error } = await rpc<{ settlement_id: string; settlement_number: string; net_amount: number }>(
        'close_contractor_settlement',
        {
          p_contractor_id: i.contractorId,
          p_period_start: i.start,
          p_period_end: i.end,
          p_adjustments: i.adjustments.filter((a) => a.description.trim() && Number(a.amount)),
          p_material_overrides: i.materialOverrides,
          p_due_date: i.dueDate,
          p_notes: i.notes,
          p_expected_net: i.expectedNet,
        },
      );
      if (error) throw error;
      return data!;
    },
    onSuccess: (d) => {
      invalidateAll(qc);
      toast.success(`Fechamento ${d.settlement_number} gerado e lançado em Contas a Pagar.`);
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useCancelSettlement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
      const { data, error } = await rpc('cancel_contractor_settlement', { p_settlement_id: id, p_reason: reason });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      invalidateAll(qc);
      toast.success('Fechamento cancelado. Os retornos voltaram para o próximo fechamento.');
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export interface SettlementRulesInput {
  contractorId: string;
  paymentPeriod: SettlementPeriodKind;
  lossDiscountEnabled: boolean;
  lossDiscountMaterial: boolean;
  lossMaterialCostPerPair: number;
}

export function useSetSettlementRules() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (i: SettlementRulesInput) => {
      const { error } = await rpc('set_contractor_settlement_rules', {
        p_contractor_id: i.contractorId,
        p_payment_period: i.paymentPeriod,
        p_loss_discount_enabled: i.lossDiscountEnabled,
        p_loss_discount_material: i.lossDiscountMaterial,
        p_loss_material_cost_per_pair: i.lossMaterialCostPerPair,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      invalidateAll(qc);
      toast.success('Regras do fechamento salvas.');
    },
    onError: (e: Error) => toast.error(e.message),
  });
}
