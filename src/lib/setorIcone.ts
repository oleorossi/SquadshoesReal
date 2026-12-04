import type { Icon } from '@phosphor-icons/react';
import {
  Article,
  Broom,
  Cards,
  CirclesThree,
  Copy,
  Cube,
  Drop,
  Equals,
  Footprints,
  Gear,
  Hammer,
  Intersect,
  Knife,
  Link,
  MagicWand,
  Needle,
  Package,
  PaintBrush,
  PaintBucket,
  Palette,
  Path,
  Polygon,
  PuzzlePiece,
  Scissors,
  SealCheck,
  Selection,
  ShippingContainer,
  Sneaker,
  SneakerMove,
  Sparkle,
  Spiral,
  Square,
  Stack,
  Stamp,
  Swatches,
  Truck,
  Union,
  WaveSine,
} from '@phosphor-icons/react';
import { canonicalStage, nomeSetorCanonico } from '@/lib/taloes';

export type OpcaoIcone = 'A' | 'B' | 'C';

export type IconeOpcao = {
  Icon: Icon;
  /** Rótulo curto da opção, para a folha de prévia (ex.: "Tesoura"). */
  caption: string;
};

/** Fundo sólido + ícone com contraste, paleta estável por setor (não muda com o tema). */
export type VisualSetor = {
  Icon: Icon;
  bg: string;
  fg: string;
  rotulo: string;
  /** Nome no chip do iPhone (fonte pequena; pode abreviar). */
  rotuloChip: string;
  caption: string;
};

export type DefinicaoSetor = {
  nome: string;
  rotulo: string;
  rotuloChip: string;
  bg: string;
  fg: string;
  opcoes: [IconeOpcao, IconeOpcao, IconeOpcao];
};

/**
 * Três ícones literais de fábrica por setor. A opção A é a que vai no app.
 * Em cada opção (A, B ou C) os 13 ícones são distintos entre si.
 */
export const SETORES_ICONE: DefinicaoSetor[] = [
  {
    nome: 'Palmilha · Fibra',
    rotulo: 'Fibra',
    rotuloChip: 'Fibra',
    bg: '#3B4A2A',
    fg: '#F4F1EA',
    opcoes: [
      { Icon: Stack, caption: 'Chapas de fibra' },
      { Icon: Square, caption: 'Placa de fibra' },
      { Icon: Article, caption: 'Folha de fibra' },
    ],
  },
  {
    nome: 'Palmilha · Forração',
    rotulo: 'Forração',
    rotuloChip: 'Forração',
    bg: '#B5522A',
    fg: '#FFF6F0',
    opcoes: [
      { Icon: Copy, caption: 'Forro por cima' },
      { Icon: Swatches, caption: 'Material do forro' },
      { Icon: Cards, caption: 'Peças de forro' },
    ],
  },
  {
    nome: 'Corte Cabedal',
    rotulo: 'Corte Cabedal',
    rotuloChip: 'Corte Cabedal',
    bg: '#2A4A6E',
    fg: '#EEF3FA',
    opcoes: [
      { Icon: Scissors, caption: 'Tesoura' },
      { Icon: Stamp, caption: 'Faca (matriz)' },
      { Icon: Polygon, caption: 'Peça de couro' },
    ],
  },
  {
    nome: 'Corte de Tiras',
    rotulo: 'Corte de Tiras',
    rotuloChip: 'Corte Tiras',
    bg: '#1C5C56',
    fg: '#EDF7F6',
    opcoes: [
      { Icon: Equals, caption: 'Tiras paralelas' },
      { Icon: Knife, caption: 'Faca' },
      { Icon: WaveSine, caption: 'Tiras' },
    ],
  },
  {
    nome: 'Acabamento Palmilha',
    rotulo: 'Acabamento Palmilha',
    rotuloChip: 'Acab. Palmilha',
    bg: '#C9A15B',
    fg: '#1A150C',
    opcoes: [
      { Icon: Footprints, caption: 'Palmilha' },
      { Icon: MagicWand, caption: 'Acabamento' },
      { Icon: Selection, caption: 'Contorno da palmilha' },
    ],
  },
  {
    nome: 'Costura Cabedal',
    rotulo: 'Costura Cabedal',
    rotuloChip: 'Costura Cabedal',
    bg: '#7A2240',
    fg: '#FDECF1',
    opcoes: [
      { Icon: Needle, caption: 'Agulha' },
      { Icon: Spiral, caption: 'Linha' },
      { Icon: Path, caption: 'Ponto de costura' },
    ],
  },
  {
    nome: 'Aviamento',
    rotulo: 'Aviamento',
    rotuloChip: 'Aviamento',
    bg: '#6B5A22',
    fg: '#F8F3E3',
    opcoes: [
      { Icon: Link, caption: 'Fivela / fecho' },
      { Icon: CirclesThree, caption: 'Ilhós' },
      { Icon: PuzzlePiece, caption: 'Peças de aviamento' },
    ],
  },
  {
    nome: 'Silk',
    rotulo: 'Silk',
    rotuloChip: 'Silk',
    bg: '#3D2A6E',
    fg: '#F3EEFB',
    opcoes: [
      { Icon: Stamp, caption: 'Tela de silk' },
      { Icon: PaintBrush, caption: 'Pincel' },
      { Icon: Palette, caption: 'Paleta de cores' },
    ],
  },
  {
    nome: 'Colagem',
    rotulo: 'Colagem',
    rotuloChip: 'Colagem',
    bg: '#B86A0A',
    fg: '#FFF6E8',
    opcoes: [
      { Icon: Drop, caption: 'Gota de cola' },
      { Icon: PaintBucket, caption: 'Pote de cola' },
      { Icon: Intersect, caption: 'Peças coladas' },
    ],
  },
  {
    nome: 'Montagem',
    rotulo: 'Montagem',
    rotuloChip: 'Montagem',
    bg: '#3A4A5C',
    fg: '#F0F3F7',
    opcoes: [
      { Icon: SneakerMove, caption: 'Montar o calçado' },
      { Icon: Hammer, caption: 'Martelo de montagem' },
      { Icon: Cube, caption: 'Peças montadas' },
    ],
  },
  {
    nome: 'Solagem',
    rotulo: 'Solagem',
    rotuloChip: 'Solagem',
    bg: '#5A2E18',
    fg: '#F8EFE8',
    opcoes: [
      { Icon: Sneaker, caption: 'Sola no calçado' },
      { Icon: Union, caption: 'Unir a sola' },
      { Icon: Stamp, caption: 'Prensa da sola' },
    ],
  },
  {
    nome: 'Acabamento',
    rotulo: 'Acabamento',
    rotuloChip: 'Acabamento',
    bg: '#1F4A3C',
    fg: '#EAF6F1',
    opcoes: [
      { Icon: Sparkle, caption: 'Brilho / polir' },
      { Icon: Broom, caption: 'Limpeza' },
      { Icon: SealCheck, caption: 'Conferência' },
    ],
  },
  {
    nome: 'Expedição',
    rotulo: 'Expedição',
    rotuloChip: 'Expedição',
    bg: '#1A3358',
    fg: '#EAF0F8',
    opcoes: [
      { Icon: Truck, caption: 'Caminhão' },
      { Icon: Package, caption: 'Pacote' },
      { Icon: ShippingContainer, caption: 'Container' },
    ],
  },
];

