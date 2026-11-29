import { describe, expect, it } from 'vitest';
import { opsPrevia } from '@/lib/taloesPrevia';
import { csvRelatorioSemanal, montarRelatorioSemanal, semanaAnterior } from '@/lib/taloesRelatorio';

describe('relatório semanal de talões', () => {
  const ops = opsPrevia();
  const caps = ops.flatMap((o) => o.stages.map((s) => ({ setor: s.name, meta_dia: 600 })));

  it('soma lançamentos por dia e compara com a meta (600 × 5)', () => {
    const rel = montarRelatorioSemanal({
      weekStart: '2026-11-23',
      ops,
      capacidades: caps,
      hoje: '2026-11-29',
      pointings: [
        { stage_name: 'Palmilha · Fibra', quantity: 120, created_at: '2026-11-24T10:00:00-03:00' },
        { stage_name: 'Corte Fibra', quantity: 30, created_at: '2026-11-24T11:00:00-03:00' },
        { stage_name: 'Montagem', quantity: 50, created_at: '2026-11-25T09:00:00-03:00' },
      ],
    });
    expect(rel.week_start).toBe('2026-11-23');
    expect(rel.week_end).toBe('2026-11-29');
    const fibra = rel.setores.find((s) => s.setor === 'Palmilha · Fibra')!;
    expect(fibra.lancados.ter).toBe(150);
    expect(fibra.lancados.total).toBe(150);
    expect(fibra.meta_semana).toBe(3000);
    expect(fibra.vs_meta).toBe(150 - 3000);
    expect(rel.setores.some((s) => s.setor === 'Corte Cabedal')).toBe(false);
    expect(rel.totais.atrasos).toBeGreaterThan(0);
    expect(rel.falta_por_op.every((r) => r.pedido_cliente)).toBe(true);
    expect(csvRelatorioSemanal(rel)).toContain('Ped. cliente');
  });

  it('filtra por setor e anda a semana', () => {
    const rel = montarRelatorioSemanal({
      weekStart: '2026-11-23',
      ops,
      capacidades: caps,
      setorFiltro: 'Montagem',
      pointings: [],
    });
    expect(rel.setores).toHaveLength(1);
    expect(rel.setores[0].setor).toBe('Montagem');
    expect(semanaAnterior('2026-11-23')).toBe('2026-11-16');
  });
});
