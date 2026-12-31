/**
 * Fallback único de napa quando o registro histórico veio sem o valor do motor.
 *
 * Caminho normal: a tela lê `base_shortage_m`, `base_required_m` ou `planned_base_m`
 * já calculados. Esta divisão só entra quando esse campo é `null`.
 * Falta de tira igual a zero não gera napa a partir da metragem bruta.
 */

export interface StrapNapaEngineInput {
  /** Falta líquida de tira. Zero esconde a napa da metragem bruta. */
  shortageM?: number | null;
  baseShortageM?: number | null;
  baseRequiredM?: number | null;
  plannedBaseM?: number | null;
  /** Metros de tira usados só no fallback histórico. */
  strapM?: number | null;
  yieldMPerM?: number | null;
  measureLabel?: string | null;
  /** Compra arredonda para cima em 2 casas; o motor interno fica em 4. */
  roundUpCents?: boolean;
}

function finite(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function fold(value: string | null | undefined): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/** Espelho local da regra de meia cana (55 → 52) só para o fallback histórico. */
export function strapNapaFallbackMeters(
  strapM: number,
  yieldMPerM: number | null | undefined,
  measureLabel?: string | null,
  roundUpCents = false,
): number | null {
  if (!(strapM > 0)) return 0;
  let yieldM = Number(yieldMPerM);
  if (fold(measureLabel).includes('meia cana') && (!Number.isFinite(yieldM) || yieldM === 55)) {
    yieldM = 52;
  }
  if (!(yieldM > 0)) return null;
  const raw = strapM / yieldM;
  if (roundUpCents) return Math.ceil(raw * 100) / 100;
  return Math.round(raw * 10000) / 10000;
}

/**
 * Napa a exibir. Prefere o valor do motor. Fallback só quando o campo do motor
 * é `null`. Falta 0 devolve 0, sem dividir a metragem bruta.
 */
export function strapNapaFromEngine(input: StrapNapaEngineInput): number | null {
  const shortage = finite(input.shortageM);
  if (shortage != null && shortage <= 0) return 0;

  const planned = finite(input.plannedBaseM);
  if (input.plannedBaseM !== undefined && planned != null) return planned;

  const shortageBase = finite(input.baseShortageM);
  if (input.baseShortageM !== undefined && input.baseShortageM !== null && shortageBase != null) {
    return shortageBase;
  }

  const requiredBase = finite(input.baseRequiredM);
  if (input.baseRequiredM !== undefined && input.baseRequiredM !== null && requiredBase != null) {
    if (shortage != null && shortage > 0 && finite(input.strapM) != null && Number(input.strapM) > 0) {
      return requiredBase * (shortage / Number(input.strapM));
    }
    return requiredBase;
  }

  // D15: a napa é a FALTA (toMake), não a metragem bruta. strapM só entra
  // quando o motor não disse a falta — e no caminho proporcional acima, para
  // ratear base_required_m.
  const meters = shortage ?? finite(input.strapM);
  if (meters == null) return null;
  return strapNapaFallbackMeters(meters, input.yieldMPerM, input.measureLabel, input.roundUpCents);
}
