import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CircleNotch as Loader2, FloppyDisk as Save, Plus, Trash } from '@phosphor-icons/react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NumberInput } from '@/components/ui/number-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

/**
 * Faces do dublado (Face A / Face B) e a regra de cor de cada face.
 * Ex.: NAPA SOFT + MASSABOX — Face A = cor do PV; Face B = mapa
 * PRETO → MASSABOX PRETO, demais → LF BEGE.
 *
 * Grava só as colunas novas de product_group_layers (face, color_rule,
 * fixed_product_id, color_map, consumption_ratio); a estrutura das camadas
 * continua sendo salva pela composição (save_product_group_layers).
 */

type Face = 'A' | 'B' | 'meio';
type ColorRule = 'cor_do_pv' | 'fixa' | 'mapa';
type MapEntry = { key: string; product_id: string | null; label: string };

type LayerRow = {
  id: string;
  component_group_id: string | null;
  component_label: string | null;
  display_order: number | null;
  is_color_source: boolean;
  face: Face | null;
  color_rule: ColorRule | null;
  fixed_product_id: string | null;
  color_map: Record<string, { product_id: string | null; label?: string | null }> | null;
  consumption_ratio: number | null;
  component_group?: { name: string } | null;
};

type LayerDraft = {
  face: Face;
  color_rule: ColorRule;
  fixed_product_id: string | null;
  entries: MapEntry[];
  consumption_ratio: number;
};

const NONE = '__none__';
export const OTHER_COLORS_KEY = '*';

export function mapToEntries(map: LayerRow['color_map']): MapEntry[] {
  const entries = Object.entries(map ?? {}).map(([key, value]) => ({
    key,
    product_id: value?.product_id ?? null,
    label: value?.label ?? '',
  }));
  // "Demais cores" sempre por último.
  return entries.sort((a, b) => (a.key === OTHER_COLORS_KEY ? 1 : 0) - (b.key === OTHER_COLORS_KEY ? 1 : 0));
}

export function entriesToMap(entries: MapEntry[]): Record<string, { product_id: string | null; label: string | null }> {
  const out: Record<string, { product_id: string | null; label: string | null }> = {};
  for (const e of entries) {
    const key = e.key.trim().toUpperCase() || OTHER_COLORS_KEY;
    out[key] = { product_id: e.product_id, label: e.label.trim() || null };
  }
  return out;
}

function draftOf(layer: LayerRow): LayerDraft {
  return {
    face: layer.face ?? (layer.is_color_source ? 'A' : 'B'),
    color_rule: layer.color_rule ?? (layer.is_color_source ? 'cor_do_pv' : 'fixa'),
    fixed_product_id: layer.fixed_product_id,
    entries: mapToEntries(layer.color_map),
    consumption_ratio: Number(layer.consumption_ratio) || 1,
  };
}

