import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HUBS } from '@/data/navigation';

const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf8');

describe('tela Necessidade de tiras artesanais', () => {
  it('fica no menu de Tiras e tem rota própria, sem criar um item novo em Engenharia', () => {
    const app = read('src/App.tsx');
    const straps = read('src/pages/ArtisanalStraps.tsx');
    const atelier = read('src/components/atelier/AtelierStrapsView.tsx');
    expect(app).toContain('path: "tiras-artesanais/necessidade"');
    expect(app).toContain('ArtisanalStrapNeedsPage');
    expect(straps).toContain("'necessidade'");
    expect(straps).toContain('ArtisanalStrapNeedsBoard');
    expect(atelier).toContain('/tiras-artesanais/necessidade');
    expect(HUBS.find((hub) => hub.path === '/engenharia')?.children.map((child) => child.path)).toEqual([
      '/fichas-tecnicas',
      '/engenharia/corte-de-tiras',
      '/engenharia/fichas-rascunho',
      '/engenharia/materiais-base',
      '/escalonamento',
      '/solados',
      '/silks',
      '/tiras-artesanais',
    ]);
  });

  it('abre a Central na Necessidade e tira o menu duplicado do Ateliê, sem perder Corte de Tiras', () => {
    const straps = read('src/pages/ArtisanalStraps.tsx');
    const chrome = read('src/components/atelier/AtelierHubChrome.tsx');
    const layout = read('src/components/layout/AppLayout.tsx');
    const board = read('src/components/artisanal-straps/ArtisanalStrapNeedsBoard.tsx');
    expect(straps).toContain("label: 'Demandas & Resumo'");
    expect(straps).toContain("label: 'OS de Prestadores'");
    expect(straps).toContain("label: 'Fábrica (Overlock 5 mm)'");
    expect(straps).toContain("label: 'OCs de Tiras'");
    expect(chrome).not.toContain("{ id: 'tiras', label: 'Tiras'");
    expect(chrome).toContain("'tiras'"); // deep link antigo redireciona ao hub
    expect(layout).toContain("location.pathname.startsWith('/tiras-artesanais')");
    expect(board).toContain('/tiras-artesanais?tab=demandas');
    expect(board).toContain('/tiras-artesanais?tab=ocs');
    expect(read('src/pages/TerceirizadosHub.tsx')).toContain('/tiras-artesanais?tab=ocs');
    expect(read('src/pages/ArtisanalStrapNeedsPage.tsx')).toContain('/tiras-artesanais?tab=demandas');
    expect(board).toContain('Filtrar por cor / material base');
    expect(board).toContain('Filtrar por tipo de tira');
    expect(board).toContain('Limpar filtros');
    expect(board).toContain('sem consumo cadastrado');
  });
});
