import { describe, expect, it } from 'vitest';
import {
  STRAP_MEASURE_INCOMPLETE_LABEL,
  assessNewStrapTypeName,
  defaultStrapOrigin,
  findStrapMeasureForTypeWidth,
  strapMeasureOriginIncomplete,
  strapMeasureWizardCanFinish,
  strapStockGroupName,
} from '@/lib/strapMeasureWizard';

const types = [
  { id: 'chata', name: 'TIRA CHATA', active: true },
  { id: 'meia', name: 'TIRA MEIA CANA', active: true },
  { id: 'overlock', name: 'TIRA OVERLOCK', active: true },
];

describe('assistente de medida de tira', () => {
  it('TIRA CHATA 15MM + 15 mm não duplica o grupo e sugere o tipo existente', () => {
    expect(strapStockGroupName('TIRA CHATA 15MM', 15)).toBe('TIRA CHATA 15MM');
    const assessment = assessNewStrapTypeName('TIRA CHATA 15MM', types);
    expect(assessment.ok).toBe(false);
    expect(assessment.suggestion?.name).toBe('TIRA CHATA');
    expect(assessment.message).toMatch(/não pode terminar com a medida/i);
  });

  it('bloqueia nome quase igual e aceita tipo realmente novo', () => {
    const close = assessNewStrapTypeName('TIRA CHATAS', types);
    expect(close.ok).toBe(false);
    expect(close.suggestion?.id).toBe('chata');
    const fresh = assessNewStrapTypeName('TIRA TRANÇADA', types);
    expect(fresh.ok).toBe(true);
    expect(fresh.name).toBe('TIRA TRANÇADA');
  });

  it('abre a medida existente em vez de duplicar o par tipo + largura', () => {
    const measures = [
      { id: 'm15', strap_type_id: 'chata', finished_width_mm: 15, active: true, display_name: '15 mm' },
      { id: 'm20', strap_type_id: 'chata', finished_width_mm: 20, active: true, display_name: '20 mm' },
    ];
    expect(findStrapMeasureForTypeWidth(measures, 'chata', 15)?.id).toBe('m15');
    expect(findStrapMeasureForTypeWidth(measures, 'chata', 15, 'm15')).toBeNull();
    expect(findStrapMeasureForTypeWidth(measures, 'chata', 8)).toBeNull();
  });

  it('só overlock 5 mm nasce na fábrica', () => {
    expect(defaultStrapOrigin('TIRA OVERLOCK', 5)).toBe('fabrica');
    expect(defaultStrapOrigin('TIRA CHATA', 15)).toBe('prestador');
    expect(defaultStrapOrigin('TIRA OVERLOCK', 8)).toBe('prestador');
  });

  it('o botão final exige origem coerente, ou o pulo explícito', () => {
    const base = {
      typeName: 'TIRA CHATA',
      widthMm: 15,
      creatingType: false,
      typeAccepted: true,
      skipOrigin: false,
      origin: 'prestador' as const,
      contractorId: 'prestador-1',
      napaGroupId: 'napa-1',
      yieldMPerM: 80,
      bandMm: 16,
      laborCostPerM: 0.35,
    };
    expect(strapMeasureWizardCanFinish(base)).toBe(true);
    expect(strapMeasureWizardCanFinish({ ...base, laborCostPerM: 0 })).toBe(false);
    expect(strapMeasureWizardCanFinish({ ...base, laborCostPerM: 0, canPriceLabor: false })).toBe(true);
    expect(strapMeasureWizardCanFinish({ ...base, contractorId: null })).toBe(false);
    expect(strapMeasureWizardCanFinish({ ...base, napaGroupId: null })).toBe(false);
    expect(strapMeasureWizardCanFinish({ ...base, origin: 'fabrica' })).toBe(false);
    expect(strapMeasureWizardCanFinish({
      ...base,
      skipOrigin: true,
      contractorId: null,
      napaGroupId: null,
      yieldMPerM: 0,
      bandMm: 0,
    })).toBe(true);
    expect(strapMeasureWizardCanFinish({
      ...base,
      typeName: 'TIRA CHATA 15MM',
      creatingType: true,
      typeAccepted: false,
    })).toBe(false);
  });

  it('medida sem receita fica com o selo de incompleta', () => {
    expect(strapMeasureOriginIncomplete({
      measureId: 'm15',
      usesNapa: true,
      recipes: [],
      variants: [],
    })).toBe(true);
    expect(STRAP_MEASURE_INCOMPLETE_LABEL).toBe('Incompleta: falta receita/prestador');
    expect(strapMeasureOriginIncomplete({
      measureId: 'm15',
      usesNapa: true,
      recipes: [{
        measure_id: 'm15',
        status: 'approved',
        valid_from: '2020-01-01T00:00:00Z',
      }],
      variants: [],
    })).toBe(false);
    expect(strapMeasureOriginIncomplete({
      measureId: 'strass',
      origemPadrao: 'sempre_sku_acabado',
      usesNapa: false,
      recipes: [],
      variants: [],
    })).toBe(false);
  });
});
