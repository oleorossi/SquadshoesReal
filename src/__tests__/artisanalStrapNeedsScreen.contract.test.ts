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
});
