/**
 * Limpeza de leitura das batidas de UM dia, aplicada na importação do arquivo do
 * relógio (AGL_001.TXT, RegistroPresença.xls, RelatórioPresença.xls, CSV/JSON).
 *
 * Achado da auditoria 04/12/2026 sobre o histórico importado:
 *  - o AGL guarda segundos, mas a importação corta pra HH:MM — duas batidas no
 *    mesmo minuto (dedo repetido) viravam '12:42','12:42' e o dia ficava ímpar;
 *  - toque duplo com 1–2 min de diferença ('12:42','12:44' · '20:58','21:00')
 *    deixava o dia com 3 ou 5 batidas → pendência manual no RH.
 *
 * Regra (conservadora — o arquivo original continua guardado sem alteração):
 *  1. Mesmo horário repetido no dia → fica uma só.
 *  2. Só se o dia AINDA estiver ímpar: batida até 2 min depois da anterior é
 *     tratada como toque repetido e sai (fica a primeira). Dia par não é mexido —
 *     18:14/18:16 num dia de 4 batidas pode ser saída e volta de verdade.
 *  Batida lançada à mão (com '*') nunca é removida.
 */

export const REPEATED_PUNCH_WINDOW_MIN = 2;

function toMin(raw: string): number | null {
  const clean = String(raw || '').replace(/[^\d:]/g, '');
  const [h, m] = clean.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

const isManual = (raw: string) => String(raw || '').includes('*');

export interface CleanedDayPunches {
  punches: string[];
  /** Batidas idênticas no mesmo horário removidas. */
  exactDuplicates: number;
  /** Toques repetidos (≤ 2 min) removidos de dias ímpares. */
  repeatedTaps: number;
}

export function cleanDayPunches(input: string[]): CleanedDayPunches {
  const list = Array.isArray(input) ? input : [];
  const seen = new Set<string>();
  const unique: string[] = [];
  let exactDuplicates = 0;
  for (const punch of list) {
    const key = String(punch || '').trim();
    if (!key) continue;
    if (seen.has(key)) { exactDuplicates++; continue; }
    seen.add(key);
    unique.push(key);
  }

  let punches = unique;
  let repeatedTaps = 0;
  while (punches.length % 2 === 1) {
    let removeAt = -1;
    let bestGap = Infinity;
    for (let i = 1; i < punches.length; i++) {
      if (isManual(punches[i])) continue;
      const a = toMin(punches[i - 1]);
      const b = toMin(punches[i]);
      if (a == null || b == null) continue;
      const gap = b - a;
      if (gap >= 0 && gap <= REPEATED_PUNCH_WINDOW_MIN && gap < bestGap) {
        bestGap = gap;
        removeAt = i;
      }
    }
    if (removeAt < 0) break;
    punches = punches.filter((_, index) => index !== removeAt);
    repeatedTaps++;
  }
  return { punches, exactDuplicates, repeatedTaps };
}
