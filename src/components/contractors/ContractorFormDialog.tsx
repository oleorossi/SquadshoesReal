import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import {
  Buildings, CheckCircle, CircleNotch as Loader2, Clock, CurrencyDollar, Handshake, MapPin, Receipt,
} from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { Contractor } from '@/hooks/useContractors';
import { formatCurrency } from '@/lib/utils';
import { serviceOrderSectorLabel } from '@/lib/serviceOrderSectors';
import {
  LEAD_DAYS_MAX, LEAD_DAYS_MIN, PERSON_TYPE_OPTIONS, documentLabel, formatDocument,
  validateContractorProfile, type ContractorPersonType,
} from '@/lib/contractorProfile';

/** Formulário vazio de prestador — mora aqui porque é o valor inicial DESTE form. */
export const emptyContractor: Partial<Contractor> = {
  name: '', trade_name: '', cnpj_cpf: '', phone: '', email: '', address: '',
  city: '', state: '', service_type: '', notes: '', active: true, payment_days: 15,
  // E1: tipo vazio (= não informado) e PIX vazio por padrão.
  person_type: null, pix_key: '', default_lead_days: null,
  payment_period: 'mensal', loss_discount_enabled: true, loss_discount_material: true,
  loss_material_cost_per_pair: 0,
};

const NAO_INFORMADO = 'nao_informado';

const PERIOD_OPTIONS = [
  { value: 'semanal', label: 'Semanal (segunda a domingo)' },
  { value: 'quinzenal', label: 'Quinzenal (1–15 e 16–fim do mês)' },
  { value: 'mensal', label: 'Mensal' },
] as const;

interface RateSummaryRow { id: string; sector: string; price_per_pair: number; valid_from: string; valid_to: string | null }

/** Tarifas vigentes (contractor_service_rates) — só leitura; editar fica em "Tarifas". */
function ContractorRatesSummary({
  contractorId, onOpenRates,
}: { contractorId: string | null | undefined; onOpenRates?: () => void }) {
  const today = new Date().toLocaleDateString('sv-SE');
  const { data: rates = [], isLoading } = useQuery({
    queryKey: ['contractor_service_rates', contractorId, 'vigentes'],
    enabled: !!contractorId,
    queryFn: async () => {
      const { data, error } = await (supabase as unknown as {
        from: (t: string) => {
          select: (c: string) => { eq: (k: string, v: string) => { order: (k: string) => Promise<{ data: RateSummaryRow[] | null; error: unknown }> } };
        };
      })
        .from('contractor_service_rates')
        .select('id, sector, price_per_pair, valid_from, valid_to')
        .eq('contractor_id', contractorId as string)
        .order('sector');
      if (error) throw error;
      return (data ?? []).filter((r) => r.valid_from <= today && (!r.valid_to || r.valid_to >= today));
    },
  });

  if (!contractorId) {
    return <p className="text-xs text-muted-foreground sm:col-span-2">Salve o prestador para cadastrar o preço por par de cada serviço.</p>;
  }
  return (
    <div className="space-y-2 sm:col-span-2" data-tarifas-vigentes>
      {isLoading ? (
        <p className="text-xs text-muted-foreground">Carregando tarifas…</p>
      ) : rates.length === 0 ? (
        <p className="text-xs text-muted-foreground">Nenhuma tarifa vigente. Sem tarifa, a OS sai sem preço por par.</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {rates.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
              <span className="text-foreground">{serviceOrderSectorLabel(r.sector)}</span>
              <span className="font-mono tabular-nums text-foreground">{formatCurrency(Number(r.price_per_pair))}/par</span>
            </li>
          ))}
        </ul>
      )}
      {onOpenRates && (
        <Button type="button" variant="outline" size="sm" className="h-10" onClick={onOpenRates}>
          <CurrencyDollar className="mr-1.5 h-4 w-4" /> Editar tarifas
        </Button>
      )}
    </div>
  );
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  value: Partial<Contractor>;
  onChange: React.Dispatch<React.SetStateAction<Partial<Contractor>>>;
  isEditing: boolean;
  onEditingChange: (editing: boolean) => void;
  onSave: () => void;
  saving: boolean;
  /** Abre a tabela de preços do prestador (só quando editando um cadastro salvo). */
  onOpenRates?: () => void;
}

