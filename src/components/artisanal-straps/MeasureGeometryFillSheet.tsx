/**
 * Assistente — tipo, medida, grupo de estoque e origem.
 *
 * O tipo é a família (TIRA CHATA). A medida não entra no nome do tipo.
 * Grupo nasce "TIPO NMM" sob TIRAS. Origem padrão: prestador.
 * Só overlock 5 mm pode nascer na fábrica.
 * Pular a origem deixa o selo "Incompleta: falta receita/prestador" no Hub.
 */
import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  Check,
  LockKey,
  Warning,
} from '@phosphor-icons/react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NumberInput } from '@/components/ui/number-input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { StrapIdentityTrail } from '@/components/artisanal-straps/StrapIdentityTrail';
import {
  type ArtisanalStrapCapabilities,
  type ArtisanalStrapCatalog,
} from '@/hooks/useArtisanalStraps';
import { strapMeasureYieldBoardKey } from '@/hooks/useStrapMeasureYieldBoard';
import { useContractors } from '@/hooks/useContractors';
import { saveArtisanalStrapMeasureHubFields } from '@/lib/saveArtisanalStrapMeasureHubFields';
import { ensureStrapMeasureStockGroup } from '@/lib/ensureStrapMeasureStockGroup';
import {
  STRAP_MEASURE_INCOMPLETE_LABEL,
  STRAP_MEASURE_LABOR_INCOMPLETE_LABEL,
  STRAP_PARENT_GROUP_NAME,
  assessNewStrapTypeName,
  defaultStrapOrigin,
  findStrapMeasureForTypeWidth,
  strapMeasureWizardCanFinish,
  strapStockGroupName,
} from '@/lib/strapMeasureWizard';
import {
  formatStrapNapaGeometryLabel,
  strapGeometryYieldCeiling,
} from '@/lib/strapNapaGeometry';
import { supabase } from '@/integrations/supabase/client';
import { cn } from '@/lib/utils';
import { searchMatches } from '@/lib/searchUtils';
import { toast } from 'sonner';

interface UntypedQueryResult {
  data: unknown;
  error: unknown;
}

interface UntypedSupabaseClient {
  rpc: (name: string, params?: Record<string, unknown>) => PromiseLike<UntypedQueryResult>;
}

const db = supabase as unknown as UntypedSupabaseClient;

/** Bobina padrão da fábrica (grill Q15). */
export const DEFAULT_STRAP_NAPA_GEOMETRY = { widthMm: 1370, lengthMm: 1000 } as const;

export interface MeasureGeometryFillSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  catalog: ArtisanalStrapCatalog;
  capabilities: ArtisanalStrapCapabilities;
  measureId?: string | null;
}

type WizardStep = 'tipo' | 'medida' | 'origem' | 'resumo';

const STEPS: Array<{ id: WizardStep; label: string }> = [
  { id: 'tipo', label: 'Tipo' },
  { id: 'medida', label: 'Medida' },
  { id: 'origem', label: 'Origem' },
  { id: 'resumo', label: 'Resumo' },
];

function numberOrZero(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function errMsg(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object' && 'message' in error) {
    return String((error as { message: unknown }).message);
  }
  return 'Erro desconhecido';
}

