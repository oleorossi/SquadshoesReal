import { describe, expect, it } from 'vitest';
import {
  TAMANHO_TOTAL,
  gradeToTamanho,
  semSaldoMensagem,
  tamanhoBuckets,
  tamanhoMeters,
  tamanhoRowCap,
  tamanhoRowsToGrades,
  tamanhoToGrade,
} from '@/lib/atelierTamanho';
import { conferirProcessos } from '@/lib/atelierProcessos';

const PADRAO = [
  { label: 'P', upTo: '35' },
  { label: 'M', upTo: '37' },
  { label: 'G', upTo: null },
];
// PV-00255 · OFF WHITE · SP143 (ficha sem navalha própria → padrão global)
const OFF_WHITE = { 34: 100, 35: 100, 36: 200, 37: 300, 38: 200, 39: 200, 40: 100 } as Record<string, number>;
const NUMS = ['34', '35', '36', '37', '38', '39', '40'];

describe('cabedal do Ateliê por tamanho', () => {
  it('usa o P/M/G do padrão quando a ficha não tem navalha própria', () => {
    const buckets = tamanhoBuckets(NUMS, null, PADRAO);
    expect(buckets.map((b) => b.label)).toEqual(['P', 'M', 'G']);
    expect(gradeToTamanho(OFF_WHITE, buckets)).toEqual({ P: 200, M: 500, G: 500 });
  });

  it('ficha com um tamanho só (ou opt-out) mostra só o total', () => {
    expect(tamanhoBuckets(NUMS, [], PADRAO)).toEqual([{ label: TAMANHO_TOTAL, sizes: NUMS }]);
    expect(tamanhoBuckets(NUMS, [{ label: 'U', sizes: NUMS }], PADRAO).map((b) => b.label)).toEqual([TAMANHO_TOTAL]);
    expect(tamanhoBuckets(['pares'], null, PADRAO)).toEqual([{ label: TAMANHO_TOTAL, sizes: ['pares'] }]);
  });

  it('numerações fora das navalhas da ficha não somem — entram em Outros (ou no próprio número)', () => {
    // Mesmo recorte do teste de corte parcial: P={34} G={40}, PV com 34–40.
    const override = [
      { label: 'P', sizes: ['34'] },
      { label: 'G', sizes: ['40'] },
    ];
    const buckets = tamanhoBuckets(NUMS, override, PADRAO);
    expect(buckets.map((b) => b.label)).toEqual(['P', 'G', 'Outros']);
    expect(buckets.find((b) => b.label === 'Outros')?.sizes).toEqual(['35', '36', '37', '38', '39']);
    const remaining = { 34: 10, 35: 20, 36: 20, 37: 20, 38: 20, 39: 20, 40: 10 };
    expect(gradeToTamanho(remaining, buckets)).toEqual({ P: 10, G: 10, Outros: 100 });
    expect(tamanhoToGrade({ P: 10, G: 10, Outros: 100 }, remaining, buckets)).toEqual(remaining);
  });

  it('uma numeração órfã aparece com o próprio número, não some da régua', () => {
    const override = [
      { label: 'P', sizes: ['34', '35'] },
      { label: 'M', sizes: ['36', '37'] },
      { label: 'G', sizes: ['38', '39'] },
    ];
    const buckets = tamanhoBuckets(['33', '34', '35', '36', '37', '38', '39'], override, PADRAO);
    expect(buckets.map((b) => b.label)).toEqual(['P', 'M', 'G', '33']);
    expect(gradeToTamanho({ 33: 12, 34: 10, 38: 8 }, buckets)).toEqual({ P: 10, M: 0, G: 8, 33: 12 });
  });

  it('tamanho cheio volta exato para as numerações', () => {
    const buckets = tamanhoBuckets(NUMS, null, PADRAO);
    expect(tamanhoToGrade({ P: 200, M: 500, G: 500 }, OFF_WHITE, buckets)).toEqual(OFF_WHITE);
  });

  it('parte de um tamanho é repartida pelo saldo de cada numeração, sem passar do saldo', () => {
    const buckets = tamanhoBuckets(NUMS, null, PADRAO);
    const grade = tamanhoToGrade({ M: 250 }, OFF_WHITE, buckets);
    expect(grade).toEqual({ 36: 100, 37: 150 });
    expect(tamanhoToGrade({ P: 999 }, OFF_WHITE, buckets)).toEqual({ 34: 100, 35: 100 });
  });

  it('dois prestadores: a soma fecha o saldo de cada numeração', () => {
    const buckets = tamanhoBuckets(NUMS, null, PADRAO);
    const [a, b] = tamanhoRowsToGrades([{ P: 101, M: 250, G: 333 }, { P: 99, M: 250, G: 167 }], OFF_WHITE, buckets);
    for (const n of NUMS) expect((a[n] || 0) + (b[n] || 0)).toBe(OFF_WHITE[n]);
    expect(Object.values(a).reduce((s, v) => s + v, 0)).toBe(684);
  });

  it('régua e teto por tamanho', () => {
    const buckets = tamanhoBuckets(NUMS, null, PADRAO);
    const rows = [{ P: 150, M: 500 }, { P: 60 }];
    const meters = tamanhoMeters(OFF_WHITE, rows, buckets);
    expect(meters.find((m) => m.label === 'P')).toMatchObject({ cap: 200, launched: 210, over: true, faixa: '34–35' });
    expect(meters.find((m) => m.label === 'M')).toMatchObject({ done: true });
    expect(tamanhoRowCap(OFF_WHITE, rows, 1, buckets[0])).toBe(50);
  });

  it('cor sem saldo: concluída quando tudo voltou (PV-00255 NATURAL aviamento)', () => {
    const done = semSaldoMensagem({ pairs: 960, parts: [{ pairs: 960, receivedPairs: 960, serviceOrderNumber: 'OS-00395' }] });
    expect(done.concluido).toBe(true);
    expect(done.texto).toContain('OS-00395');
    const rua = semSaldoMensagem({ pairs: 960, parts: [{ pairs: 960, receivedPairs: 600 }] });
    expect(rua.concluido).toBe(false);
    expect(rua.texto).toContain('360');
  });
});

describe('processos do cabedal complexo', () => {
  const rota = ['Palmilha · Fibra', 'Costura Cabedal', 'Aviamento', 'Montagem'];
  it('dois processos ligados', () => {
    expect(conferirProcessos(rota, ['costura_cabedal', 'aviamento']).ligados).toEqual(['costura_cabedal', 'aviamento']);
  });
  it('só aviamento: o pedido abre só aviamento', () => {
    const c = conferirProcessos(rota, ['aviamento']);
    expect(c.resumo).toContain('só Aviamento');
    expect(c.soNaRota).toEqual(['costura_cabedal']);
  });
  it('avisa quando o processo ligado não está na rota (ex.: I701)', () => {
    const c = conferirProcessos(['Aviamento', 'Montagem'], ['costura_cabedal']);
    expect(c.semRota).toEqual(['costura_cabedal']);
  });
});
