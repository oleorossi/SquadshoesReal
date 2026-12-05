import { describe, expect, it } from 'vitest';
import {
  agruparResultados,
  isBuscaHotkey,
  rotuloMeta,
  BUSCA_TIPO_ROTA,
  termoConsultavel,
  termoParaBusca,
  tiposPermitidos,
} from '@/lib/buscaGlobal';
import { hrefForBusca, type BuscaRapidaRow } from '@/lib/globalSearchQuery';

const row = (tipo: BuscaRapidaRow['tipo'], id: string, titulo: string, rank: number): BuscaRapidaRow => ({ tipo, id, titulo, rank });

describe('termoParaBusca / termoConsultavel', () => {
  it('QR de talão vira código; "/" inicial some; espaços colapsam', () => {
    expect(termoParaBusca('SQ:TALAO:OP-2026-06199:T01')).toBe('06199-T01');
    expect(termoParaBusca('  /  lng   ')).toBe('lng');
    expect(termoParaBusca('pv   250')).toBe('pv 250');
    expect(termoParaBusca(null)).toBe('');
  });

  it('pontuação sozinha ou 1 caractere não vai ao banco', () => {
    expect(termoConsultavel('..')).toBe(false);
    expect(termoConsultavel('a')).toBe(false);
    expect(termoConsultavel('6199')).toBe(true);
    expect(termoConsultavel('ro')).toBe(true);
  });
});

describe('tiposPermitidos', () => {
  it('admin vê tudo; operador só o que a rota libera', () => {
    expect(tiposPermitidos(() => true)).toHaveLength(Object.keys(BUSCA_TIPO_ROTA).length);
    const soProducao = tiposPermitidos((p) => p === '/producao/taloes' || p === '/orders');
    expect(soProducao.sort()).toEqual(['op', 'talao']);
    expect(tiposPermitidos(() => false)).toEqual([]);
  });

  it('chip de escopo restringe; Terceirizados e Tiras são independentes', () => {
    expect(tiposPermitidos(() => true, 'orders').sort()).toEqual(['op', 'talao']);
    expect(tiposPermitidos((p) => p === '/terceirizados', 'os')).toEqual(['os']);
    expect(tiposPermitidos((p) => p === '/tiras-artesanais', 'os')).toEqual(['os_tira']);
  });
});

describe('agruparResultados', () => {
  it('agrupa por tipo, melhor rank primeiro dentro e entre grupos', () => {
    const grupos = agruparResultados([
      row('pv', 'a', 'PV-00250', 92),
      row('oc', 'b', 'OC-01250', 40),
      row('op', 'c', 'OP-2026-06199', 95),
      row('pv', 'd', 'PV-00300', 40),
      row('talao', 'e', '06199-T01', 86),
    ]);
    expect(grupos.map((g) => g.tipo)).toEqual(['op', 'pv', 'talao', 'oc']);
    expect(grupos[1].rows.map((r) => r.id)).toEqual(['a', 'd']);
  });

  it('empate de rank mantém a ordem do servidor (recência)', () => {
    const [g] = agruparResultados([row('op', '1', 'OP-A', 40), row('op', '2', 'OP-B', 40), row('op', '3', 'OP-C', 40)]);
    expect(g.rows.map((r) => r.id)).toEqual(['1', '2', '3']);
  });
});

describe('destino dos resultados', () => {
  it('talão abre a tela de talões já filtrada pelo código', () => {
    expect(hrefForBusca('talao', 'x', '06199-T01')).toBe('/producao/taloes?q=06199-T01');
  });
});

describe('isBuscaHotkey', () => {
  const ev = (key: string, extra: Partial<KeyboardEvent> = {}, target: Partial<HTMLElement> = { tagName: 'BODY' }) =>
    ({ key, metaKey: false, ctrlKey: false, altKey: false, target, ...extra }) as unknown as KeyboardEvent;

  it('⌘K e Ctrl+K alternam em qualquer lugar', () => {
    expect(isBuscaHotkey(ev('k', { metaKey: true }, { tagName: 'INPUT' }))).toBe('toggle');
    expect(isBuscaHotkey(ev('K', { ctrlKey: true }))).toBe('toggle');
  });

  it('"/" abre fora de campos; dentro de input/textarea/editável não rouba a tecla', () => {
    expect(isBuscaHotkey(ev('/'))).toBe('open');
    expect(isBuscaHotkey(ev('/', {}, { tagName: 'INPUT' }))).toBeNull();
    expect(isBuscaHotkey(ev('/', {}, { tagName: 'TEXTAREA' }))).toBeNull();
    expect(isBuscaHotkey(ev('/', {}, { tagName: 'DIV', isContentEditable: true }))).toBeNull();
    expect(isBuscaHotkey(ev('/', { metaKey: true }))).toBeNull();
  });
});

describe('rotuloMeta', () => {
  it('traduz o status de OC; mantém os demais', () => {
    expect(rotuloMeta('oc', 'approved')).toBe('Aprovada');
    expect(rotuloMeta('oc', 'algo-novo')).toBe('algo-novo');
    expect(rotuloMeta('talao', 'pending')).toBe('Pendente');
    expect(rotuloMeta('talao', 'Corte de Tiras')).toBe('Corte de Tiras');
    expect(rotuloMeta('op', 'Em Produção')).toBe('Em Produção');
    expect(rotuloMeta('op', null)).toBeNull();
  });
});