function ComponentProductSelect({ groupId, value, onChange, placeholder }: {
  groupId: string | null;
  value: string | null;
  onChange: (id: string | null) => void;
  placeholder: string;
}) {
  const { data: products = [] } = useQuery({
    queryKey: ['dublado_face_products', groupId],
    enabled: Boolean(groupId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('products')
        .select('id, sku, color, name')
        .eq('group_id', groupId!)
        .eq('active', true)
        .order('color');
      if (error) throw error;
      return data ?? [];
    },
    staleTime: 60_000,
  });
  return (
    <Select value={value ?? NONE} onValueChange={v => onChange(v === NONE ? null : v)}>
      <SelectTrigger className="h-8 text-xs"><SelectValue placeholder={placeholder} /></SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>— sem SKU (pendente) —</SelectItem>
        {products.map(p => (
          <SelectItem key={p.id} value={p.id}>{p.color || p.name} · {p.sku}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export default function DubladoFacesPanel({ groupId }: { groupId: string }) {
  const queryClient = useQueryClient();
  const [drafts, setDrafts] = useState<Record<string, LayerDraft>>({});
  const [saving, setSaving] = useState(false);

  const { data: layers = [] } = useQuery({
    queryKey: ['dublado_faces_layers', groupId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('product_group_layers')
        .select('*, component_group:product_groups!product_group_layers_component_group_id_fkey(name)')
        .eq('composite_group_id', groupId)
        .order('display_order');
      if (error) throw error;
      return (data ?? []) as unknown as LayerRow[];
    },
  });

  useEffect(() => {
    setDrafts(Object.fromEntries(layers.map(l => [l.id, draftOf(l)])));
  }, [layers]);

  if (layers.length < 2) return null;

  const patch = (id: string, value: Partial<LayerDraft>) =>
    setDrafts(prev => ({ ...prev, [id]: { ...prev[id], ...value } }));

  const save = async () => {
    setSaving(true);
    try {
      for (const layer of layers) {
        const d = drafts[layer.id];
        if (!d) continue;
        const { error } = await supabase
          .from('product_group_layers')
          .update({
            face: d.face,
            color_rule: d.color_rule,
            fixed_product_id: d.color_rule === 'fixa' ? d.fixed_product_id : null,
            color_map: d.color_rule === 'mapa' ? entriesToMap(d.entries) : null,
            consumption_ratio: d.consumption_ratio > 0 ? d.consumption_ratio : 1,
          } as never)
          .eq('id', layer.id);
        if (error) throw error;
      }
      queryClient.invalidateQueries({ queryKey: ['dublado_faces_layers', groupId] });
      toast.success('Faces do dublado salvas');
    } catch (err) {
      toast.error(`Erro ao salvar as faces: ${(err as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="space-y-3 rounded-md border p-3">
      <div>
        <Label className="text-sm font-semibold">Faces do dublado</Label>
        <p className="text-xs text-muted-foreground">
          Na compra por faces, cada face vira uma linha na OC com a cor resolvida por esta regra.
        </p>
      </div>
      {layers.map(layer => {
        const d = drafts[layer.id];
        if (!d) return null;
        const name = layer.component_group?.name ?? layer.component_label ?? 'Camada';
        return (
          <div key={layer.id} className="space-y-2 rounded border bg-muted/20 p-2">
            <div className="grid gap-2 sm:grid-cols-[1fr_7rem_10rem_6rem] sm:items-end">
              <div className="text-sm font-medium">{name}</div>
              <div>
                <Label className="text-[11px]">Face</Label>
                <Select value={d.face} onValueChange={v => patch(layer.id, { face: v as Face })}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="A">Face A</SelectItem>
                    <SelectItem value="B">Face B</SelectItem>
                    <SelectItem value="meio">Miolo</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-[11px]">Cor</Label>
                <Select value={d.color_rule} onValueChange={v => patch(layer.id, { color_rule: v as ColorRule })}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cor_do_pv">Cor do pedido</SelectItem>
                    <SelectItem value="fixa">Cor fixa</SelectItem>
                    <SelectItem value="mapa">Regra por cor</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-[11px]">Consumo ×</Label>
                <NumberInput value={d.consumption_ratio} onChange={v => patch(layer.id, { consumption_ratio: v })} min={0} step="0.01" className="h-8 text-xs" />
              </div>
            </div>

            {d.color_rule === 'fixa' && (
              <ComponentProductSelect
                groupId={layer.component_group_id}
                value={d.fixed_product_id}
                onChange={id => patch(layer.id, { fixed_product_id: id })}
                placeholder="SKU fixo"
              />
            )}

            {d.color_rule === 'mapa' && (
              <div className="space-y-1.5">
                {d.entries.map((entry, index) => (
                  <div key={index} className="grid gap-2 sm:grid-cols-[8rem_1fr_9rem_auto] sm:items-center">
                    {entry.key === OTHER_COLORS_KEY ? (
                      <span className="text-xs text-muted-foreground">Demais cores</span>
                    ) : (
                      <Input
                        value={entry.key}
                        onChange={e => patch(layer.id, { entries: d.entries.map((x, i) => i === index ? { ...x, key: e.target.value.toUpperCase() } : x) })}
                        className="h-8 text-xs uppercase"
                        aria-label="Cor do pedido"
                      />
                    )}
                    <ComponentProductSelect
                      groupId={layer.component_group_id}
                      value={entry.product_id}
                      onChange={id => patch(layer.id, { entries: d.entries.map((x, i) => i === index ? { ...x, product_id: id } : x) })}
                      placeholder="SKU da face"
                    />
                    <Input
                      value={entry.label}
                      onChange={e => patch(layer.id, { entries: d.entries.map((x, i) => i === index ? { ...x, label: e.target.value } : x) })}
                      className="h-8 text-xs"
                      placeholder="Nome (se sem SKU)"
                      aria-label="Nome da face"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      aria-label="Remover regra"
                      onClick={() => patch(layer.id, { entries: d.entries.filter((_, i) => i !== index) })}
                    >
                      <Trash className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ))}
                <div className="flex gap-2">
                  <Button type="button" variant="outline" size="sm" className="h-7 gap-1 text-xs"
                    onClick={() => patch(layer.id, { entries: [{ key: '', product_id: null, label: '' }, ...d.entries] })}>
                    <Plus className="h-3 w-3" /> Cor específica
                  </Button>
                  {!d.entries.some(e => e.key === OTHER_COLORS_KEY) && (
                    <Button type="button" variant="outline" size="sm" className="h-7 text-xs"
                      onClick={() => patch(layer.id, { entries: [...d.entries, { key: OTHER_COLORS_KEY, product_id: null, label: '' }] })}>
                      Demais cores
                    </Button>
                  )}
                </div>
                {d.entries.some(e => !e.product_id) && (
                  <p className="text-[11px] text-warning">
                    Face sem SKU: enquanto não for cadastrada, o pedido dessa cor continua comprando o dublado pronto.
                  </p>
                )}
              </div>
            )}
          </div>
        );
      })}
      <div className="flex justify-end">
        <Button type="button" size="sm" onClick={save} disabled={saving} className="gap-1">
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
          Salvar faces
        </Button>
      </div>
    </section>
  );
}
