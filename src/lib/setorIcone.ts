import type { Icon } from '@phosphor-icons/react';
import {
  Broom,
  Copy,
  Footprints,
  Gear,
  Knife,
  PaintBucket,
  Path,
  PuzzlePiece,
  Scissors,
  Sneaker,
  SneakerMove,
  Square,
  Stamp,
  Truck,
} from '@phosphor-icons/react';
import { canonicalStage, nomeSetorCanonico } from '@/lib/taloes';

/** Fundo sólido + ícone com contraste, paleta estável por setor (não muda com o tema). */
export type VisualSetor = {
  Icon: Icon;
  bg: string;
  fg: string;
  rotulo: string;
  /** Nome no chip do iPhone (fonte pequena). */
  rotuloChip: string;
};

export type DefinicaoSetor = {
  nome: string;
  rotulo: string;
  rotuloChip: string;
  bg: string;
  fg: string;
  Icon: Icon;
};

/**
 * Ícone único por setor, escolhido pelo Leonardo (mistura das opções A/B/C).
 * Os 13 ícones são distintos entre si.
 */
export const SETORES_ICONE: DefinicaoSetor[] = [
  {
    nome: 'Palmilha · Fibra',
    rotulo: 'Fibra',
    rotuloChip: 'Fibra',
    bg: '#3B4A2A',
    fg: '#F4F1EA',
    Icon: Square,
  },
  {
    nome: 'Palmilha · Forração',
    rotulo: 'Forração',
    rotuloChip: 'Forração',
    bg: '#B5522A',
    fg: '#FFF6F0',
    Icon: Copy,
  },
  {
    nome: 'Corte Cabedal',
    rotulo: 'Corte Cabedal',
    rotuloChip: 'Corte Cabedal',
    bg: '#2A4A6E',
    fg: '#EEF3FA',
    Icon: Scissors,
  },
  {
    nome: 'Corte de Tiras',
    rotulo: 'Corte de Tiras',
    rotuloChip: 'Corte Tiras',
    bg: '#1C5C56',
    fg: '#EDF7F6',
    Icon: Knife,
  },
  {
    nome: 'Acabamento Palmilha',
    rotulo: 'Acabamento Palmilha',
    rotuloChip: 'Acab. Palmilha',
    bg: '#C9A15B',
    fg: '#1A150C',
    Icon: Footprints,
  },
  {
    nome: 'Costura Cabedal',
    rotulo: 'Costura Cabedal',
    rotuloChip: 'Costura Cabedal',
    bg: '#7A2240',
    fg: '#FDECF1',
    Icon: Path,
  },
  {
    nome: 'Aviamento',
    rotulo: 'Aviamento',
    rotuloChip: 'Aviamento',
    bg: '#6B5A22',
    fg: '#F8F3E3',
    Icon: PuzzlePiece,
  },
  {
    nome: 'Silk',
    rotulo: 'Silk',
    rotuloChip: 'Silk',
    bg: '#3D2A6E',
    fg: '#F3EEFB',
    Icon: Stamp,
  },
  {
    nome: 'Colagem',
    rotulo: 'Colagem',
    rotuloChip: 'Colagem',
    bg: '#B86A0A',
    fg: '#FFF6E8',
    Icon: PaintBucket,
  },
  {
    nome: 'Montagem',
    rotulo: 'Montagem',
    rotuloChip: 'Montagem',
    bg: '#3A4A5C',
    fg: '#F0F3F7',
    Icon: SneakerMove,
  },
  {
    nome: 'Solagem',
    rotulo: 'Solagem',
    rotuloChip: 'Solagem',
    bg: '#5A2E18',
    fg: '#F8EFE8',
    Icon: Sneaker,
  },
  {
    nome: 'Acabamento',
    rotulo: 'Acabamento',
    rotuloChip: 'Acabamento',
    bg: '#1F4A3C',
    fg: '#EAF6F1',
    Icon: Broom,
  },
  {
    nome: 'Expedição',
    rotulo: 'Expedição',
    rotuloChip: 'Expedição',
    bg: '#1A3358',
    fg: '#EAF0F8',
    Icon: Truck,
  },
];

const BY_KEY = new Map<string, DefinicaoSetor>();
for (const def of SETORES_ICONE) {
  BY_KEY.set(canonicalStage(def.nome), def);
}

const FALLBACK: VisualSetor = {
  Icon: Gear, bg: '#4A4A4A', fg: '#F4F4F4', rotulo: 'Setor', rotuloChip: 'Setor',
};

function visualDe(def: DefinicaoSetor): VisualSetor {
  return {
    Icon: def.Icon,
    bg: def.bg,
    fg: def.fg,
    rotulo: def.rotulo,
    rotuloChip: def.rotuloChip,
  };
}

export function visualDoSetor(nome: string): VisualSetor {
  const oficial = nomeSetorCanonico(nome);
  const def = BY_KEY.get(canonicalStage(oficial)) ?? BY_KEY.get(canonicalStage(nome));
  if (!def) {
    const rotulo = (oficial || nome).replace('Palmilha · ', '');
    return { ...FALLBACK, rotulo, rotuloChip: rotulo };
  }
  return visualDe(def);
}

/** Ordem canônica — compatível com a legenda anterior. */
export const LEGENDA_SETORES: { nome: string; visual: VisualSetor }[] = SETORES_ICONE.map((def) => ({
  nome: def.nome,
  visual: visualDe(def),
}));