const BY_KEY = new Map<string, DefinicaoSetor>();
for (const def of SETORES_ICONE) {
  BY_KEY.set(canonicalStage(def.nome), def);
}

const FALLBACK: VisualSetor = {
  Icon: Gear, bg: '#4A4A4A', fg: '#F4F4F4', rotulo: 'Setor', rotuloChip: 'Setor', caption: 'Setor',
};

const IDX: Record<OpcaoIcone, 0 | 1 | 2> = { A: 0, B: 1, C: 2 };

/** Prévia: localStorage gestao.iconeSet = A|B|C. No app, vale A. */
export function opcaoIconeAtiva(): OpcaoIcone {
  try {
    const v = localStorage.getItem('gestao.iconeSet');
    if (v === 'B' || v === 'C') return v;
  } catch { /* sem storage */ }
  return 'A';
}

function visualDe(def: DefinicaoSetor, opcao: OpcaoIcone): VisualSetor {
  const o = def.opcoes[IDX[opcao]];
  return {
    Icon: o.Icon,
    bg: def.bg,
    fg: def.fg,
    rotulo: def.rotulo,
    rotuloChip: def.rotuloChip,
    caption: o.caption,
  };
}

export function visualDoSetor(nome: string, opcao?: OpcaoIcone): VisualSetor {
  const oficial = nomeSetorCanonico(nome);
  const def = BY_KEY.get(canonicalStage(oficial)) ?? BY_KEY.get(canonicalStage(nome));
  if (!def) return { ...FALLBACK, rotulo: (oficial || nome).replace('Palmilha · ', ''), rotuloChip: (oficial || nome).replace('Palmilha · ', '') };
  return visualDe(def, opcao ?? opcaoIconeAtiva());
}

/** Ordem canônica, opção A — compatível com a legenda anterior. */
export const LEGENDA_SETORES: { nome: string; visual: VisualSetor }[] = SETORES_ICONE.map((def) => ({
  nome: def.nome,
  visual: visualDe(def, 'A'),
}));
