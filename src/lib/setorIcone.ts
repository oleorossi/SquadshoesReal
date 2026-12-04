import type { Icon } from '@phosphor-icons/react';
import {
  Drop,
  Footprints,
  Gear,
  Knife,
  Leaf,
  Needle,
  Nut,
  PaintBrush,
  PuzzlePiece,
  Scissors,
  Sneaker,
  Sparkle,
  Stack,
  Truck,
} from '@phosphor-icons/react';
import { canonicalStage, nomeSetorCanonico } from '@/lib/taloes';

/** Fundo sólido + ícone com contraste, paleta estável por setor (não muda com o tema). */
export type VisualSetor = {
  Icon: Icon;
  bg: string;
  fg: string;
  rotulo: string;
};

const VISUAL: { nomes: string[]; visual: VisualSetor }[] = [
  { nomes: ['Palmilha · Fibra'], visual: { Icon: Leaf, bg: '#3B4A2A', fg: '#F4F1EA', rotulo: 'Fibra' } },
  { nomes: ['Palmilha · Forração'], visual: { Icon: Stack, bg: '#B5522A', fg: '#FFF6F0', rotulo: 'Forração' } },
  { nomes: ['Corte Cabedal'], visual: { Icon: Scissors, bg: '#2A4A6E', fg: '#EEF3FA', rotulo: 'Corte Cabedal' } },
  { nomes: ['Corte de Tiras'], visual: { Icon: Knife, bg: '#1C5C56', fg: '#EDF7F6', rotulo: 'Corte de Tiras' } },
  { nomes: ['Acabamento Palmilha'], visual: { Icon: Footprints, bg: '#C9A15B', fg: '#1A150C', rotulo: 'Acabamento Palmilha' } },
  { nomes: ['Costura Cabedal'], visual: { Icon: Needle, bg: '#7A2240', fg: '#FDECF1', rotulo: 'Costura Cabedal' } },
  { nomes: ['Aviamento'], visual: { Icon: PuzzlePiece, bg: '#6B5A22', fg: '#F8F3E3', rotulo: 'Aviamento' } },
  { nomes: ['Silk'], visual: { Icon: PaintBrush, bg: '#3D2A6E', fg: '#F3EEFB', rotulo: 'Silk' } },
  { nomes: ['Colagem'], visual: { Icon: Drop, bg: '#B86A0A', fg: '#FFF6E8', rotulo: 'Colagem' } },
  { nomes: ['Montagem'], visual: { Icon: Nut, bg: '#3A4A5C', fg: '#F0F3F7', rotulo: 'Montagem' } },
  { nomes: ['Solagem'], visual: { Icon: Sneaker, bg: '#5A2E18', fg: '#F8EFE8', rotulo: 'Solagem' } },
  { nomes: ['Acabamento'], visual: { Icon: Sparkle, bg: '#1F4A3C', fg: '#EAF6F1', rotulo: 'Acabamento' } },
  { nomes: ['Expedição'], visual: { Icon: Truck, bg: '#1A3358', fg: '#EAF0F8', rotulo: 'Expedição' } },
];

const BY_KEY = new Map<string, VisualSetor>();
for (const { nomes, visual } of VISUAL) {
  for (const nome of nomes) BY_KEY.set(canonicalStage(nome), visual);
}

const FALLBACK: VisualSetor = { Icon: Gear, bg: '#4A4A4A', fg: '#F4F4F4', rotulo: 'Setor' };

export function visualDoSetor(nome: string): VisualSetor {
  const oficial = nomeSetorCanonico(nome);
  return (
    BY_KEY.get(canonicalStage(oficial))
    ?? BY_KEY.get(canonicalStage(nome))
    ?? { ...FALLBACK, rotulo: (oficial || nome).replace('Palmilha · ', '') }
  );
}

/** Ordem canônica da fábrica, para a legenda da prévia. */
export const LEGENDA_SETORES: { nome: string; visual: VisualSetor }[] = VISUAL.map(({ nomes, visual }) => ({
  nome: nomes[0],
  visual,
}));
