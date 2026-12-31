import { describe, expect, it } from 'vitest';
import { strapNapaFromEngine, strapNapaFallbackMeters } from '@/lib/strapNapaFallback';
import { resolveStrapOperationalOrigin } from '@/lib/strapOrigin';

describe('strapNapaFromEngine', () => {
  it('falta 0 não divide a metragem bruta', () => {
    expect(strapNapaFromEngine({
      shortageM: 0,
      strapM: 120,
      yieldMPerM: 60,
      baseRequiredM: 2,
    })).toBe(0);
  });

  it('prefere base_shortage_m do motor', () => {
    expect(strapNapaFromEngine({
      shortageM: 30,
      baseShortageM: 0.5,
      strapM: 30,
      yieldMPerM: 60,
    })).toBe(0.5);
  });

  it('fallback histórico só quando o motor veio null', () => {
    expect(strapNapaFromEngine({
      shortageM: 120,
      baseShortageM: null,
      baseRequiredM: null,
      strapM: 120,
      yieldMPerM: 60,
    })).toBe(2);
  });

  it('fallback histórico divide a falta, não a metragem bruta (D15)', () => {
    // 254 m brutos, 50 m de tira pronta, meia cana 55→52: napa = 204/52.
    expect(strapNapaFromEngine({
      shortageM: 204,
      baseShortageM: null,
      baseRequiredM: null,
      strapM: 254,
      yieldMPerM: 55,
      measureLabel: 'MEIA CANA 10 mm',
    })).toBeCloseTo(204 / 52, 4);
  });

  it('meia cana em 55 usa 52 no fallback', () => {
    expect(strapNapaFallbackMeters(52, 55, 'Meia Cana 10 mm')).toBe(1);
  });
});

describe('resolveStrapOperationalOrigin', () => {
  it('origem do banco vence o fallback local', () => {
    expect(resolveStrapOperationalOrigin({
      canonicalOrigin: 'prestador',
      typeName: 'TIRA OVERLOCK',
      widthMm: 5,
    })).toBe('prestador');
  });

  it('rascunho sem RPC usa overlock 5 mm como fábrica', () => {
    expect(resolveStrapOperationalOrigin({
      typeName: 'TIRA OVERLOCK',
      widthMm: 5,
    })).toBe('fabrica');
    expect(resolveStrapOperationalOrigin({
      typeName: 'TIRA CHATA',
      widthMm: 8,
    })).toBe('prestador');
  });
});