export function MeasureGeometryFillSheet({
  open,
  onOpenChange,
  catalog,
  capabilities,
  measureId: initialMeasureId = null,
}: MeasureGeometryFillSheetProps) {
  const queryClient = useQueryClient();
  const contractorsQuery = useContractors();

  const canWrite = capabilities.manage_strap_catalog === true;
  const canApprove = capabilities.approve_strap_recipe === true;
  const canSeeFinancial = capabilities.can_see_financial_values === true;

  const [step, setStep] = useState<WizardStep>('tipo');
  const [measureId, setMeasureId] = useState('');
  const [typeId, setTypeId] = useState('');
  const [creatingType, setCreatingType] = useState(false);
  const [typeName, setTypeName] = useState('');
  const [finishedWidthMm, setFinishedWidthMm] = useState(0);
  const [bandMm, setBandMm] = useState(0);
  const [yieldMPerM, setYieldMPerM] = useState(0);
  const [laborCostPerM, setLaborCostPerM] = useState(0);
  const [origin, setOrigin] = useState<'fabrica' | 'prestador'>('prestador');
  const [originTouched, setOriginTouched] = useState(false);
  const [contractorId, setContractorId] = useState('');
  const [napaGroupId, setNapaGroupId] = useState('');
  const [skipOrigin, setSkipOrigin] = useState(false);
  const [typeQuery, setTypeQuery] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const activeTypes = useMemo(
    () => catalog.types.filter((type) => type.active !== false).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
    [catalog.types],
  );
  const visibleTypes = useMemo(
    () => activeTypes.filter((type) => !typeQuery.trim() || searchMatches(type.name, typeQuery)),
    [activeTypes, typeQuery],
  );
  const selectedMeasure = catalog.measures.find((item) => item.id === measureId);
  const selectedType = activeTypes.find((type) => type.id === (typeId || selectedMeasure?.strap_type_id));
  const typeAssessment = assessNewStrapTypeName(typeName, activeTypes);
  const effectiveTypeName = (selectedType?.name || (creatingType ? typeAssessment.name : '')).trim();
  const effectiveWidth = selectedMeasure
    ? numberOrZero(selectedMeasure.finished_width_mm)
    : finishedWidthMm;
  const predictedGroupName = effectiveTypeName && effectiveWidth > 0
    ? strapStockGroupName(effectiveTypeName, effectiveWidth)
    : '';
  const factoryAllowed = defaultStrapOrigin(effectiveTypeName, effectiveWidth) === 'fabrica';

  const contractors = (contractorsQuery.data || []).filter((contractor) => contractor.active !== false);

  const napaPreviewQuery = useQuery({
    queryKey: ['napa-groups-matching-geometry', DEFAULT_STRAP_NAPA_GEOMETRY.widthMm, DEFAULT_STRAP_NAPA_GEOMETRY.lengthMm],
    enabled: open,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await db.rpc('list_napa_groups_matching_geometry', {
        p_width_mm: DEFAULT_STRAP_NAPA_GEOMETRY.widthMm,
        p_length_mm: DEFAULT_STRAP_NAPA_GEOMETRY.lengthMm,
      });
      if (error) throw error;
      const rows = Array.isArray(data) ? data : [];
      return rows.map((raw) => {
        const row = raw as Record<string, unknown>;
        return {
          id: String(row.napa_group_id ?? ''),
          name: String(row.napa_group_name ?? ''),
        };
      }).filter((row) => row.id && row.name);
    },
  });
  const napaFamilies = napaPreviewQuery.data || [];
  const geomKey = {
    minMm: Math.min(DEFAULT_STRAP_NAPA_GEOMETRY.widthMm, DEFAULT_STRAP_NAPA_GEOMETRY.lengthMm),
    maxMm: Math.max(DEFAULT_STRAP_NAPA_GEOMETRY.widthMm, DEFAULT_STRAP_NAPA_GEOMETRY.lengthMm),
  };
  const theoretical = strapGeometryYieldCeiling(geomKey, bandMm || undefined);
  const selectedNapa = napaFamilies.find((family) => family.id === napaGroupId);
  const selectedContractor = contractors.find((contractor) => contractor.id === contractorId);

  const deferLabor = !skipOrigin && origin === 'prestador' && !canSeeFinancial;
  const canFinish = strapMeasureWizardCanFinish({
    typeName: effectiveTypeName,
    widthMm: effectiveWidth,
    creatingType: creatingType && !selectedType,
    typeAccepted: creatingType ? typeAssessment.ok : !!selectedType,
    skipOrigin,
    origin,
    contractorId,
    napaGroupId,
    yieldMPerM,
    bandMm,
    laborCostPerM,
    canPriceLabor: canSeeFinancial,
  }) && (skipOrigin || canApprove);

  useEffect(() => {
    if (!open) return;
    setValidationError(null);
    setSkipOrigin(false);
    setOriginTouched(false);
    setNapaGroupId('');
    setContractorId('');
    const seedId = initialMeasureId || '';
    setMeasureId(seedId);
    setStep(seedId ? 'origem' : 'tipo');
    if (!seedId) {
      setTypeId('');
      setCreatingType(false);
      setTypeName('');
      setFinishedWidthMm(0);
      setBandMm(0);
      setYieldMPerM(0);
      setLaborCostPerM(0);
      return;
    }
    const measure = catalog.measures.find((item) => item.id === seedId);
    const type = catalog.types.find((item) => item.id === measure?.strap_type_id);
    setTypeId(type?.id || '');
    setCreatingType(false);
    setTypeName(type?.name || '');
    setFinishedWidthMm(numberOrZero(measure?.finished_width_mm));
    setLaborCostPerM(numberOrZero(measure?.preco_artesanal_per_m));
  }, [open, initialMeasureId, catalog.measures, catalog.types]);

  useEffect(() => {
    if (!open || originTouched) return;
    setOrigin(defaultStrapOrigin(effectiveTypeName, effectiveWidth));
  }, [open, originTouched, effectiveTypeName, effectiveWidth]);

  useEffect(() => {
    if (!open) return;
    const ceiling = strapGeometryYieldCeiling(geomKey, bandMm || undefined);
    if (ceiling > 0) setYieldMPerM((prev) => (prev > 0 ? prev : ceiling));
  }, [bandMm, open, geomKey.minMm, geomKey.maxMm]);

  const isSaving = busy;

  const openExistingMeasure = (nextId: string, notice?: string) => {
    const measure = catalog.measures.find((item) => item.id === nextId);
    const type = catalog.types.find((item) => item.id === measure?.strap_type_id);
    setMeasureId(nextId);
    setTypeId(type?.id || '');
    setCreatingType(false);
    setTypeName(type?.name || '');
    setFinishedWidthMm(numberOrZero(measure?.finished_width_mm));
    setLaborCostPerM(numberOrZero(measure?.preco_artesanal_per_m));
    setSkipOrigin(false);
    setStep('origem');
    if (notice) toast.message(notice);
  };

  const continueFromMeasure = () => {
    setValidationError(null);
    if (creatingType && !selectedType && !typeAssessment.ok) {
      setValidationError(typeAssessment.message || 'Corrija o nome do tipo.');
      setStep('tipo');
      return;
    }
    if (!(effectiveWidth > 0)) {
      setValidationError('Informe a medida final (mm).');
      return;
    }
    const knownTypeId = selectedType?.id || '';
    const duplicate = knownTypeId
      ? findStrapMeasureForTypeWidth(catalog.measures, knownTypeId, effectiveWidth, measureId || null)
      : null;
    if (duplicate) {
      openExistingMeasure(
        duplicate.id,
        `A medida ${effectiveWidth.toLocaleString('pt-BR')} mm de ${selectedType?.name} já existe. Abrimos o cadastro existente.`,
      );
      return;
    }
    setStep('origem');
  };

  const ensureMeasureId = async (): Promise<{
    measureId: string;
    typeId: string;
    typeName: string;
    widthMm: number;
  }> => {
    if (measureId && selectedType) {
      return {
        measureId,
        typeId: selectedType.id,
        typeName: selectedType.name,
        widthMm: effectiveWidth,
      };
    }
    if (!creatingType || !typeAssessment.ok) {
      throw new Error(typeAssessment.message || 'Selecione o tipo da tira.');
    }
    if (!(finishedWidthMm > 0)) throw new Error('Informe a medida final (mm).');

    const typeResult = await db.rpc('save_artisanal_strap_type', {
      p_name: typeAssessment.name,
      p_id: null,
      p_active: true,
      p_reason: 'Hub: criar tipo (assistente da medida)',
    });
    if (typeResult.error) throw typeResult.error;
    const createdTypeId = String(typeResult.data ?? '');
    if (!createdTypeId) throw new Error('Não foi possível criar o tipo de tira.');

    const already = findStrapMeasureForTypeWidth(catalog.measures, createdTypeId, finishedWidthMm);
    if (already) {
      return {
        measureId: already.id,
        typeId: createdTypeId,
        typeName: typeAssessment.name,
        widthMm: finishedWidthMm,
      };
    }

    const displayName = `${finishedWidthMm.toLocaleString('pt-BR')} mm`;
    const measureResult = await db.rpc('save_artisanal_strap_measure', {
      p_strap_type_id: createdTypeId,
      p_display_name: displayName,
      p_finished_width_mm: finishedWidthMm,
      p_id: null,
      p_active: true,
      p_reason: 'Hub: criar medida (assistente)',
    });
    if (measureResult.error) throw measureResult.error;
    const createdMeasureId = String(measureResult.data ?? '');
    if (!createdMeasureId) throw new Error('Não foi possível criar a medida.');
    return {
      measureId: createdMeasureId,
      typeId: createdTypeId,
      typeName: typeAssessment.name,
      widthMm: finishedWidthMm,
    };
  };

  const handleFinish = async () => {
    setValidationError(null);
    if (!canWrite) {
      setValidationError('Sem permissão para gravar a medida.');
      return;
    }
    if (!canFinish) {
      setValidationError(skipOrigin
        ? 'Informe tipo e medida antes de criar.'
        : 'Preencha napa, rendimento e, no prestador, quem executa. Ou pule a origem.');
      return;
    }

    setBusy(true);
    try {
      const knownTypeId = selectedType?.id || '';
      const duplicate = !measureId && knownTypeId
        ? findStrapMeasureForTypeWidth(catalog.measures, knownTypeId, effectiveWidth)
        : null;
      if (duplicate) {
        openExistingMeasure(
          duplicate.id,
          `A medida ${effectiveWidth.toLocaleString('pt-BR')} mm já existe. Abrimos o cadastro existente em vez de duplicar.`,
        );
        return;
      }

      const ensured = await ensureMeasureId();
      setMeasureId(ensured.measureId);
      const group = await ensureStrapMeasureStockGroup({
        measureId: ensured.measureId,
        typeName: ensured.typeName,
        finishedWidthMm: ensured.widthMm,
        cutBandWidthMm: skipOrigin ? null : bandMm,
        strapOrigin: skipOrigin ? undefined : origin,
        contractorId: origin === 'prestador' ? contractorId : null,
      });

      if (!skipOrigin && !deferLabor) {
        const originResult = await db.rpc('register_strap_measure_hub_origin', {
          p_measure_id: ensured.measureId,
          p_napa_group_id: napaGroupId,
          p_yield_m_per_m: yieldMPerM,
          p_cut_band_width_mm: bandMm,
          p_origin: origin,
          p_contractor_id: origin === 'prestador' ? contractorId : null,
          p_transformation_cost_per_m: canSeeFinancial ? laborCostPerM : 0,
          p_reason: 'Hub: origem da medida (assistente)',
        });
        if (originResult.error) throw originResult.error;

        const yieldResult = await db.rpc('set_strap_measure_geometry_yield', {
          p_measure_id: ensured.measureId,
          p_yield_m_per_m: yieldMPerM,
          p_cut_band_width_mm: bandMm,
          p_geometry_width_mm: DEFAULT_STRAP_NAPA_GEOMETRY.widthMm,
          p_geometry_length_mm: DEFAULT_STRAP_NAPA_GEOMETRY.lengthMm,
        });
        if (yieldResult.error) throw yieldResult.error;

        if (canSeeFinancial && laborCostPerM >= 0) {
          await saveArtisanalStrapMeasureHubFields(
            ensured.measureId,
            { precoArtesanalPerM: laborCostPerM },
            'Hub: mão de obra da medida (assistente)',
          );
        }
      }

      await queryClient.invalidateQueries({ queryKey: strapMeasureYieldBoardKey });
      await queryClient.invalidateQueries({ queryKey: ['artisanal-strap-catalog'] });
      await queryClient.invalidateQueries({ queryKey: ['product_groups'] });

      if (deferLabor) {
        const yieldResult = await db.rpc('set_strap_measure_geometry_yield', {
          p_measure_id: ensured.measureId,
          p_yield_m_per_m: yieldMPerM,
          p_cut_band_width_mm: bandMm,
          p_geometry_width_mm: DEFAULT_STRAP_NAPA_GEOMETRY.widthMm,
          p_geometry_length_mm: DEFAULT_STRAP_NAPA_GEOMETRY.lengthMm,
        });
        if (yieldResult.error) throw yieldResult.error;
        toast.warning(`${STRAP_MEASURE_LABOR_INCOMPLETE_LABEL}. A ficha salva com aviso. Esta tira não gera OC nem OS até cadastrar a receita e a mão de obra.`);
      } else if (skipOrigin) {
        toast.warning(`${STRAP_MEASURE_INCOMPLETE_LABEL}. A ficha salva com aviso. Esta tira não gera OC nem OS até ter receita e prestador.`);
      } else {
        toast.success(
          group.created
            ? `Grupo ${group.groupName} criado sob ${STRAP_PARENT_GROUP_NAME}, com receita de napa aprovada.`
            : `Grupo ${group.groupName} ligado e receita de napa aprovada.`,
        );
      }
      onOpenChange(false);
    } catch (error) {
      const message = errMsg(error);
      setValidationError(message);
      toast.error(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next && isSaving) return;
        onOpenChange(next);
      }}
    >
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-xl" aria-busy={isSaving}>
        <SheetHeader className="border-b border-border px-4 pb-4 pt-5 pr-12 sm:px-6">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">Hub de Tiras</Badge>
            {skipOrigin && <Badge variant="outline">{STRAP_MEASURE_INCOMPLETE_LABEL}</Badge>}
          </div>
          <SheetTitle>Cadastrar medida e rendimento</SheetTitle>
          <SheetDescription>
            O tipo é a família. A medida vira o grupo {STRAP_PARENT_GROUP_NAME} › TIPO NMM, com a largura em mm.
            Sem receita e sem prestador, a ficha salva com aviso. Essa tira não gera ordem de compra nem OS até cadastrar a receita e o prestador.
          </SheetDescription>
        </SheetHeader>

        <div className="flex gap-2 overflow-x-auto border-b border-border px-4 py-3 sm:px-6">
          {STEPS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={cn(
                'min-h-11 shrink-0 rounded-md px-3 text-sm font-medium',
                step === item.id ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground',
              )}
              onClick={() => setStep(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-4 py-5 sm:px-6">
          {!canWrite && (
            <Alert>
              <LockKey className="h-4 w-4" />
              <AlertTitle>Somente consulta</AlertTitle>
              <AlertDescription>Sua permissão não permite gravar.</AlertDescription>
            </Alert>
          )}

          <StrapIdentityTrail
            typeName={effectiveTypeName || undefined}
            measureName={selectedMeasure?.display_name
              || (effectiveWidth > 0 ? `${effectiveWidth.toLocaleString('pt-BR')} mm` : undefined)}
            baseName={predictedGroupName || undefined}
            baseLabel={predictedGroupName ? `Grupo sob ${STRAP_PARENT_GROUP_NAME}` : 'Grupo'}
          />

          {step === 'tipo' && (
            <section className="space-y-4" aria-labelledby="geom-fill-type">
              <h3 id="geom-fill-type" className="text-sm font-bold">Tipo da tira</h3>
              <div className="space-y-1.5">
                <Label htmlFor="geom-fill-type-search">Buscar tipo</Label>
                <Input
                  id="geom-fill-type-search"
                  value={typeQuery}
                  onChange={(event) => setTypeQuery(event.target.value)}
                  placeholder="Ex.: chata, meia cana"
                  className="min-h-11"
                  disabled={!canWrite || isSaving}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="geom-fill-type-select">Tipo existente</Label>
                <Select
                  value={creatingType ? '__new__' : (typeId || '')}
                  onValueChange={(value) => {
                    setValidationError(null);
                    if (value === '__new__') {
                      setCreatingType(true);
                      setTypeId('');
                      setMeasureId('');
                      return;
                    }
                    setCreatingType(false);
                    setTypeId(value);
                    setTypeName(activeTypes.find((type) => type.id === value)?.name || '');
                    setMeasureId('');
                  }}
                  disabled={!canWrite || isSaving}
                >
                  <SelectTrigger id="geom-fill-type-select" className="min-h-11">
                    <SelectValue placeholder="Selecione o tipo" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__new__">Novo tipo</SelectItem>
                    {visibleTypes.map((type) => (
                      <SelectItem key={type.id} value={type.id}>{type.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  Exemplos: TIRA CHATA, TIRA MEIA CANA. A medida não faz parte do tipo.
                </p>
              </div>

              {creatingType && (
                <div className="space-y-1.5">
                  <Label htmlFor="geom-fill-type-name">Nome do tipo novo</Label>
                  <Input
                    id="geom-fill-type-name"
                    value={typeName}
                    onChange={(event) => setTypeName(event.target.value)}
                    placeholder="Ex.: TIRA CHATA"
                    className="min-h-11"
                    disabled={!canWrite || isSaving}
                  />
                  {typeName.trim() && !typeAssessment.ok && (
                    <Alert>
                      <Warning className="h-4 w-4" />
                      <AlertTitle>Esse nome não cria um tipo</AlertTitle>
                      <AlertDescription className="space-y-2">
                        <p>{typeAssessment.message}</p>
                        {typeAssessment.suggestion && (
                          <Button
                            type="button"
                            variant="outline"
                            className="min-h-11"
                            onClick={() => {
                              setCreatingType(false);
                              setTypeId(typeAssessment.suggestion!.id);
                              setTypeName(typeAssessment.suggestion!.name);
                            }}
                          >
                            Usar {typeAssessment.suggestion.name}
                          </Button>
                        )}
                      </AlertDescription>
                    </Alert>
                  )}
                </div>
              )}
            </section>
          )}

          {step === 'medida' && (
            <section className="space-y-4" aria-labelledby="geom-fill-width-heading">
              <h3 id="geom-fill-width-heading" className="text-sm font-bold">Medida final</h3>
              <div className="space-y-1.5">
                <Label htmlFor="geom-fill-width">Largura da tira pronta</Label>
                <NumberInput
                  id="geom-fill-width"
                  value={finishedWidthMm}
                  onChange={(value) => {
                    setMeasureId('');
                    setFinishedWidthMm(Number(value) || 0);
                  }}
                  min={0}
                  step="1"
                  decimals={1}
                  unit="mm"
                  className="min-h-11"
                  disabled={!canWrite || isSaving || !!selectedMeasure}
                />
              </div>
              {predictedGroupName && (
                <p className="text-sm text-muted-foreground">
                  O grupo será <span className="font-semibold text-foreground">{predictedGroupName}</span>
                  {' '}sob {STRAP_PARENT_GROUP_NAME}, com largura {effectiveWidth.toLocaleString('pt-BR')} mm.
                </p>
              )}
              {catalog.measures.filter((measure) => measure.active).length > 0 && (
                <div className="space-y-1.5">
                  <Label htmlFor="geom-fill-existing">Abrir medida já cadastrada</Label>
                  <Select
                    value={measureId || undefined}
                    onValueChange={(value) => openExistingMeasure(value)}
                    disabled={!canWrite || isSaving}
                  >
                    <SelectTrigger id="geom-fill-existing" className="min-h-11">
                      <SelectValue placeholder="Se já existe, abra em vez de criar outra" />
                    </SelectTrigger>
                    <SelectContent>
                      {catalog.measures
                        .filter((measure) => measure.active)
                        .map((measure) => (
                          <SelectItem key={measure.id} value={measure.id}>
                            {catalog.types.find((type) => type.id === measure.strap_type_id)?.name || 'Tira'}
                            {' · '}
                            {measure.display_name}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </section>
          )}

          {step === 'origem' && (
            <section className="space-y-4" aria-labelledby="geom-fill-origin">
              <h3 id="geom-fill-origin" className="text-sm font-bold">Origem e receita de napa</h3>
              <div className="grid gap-2 sm:grid-cols-2">
                <Button
                  type="button"
                  variant={origin === 'prestador' ? 'default' : 'outline'}
                  className="min-h-11 whitespace-normal"
                  disabled={!canWrite || isSaving}
                  onClick={() => { setOriginTouched(true); setOrigin('prestador'); setSkipOrigin(false); }}
                >
                  Prestador
                </Button>
                <Button
                  type="button"
                  variant={origin === 'fabrica' ? 'default' : 'outline'}
                  className="min-h-11 whitespace-normal"
                  disabled={!canWrite || isSaving || !factoryAllowed}
                  onClick={() => { setOriginTouched(true); setOrigin('fabrica'); setSkipOrigin(false); }}
                >
                  Fábrica
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                {factoryAllowed
                  ? 'Overlock 5 mm pode ser feita na fábrica. O padrão das outras tiras é o prestador.'
                  : 'Só a overlock 5 mm é feita na fábrica. Esta medida vai para prestador.'}
              </p>

              {origin === 'prestador' && (
                <div className="space-y-1.5">
                  <Label htmlFor="geom-fill-contractor">Prestador</Label>
                  <Select
                    value={contractorId || undefined}
                    onValueChange={(value) => { setContractorId(value); setSkipOrigin(false); }}
                    disabled={!canWrite || isSaving}
                  >
                    <SelectTrigger id="geom-fill-contractor" className="min-h-11">
                      <SelectValue placeholder="Quem produz esta tira" />
                    </SelectTrigger>
                    <SelectContent>
                      {contractors.map((contractor) => (
                        <SelectItem key={contractor.id} value={contractor.id}>
                          {contractor.trade_name || contractor.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="geom-fill-napa">Napa-base da receita</Label>
                <Select
                  value={napaGroupId || undefined}
                  onValueChange={(value) => { setNapaGroupId(value); setSkipOrigin(false); }}
                  disabled={!canWrite || isSaving || napaPreviewQuery.isLoading}
                >
                  <SelectTrigger id="geom-fill-napa" className="min-h-11">
                    <SelectValue placeholder={napaPreviewQuery.isLoading ? 'Carregando napas…' : 'Bobina 1370×1000'} />
                  </SelectTrigger>
                  <SelectContent>
                    {napaFamilies.map((family) => (
                      <SelectItem key={family.id} value={family.id}>{family.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="geom-fill-yield-input">Rendimento (m/m)</Label>
                  <NumberInput
                    id="geom-fill-yield-input"
                    value={yieldMPerM}
                    onChange={(value) => { setYieldMPerM(Number(value) || 0); setSkipOrigin(false); }}
                    min={0}
                    step="1"
                    decimals={2}
                    unit="m/m"
                    className="min-h-11"
                    disabled={!canWrite || isSaving}
                  />
                  {theoretical > 0 && (
                    <p className="text-xs text-muted-foreground">
                      Teto teórico: {theoretical.toLocaleString('pt-BR')} m/m
                    </p>
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="geom-fill-band">Banda de corte</Label>
                  <NumberInput
                    id="geom-fill-band"
                    value={bandMm}
                    onChange={(value) => { setBandMm(Number(value) || 0); setSkipOrigin(false); }}
                    min={0}
                    step="1"
                    decimals={1}
                    unit="mm"
                    className="min-h-11"
                    disabled={!canWrite || isSaving}
                  />
                </div>
              </div>

              {canSeeFinancial && (
                <div className="max-w-xs space-y-1.5">
                  <Label htmlFor="geom-fill-labor">Mão de obra (R$/m)</Label>
                  <NumberInput
                    id="geom-fill-labor"
                    value={laborCostPerM}
                    onChange={(value) => setLaborCostPerM(Number(value) || 0)}
                    min={0}
                    step="0.01"
                    decimals={2}
                    unit="R$/m"
                    className="min-h-11"
                    disabled={!canWrite || isSaving}
                  />
                  {contractorId && !(laborCostPerM > 0) && (
                    <p className="text-xs font-medium text-amber-800 dark:text-amber-200">
                      Informe a mão de obra do prestador (R$/m), maior que zero. Sem isso a receita não grava.
                    </p>
                  )}
                </div>
              )}

              {!canApprove && (
                <p className="text-xs text-muted-foreground">
                  Sem permissão para aprovar receita. Dá para criar a medida e deixar o selo de incompleta.
                </p>
              )}

              <Button
                type="button"
                variant="outline"
                className="min-h-11 w-full"
                disabled={!canWrite || isSaving}
                onClick={() => { setSkipOrigin(true); setStep('resumo'); }}
              >
                Pular origem — a medida fica incompleta
              </Button>
            </section>
          )}

          {step === 'resumo' && (
            <section className="space-y-3" aria-labelledby="geom-fill-summary">
              <h3 id="geom-fill-summary" className="text-sm font-bold">O que será gravado</h3>
              <ul className="space-y-2 text-sm">
                <li className="rounded-md border border-border px-3 py-3">
                  <span className="text-muted-foreground">Tipo </span>
                  <span className="font-semibold text-foreground">{effectiveTypeName || '—'}</span>
                  {creatingType && !selectedType ? ' (novo)' : ''}
                </li>
                <li className="rounded-md border border-border px-3 py-3">
                  <span className="text-muted-foreground">Medida </span>
                  <span className="font-semibold text-foreground">
                    {effectiveWidth > 0 ? `${effectiveWidth.toLocaleString('pt-BR')} mm` : '—'}
                  </span>
                </li>
                <li className="rounded-md border border-border px-3 py-3">
                  <span className="text-muted-foreground">Grupo </span>
                  <span className="font-semibold text-foreground">{predictedGroupName || '—'}</span>
                  <span className="text-muted-foreground"> sob {STRAP_PARENT_GROUP_NAME}, largura {effectiveWidth > 0 ? `${effectiveWidth.toLocaleString('pt-BR')} mm` : '—'}</span>
                </li>
                <li className="rounded-md border border-border px-3 py-3">
                  {skipOrigin ? (
                    <span className="font-semibold text-foreground">{STRAP_MEASURE_INCOMPLETE_LABEL}</span>
                  ) : (
                    <>
                      <span className="font-semibold text-foreground">
                        {origin === 'fabrica' ? 'Fábrica' : `Prestador${selectedContractor ? `: ${selectedContractor.trade_name || selectedContractor.name}` : ''}`}
                      </span>
                      <span className="text-muted-foreground">
                        {' '}· napa {selectedNapa?.name || '—'} · {yieldMPerM.toLocaleString('pt-BR')} m/m · banda {bandMm.toLocaleString('pt-BR')} mm
                      </span>
                    </>
                  )}
                </li>
              </ul>
              {skipOrigin && (
                <p className="text-sm text-muted-foreground">
                  A ficha salva com aviso. Esta tira não gera ordem de compra nem OS até ter receita e prestador. O selo fica neste Hub.
                </p>
              )}
            </section>
          )}

          {validationError && (
            <Alert variant="destructive">
              <Warning className="h-4 w-4" />
              <AlertTitle>Não foi possível salvar</AlertTitle>
              <AlertDescription>{validationError}</AlertDescription>
            </Alert>
          )}
        </div>

        <SheetFooter className="border-t border-border px-4 py-4 sm:px-6">
          <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="ghost"
              className="min-h-11"
              disabled={isSaving}
              onClick={() => onOpenChange(false)}
            >
              Fechar
            </Button>
            {step !== 'resumo' ? (
              <Button
                type="button"
                className="min-h-11 gap-2"
                disabled={!canWrite || isSaving || (step === 'tipo' && creatingType && !!typeName.trim() && !typeAssessment.ok)}
                onClick={() => {
                  setValidationError(null);
                  if (step === 'tipo') {
                    if (creatingType && typeName.trim() && !typeAssessment.ok) {
                      setValidationError(typeAssessment.message || 'Corrija o nome do tipo.');
                      return;
                    }
                    if (!creatingType && !typeId) {
                      setValidationError('Selecione o tipo ou escolha Novo tipo.');
                      return;
                    }
                    setStep('medida');
                    return;
                  }
                  if (step === 'medida') {
                    continueFromMeasure();
                    return;
                  }
                  const originReady = strapMeasureWizardCanFinish({
                    typeName: effectiveTypeName,
                    widthMm: effectiveWidth,
                    creatingType: creatingType && !selectedType,
                    typeAccepted: creatingType ? typeAssessment.ok : !!selectedType,
                    skipOrigin: false,
                    origin,
                    contractorId,
                    napaGroupId,
                    yieldMPerM,
                    bandMm,
                    laborCostPerM,
                    canPriceLabor: canSeeFinancial,
                  });
                  if (!originReady) {
                    setValidationError(
                      canSeeFinancial && origin === 'prestador' && contractorId && !(laborCostPerM > 0)
                        ? 'Informe a mão de obra do prestador (R$/m), maior que zero.'
                        : factoryAllowed
                          ? 'Informe a napa, o rendimento e a banda. No prestador, escolha quem executa e a mão de obra.'
                          : 'Esta medida vai para prestador. Informe quem executa, a mão de obra, a napa, o rendimento e a banda. Ou pule a origem.',
                    );
                    return;
                  }
                  setSkipOrigin(false);
                  setStep('resumo');
                }}
              >
                Continuar
                <ArrowRight className="h-4 w-4" weight="bold" />
              </Button>
            ) : (
              <Button
                type="button"
                className="min-h-11 gap-2"
                disabled={!canWrite || isSaving || !canFinish}
                onClick={() => void handleFinish()}
              >
                {isSaving ? 'Gravando…' : (
                  <>
                    <Check className="h-4 w-4" weight="bold" />
                    {(skipOrigin || deferLabor) ? 'Criar medida sem receita' : 'Criar medida e receita'}
                  </>
                )}
              </Button>
            )}
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
