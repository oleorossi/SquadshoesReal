import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CircleNotch as Loader2, FloppyDisk as Save, Warning as AlertTriangle } from '@phosphor-icons/react';
import { supabase } from '@/integrations/supabase/client';
import type { ProductGroup } from '@/hooks/useGroups';
import { useSuppliers } from '@/hooks/useSuppliers';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { NumberInput } from '@/components/ui/number-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { UNITS } from '@/types/inventory';
import { FAMILY_SPEC_FIELDS, buildFamilySku, defaultSkuPrefix } from '@/lib/familyColor';

/**
 * Aba "Família": dados técnicos que TODAS as cores herdam (unidade, medidas,
 * NCM, fornecedor, preço) + "Possui variação de cor?" + dublado (faces,
 * modo de compra e dubladora). A cor/SKU só define a tonalidade.
 *
 * Herança só vale com `inherit_specs` ligado; ao ligar, o banco propaga para
 * as cores (exceto campos em `products.spec_overrides`). Por isso a aba mostra
 * as divergências atuais ANTES de o usuário ligar.
 */

type Divergence = {
  field: string;
  distinct_values: number;
  values_found: string[] | null;
  skus: number;
};

type FamilyForm = {
  has_color_variants: boolean | null;
  sku_prefix: string;
  inherit_specs: boolean;
  consumption_unit: string;
  purchase_unit: string;
  conversion_rate: number | null;
  dimensions_width: number;
  dimensions_length: number;
  dimensions_thickness: number;
  ncm: string;
  preferred_supplier_id: string | null;
  default_unit_price: number | null;
  purchase_multiple: number | null;
  min_order_quantity: number | null;
  lead_time_days: number | null;
  dublado_purchase_mode: 'pronto' | 'faces_dubladora' | 'faces_interna';
  dublagem_supplier_id: string | null;
  dublagem_service_price_per_m: number | null;
};

const NONE = '__none__';

function fromGroup(group: ProductGroup): FamilyForm {
  return {
    has_color_variants: group.has_color_variants ?? null,
    sku_prefix: group.sku_prefix ?? '',
    inherit_specs: group.inherit_specs === true,
    consumption_unit: group.consumption_unit ?? '',
    purchase_unit: group.purchase_unit ?? '',
    conversion_rate: group.conversion_rate ?? null,
    dimensions_width: Number(group.dimensions_width) || 0,
    dimensions_length: Number(group.dimensions_length) || 0,
    dimensions_thickness: Number(group.dimensions_thickness) || 0,
    ncm: group.ncm ?? '',
    preferred_supplier_id: group.preferred_supplier_id ?? null,
    default_unit_price: group.default_unit_price ?? null,
    purchase_multiple: group.purchase_multiple ?? null,
    min_order_quantity: group.min_order_quantity ?? null,
    lead_time_days: group.lead_time_days ?? null,
    dublado_purchase_mode: group.dublado_purchase_mode ?? 'pronto',
    dublagem_supplier_id: group.dublagem_supplier_id ?? null,
    dublagem_service_price_per_m: group.dublagem_service_price_per_m ?? null,
  };
}

export const DUBLADO_MODE_LABELS: Record<FamilyForm['dublado_purchase_mode'], string> = {
  pronto: 'Comprar pronto (SKU dublado)',
  faces_dubladora: 'Comprar faces e mandar para a dubladora',
  faces_interna: 'Comprar faces e dublar na fábrica',
};