/**
 * Cadastro de prestador — dados e prazo de pagamento.
 *
 * Extraído de `src/pages/Contractors.tsx` em 10/08/2026. A página tem ~3.100
 * linhas e ZERO componentes internos: tudo é JSX inline numa função só, com
 * ~40 `useState` no mesmo escopo.
 *
 * ⚠ Este diálogo veio porque a fronteira dele é sã: 8 props. Medido no mesmo
 * dia, os outros blocos da página exigiriam **34 a 55 props** cada — um
 * componente de 40 props é pior que o monólito (ilegível, intestável, e com o
 * TS loose do projeto uma prop trocada por outra do mesmo tipo passa em
 * silêncio). Quebrar o resto exige primeiro extrair o estado da página para um
 * hook; é decisão de fronteira, não de recorte.
 */
export function ContractorFormDialog({
  open, onOpenChange, value, onChange, isEditing, onEditingChange, onSave, saving, onOpenRates,
}: Props) {
  const errors = validateContractorProfile(value as Parameters<typeof validateContractorProfile>[0]);
  const hasErrors = Object.keys(errors).length > 0;
  const personType = (value.person_type ?? null) as ContractorPersonType | null;
  const lossOn = value.loss_discount_enabled ?? true;
  const fieldError = (msg?: string) => msg ? <p className="text-xs text-destructive">{msg}</p> : null;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) { onChange({ ...emptyContractor }); onEditingChange(false); }
      }}
    >
      <DialogContent className="max-h-[90vh] gap-0 overflow-y-auto p-0 sm:max-w-2xl">
        <DialogHeader className="border-b border-border px-5 pb-4 pt-5 pr-14 sm:px-6 sm:pt-6">
          <p className="eyebrow">TERCEIRIZAÇÃO · FICHA DO PRESTADOR</p>
          <DialogTitle>{isEditing ? 'Editar prestador' : 'Novo prestador'}</DialogTitle>
          <DialogDescription>Identificação, contato, prazos, PIX, regras do fechamento e preço por par.</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2 sm:p-6">
          <div className="section-label flex items-center gap-2 border-b border-border pb-2 sm:col-span-2"><Buildings className="h-3.5 w-3.5" /> 01 · Identificação</div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Nome / razão social *</Label>
            <Input value={value.name || ''} onChange={e => onChange(p => ({ ...p, name: e.target.value }))} />
          </div>
          <div className="space-y-1.5">
            <Label>Nome fantasia</Label>
            <Input value={value.trade_name || ''} onChange={e => onChange(p => ({ ...p, trade_name: e.target.value }))} />
          </div>
          <div className="space-y-1.5">
            <Label>Tipo do prestador</Label>
            <Select
              value={personType ?? NAO_INFORMADO}
              onValueChange={v => onChange(p => ({ ...p, person_type: v === NAO_INFORMADO ? null : (v as ContractorPersonType) }))}
            >
              <SelectTrigger data-campo="tipo-prestador"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NAO_INFORMADO}>Não informado</SelectItem>
                {PERSON_TYPE_OPTIONS.map(o => (
                  <SelectItem key={o.value} value={o.value}>{o.label} — {o.hint}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>{documentLabel(personType)}</Label>
            <Input
              value={value.cnpj_cpf || ''}
              inputMode="numeric"
              onChange={e => onChange(p => ({ ...p, cnpj_cpf: e.target.value }))}
              onBlur={e => onChange(p => ({ ...p, cnpj_cpf: formatDocument(e.target.value) }))}
              aria-invalid={!!errors.cnpj_cpf}
              className="font-mono text-sm"
              data-campo="documento"
            />
            {fieldError(errors.cnpj_cpf)}
          </div>

          <div className="section-label mt-2 flex items-center gap-2 border-b border-border pb-2 sm:col-span-2"><MapPin className="h-3.5 w-3.5" /> 02 · Contato e localização</div>
          <div className="space-y-1.5">
            <Label>Telefone</Label>
            <Input value={value.phone || ''} onChange={e => onChange(p => ({ ...p, phone: e.target.value }))} />
          </div>
          <div className="space-y-1.5">
            <Label>E-mail</Label>
            <Input type="email" value={value.email || ''} onChange={e => onChange(p => ({ ...p, email: e.target.value }))} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Endereço</Label>
            <Input value={value.address || ''} onChange={e => onChange(p => ({ ...p, address: e.target.value }))} />
          </div>
          <div className="space-y-1.5">
            <Label>Cidade</Label>
            <Input value={value.city || ''} onChange={e => onChange(p => ({ ...p, city: e.target.value }))} />
          </div>
          <div className="space-y-1.5">
            <Label>UF</Label>
            <Input value={value.state || ''} onChange={e => onChange(p => ({ ...p, state: e.target.value }))} maxLength={2} className="uppercase" />
          </div>

          <div className="section-label mt-2 flex items-center gap-2 border-b border-border pb-2 sm:col-span-2"><Handshake className="h-3.5 w-3.5" /> 03 · Operação e pagamento</div>
          <div className="space-y-1.5">
            <Label>Tipo de serviço</Label>
            <Input value={value.service_type || ''} onChange={e => onChange(p => ({ ...p, service_type: e.target.value }))} placeholder="Ex.: Costura, corte, bordado" />
          </div>
          <div className="space-y-1.5">
            <Label className="flex items-center gap-1.5"><Clock className="h-3.5 w-3.5" /> Prazo de pagamento</Label>
            <div className="relative">
              <Input
                type="number"
                min={0}
                value={value.payment_days ?? 15}
                onChange={e => onChange(p => ({ ...p, payment_days: Number(e.target.value) }))}
                className="pr-12 font-mono"
              />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">dias</span>
            </div>
            {fieldError(errors.payment_days)}
          </div>
          <div className="space-y-1.5">
            <Label>Prazo padrão de produção</Label>
            <div className="relative">
              <Input
                type="number"
                min={LEAD_DAYS_MIN}
                max={LEAD_DAYS_MAX}
                step="1"
                value={value.default_lead_days ?? ''}
                onChange={e => onChange(p => ({
                  ...p,
                  default_lead_days: e.target.value === '' ? null : Number(e.target.value),
                }))}
                placeholder="Padrão: 10"
                aria-invalid={!!errors.default_lead_days}
                className="pr-20 font-mono"
                data-campo="prazo-padrao"
              />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">dias úteis</span>
            </div>
            {fieldError(errors.default_lead_days)}
            <p className="text-[11px] text-muted-foreground">Usado quando a OS sai sem prazo combinado.</p>
          </div>
          <div className="space-y-1.5">
            <Label>Chave PIX</Label>
            <Input
              value={value.pix_key || ''}
              onChange={e => onChange(p => ({ ...p, pix_key: e.target.value }))}
              placeholder="CPF, celular, e-mail ou chave aleatória"
              aria-invalid={!!errors.pix_key}
              className="font-mono text-sm"
              data-campo="pix"
            />
            {fieldError(errors.pix_key)}
            <p className="text-[11px] text-muted-foreground">Sai no recibo do fechamento.</p>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Situação do cadastro</Label>
            <Select value={value.active ? 'true' : 'false'} onValueChange={v => onChange(p => ({ ...p, active: v === 'true' }))}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="true">Ativo — disponível para novas OS</SelectItem>
                <SelectItem value="false">Inativo — somente histórico</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">Inativar preserva OS, tarifas e pagamentos anteriores.</p>
          </div>
          <div className="space-y-1.5">
            <Label>Frete de tira (R$)</Label>
            <Input
              type="number"
              min={0}
              step="0.01"
              value={value.strap_freight_amount ?? ''}
              onChange={e => onChange(p => ({
                ...p,
                strap_freight_amount: e.target.value === '' ? null : Number(e.target.value),
              }))}
              placeholder="Ex.: 70"
              className="font-mono"
            />
          </div>
          <div className="space-y-1.5">
            <Label>Frete a cada (metros)</Label>
            <Input
              type="number"
              min={0}
              step="1"
              value={value.strap_freight_per_meters ?? ''}
              onChange={e => onChange(p => ({
                ...p,
                strap_freight_per_meters: e.target.value === '' ? null : Number(e.target.value),
              }))}
              placeholder="Ex.: 1600"
              className="font-mono"
            />
            <p className="text-[11px] text-muted-foreground">
              Usado na OS de remessa de tira (R$/m = valor ÷ metros). Deixe em branco se o prestador não faz tira.
            </p>
          </div>
          <div className="section-label mt-2 flex items-center gap-2 border-b border-border pb-2 sm:col-span-2"><Receipt className="h-3.5 w-3.5" /> 04 · Fechamento</div>
          <div className="space-y-1.5">
            <Label>Período do pagamento</Label>
            <Select
              value={value.payment_period ?? 'mensal'}
              onValueChange={v => onChange(p => ({ ...p, payment_period: v as Contractor['payment_period'] }))}
            >
              <SelectTrigger data-campo="periodo"><SelectValue /></SelectTrigger>
              <SelectContent>
                {PERIOD_OPTIONS.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Material por par perdido (R$)</Label>
            <Input
              type="number"
              min={0}
              step="0.01"
              value={value.loss_material_cost_per_pair ?? 0}
              disabled={!lossOn || value.loss_discount_material === false}
              onChange={e => onChange(p => ({ ...p, loss_material_cost_per_pair: e.target.value === '' ? 0 : Number(e.target.value) }))}
              aria-invalid={!!errors.loss_material_cost_per_pair}
              className="font-mono"
              data-campo="material-par"
            />
            {fieldError(errors.loss_material_cost_per_pair)}
          </div>
          <label className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-border px-3 py-2 sm:col-span-2">
            <span className="text-sm text-foreground">Perda desconta do prestador
              <span className="block text-[11px] text-muted-foreground">Pares perdidos saem do fechamento pelo R$/par da OS.</span>
            </span>
            <Switch
              checked={lossOn}
              onCheckedChange={c => onChange(p => ({ ...p, loss_discount_enabled: c }))}
              data-campo="perda-desconta"
            />
          </label>
          <label className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-border px-3 py-2 sm:col-span-2">
            <span className="text-sm text-foreground">Descontar também o material
              <span className="block text-[11px] text-muted-foreground">Soma o material por par acima em cada par perdido.</span>
            </span>
            <Switch
              checked={value.loss_discount_material ?? true}
              disabled={!lossOn}
              onCheckedChange={c => onChange(p => ({ ...p, loss_discount_material: c }))}
            />
          </label>

          <div className="section-label mt-2 flex items-center gap-2 border-b border-border pb-2 sm:col-span-2"><CurrencyDollar className="h-3.5 w-3.5" /> 05 · Preço por par (tarifas vigentes)</div>
          <ContractorRatesSummary contractorId={isEditing ? value.id : null} onOpenRates={onOpenRates} />

          <div className="space-y-1.5 sm:col-span-2">
            <Label>Observações</Label>
            <Textarea value={value.notes || ''} onChange={e => onChange(p => ({ ...p, notes: e.target.value }))} rows={3} className="resize-none" />
          </div>

          {value.active && value.name && (
            <div className="flex items-center gap-2 rounded-lg border border-success/30 bg-success/5 p-3 text-xs text-success sm:col-span-2">
              <CheckCircle className="h-4 w-4 shrink-0" weight="fill" /> O prestador ficará disponível para planejamento e emissão de OS.
            </div>
          )}
        </div>

        <DialogFooter className="sticky bottom-0 gap-2 border-t border-border bg-background px-5 py-4 sm:px-6">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button onClick={onSave} disabled={saving || hasErrors} data-salvar-prestador>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Salvar prestador
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default ContractorFormDialog;
