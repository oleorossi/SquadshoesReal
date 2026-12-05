import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import {
  CORTE_DE_TIRAS,
  enabledParts,
  partsFromStrapColors,
  sheetHasCorteDeTiras,
  type CorteTirasPart,
} from '@/lib/corteTiras';
import type { TalaoOp } from '@/lib/taloes';
import { buscarFichasModoCorte } from '@/lib/modoCorteFichas';

export const CORTE_TIRAS_QUERY_KEY = ['corte-tiras-config'] as const;

const BASE_COLS = 'id, name, code, status_ficha, has_straps, strap_colors, production_sectors, updated_at';
const NEW_COLS = `${BASE_COLS}, requires_corte_tiras, corte_tiras_parts`;

export interface CorteTirasRef {
  id: string;
  name: string;
  code: string | null;
  status_ficha: string | null;
  has_straps: boolean;
  strap_colors: unknown;
  production_sectors: string[];
  requires_corte_tiras: boolean;
  corte_tiras_parts: CorteTirasPart[];
  suggested: boolean;
  tiraCount: number;
  parts: CorteTirasPart[];
}

function isMissingColumn(message: string): boolean {
  const m = message.toLowerCase();
  return m.includes('requires_corte_tiras') || m.includes('corte_tiras_parts') || m.includes('does not exist') || m.includes('schema cache');
}

function toRef(row: Record<string, unknown>, overlayEnabled?: boolean, overlayParts?: CorteTirasPart[]): CorteTirasRef {
  const strap = row.strap_colors;
  const storedParts = Array.isArray(row.corte_tiras_parts) ? row.corte_tiras_parts as CorteTirasPart[] : [];
  const parts = partsFromStrapColors(strap, overlayParts ?? storedParts);
  const tiraCount = parts.filter((p) => p.kind === 'tira').length;
  const suggested = !!row.has_straps || tiraCount > 0;
  const enabled = overlayEnabled ?? (row.requires_corte_tiras === true || sheetHasCorteDeTiras({
    requires_corte_tiras: row.requires_corte_tiras as boolean,
    production_sectors: row.production_sectors,
  }));
  return {
    id: String(row.id),
    name: String(row.name ?? ''),
    code: (row.code as string | null) ?? null,
    status_ficha: (row.status_ficha as string | null) ?? null,
    has_straps: !!row.has_straps,
    strap_colors: strap,
    production_sectors: Array.isArray(row.production_sectors) ? row.production_sectors as string[] : [],
    requires_corte_tiras: enabled,
    corte_tiras_parts: storedParts,
    suggested,
    tiraCount,
    parts: enabled ? parts : parts.map((p) => ({ ...p, enabled: false })),
  };
}

async function fetchRows(): Promise<{ rows: Record<string, unknown>[]; migrationPending: boolean }> {
  const full = await supabase
    .from('technical_sheets')
    .select(NEW_COLS)
    .is('retired_at', null)
    .eq('status_ficha', 'publicada')
    .order('name');
  if (!full.error) return { rows: (full.data ?? []) as unknown as Record<string, unknown>[], migrationPending: false };
  if (!isMissingColumn(full.error.message)) throw new Error(full.error.message);
  const base = await supabase
    .from('technical_sheets')
    .select(BASE_COLS)
    .is('retired_at', null)
    .eq('status_ficha', 'publicada')
    .order('name');
  if (base.error) throw new Error(base.error.message);
  return { rows: (base.data ?? []) as unknown as Record<string, unknown>[], migrationPending: true };
}

/** Painel/Modo corte: tabela primeiro; sem linhas (Operador de corte), RPC sem preço. */
async function fetchRowsPainel(): Promise<{ rows: Record<string, unknown>[]; migrationPending: boolean }> {
  const base = await fetchRows();
  if (base.rows.length > 0) return base;
  const viaRpc = await buscarFichasModoCorte(null);
  if (!viaRpc) return base;
  return { rows: viaRpc.fichas.filter((f) => f.publicada !== false), migrationPending: false };
}

const PREVIA_REFS = new Set(['SP143']);

export function useCorteTirasConfig() {
  const [params] = useSearchParams();
  const previa = params.get('previa') === '1';
  const query = useQuery({
    queryKey: [...CORTE_TIRAS_QUERY_KEY, previa],
    queryFn: fetchRows,
    staleTime: 15_000,
  });

  const refs: CorteTirasRef[] = (query.data?.rows ?? []).map((row) => {
    if (previa && PREVIA_REFS.has(String(row.name))) {
      const parts = partsFromStrapColors(row.strap_colors, undefined);
      return toRef({ ...row, requires_corte_tiras: true }, true, parts);
    }
    return toRef(row);
  });

  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: async (p: { id: string; enabled: boolean; parts: CorteTirasPart[] }) => {
      if (previa) return p;
      const { data, error } = await (supabase.rpc as unknown as (
        fn: string, args: Record<string, unknown>,
      ) => PromiseLike<{ data: unknown; error: { message: string } | null }>)('set_corte_tiras_config', {
        p_sheet_id: p.id,
        p_enabled: p.enabled,
        p_parts: p.parts,
      });
      if (error) throw new Error(error.message);
      return data;
    },
    onSuccess: () => {
      if (previa) {
        toast.message('Prévia: nada foi gravado. A marcação aparece só nesta tela.');
        return;
      }
      qc.invalidateQueries({ queryKey: CORTE_TIRAS_QUERY_KEY });
      toast.success('Corte de Tiras atualizado nesta referência.');
    },
    onError: (err: Error) => toast.error(err.message),
  });

  return {
    refs,
    isLoading: query.isLoading,
    error: query.error as Error | null,
    migrationPending: query.data?.migrationPending ?? false,
    previa,
    save,
  };
}

/** Anexa consumo das tiras às OPs do painel de talões, para a ficha impressa. */
export function useTaloesTirasCorte(ops: TalaoOp[] | undefined, enabled = true) {
  // A consulta das tiras não usa as OPs, então sai junto com o painel em vez de esperar ele terminar.
  const { data } = useQuery({
    queryKey: [...CORTE_TIRAS_QUERY_KEY, 'painel'],
    enabled,
    queryFn: fetchRowsPainel,
    staleTime: 60_000,
  });
  // useMemo: mesmo array enquanto nada mudou (índice de busca e cartões memoizados dependem disso).
  return useMemo(() => {
    const byName = new Map((data?.rows ?? []).map((row) => {
      const ref = toRef(row);
      return [ref.name, enabledParts(ref.parts)];
    }));
    return (ops ?? []).map((op) => {
      if (op.tirasCorte?.length) return op;
      const parts = op.ref ? byName.get(op.ref) : undefined;
      if (!parts?.length) return op;
      if (!op.stages.some((s) => s.name === CORTE_DE_TIRAS)) return op;
      return { ...op, tirasCorte: parts };
    });
  }, [ops, data]);
}