export default function FamilyTechnicalTab({ group }: { group: ProductGroup }) {
  const queryClient = useQueryClient();
  const { data: suppliers = [] } = useSuppliers();
  const [form, setForm] = useState<FamilyForm>(() => fromGroup(group));
  const [saving, setSaving] = useState(false);
  const [applying, setApplying] = useState(false);

  useEffect(() => { setForm(fromGroup(group)); }, [group]);

  // Dublado = grupo composto com 2+ camadas (faces).
  const { data: layerCount = 0 } = useQuery({
    queryKey: ['dublado_faces_layer_count', group.id],
    queryFn: async () => {
      const { count, error } = await supabase
        .from('product_group_layers')
        .select('id', { count: 'exact', head: true })
        .eq('composite_group_id', group.id);
      if (error) throw error;
      return count ?? 0;
    },
    staleTime: 60_000,
  });
  const isDublado = layerCount >= 2;

  const set = <K extends keyof FamilyForm>(key: K, value: FamilyForm[K]) =>
    setForm(prev => ({ ...prev, [key]: value }));

  const { data: divergences = [], isLoading: loadingDiv } = useQuery({
    queryKey: ['family_spec_divergences', group.id],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('family_spec_divergences' as never, { p_group_id: group.id } as never);
      if (error) throw error;
      return ((data ?? []) as unknown) as Divergence[];
    },
    staleTime: 30_000,
  });

  const prefix = form.sku_prefix.trim() || defaultSkuPrefix(group.name);
  const turningInheritOn = form.inherit_specs && group.inherit_specs !== true;
  const labelOf = useMemo(() => new Map<string, string>(FAMILY_SPEC_FIELDS.map(f => [f.key, f.label])), []);

  const save = async () => {
    if (form.has_color_variants === null) {
      toast.error('Responda “Possui variação de cor?”');
      return;
    }
    if (turningInheritOn && divergences.length > 0) {
      const ok = window.confirm(
        `Ligar a herança vai padronizar ${divergences.length} campo(s) divergente(s) em todas as cores desta família ` +
        '(exceto as personalizadas). Continuar?',
      );
      if (!ok) return;
    }
    setSaving(true);
    try {
      const payload = {
        ...form,
        sku_prefix: form.sku_prefix.trim().toUpperCase() || null,
        consumption_unit: form.consumption_unit || null,
        purchase_unit: form.purchase_unit || null,
        ncm: form.ncm.trim() || null,
        dublado_purchase_mode: isDublado ? form.dublado_purchase_mode : 'pronto',
      };
      const { error } = await supabase.from('product_groups').update(payload as never).eq('id', group.id);
      if (error) throw error;
      queryClient.invalidateQueries({ queryKey: ['product_groups'] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['family_spec_divergences', group.id] });
      toast.success('Família salva');
    } catch (err) {
      toast.error(`Erro ao salvar a família: ${(err as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  const applyToColors = async () => {
    setApplying(true);
    try {
      const { data, error } = await supabase.rpc('apply_family_specs' as never, { p_group_id: group.id } as never);
      if (error) throw error;
      const changed = Number((data as unknown as { changed?: number } | null)?.changed ?? 0);
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['family_spec_divergences', group.id] });
      toast.success(changed ? `${changed} cor(es) atualizadas pela família` : 'Todas as cores já seguem a família');
    } catch (err) {
      toast.error(`Erro ao aplicar: ${(err as Error).message}`);
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="space-y-4">
      <section className="space-y-2 rounded-md border p-3">
        <Label className="text-sm font-semibold">Possui variação de cor?</Label>
        <div className="flex gap-2" role="radiogroup" aria-label="Possui variação de cor?">
          {([true, false] as const).map(value => (
            <Button
              key={String(value)}
              type="button"
              size="sm"
              role="radio"
              aria-checked={form.has_color_variants === value}
              variant={form.has_color_variants === value ? 'default' : 'outline'}
              onClick={() => set('has_color_variants', value)}
            >
              {value ? 'Sim — matriz de cores' : 'Não — SKU único'}
            </Button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          {form.has_color_variants === true
            ? 'Cadastro técnico fica aqui; cada cor nova pede só nome e código e ganha SKU próprio.'
            : form.has_color_variants === false
              ? 'Um único SKU com os dados técnicos no próprio item.'
              : 'Grupo antigo: responda para organizar o cadastro.'}
        </p>
        {form.has_color_variants === true && (
          <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
            <div>
              <Label htmlFor="family-sku-prefix" className="text-xs">Código da família (prefixo do SKU)</Label>
              <Input
                id="family-sku-prefix"
                value={form.sku_prefix}
                onChange={event => set('sku_prefix', event.target.value.toUpperCase())}
                placeholder={defaultSkuPrefix(group.name)}
                className="mt-1 h-9 font-mono uppercase"
              />
            </div>
            <p className="pb-2 text-xs text-muted-foreground">
              Próxima cor: <span className="font-mono">{buildFamilySku(prefix, '001')}</span>. SKUs atuais não mudam.
            </p>
          </div>
        )}
      </section>

      <section className="space-y-3 rounded-md border p-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <Label className="text-sm font-semibold">Cores herdam os dados técnicos</Label>
            <p className="text-xs text-muted-foreground">
              Ligado: unidade, medidas, NCM, fornecedor e preço valem para todas as cores (exceto as personalizadas).
            </p>
          </div>
          <Switch checked={form.inherit_specs} onCheckedChange={value => set('inherit_specs', value)} aria-label="Cores herdam os dados técnicos" />
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <Label className="text-xs">Unidade de consumo</Label>
            <Select value={form.consumption_unit || NONE} onValueChange={v => set('consumption_unit', v === NONE ? '' : v)}>
              <SelectTrigger className="mt-1 h-9"><SelectValue placeholder="—" /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>—</SelectItem>
                {UNITS.map(u => <SelectItem key={u} value={u}>{u}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs">Unidade de compra</Label>
            <Select value={form.purchase_unit || NONE} onValueChange={v => set('purchase_unit', v === NONE ? '' : v)}>
              <SelectTrigger className="mt-1 h-9"><SelectValue placeholder="igual ao consumo" /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Igual ao consumo</SelectItem>
                {UNITS.map(u => <SelectItem key={u} value={u}>{u}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs">Conversão</Label>
            <NumberInput value={form.conversion_rate ?? ''} onChange={v => set('conversion_rate', v || null)} min={0} step="0.0001" className="mt-1 h-9" />
          </div>
          <div>
            <Label className="text-xs">Largura</Label>
            <NumberInput value={form.dimensions_width} onChange={v => set('dimensions_width', v)} min={0} unit={group.dimensions_unit || 'mm'} className="mt-1 h-9" />
          </div>
          <div>
            <Label className="text-xs">Comprimento</Label>
            <NumberInput value={form.dimensions_length} onChange={v => set('dimensions_length', v)} min={0} unit={group.dimensions_unit || 'mm'} className="mt-1 h-9" />
          </div>
          <div>
            <Label className="text-xs">Espessura</Label>
            <NumberInput value={form.dimensions_thickness} onChange={v => set('dimensions_thickness', v)} min={0} step="0.01" unit="mm" className="mt-1 h-9" />
          </div>
          <div>
            <Label className="text-xs">NCM</Label>
            <Input value={form.ncm} onChange={e => set('ncm', e.target.value)} className="mt-1 h-9 font-mono" placeholder="0000.00.00" />
          </div>
          <div className="sm:col-span-2">
            <Label className="text-xs">Fornecedor preferencial</Label>
            <Select value={form.preferred_supplier_id ?? NONE} onValueChange={v => set('preferred_supplier_id', v === NONE ? null : v)}>
              <SelectTrigger className="mt-1 h-9"><SelectValue placeholder="A definir" /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>— A definir —</SelectItem>
                {suppliers.map(s => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs">Preço padrão (R$)</Label>
            <NumberInput value={form.default_unit_price ?? ''} onChange={v => set('default_unit_price', v || null)} min={0} step="0.01" className="mt-1 h-9" />
          </div>
          <div>
            <Label className="text-xs">Múltiplo de compra</Label>
            <NumberInput value={form.purchase_multiple ?? ''} onChange={v => set('purchase_multiple', v || null)} min={0} step="0.01" className="mt-1 h-9" />
          </div>
          <div>
            <Label className="text-xs">Pedido mínimo</Label>
            <NumberInput value={form.min_order_quantity ?? ''} onChange={v => set('min_order_quantity', v || null)} min={0} step="0.01" className="mt-1 h-9" />
          </div>
          <div>
            <Label className="text-xs">Prazo (dias)</Label>
            <NumberInput value={form.lead_time_days ?? ''} onChange={v => set('lead_time_days', v || null)} min={0} step="1" decimals={0} className="mt-1 h-9" />
          </div>
        </div>
      </section>

      {isDublado && (
        <section className="space-y-3 rounded-md border p-3">
          <Label className="text-sm font-semibold">Dublado — como comprar</Label>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="sm:col-span-3">
              <Label className="text-xs">Modo de compra</Label>
              <Select value={form.dublado_purchase_mode} onValueChange={v => set('dublado_purchase_mode', v as FamilyForm['dublado_purchase_mode'])}>
                <SelectTrigger className="mt-1 h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(Object.keys(DUBLADO_MODE_LABELS) as FamilyForm['dublado_purchase_mode'][]).map(mode => (
                    <SelectItem key={mode} value={mode}>{DUBLADO_MODE_LABELS[mode]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {form.dublado_purchase_mode === 'faces_dubladora' && <>
              <div className="sm:col-span-2">
                <Label className="text-xs">Dubladora</Label>
                <Select value={form.dublagem_supplier_id ?? NONE} onValueChange={v => set('dublagem_supplier_id', v === NONE ? null : v)}>
                  <SelectTrigger className="mt-1 h-9"><SelectValue placeholder="A definir" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>— A definir —</SelectItem>
                    {suppliers.map(s => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-xs">Serviço (R$/m)</Label>
                <NumberInput value={form.dublagem_service_price_per_m ?? ''} onChange={v => set('dublagem_service_price_per_m', v || null)} min={0} step="0.01" className="mt-1 h-9" />
              </div>
            </>}
          </div>
          <p className="text-xs text-muted-foreground">
            As faces (A e B) e a regra de cor ficam na aba Composição. Sem fornecedor, a compra cai no rascunho “A definir”.
          </p>
        </section>
      )}

      <section className="space-y-2 rounded-md border p-3">
        <div className="flex items-center justify-between gap-2">
          <Label className="text-sm font-semibold">Divergências entre as cores</Label>
          {group.inherit_specs === true && (
            <Button type="button" size="sm" variant="outline" onClick={applyToColors} disabled={applying}>
              {applying && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}
              Aplicar às cores
            </Button>
          )}
        </div>
        {loadingDiv ? (
          <p className="text-xs text-muted-foreground">Carregando…</p>
        ) : divergences.length === 0 ? (
          <p className="text-xs text-muted-foreground">Todas as cores têm os mesmos dados técnicos.</p>
        ) : (
          <ul className="space-y-1 text-xs">
            {divergences.map(d => (
              <li key={d.field} className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
                <span>
                  <strong>{labelOf.get(d.field) ?? d.field}</strong>: {(d.values_found ?? []).join(' · ')}
                  <span className="text-muted-foreground"> ({d.skus} SKUs)</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="flex justify-end">
        <Button type="button" onClick={save} disabled={saving} className="gap-1">
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          Salvar família
        </Button>
      </div>
    </div>
  );
}
