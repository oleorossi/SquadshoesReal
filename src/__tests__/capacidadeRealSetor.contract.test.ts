import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf8');

describe('capacidade real por setor', () => {
  it('a aba do motor continua montando a tela de setores', () => {
    const motor = read('src/pages/MotorProducao.tsx');
    expect(motor).toContain('<ProducaoSetoresConfig />');
    expect(motor).toContain('value="capacidade"');
  });

  it('edita em rascunho, salva em lote e não aplica referência sozinha', () => {
    const page = read('src/pages/ProducaoSetoresConfig.tsx');
    expect(page).toContain('Salvar em lote');
    expect(page).toContain('Aplicar cálculo');
    expect(page).toContain('Nada foi gravado ainda');
    expect(page).toContain('useSaveSectorCapacityBatch');
    expect(page).not.toContain('production_motor_order');
    expect(page).toContain('useMotorQueuePairs');
    expect(page).toContain('useIsMobile');
    expect(page).toContain('No iPhone esta tela só mostra o essencial');
    expect(page).not.toMatch(/auto_motor_enabled\s*:\s*true/);
    expect(page).not.toContain('applyCapacityToPlanning');
  });

  it('lê apontamentos sem estorno e minutos padrão só como referência', () => {
    const hook = read('src/hooks/useSectorRealCapacity.ts');
    expect(hook).toContain("from('production_pointings')");
    expect(hook).toContain("is('reverses_batch_id', null)");
    expect(hook).toContain("from('sector_minutes_default')");
    expect(hook).toContain("rpc('production_motor_order'");
    const lib = read('src/lib/sectorRealCapacity.ts');
    expect(lib).toContain('GENERIC_DAILY_CAPACITY_PAIRS = 600');
    expect(lib).toContain('theoreticalPairsPerDay');
  });
});
