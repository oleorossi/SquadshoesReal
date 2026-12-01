import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { flushSync } from 'react-dom';
import { openPrintTab, printHtmlAsPdf, serializeForPdf, setPrintTabStage } from '@/lib/printPdf';
import { useWarmPdfRenderer } from '@/hooks/useWarmPdfRenderer';
import { useIsCoarsePointer } from '@/hooks/use-mobile';
import { toast } from 'sonner';
import { useQuery, useIsFetching, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Printer, ArrowLeft, Stack as Layers, Cards, FileText, Check, ArrowsClockwise, CircleNotch as Loader2, Warning as AlertTriangle, QrCode, Package, Barcode } from '@phosphor-icons/react';
import OperatorWorkSheet from '@/components/production/OperatorWorkSheet';
import { PalmilhaWorkSheet, type PalmilhaGroup } from '@/components/production/PalmilhaWorkSheet';
import { PalmilhaUnifiedWorkSheet } from '@/components/production/PalmilhaUnifiedWorkSheet';
import { FardoPage } from '@/components/production/FardoPage';
import { CaixaPage } from '@/components/production/CaixaPage';
import { CartaoMontador } from '@/components/production/CartaoMontador';
import { EtiquetaFardoElginDialog } from '@/components/production/EtiquetaFardoElginDialog';
import { PacoteOpPrintPanel } from '@/components/production/PacoteOpPrintPanel';
import { PacoteOpDocument } from '@/components/production/PacoteOpDocument';
import {
  buildPacotePlano,
  escolherPorIndice,
  normalizarSelecao,
  reempacotar,
  selecaoCompleta,
  type PacoteInventario,
  type PacoteSelecao,
} from '@/lib/pacoteOp';
import { clonarPalmilhaHtml, contarFolhasPalmilha, PACOTE_PALMILHA_ATTR, PACOTE_PALMILHA_VALUE } from '@/lib/pacoteOpDom';
import { SilkMontageWorkSheet, type SoleSilkGroup, type SilkColorGroup, type GroupedSector } from '@/components/production/SilkMontageWorkSheet';
import { listAviamentoHeroEligibleGroups } from '@/components/production/worksheet/aviamentoHeroPhoto';
import {
  assignBatchCounters,
  buildCartaoFisicoCards,
  CARTAO_FISICO_EMITTERS,
  CARTAO_FISICO_PER_PAGE,
  chunkPages,
  isCartaoFisicoEmitter,
  sumFardoRemainderPairs,
  type CartaoFisicoCard,
} from '@/lib/cartaoFisico';
import {
  buildPalmilhaUnifiedGroups,
  normalizePalmilhaPrintSectors,
} from '@/lib/buildPalmilhaUnifiedGroups';
import {
  printSectorToMode,
  toggleExclusivePalmilhaSector,
  type PalmilhaPrintMode,
} from '@/lib/palmilhaUnifiedCard';
import {
  buildCartaoCaixaCards,
  CAIXA_TRANSPORTE_PER_PAGE,
  chunkCaixaPages,
  type CartaoCaixaCard,
} from '@/lib/cartaoCaixaTransporte';
import {
  CAIXA_TRANSPORTE_SECTORS,
  type CaixaTransporteSector,
  isCaixaTransporteSector,
} from '@/lib/caixaTransporteConfig';
import { clampPageRange } from '@/lib/printPageRange';
import { chunkCartaoMontadorPages, type FichaCartaoRow } from '@/lib/fichaCartoes';
import { useEnsureFichaCartoes } from '@/hooks/useEnsureFichaCartoes';
import type { SectorAlert } from '@/components/production/worksheet/SectorAlerts';
import { SolagemWorkSheet, type SoleColorBand } from '@/components/production/SolagemWorkSheet';
import { ExpedicaoWorkSheet, type ExpedicaoCustomerGroup, type ExpedicaoOrder } from '@/components/production/ExpedicaoWorkSheet';
import { collectiveTypeForMode, pairsPerVolumeForMode } from '@/lib/packagingPairsPerBox';
import { ManagementReport, type ReportSaleOrder, type ReportOrder, type ReportStage } from '@/components/production/ManagementReport';
import { compareColors } from '@/components/production/worksheet/colorSequencing';
import { PrintPageRangeProvider, ReversePrintContext, ReversibleStack } from '@/components/production/worksheet/printOrder';
import { PrintContinuityProvider } from '@/components/production/worksheet/printContinuity';
import { PrintOrderIdentityProvider } from '@/components/production/worksheet/PrintOrderIdentityContext';
import { resolveFicha, type FichaResolution } from '@/components/production/worksheet/fichaSize';
import { soleGroupKey } from '@/components/production/worksheet/soleGroupKey';
import { resolveReportMaterials } from '@/lib/reportMaterialResolve';
import { reverseOutputAllowed } from '@/components/production/printReverseGate';
import { useSectorGroupingConfig } from '@/hooks/useSectorGroupingConfig';
import {
  useBulkOrderConsumption,
  bulkConsumptionKey,
  filterConsumptionForSector,
  type ConsumptionRow,
} from '@/hooks/useBulkOrderConsumption';
import { plateAreaDm2 } from '@/lib/areaGeometry';
import { findSoleProductForColor, getSoleTargetColor, type SoleColorProduct } from '@/lib/soleColorResolution';
import logoSquad from '@/assets/logo-squad-shoes.jpg';
import { useOrderLotsBatch } from '@/hooks/useOrderLots';
import { expandOrdersByLots, type LotMetadata } from '@/lib/lotExpansion';
import { scaleGradeWithLargestRemainder } from '@/lib/scaleGrade';
import { sheetHasSector } from '@/lib/sectors';
import { facaLabelForSize, expandFacasByBoundaries } from '@/lib/knifeFacas';
import { useKnifeFacasDefault } from '@/hooks/useKnifeFacasDefault';
import { pmgLabelForSize, expandPmgByBoundaries } from '@/lib/aviamentoSizeRanges';
import { useAviamentoPmgDefault } from '@/hooks/useAviamentoPmgDefault';
import { getUpperWorkEligibility, requiresUpperCut } from '@/lib/upperCutEligibility';
import { leftoverLabelsFromSheet } from '@/lib/cabedalLeftover';
import {
  effectiveOperatorStrapColor,
  effectiveOperatorStrapMaterial,
  operatorStrapGroupingSignature,
  operatorStrapSequence,
  type OperatorStrapLineLike,
} from '@/lib/operatorStrapSequence';
import {
  addAllocatedPairs,
  aggregateConsumptionByAllocatedPairs,
  cloneAllocatedPairs,
  lotPartitionKey,
  mergeAllocatedPairs,
  type AllocatedPairsByOp,
} from '@/lib/lotConsumptionAllocation';

interface PrintableOperatorStrapLine extends OperatorStrapLineLike {
  group_name?: string | null;
}

interface PrintableOrderStrapSnapshot {
  strap_colors?: unknown;
  color?: string | null;
}

interface AllocatedPairsCarrier {
  allocatedPairsByOp?: AllocatedPairsByOp;
}

function allocatedPairsOf(value: unknown): ReadonlyMap<string, number> | undefined {
  return (value as AllocatedPairsCarrier | null | undefined)?.allocatedPairsByOp;
}

function ensureAllocatedPairs(value: object): AllocatedPairsByOp {
  const carrier = value as AllocatedPairsCarrier;
  carrier.allocatedPairsByOp = carrier.allocatedPairsByOp ?? new Map();
  return carrier.allocatedPairsByOp;
}

function copyAllocatedPairs<T extends object>(target: T, source: unknown): T {
  (target as AllocatedPairsCarrier).allocatedPairsByOp = cloneAllocatedPairs(allocatedPairsOf(source));
  return target;
}

function printableOperatorStraps(
  order: PrintableOrderStrapSnapshot,
): PrintableOperatorStrapLine[] {
  return Array.isArray(order.strap_colors)
    ? order.strap_colors as PrintableOperatorStrapLine[]
    : [];
}

/**
 * CSS do modo CARTÃO (aprovado pelo dono 31/07/2026 — "Opção B, 3 colunas").
 *
 * Cartões em A4 PAISAGEM: até 18 por folha (`CARTAO_FISICO_PER_PAGE`, 3×6).
 * Envelope FARDO_LAYOUT: padding 1,7×2,9 mm + vão 1,6 mm (linhas de recorte).
 *
 * Por que ≥93mm: a grade de 7 numerações precisa disso pra sair legível
 * (8 colunas com número de 3 dígitos). Abaixo disso o `table-layout: fixed`
 * do print CORTA o número — o operador lê "18" onde estava "180".
 *
 * Altura: slot de 33,1 mm por fileira pra as 6 linhas + vãos ocuparem a folha
 * (210 mm); sem max-height (conteúdo alto não corta). break-inside: avoid.
 * `.cartao-page--fardo` não vale para o Cartão do Montador (15/folha).
 *
 * Ordem do DOM = chunk sequencial (`chunkPages`): cada `.cartao-page` é uma
 * folha A4 com até 18 cartões na ordem de leitura (k/N sobe na mesma folha).
 * Wrappers de página também fazem o "Inverter saída" inverter por FOLHA
 * (não por cartão). Faixa De/Até omite `.cartao-page` fora do intervalo.
 */

/** Layout compartilhado da folha de fardo (prévia e print). Montador não usa. */
const fardoPageLayoutStyles = `
  .cartao-page--fardo {
    display: grid;
    grid-template-columns: repeat(3, 96mm);
    grid-auto-rows: 33.1mm;
    justify-content: start;
    align-content: start;
    column-gap: 1.6mm;
    row-gap: 1.6mm;
    padding: 1.7mm 2.9mm;
    width: 297mm;
    height: 210mm;
    min-height: 210mm;
    max-height: 210mm;
    box-sizing: border-box;
    background: #fff;
    position: relative;
    overflow: hidden;
  }
  .cartao-page--fardo > .cartao-lote {
    position: relative;
    z-index: 1;
  }
  .fardo-cut-guides {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
    z-index: 0;
  }
  .fardo-appendix {
    width: 297mm;
    margin: 10mm auto 0;
    background: #fff;
  }
  .fardo-appendix-banner {
    margin: 0 0 4mm;
    padding: 2.5mm 3mm;
    border: 1px solid #ccc;
    background: #f7f6f3;
    font-family: 'Fira Sans', sans-serif;
    font-size: 11px;
    color: #222;
  }
`;

const cartaoStyles = `
  @media screen {
    /* A prévia do modo cartão precisa mostrar o mesmo conjunto que será
       emitido. Antes as fichas A4 continuavam visíveis acima dos cartões e
       só sumiam no @media print, induzindo a uma conferência falsa. */
    .cartao-grid .pagi-sheet,
    .cartao-grid .page-break { display: none !important; }
    /* Separador visual entre folhas na prévia (não imprime). */
    .cartao-page + .cartao-page {
      border-top: 1px dashed #ccc;
      margin-top: 4mm;
      padding-top: 4mm;
    }
    .cartao-page--fardo + .cartao-page--fardo {
      padding-top: 1.7mm;
    }
  }
  @media print {
    @page { size: A4 landscape; margin: 0; }
    /* O paginador explícito e os maços de ficha não participam deste modo. */
    .print-area .pagi-sheet, .print-area .page-break { display: none !important; }
    .cartao-grid {
      display: block !important;
      width: auto !important;
      padding: 0 !important;
      background: transparent !important;
    }
    .cartao-page {
      display: flex !important;
      flex-wrap: wrap !important;
      align-content: flex-start !important;
      gap: 0.8mm !important;
      padding: 1mm !important;
      width: 297mm !important;
      min-height: 210mm !important;
      box-sizing: border-box !important;
      break-after: page !important;
      page-break-after: always !important;
    }
    .cartao-page:last-child {
      break-after: auto !important;
      page-break-after: auto !important;
    }
    .cartao-page--fardo {
      display: grid !important;
      grid-template-columns: repeat(3, 96mm) !important;
      grid-auto-rows: 33.1mm !important;
      justify-content: start !important;
      align-content: start !important;
      column-gap: 1.6mm !important;
      row-gap: 1.6mm !important;
      gap: unset !important;
      padding: 1.7mm 2.9mm !important;
      width: 297mm !important;
      height: 210mm !important;
      min-height: 210mm !important;
      max-height: 210mm !important;
      box-sizing: border-box !important;
      position: relative !important;
      overflow: hidden !important;
    }
    /* Cartão inteiro ou nada — nunca parte entre duas folhas. */
    .cartao-lote {
      break-inside: avoid !important;
      page-break-inside: avoid !important;
    }
  }
  /* Preview em TELA no mesmo empacotamento do papel (regra WYSIWYG do
     PRINT_SPEC §0.2-1: nada que mude altura pode viver só em @media print). */
  .cartao-grid {
    display: block;
    width: 297mm;
    margin: 0 auto;
    background: #fff;
  }
  .cartao-page {
    display: flex;
    flex-wrap: wrap;
    align-content: flex-start;
    gap: 0.8mm;
    padding: 1mm;
    width: 297mm;
    min-height: 210mm;
    box-sizing: border-box;
    background: #fff;
  }
` + fardoPageLayoutStyles;

const fardoAppendixStyles = `
  @media print {
    .fardo-appendix { display: none !important; }
  }
` + fardoPageLayoutStyles;

/**
 * CSS do modo CAIXA DE TRANSPORTE — 6 cartões por A4 paisagem (3×2).
 * Mesmo padrão WYSIWYG do cartão físico (preview = print).
 */

/** Layout compartilhado da folha de caixa (prévia e print). */
const caixaPageLayoutStyles = `
  .caixa-page--sheet {
    display: grid;
    grid-template-columns: repeat(3, 96mm);
    grid-auto-rows: 102.5mm;
    justify-content: start;
    align-content: start;
    column-gap: 1.6mm;
    row-gap: 1.6mm;
    padding: 1.7mm 2.9mm;
    width: 297mm;
    height: 210mm;
    min-height: 210mm;
    max-height: 210mm;
    box-sizing: border-box;
    background: #fff;
    position: relative;
    overflow: hidden;
  }
  .caixa-page--sheet > .caixa-transporte-card {
    position: relative;
    z-index: 1;
  }
  .caixa-cut-guides {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
    z-index: 0;
  }
  .caixa-appendix {
    width: 297mm;
    margin: 10mm auto 0;
    background: #fff;
  }
`;

const caixaStyles = `
  @media screen {
    .caixa-grid .pagi-sheet,
    .caixa-grid .page-break { display: none !important; }
    .caixa-page + .caixa-page {
      border-top: 1px dashed #ccc;
      margin-top: 4mm;
      padding-top: 4mm;
    }
    .caixa-page--sheet + .caixa-page--sheet {
      padding-top: 1.7mm;
    }
  }
  @media print {
    @page { size: A4 landscape; margin: 0; }
    .print-area .pagi-sheet, .print-area .page-break { display: none !important; }
    .caixa-grid {
      display: block !important;
      width: auto !important;
      padding: 0 !important;
      background: transparent !important;
    }
    .caixa-page {
      display: flex !important;
      flex-wrap: wrap !important;
      align-content: flex-start !important;
      gap: 1mm !important;
      padding: 1.5mm !important;
      width: 297mm !important;
      min-height: 210mm !important;
      box-sizing: border-box !important;
      break-after: page !important;
      page-break-after: always !important;
    }
    .caixa-page:last-child {
      break-after: auto !important;
      page-break-after: auto !important;
    }
    .caixa-page--sheet {
      display: grid !important;
      grid-template-columns: repeat(3, 96mm) !important;
      grid-auto-rows: 102.5mm !important;
      justify-content: start !important;
      align-content: start !important;
      column-gap: 1.6mm !important;
      row-gap: 1.6mm !important;
      gap: unset !important;
      padding: 1.7mm 2.9mm !important;
      width: 297mm !important;
      height: 210mm !important;
      min-height: 210mm !important;
      max-height: 210mm !important;
      box-sizing: border-box !important;
      position: relative !important;
      overflow: hidden !important;
    }
    .caixa-transporte-card {
      break-inside: avoid !important;
      page-break-inside: avoid !important;
    }
  }
  .caixa-grid {
    display: block;
    width: 297mm;
    margin: 0 auto;
    background: #fff;
  }
  .caixa-page {
    display: flex;
    flex-wrap: wrap;
    align-content: flex-start;
    gap: 1mm;
    padding: 1.5mm;
    width: 297mm;
    min-height: 210mm;
    box-sizing: border-box;
    background: #fff;
  }
` + caixaPageLayoutStyles;

const caixaAppendixStyles = `
  @media print {
    .caixa-appendix { display: none !important; }
  }
` + caixaPageLayoutStyles;

const printStyles = `
  /* ─────────────────────────────────────────────────────────────
     Mobile preview (22/05/2026): em telas < 768px, escala o worksheet
     A4 (210mm = ~794px @ 96dpi) pra caber na largura do viewport sem
     scroll horizontal. Não afeta print real — @media screen apenas.
     ───────────────────────────────────────────────────────────── */
  @media screen and (max-width: 768px) {
    .print-area .page-break {
      overflow: hidden;
      margin-bottom: 0.5rem;
    }
    .print-area .page-break > div {
      zoom: calc((100vw - 32px) / 794);
    }
    /* Toolbar fica acima — não escalar */
    .print-area {
      padding: 0;
    }
  }

  /* Preview em tela das páginas explícitas do PaginatedSheet: cartões A4
     empilhados com contorno + respiro. Em print as regras do @media print
     abaixo zeram margem/sombra. */
  .pagi-page {
    box-shadow: 0 0 0 1px hsl(var(--border)), 0 14px 32px hsl(var(--foreground) / 0.08);
    margin-bottom: 10px;
  }
  /* Última folha lógica parcial: altura = conteúdo (WYSIWYG com print). */
  .pagi-page--partial {
    margin-bottom: 0;
  }
  .print-area .page-break:not(:last-child) .pagi-page--partial {
    margin-bottom: 0;
  }

  /* Mesa de conferência: distingue a interface do papel sem tocar nas
     dimensões internas medidas pelo PaginatedSheet. */
  .worksheet-preview-shell {
    background: hsl(var(--muted) / 0.35);
    border: 1px solid hsl(var(--border));
    padding: clamp(0.5rem, 2vw, 1.5rem);
    overflow-x: auto;
  }

  /* ── WYSIWYG (2026-06-12): tela = papel ──
     O PaginatedSheet MEDE os blocos no layout de TELA e empacota páginas
     físicas com essas alturas. Logo, TODA regra que altera altura de
     conteúdo precisa valer TAMBÉM em tela — quando ficavam só dentro de
     @media print, o papel renderizava DIFERENTE da medição (table-layout
     fixed quebrando célula em 2 linhas, espaçamentos comprimidos, fonte
     8pt) e o excedente derramava invisível na folha seguinte: cada página
     lógica virava 2 físicas, metade em branco (PDF "mesmo erro" de
     2026-06-12, 20 lógicas → 40 físicas). NÃO devolver estas regras pro
     @media print. */
  .print-area {
    font-size: 8pt;
    line-height: 1.12;
  }

  /* Tabelas nunca devem estourar o container — quebra texto se preciso
     (evita que célula com texto longo empurre a coluna pra fora). */
  .print-area table {
    max-width: 100% !important;
    table-layout: fixed !important;
  }
  .print-area th, .print-area td {
    overflow: hidden !important;
    word-wrap: break-word !important;
    word-break: break-word !important;
  }

  /* Comprime spacing utilities do Tailwind dentro da print-area pra
     eliminar folga vertical desnecessária. Mantém hierarquia visual
     (gap-4 ainda > gap-3 > gap-2). */
  .print-area .gap-2  { gap: 0.375rem !important; }
  .print-area .gap-3  { gap: 0.5rem   !important; }
  .print-area .gap-4  { gap: 0.625rem !important; }
  .print-area .p-2    { padding: 0.375rem !important; }
  .print-area .p-3    { padding: 0.5rem   !important; }
  .print-area .p-4    { padding: 0.625rem !important; }
  .print-area .py-2   { padding-top: 0.25rem !important; padding-bottom: 0.25rem !important; }
  .print-area .py-3   { padding-top: 0.375rem !important; padding-bottom: 0.375rem !important; }
  .print-area .py-4   { padding-top: 0.5rem !important;  padding-bottom: 0.5rem !important; }
  .print-area .px-3   { padding-left: 0.5rem !important; padding-right: 0.5rem !important; }
  .print-area .px-4   { padding-left: 0.625rem !important; padding-right: 0.625rem !important; }
  .print-area .mb-2   { margin-bottom: 0.375rem !important; }
  .print-area .mb-3   { margin-bottom: 0.5rem   !important; }
  .print-area .mb-4   { margin-bottom: 0.625rem !important; }
  .print-area .mt-2   { margin-top: 0.375rem !important; }
  .print-area .mt-3   { margin-top: 0.5rem   !important; }
  .print-area .mt-4   { margin-top: 0.625rem !important; }
  .print-area .my-3   { margin-top: 0.5rem !important; margin-bottom: 0.5rem !important; }
  .print-area .my-4   { margin-top: 0.625rem !important; margin-bottom: 0.625rem !important; }
  .print-area .space-y-1 > * + * { margin-top: 0.2rem  !important; }
  .print-area .space-y-2 > * + * { margin-top: 0.375rem !important; }
  .print-area .space-y-3 > * + * { margin-top: 0.5rem   !important; }
  .print-area .space-y-4 > * + * { margin-top: 0.625rem !important; }

  @page {
    size: A4 portrait;
    /* margin: 0 — ÚNICA forma programática de suprimir o header/footer do
       NAVEGADOR (URL + data + "Página 1 de 83"): o browser só imprime essas
       linhas quando há margem vertical reservada no @page. A área segura
       (impressoras têm ~4-7mm não-imprimíveis) agora é garantida POR PÁGINA
       pelo padding interno das páginas explícitas do PaginatedSheet
       (6mm topo / 8mm laterais / 8mm base). Histórico: já foi 0 → 8mm
       (quando o conteúdo era um fluxo único sem padding por página) → 0
       de novo em 2026-06-12 com a paginação explícita. */
    margin: 0;
  }
    /* Linha de corte entre maços: <SectorJoinCutLine /> (printContinuity),
     in-flow na sobra da A4 ou no topo do próximo maço. O antigo
     .page-break+.page-break::before ficava DEPOIS da caixa de 288mm e
     lia como meia folha em branco — removido 23/09/2026. */

  @media print {
    /* BUG ANTIGO 1: usávamos position:absolute na print-area pra tirar o app
       chrome (sidebar/header) do caminho. Mas position:absolute remove o
       elemento do fluxo de paginação — o navegador só renderizava a primeira
       página e ignorava .page-break dos filhos.
       FIX: deixar print-area no fluxo natural (sem position).

       BUG ANTIGO 2: PDF saía em BRANCO (todas as páginas) mesmo com
       print-area visível. Causa: AppLayout envolve a página em
       <main class="flex-1 ... overflow-auto"> dentro de wrappers com
       min-h-screen. Em print:
         - main = flex-1 em min-h-screen → altura ≈ viewport
         - main tem overflow-auto → tudo além da altura computada vai pra
           área de scroll que NÃO é impressa
         - AppLayout só ativa print:overflow-visible quando o pai passa
           printMode={true} (App.tsx:432 não faz)
       FIX: resetar agressivamente overflow / max-width / max-height /
       min-height em todos os elementos durante print, e zerar margin/padding
       /flex/transform nos ancestrais conhecidos. Sem isso só a primeira tela
       de conteúdo imprime — o resto fica fantasma na área de scroll. */
    html, body {
      margin: 0 !important;
      padding: 0 !important;
      background: white !important;
      height: auto !important;
      min-height: 0 !important;
      width: auto !important;
      overflow: visible !important;
    }

    /* Reset universal: nenhum elemento pode clipar ou constrangir dimensões
       em print. Destrava overflow-auto do <main>, min-h-screen dos wrappers,
       max-w-[1600px] da main, etc. — sem alterar estrutura da AppLayout. */
    body * {
      overflow: visible !important;
      max-width: none !important;
      max-height: none !important;
      min-height: 0 !important;
    }

    /* O reset acima mata o overflow:hidden do .truncate (importância vence
       especificidade) mas deixa o white-space:nowrap — texto longo (razão
       social, nome de solado/produto) vazava por cima da coluna vizinha no
       papel. Reativa o clipping dentro da print-area (vem DEPOIS do reset,
       mesma importância → vence). */
    .print-area .truncate {
      overflow: hidden !important;
    }

    /* Em ancestrais conhecidos da print-area (AppLayout: wrapper externo,
       main wrapper, main, animate-in), zerar padding/margin/flex/transform
       pra não empurrar a print-area pra direita/baixo nem aplicar animações
       que afetam o snapshot do print. */
    body > div,
    body > div > div,
    main,
    main > div {
      margin: 0 !important;
      padding: 0 !important;
      width: auto !important;
      height: auto !important;
      flex: none !important;
      transform: none !important;
      animation: none !important;
      position: static !important;
    }

    /* Esconde chrome do app. Inclui o breadcrumb sticky do AppLayout que
       não tem .no-print nem é <header> mas é "hidden md:flex sticky top-0 z-20". */
    aside, header, .no-print,
    [class*="sticky"][class*="top-0"][class*="z-20"] {
      display: none !important;
    }

    /* Esconde o resto via visibility (mantém layout pra não quebrar refs)
       e só re-ativa visibilidade no que está dentro da print-area */
    body * { visibility: hidden; }
    .print-area, .print-area * { visibility: visible; }
    /* !important obrigatório: o root da página tem space-y-6, cujo seletor
       Tailwind (:not([hidden]) ~ :not([hidden])) tem especificidade MAIOR
       que .print-area — sem !important a print-area ganhava margin-top de
       24px (o <style> é irmão anterior) e, somado ao p-6 do root, empurrava
       a 1ª folha ~13mm pra baixo: a primeira página SEMPRE vazava (faixa de
       cabeçalho a 24mm do topo no PDF de 2026-06-12 vs 10.7mm nas demais).
       Reforçado pelos modifiers print:p-0 print:space-y-0 no root. */
    .print-area {
      width: 100%;
      margin: 0 !important;
      padding: 0 !important;
    }

    /* A mesa de conferência é só chrome de tela. Em print ela fica neutra e
       não pode deslocar a primeira página nem criar área física extra. */
    .worksheet-preview-shell {
      width: auto !important;
      margin: 0 !important;
      padding: 0 !important;
      border: 0 !important;
      background: transparent !important;
      box-shadow: none !important;
      overflow: visible !important;
    }

    /* Cada ficha tem w-[210mm] p-[8mm] no <div> raiz (tamanho real pra
       preview em tela). Em print, o ajuste pra área imprimível é feito via
       print:w-full print:p-0 direto no className de cada componente
       (PalmilhaWorkSheet, SilkMontageWorkSheet, SolagemWorkSheet,
       ExpedicaoWorkSheet, ManagementReport, OperatorWorkSheet). Tentamos
       um override CSS global aqui antes (.print-area .page-break > div) mas
       em conjunto com flex+mt-auto da ManagementReport o resultado saía em
       branco — modifier Tailwind por componente é mais previsível. */

    /* (Regras de tabela — table-layout fixed + word-break — moveram pro
       bloco WYSIWYG sempre-ativo no topo deste arquivo: alteram ALTURA e
       precisam valer na medição em tela do PaginatedSheet.) */

    /* Quebras de página entre fichas distintas.
       v4 (24/05/2026): user prefere ficha grande ocupando múltiplas A4 a
       texto escalonado pequeno. Sem max-height nem overflow — conteúdo
       flui naturalmente. .page-break só marca fronteira ENTRE FICHAS
       (page-break-after: always). Dentro da ficha, browser quebra
       livremente, mas .keep-together evita partir blocos atômicos
       (header, card de cor, tabela, footer) no meio. */
    /* FLUXO CONTÍNUO ENTRE SETORES (31/07/2026, decisão do dono).
       Antes: 'page-break-after: always' — cada maço de setor abria FOLHA NOVA,
       e o resto da última folha do maço anterior saía em branco. Com os 9
       setores marcados isso desperdiçava ~4,5 folhas (meia por maço, medido no
       print que o dono enviou: Corte Forração terminava no 1/3 superior e o
       Corte Cabedal só começava na folha seguinte).
       Agora os maços FLUEM: a última página lógica de cada PaginatedSheet já
       tem 'break-after: auto' (regra .pagi-page:last-child), então o setor
       seguinte começa no espaço que sobrou.
       ⚠ A folha de emenda contém DOIS setores, que vão pra bancadas
       diferentes — por isso a linha de corte logo abaixo é obrigatória, não
       decorativa: é por ela que a separação corta a folha compartilhada. */
    .page-break {
      page-break-after: auto;
      break-after: auto;
      /* SEM page-break-inside: avoid aqui — ficha pode ocupar várias A4.
         Caso queira força total 1-pg-por-ficha, criar classe .single-page. */
    }
    /* Última página não precisa do break extra (evita página em branco final) */
    .page-break:last-child {
      page-break-after: auto;
      break-after: auto;
    }
    /* Filho direto do .page-break = container raiz da ficha. SEM flex/height
       forçados — conteúdo flui livremente em múltiplas A4 se necessário.
       Fix 21/05/2026 v5: força display: block no root em print. Worksheets
       usam "flex flex-col gap-0" em tela, e flex containers no Chrome têm
       bug clássico de paginação — quando o conteúdo extrapola 1 A4, o
       browser CLIPA o conteúdo da 2ª página em diante (em vez de paginar
       normalmente). Sintoma: imprimir só setores de corte (Palmilha /
       Forração / Cabedal / Costura / Aviamento, fichas grandes com 5+
       cores) volta tudo cortado. Imprimir tudo dá sorte porque cada ficha
       cabe em ~1 A4. display: block não muda o visual (children já
       empilham verticalmente em ambos) mas pagina corretamente. */
    .page-break > div {
      width: 100% !important;
      min-height: 0 !important;
      height: auto !important;
      display: block !important;
    }

    /* ── Páginas explícitas do PaginatedSheet (2026-06-12) ──
       Cada .pagi-page é UMA folha física: break-after força a próxima
       página lógica numa folha nova. Em PRINT a caixa é height:AUTO —
       a altura fixa de 294mm vale só no preview em tela (parecer papel).
       Motivo: o Chrome trata A4 como 296.9mm; caixa fixa de 296mm deixava
       folga < 1mm e qualquer sub-pixel derramava o PÉ DA CAIXA (padding
       vazio) numa folha em branco. Com height:auto a caixa termina no
       conteúdo (sempre ≤ capacidade de empacotamento, que tem ~3mm de
       folga) e nunca cruza o limite físico. O padding interno substitui
       a margem do @page (que é 0 pra suprimir o header/footer do
       navegador). As regras vêm DEPOIS do reset universal e têm
       especificidade maior. */
    .print-area .pagi-page {
      width: 100% !important;
      height: auto !important;
      min-height: 0 !important;
      margin: 0 !important;
      box-shadow: none !important;
      break-after: page !important;
      page-break-after: always !important;
    }
    /* Página empacotada (não-flow) é atômica: se o browser tentar
       começar no resto da folha anterior, empurra a página INTEIRA —
       senão a faixa "Folha N/M" fica órfã no pé e o WorksheetHeader
       abre sozinho na folha seguinte (Expedição, 27/09/2026).
       flow continua com break-inside:auto (conteúdo > 1 A4). */
    .print-area .pagi-page:not(.pagi-page--flow) {
      break-inside: avoid !important;
      page-break-inside: avoid !important;
    }
    /* Última página da ficha não força break próprio — o .page-break pai
       já garante "mudança de setor/ficha = nova página" (evita breaks
       duplos consecutivos virarem folha em branco). */
    .print-area .pagi-page:last-child {
      break-after: auto !important;
      page-break-after: auto !important;
    }
    .store-divider {
      page-break-before: always;
      break-before: page;
    }

    /* Evita quebra horrível dentro de tabelas, cards e linhas de tabela.
       .keep-together é a classe-chave: aplicada a blocos ATÔMICOS PEQUENOS
       (header de card, tabela de grade, chunk de tally, checklist, footer)
       — garante que ficam INTEIROS na mesma página A4. Blocos GRANDES não
       devem usá-la: usam .flow-card (abaixo) e marcam keep-together só nas
       sub-seções. */
    table { break-inside: auto; }
    tr, .keep-together {
      break-inside: avoid !important;
      page-break-inside: avoid !important;
    }
    /* flow-card — v6 (2026-06-11). Container de card (cor/banda/grupo) que
       PODE fragmentar entre páginas, mas SÓ nas fronteiras das sub-seções
       internas (cada uma com .keep-together próprio).
       Substitui o unlock automático via :has(table)/:has(.keep-together),
       que anulava o keep-together de TODOS os cards (todo card tem tabela
       de grade dentro) e deixava o browser quebrar em QUALQUER ponto
       interno — header órfão, "Por Ficha" separado do "Total", borda
       fatiada aberta.
       box-decoration-break: clone (Chrome ≥130) fecha a borda do card em
       CADA fragmento — a quebra sai com caixa visualmente fechada nas duas
       páginas (em browsers antigos degrada pro slice, sem regressão). */
    .print-area .flow-card {
      break-inside: auto !important;
      page-break-inside: auto !important;
      -webkit-box-decoration-break: clone;
      box-decoration-break: clone;
    }
    /* Header do card nunca fica órfão no fim da página: o 1º filho do
       flow-card cola no bloco seguinte. */
    .print-area .flow-card > :first-child {
      break-after: avoid !important;
      page-break-after: avoid !important;
    }
    thead { display: table-header-group; }
    tfoot { display: table-footer-group; }

    /* Headers de ficha (WorksheetHeader + ProductImage + SectorAlerts) e
       footer (SignatureFooter) NUNCA quebram no meio — selectors por
       estrutura conhecida pra reduzir necessidade de .keep-together em
       cada lugar. */
    .print-area [class*="border-y-2 border-black"],
    .print-area footer,
    .print-area [class*="signature"] {
      break-inside: avoid !important;
      page-break-inside: avoid !important;
    }

    /* keep-with-previous — espelho de keep-with-next. Ancora elemento ao
       bloco anterior pra não virar órfão. CRÍTICO no SignatureFooter
       das fichas longas: quando o footer não cabe na mesma pg que a
       última cor, leva a cor junto pra próxima pg (em vez do footer
       sozinho com a página anterior cheia). Bug observado em fichas
       de Silk/Aviamento com 5+ cores — footer aparecia em pg separada
       com gap visual gigante. */
    .print-area .keep-with-previous {
      break-before: avoid !important;
      page-break-before: avoid !important;
    }

    /* keep-with-next — ancora elemento ao próximo bloco. Usado em
       cabeçalhos de seção (ex: "03 / Itens · Conferência" na Expedição)
       pra evitar que o label vire órfão quando a tabela seguinte quebra
       em pgs múltiplas. */
    .print-area .keep-with-next {
      break-after: avoid !important;
      page-break-after: avoid !important;
    }

    /* Cores fiéis na impressão (sem desbotamento) */
    * {
      -webkit-print-color-adjust: exact !important;
      color-adjust: exact !important;
      print-color-adjust: exact !important;
    }

    /* (Os antigos markers absolutos "Setor · Pg N/Total" do SectorRegion
       foram substituídos em 2026-06-12 pela faixa de cabeçalho in-flow do
       PaginatedSheet — presente no TOPO de TODAS as páginas, incluindo a 1ª.) */

    /* (Tipografia 8pt/1.12 + compressão de spacing utilities moveram pro
       bloco WYSIWYG sempre-ativo no topo deste arquivo — histórico
       9pt/1.25 → 8.5pt/1.18 → 8pt/1.12. Quando viviam SÓ aqui, a medição
       em tela do PaginatedSheet usava outra régua e o papel saía diferente
       do empacotado. Tela = papel ⇒ medição = verdade.) */

    /* Containers internos da print-area podem quebrar livremente */
    .print-area > div {
      page-break-inside: auto;
    }
  }
`;

interface PrintWorkSheetsPageProps {
  orders: any[];
  onBack: () => void;
  /** Sub-conjunto inicial de setores marcados. Default = todos. O usuário
   *  pode marcar/desmarcar pelos chips na própria toolbar. */
  initialSectors?: ReadonlySet<string>;
  /** Abre já no modo CARTÃO (atalho "Cartões de lote" da tela de seleção).
   *  O modo é de VISUALIZAÇÃO — o preview mostra os cartões antes de imprimir. */
  initialCartao?: boolean;
  /** Abre já no formato Cartão do Montador (Palmilha, código único persistido). */
  initialCartaoMontador?: boolean;
  /** Abre já no formato Caixa de transporte (Palmilha por padrão). */
  initialCaixa?: boolean;
  /**
   * Onde esta prévia é usada. Não muda o cálculo dos cartões, só o que aparece:
   *  - expedicao: só a ficha de conferência por cliente/CNPJ
   *  - cartoes: Fardo, Caixa, Cartão do Montador, Elgin e pacote da OP
   *    (mesma lógica e códigos de antes; a Ficha A4 de operador saiu)
   */
  purpose?: 'expedicao' | 'cartoes';
}

// 'Corte Cabedal' adicionado em 2026-05-12 como 3ª sub-etapa de Corte
// (ao lado de Corte Palmilha + Corte Forração). Ficha de operador específica
// vem em Phase 2 — por ora aceita seleção mas reusa o template do SilkMontage
// para sole+color sectors (vide SOLE_COLOR_GROUPED_SECTORS abaixo).
// 2026-06-12: o setor de FICHA 'Costura' virou DOIS — 'Acabamento Palmilha'
// (roteiro 'Costura', layout compacto igual Corte Forração) e 'Costura
// Cabedal' (roteiro 'Corte Cabedal' + upper_corte_a_fio=false). Camada SÓ de
// impressão: o setor 'Costura' único continua intacto no fluxo de produção
// (enum do banco, compute_wave_timeline, capacidades).
// Exportado pra tela wrapper (PrintWorkSheets.tsx) validar o deep-link
// `?sectors=` vindo das páginas de setor (6º passe, 2026-06-12).
// Spec ficha-palmilha-unificada: Corte Palmilha + Corte Forração viram o trio
// exclusivo Palmilha | Só Fibra | Só Forração na rota A4. Cartão físico e
// roteiro de fábrica continuam nas grafias legadas via aliases.
export const SECTORS = ['Palmilha', 'Só Fibra', 'Só Forração', 'Corte Cabedal', 'Acabamento Palmilha', 'Costura Cabedal', 'Aviamento', 'Silk', 'Colagem', 'Montagem', 'Solagem', 'Acabamento', 'Expedição', 'Relatório Gerencial'] as const;

/** Rota A4 do dia a dia: Palmilha cobre fibra+forro; Só *, Montagem,
 *  Expedição e Relatório Gerencial ficam desmarcados na abertura. */
export const DEFAULT_A4_SECTORS: readonly (typeof SECTORS[number])[] =
  SECTORS.filter(s =>
    s !== 'Só Fibra'
    && s !== 'Só Forração'
    && s !== 'Montagem'
    && s !== 'Expedição'
    && s !== 'Relatório Gerencial',
  );

/** Refs com foto grande pré-ligada na barra de Aviamento (quando elegíveis). */
const DEFAULT_HERO_PHOTO_LABELS = new Set(['M100', 'S-039']);
const normalizeHeroPhotoLabel = (label: string): string =>
  label.trim().toUpperCase().replace(/\.+$/, '');

const SECTOR_DISPLAY_LABELS: Partial<Record<typeof SECTORS[number], string>> = {};
const sectorLabel = (s: typeof SECTORS[number] | string): string =>
  SECTOR_DISPLAY_LABELS[s as typeof SECTORS[number]] || s;

// ── Group orders by reference_id + color ────────────────────────────────────
// Faixa por numeração da OP: < 33 = infantil, ≥ 33 = adulto (mesma regra do
// OrderMatrixForm). Grade mista (tem dos dois) entra em ambos os filtros.
function orderSizeBands(order: any): { inf: boolean; ad: boolean } {
  const grid = (order?.grid || {}) as Record<string, number>;
  let inf = false, ad = false;
  for (const [size, qty] of Object.entries(grid)) {
    if (!(Number(qty) > 0)) continue;
    // Numeração conjugada ("32/33") classifica em TODAS as faixas que cobre —
    // antes só o 1º número contava e o filtro "Adulto" derrubava o balde
    // 32/33 inteiro (perdia os pares do 33) na fronteira infantil/adulto.
    for (const part of String(size).split('/')) {
      const n = parseInt(part, 10);
      if (!Number.isNaN(n)) { if (n < 33) inf = true; else ad = true; }
    }
  }
  // OP sem grade classificável retorna {false,false} — o selo INFANTIL/ADULTO
  // não deve aparecer. O FILTRO de faixa trata esse caso à parte (entra nas
  // duas faixas em vez de sumir silenciosamente).
  return { inf, ad };
}

/**
 * Acumula a resolução de corrugado de UMA OP no agregado do grupo (7º passe,
 * 2026-06-12). Compartilhado pelos 4 builders de grupos (ref+cor, palmilha,
 * silkMontage/aviamento, solagem). Muta `g` (fichas/baseGradeSum/flags) e
 * RETORNA a curva-base acumulada (o caller grava no campo dele — baseGrid ou
 * baseGrade, bucketizada ou não).
 *
 * Semântica dos campos após o fold:
 *  - `baseGradeSum` = CORRUGADO físico (12/15/18) — não mais a soma crua do grid.
 *  - `fichas`       = nº de corrugados (quadradinhos do tally), somado entre OPs.
 *  - `mixedGrades`  = TRUE se curvas divergem, corrugados divergem ou alguma OP
 *                     é inexata → worksheet omite a linha "Por Ficha".
 *  - `corrugadosMistos`  = corrugados DIFERENTES entre OPs (título do tally avisa).
 *  - `fichasAproximadas` = alguma OP com última ficha parcial (exibe "≈ N fichas").
 */
function foldFichaIntoGroup(
  g: {
    baseGradeSum?: number;
    fichas?: number;
    mixedGrades?: boolean;
    corrugadosMistos?: boolean;
    fichasAproximadas?: boolean;
  },
  r: FichaResolution,
  /** Curva-base da OP (já bucketizada quando o caller usa baldes conjugados). */
  curve: Record<string, number> | null,
  /** Curva-base acumulada do grupo até aqui. */
  accCurve: Record<string, number> | undefined,
): Record<string, number> {
  g.fichas = (g.fichas || 0) + r.fichas;
  if (r.fichas > 0) {
    if (!r.exact) {
      g.mixedGrades = true;
      g.fichasAproximadas = true;
    }
    if (!g.baseGradeSum) {
      g.baseGradeSum = r.corrugado;
    } else if (g.baseGradeSum !== r.corrugado) {
      g.mixedGrades = true;
      g.corrugadosMistos = true;
    }
  }
  const acc = accCurve || {};
  if (r.exact && curve) {
    if (Object.keys(acc).length === 0) return { ...curve };
    // Mesma soma (corrugado) mas DISTRIBUIÇÃO por numeração diferente da
    // acumulada → marca mixedGrades (a linha "Por Ficha" mentiria).
    const keys = new Set([...Object.keys(acc), ...Object.keys(curve)]);
    for (const k of keys) {
      if ((Number(acc[k]) || 0) !== (Number(curve[k]) || 0)) {
        g.mixedGrades = true;
        break;
      }
    }
  }
  return acc;
}

function groupOrdersByRefColor(orders: any[]): Array<{
  representative: any;
  combinedGrid: Record<string, number>;
  /** Curva-base de 1 CORRUGADO (soma = baseGradeSum). Vazia se inexata. */
  baseGrid: Record<string, number>;
  /** Pares por corrugado físico (12/15/18 — resolveFicha). */
  baseGradeSum: number;
  /** Quantas fichas no total (soma de fichas de cada OP). */
  fichas: number;
  /** Corrugados DIFERENTES entre OPs do grupo (tally avisa no título). */
  corrugadosMistos?: boolean;
  /** Alguma OP com última ficha parcial (exibe "≈ N fichas"). */
  fichasAproximadas?: boolean;
  /** TRUE quando as OPs do grupo têm grades base diferentes — não dá pra
   *  mostrar "Por Ficha (Np) × N fichas" porque a multiplicação não bate
   *  com o Total. Worksheets devem omitir a linha "Por Ficha" e mostrar
   *  apenas Total + nota explicativa. */
  mixedGrades: boolean;
  totalPairs: number;
  latestDueDate: string;
  opNumbers: string[];
  /** Números dos PVs (pedidos de venda) que originaram as OPs deste grupo. */
  pvNumbers: string[];
}> {
  const map = new Map<string, ReturnType<typeof groupOrdersByRefColor>[number]>();

  // Bug fix 20/05/2026: user reportou que Colagem agrupava SP117 e SP119
  // (refs diferentes) num só card de cor. Reforça a chave pra garantir que
  // refs distintas NUNCA caiam no mesmo grupo, mesmo se reference_id vier
  // vazio: usa reference_id quando existe, senão cai pra sheet_id ou id
  // da própria OP como discriminador.
  for (const order of orders) {
    const refKey = String(
      order.reference_id ??
      (order as any).sheet_id ??
      (order as any).reference_name ??
      // Fallback final: usa o próprio id da OP — garante chave única
      // pra que cada OP sem referência identificável vire um card próprio.
      `op-${order.id ?? order.op_id ?? Math.random()}`,
    ).trim();
    const colorKey = String(order.color ?? '').trim().toLowerCase();
    const key = `${refKey}::${colorKey}`;
    if (!order.reference_id) {
      console.warn('[groupOrdersByRefColor] OP sem reference_id — usando fallback:', { op: order.op_number, refKey, colorKey });
    }
    if (!map.has(key)) {
      map.set(key, {
        representative: order,
        combinedGrid: {},
        baseGrid: {},
        baseGradeSum: 0,
        fichas: 0,
        mixedGrades: false,
        totalPairs: 0,
        latestDueDate: order.due_date ?? '',
        opNumbers: [],
        pvNumbers: [],
      });
    }
    const g = map.get(key)!;
    g.opNumbers.push(order.op_number);
    if (order.sale_order_number && !g.pvNumbers.includes(order.sale_order_number)) {
      g.pvNumbers.push(order.sale_order_number);
    }
    const orderTotal = Number(order.total_pairs ?? 0);
    g.totalPairs += orderTotal;
    addAllocatedPairs(ensureAllocatedPairs(g), order.op_number, orderTotal);
    if (order.due_date && order.due_date > g.latestDueDate) g.latestDueDate = order.due_date;
    // order.grid ora chega como CURVA-BASE (soma 12), ora como GRADE TOTAL
    // (soma 120/360/444 — bug do 7º passe). resolveFicha deriva o CORRUGADO
    // físico (12/15/18) + nº de fichas + curva de 1 ficha em qualquer caso.
    // Pra agregação somada nos setores ainda escalamos o grid cru pro total.
    const baseGrid: Record<string, number> = order.grid ?? {};
    const baseSum = Object.values(baseGrid).reduce((s, v) => s + (Number(v) || 0), 0);
    const multiplier = baseSum > 0 ? orderTotal / baseSum : 0;
    const ficha = resolveFicha(orderTotal, baseGrid);
    g.baseGrid = foldFichaIntoGroup(g, ficha, ficha.baseCurve, g.baseGrid);
    // Escala por OP com largest remainder (Math.round por tamanho podia
    // somar ±N pares vs o total da OP — regra canônica de exibição).
    const scaledGrid = scaleGradeWithLargestRemainder(baseGrid, multiplier, orderTotal);
    for (const [size, qty] of Object.entries(scaledGrid)) {
      if (qty > 0) g.combinedGrid[size] = (g.combinedGrid[size] ?? 0) + qty;
    }
  }

  // Detect mixed grades #2 (posteriori): corrugado × fichas deve igualar
  // totalPairs. Diverge quando há fichas parciais (fallback do resolveFicha)
  // ou corrugados mistos entre OPs — ambos já marcados pelo fold; isto é
  // rede de segurança. Worksheet mostra como mixed pra não mentir.
  for (const g of map.values()) {
    if (g.baseGradeSum > 0 && g.fichas > 0 && g.baseGradeSum * g.fichas !== g.totalPairs) {
      g.mixedGrades = true;
    }
  }

  // Bug fix 22/05/2026: retornava sem sort, então Colagem/Silk/Montagem
  // imprimiam na ordem de iteração das OPs (insertion order do Map JS).
  // Agora aplica compareColors → ref alfabético pra sequenciamento por
  // luminosidade de cor (claras → escuras) que minimiza changeover.
  return Array.from(map.values()).sort((a, b) => {
    const colorA = a.representative?.variant?.color_name || a.representative?.color || '';
    const colorB = b.representative?.variant?.color_name || b.representative?.color || '';
    const cmp = compareColors(colorA, colorB);
    if (cmp !== 0) return cmp;
    const refA = a.representative?.reference_name || a.representative?.reference_code || '';
    const refB = b.representative?.reference_name || b.representative?.reference_code || '';
    return refA.localeCompare(refB, 'pt-BR');
  });
}

// ── Helpers de ficha técnica / conjugação ───────────────────────────────────

/** Re-bucketiza uma chave de numeração pelo balde conjugado do solado
 *  (sole_size_conjugations). "34" cai em "33/34" quando o grupo do solado
 *  conjuga; chaves já conjugadas ("33/34") e não-numéricas passam intactas.
 *  Garante que a coluna da ficha de Solagem/Colagem bate com o balde FÍSICO
 *  do estoque (stock_grade). (C1) */
function bucketSizeKey(size: string, conjugations: Array<{ size_key: string; sizes: number[] }> | undefined): string {
  if (!conjugations || conjugations.length === 0) return size;
  if (size.includes('/')) return size; // já é chave de balde conjugado
  const n = Number(size);
  if (!Number.isFinite(n)) return size;
  const conj = conjugations.find(c => Array.isArray(c.sizes) && c.sizes.includes(n));
  return conj ? conj.size_key : size;
}

// Raízes de queryKey que REALMENTE alimentam a impressão (queries desta página
// + a fonte de OPs do pai `print_worksheets_orders` + os lotes). O banner de
// "consulta falhou" só conta erros DESTAS — sem isso ele lia o cache global do
// react-query e qualquer poller de fundo sempre montado (sino de notificações,
// useMrp 60s, PvOutdatedBadge 30s, NfeBillingHealthCard…) ou query em erro de
// uma tela visitada antes disparava o aviso e BLOQUEAVA a impressão, alegando
// falsamente "fichas incompletas" mesmo com todos os dados desta tela OK.
// ⚠ Ao adicionar/renomear uma query desta página, espelhe a raiz aqui — senão
// a falha dela deixa de ser detectada pelo banner.
const PRINT_OWNED_QUERY_KEY_ROOTS = new Set<string>([
  'print_worksheets_orders',          // pai: fonte das OPs (PrintWorkSheets.tsx)
  'order_lots_batch',                 // lotes (useOrderLotsBatch)
  'sole_silk_registrations',
  'sale_orders_for_worksheets_v5',
  'order_stages_for_report',
  'clients_for_expedicao_v3',
  'economic_groups_for_silk',
  'nfe_emitidas_for_expedicao',
  'sale_orders_transport',
  'sole_ref_mappings_v4',
  'ref_color_variants_for_print',
  'ref_technical_sheets_image_v2',
  'palmilha_ref_mappings',
  'sheet_insole_lining_v3',
  'sole_color_conjugations_for_print',
  'sole_size_conjugations_for_print',
  'sole_group_products_for_print',
  'sole_group_packaging_v3',
]);

const PrintWorkSheetsPage = ({ orders, onBack, initialSectors, initialCartao, initialCartaoMontador, initialCaixa, purpose }: PrintWorkSheetsPageProps) => {
  useWarmPdfRenderer();
  const coarsePointer = useIsCoarsePointer();
  // Fluxo unificado (2026-05-18): chips toggleáveis com state interno —
  // substitui o antigo dropdown single + bool printAll + prop selectedSectors.
  // Default = DEFAULT_A4_SECTORS (rota do dia a dia; Só */Montagem/Expedição/
  // Relatório Gerencial ficam de fora). User clica num chip pra ativar/desativar.
  const [activeSectors, setActiveSectors] = useState<Set<string>>(
    () => {
      if (purpose === 'expedicao') return new Set(['Expedição']);
      const defaultCartoes = purpose === 'cartoes' && !initialCartaoMontador && !initialCaixa;
      const raw = initialSectors ?? (defaultCartoes ? ['Palmilha'] : [...DEFAULT_A4_SECTORS]);
      const seed = normalizePalmilhaPrintSectors(raw as string[]);
      if (initialCartao || defaultCartoes) {
        const mapped = new Set<string>();
        for (const s of seed) {
          if (isCartaoFisicoEmitter(s)) mapped.add(s);
        }
        return mapped.size > 0 ? mapped : new Set(CARTAO_FISICO_EMITTERS);
      }
      if (initialCaixa) {
        for (const s of seed) {
          if (isCaixaTransporteSector(s)) return new Set([s]);
        }
        return new Set(['Palmilha']);
      }
      return new Set(seed);
    },
  );

  // Modo FARDO (spec cartao-fisico-corrugado): 1 cartão por corrugado
  // cheio (12/15/18) por OP, nos emissores Palmilha · Corte Cabedal ·
  // Costura Cabedal · Aviamento. Calculado no cliente, sem escrita no banco.
  const [cartao, setCartao] = useState((!!initialCartao || (purpose === 'cartoes' && !initialCartaoMontador && !initialCaixa)) && !initialCartaoMontador && !initialCaixa);
  // Modo CAIXA DE TRANSPORTE (spec cartao-caixa-transporte): mutuamente
  // exclusivo com A4 e Cartão físico — um setor de caixa por vez.
  const [caixaSector, setCaixaSector] = useState<CaixaTransporteSector | null>(() => {
    if (!initialCaixa || initialCartao || initialCartaoMontador) return null;
    const seed = initialSectors ? [...initialSectors] : ['Palmilha'];
    for (const s of seed) {
      if (isCaixaTransporteSector(s)) return s;
    }
    return 'Palmilha';
  });
  const [cartaoMontador, setCartaoMontador] = useState(!!initialCartaoMontador);
  const isCartaoMontador = cartaoMontador && !cartao && caixaSector == null;
  const isCaixa = caixaSector != null && !isCartaoMontador;
  const isCartao = cartao && !isCaixa && !isCartaoMontador;
  const isA4 = !cartao && !isCaixa && !isCartaoMontador;
  /** Ficha A4 de operador por setor — saiu; só resta se algum teste ainda
   *  abrir esta página sem purpose. */
  const showOperatorA4 = isA4 && purpose !== 'expedicao' && purpose !== 'cartoes';
  const showExpedicaoSheet = purpose === 'expedicao' || (showOperatorA4 && activeSectors.has('Expedição'));
  const palmilhaInSectors = activeSectors.has('Palmilha')
    || activeSectors.has('Só Fibra')
    || activeSectors.has('Só Forração');
  // Prévia dos cartões da Palmilha junto das fichas A4 (ligado por padrão).
  // A emissão sai num PDF à parte (paisagem) — o pipeline atual força uma
  // orientação só por documento, então não misturamos no Gerar PDF das A4.
  const [includePalmilhaFardo, setIncludePalmilhaFardo] = useState(true);
  const [elginFardoOpen, setElginFardoOpen] = useState(false);
  // Pacote da OP (Palmilha A4 → Fardo → Caixa num PDF só) — ver pacoteOp.ts.
  // `null` = tudo marcado (padrão); qualquer filtro vira seleção explícita.
  const [pacoteOpen, setPacoteOpen] = useState(false);
  const [pacoteSel, setPacoteSel] = useState<PacoteSelecao | null>(null);
  const [pacoteGerando, setPacoteGerando] = useState(false);
  const [pacoteFolhasPalmilha, setPacoteFolhasPalmilha] = useState(0);
  const [pacoteJob, setPacoteJob] = useState<{
    palmilhaHtml: string;
    fardoPages: CartaoFisicoCard[][];
    caixaPages: CartaoCaixaCard[][];
    selo: string | null;
  } | null>(null);
  const includeFardoAppendix = isA4 && includePalmilhaFardo && palmilhaInSectors;
  // Cartões calculados em A4+Palmilha mesmo com a prévia desmarcada: o Pacote
  // da OP precisa deles (cálculo no cliente, sem escrita no banco).
  const needFardoCards = (isA4 && palmilhaInSectors) || (purpose === 'cartoes' && pacoteOpen);
  const [includePalmilhaCaixa, setIncludePalmilhaCaixa] = useState(true);
  const includeCaixaAppendix = isA4 && includePalmilhaCaixa && palmilhaInSectors;
  const needCaixaCards = (isA4 && palmilhaInSectors) || (purpose === 'cartoes' && pacoteOpen);

  // Faixa De/Até de folhas físicas (1-based). `pageTo === null` = Todas.
  const [pageFrom, setPageFrom] = useState(1);
  const [pageTo, setPageTo] = useState<number | null>(null);
  const [a4PageTotal, setA4PageTotal] = useState(0);
  const onA4PageTotal = useCallback((count: number) => {
    setA4PageTotal((prev) => (prev === count ? prev : count));
  }, []);

  // ── Saída invertida (2026-07-24, pedido do dono) ──
  // A impressora da fábrica empilha com a face pra CIMA: a 1ª página emitida
  // fica no fundo e o maço sai "de trás pra frente". Com o toggle LIGADO
  // (default), o print/PDF emite tudo da última página pra primeira e a pilha
  // sai na ordem certa de leitura (Palmilha no topo → … → Expedição).
  // Persistido por navegador (localStorage) pra outra estação com impressora
  // normal poder desligar uma vez só.
  //
  // Gate 24/09/2026 (desabilitado em fichas de operador A4) SUPERSEDIDO em
  // 05/10/2026: inverter liberado em qualquer combinação A4 — ver
  // printReverseGate.ts. Preview em tela NUNCA inverte.
  const reverseAllowed = reverseOutputAllowed({ isA4, sectors: activeSectors });
  const [reverseOutput, setReverseOutput] = useState<boolean>(() => {
    try { return (localStorage.getItem('print_reverse_output') ?? '1') === '1'; }
    catch { return true; }
  });
  const effectiveReverseOutput = reverseAllowed && reverseOutput;
  const toggleReverseOutput = () => {
    if (!reverseAllowed) return;
    setReverseOutput(prev => {
      const next = !prev;
      try { localStorage.setItem('print_reverse_output', next ? '1' : '0'); } catch { /* private mode */ }
      return next;
    });
  };
  // Flip TRANSITÓRIO: true só entre beforeprint/afterprint (Imprimir) ou
  // durante a serialização do Gerar PDF. A inversão nunca aparece na
  // pré-visualização em tela (senão pareceria o próprio bug). O beforeprint
  // dispara síncrono dentro de window.print() — tanto no botão Imprimir
  // quanto num Ctrl+P manual — e o flushSync garante que o snapshot do
  // diálogo pega o DOM já invertido (mesmo padrão da re-medição do
  // PaginatedSheet). afterprint (ou cancelamento do diálogo) restaura.
  const [printReversing, setPrintReversing] = useState(false);
  const [preparingNativePrint, setPreparingNativePrint] = useState(false);
  const [generatingPdf, setGeneratingPdf] = useState(false);
  useEffect(() => {
    if (!effectiveReverseOutput) {
      setPrintReversing(false);
      return;
    }
    const flip = (on: boolean) => {
      try { flushSync(() => setPrintReversing(on)); }
      catch { setPrintReversing(on); }
    };
    const before = () => flip(true);
    const after = () => flip(false);
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    // Fallback matchMedia('print') — mesma cobertura de browsers do
    // PaginatedSheet (Safari antigo sem beforeprint).
    const mql = window.matchMedia('print');
    const onChange = () => flip(mql.matches);
    if (mql.addEventListener) mql.addEventListener('change', onChange);
    else mql.addListener?.(onChange);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
      if (mql.removeEventListener) mql.removeEventListener('change', onChange);
      else mql.removeListener?.(onChange);
      setPrintReversing(false);
    };
  }, [effectiveReverseOutput]);

  // Gate de loading: conta queries em PRIMEIRO carregamento (sem dado ainda).
  // Imprimir com soleMappings/clientsInfo/consumo em voo gera fichas
  // estruturalmente erradas (refs distintas fundidas em soleKey='none',
  // Expedição "Sem cliente", consumo vazio) — os botões esperam.
  // Refetches de fundo (query já com dado) NÃO contam (sem flicker).
  const initialQueriesLoading = useIsFetching({ predicate: q => q.state.status === 'pending' }) > 0;
  // Erros de query eram engolidos: toda query desestrutura `data = []` e a
  // ficha saía incompleta (sem cliente, sem solado, sem consumo) SEM nenhum
  // sinal. Conta queries em estado de erro via cache do react-query e mostra
  // banner — o usuário decide recarregar antes de imprimir.
  //
  // ⚠ Só contam as queries que ALIMENTAM a impressão (PRINT_OWNED_QUERY_KEY_ROOTS).
  // Antes lia o cache global e qualquer poller de fundo sempre montado (sino de
  // notificações, useMrp, PvOutdatedBadge…) ou query em erro de outra tela já
  // disparava o banner e BLOQUEAVA o botão Imprimir — falso positivo, já que os
  // dados desta página estavam completos.
  const queryClient = useQueryClient();
  const [failedQueries, setFailedQueries] = useState(0);
  useEffect(() => {
    const cache = queryClient.getQueryCache();
    const update = () => setFailedQueries(
      cache.getAll().filter(q =>
        q.state.status === 'error' &&
        PRINT_OWNED_QUERY_KEY_ROOTS.has(q.queryKey?.[0] as string)
      ).length
    );
    update();
    return cache.subscribe(update);
  }, [queryClient]);
  // Filtros de impressão: faixa (infantil/adulto, por numeração) e solado(s).
  const [sizeFilter, setSizeFilter] = useState<'all' | 'infantil' | 'adulto'>('all');
  const [soleFilter, setSoleFilter] = useState<Set<string>>(new Set()); // vazio = todos
  const includesSector = (s: typeof SECTORS[number]): boolean => activeSectors.has(s);
  const renderAllSectors = activeSectors.size === SECTORS.length;

  const toggleSector = (s: string) => {
    // Caixa: seleção única (um setor por vez).
    if (isCaixa && isCaixaTransporteSector(s)) {
      setCaixaSector(s);
      setActiveSectors(new Set([s]));
      resetPageRange();
      return;
    }
    setActiveSectors(prev => {
      // Trio Palmilha | Só Fibra | Só Forração é mutuamente exclusivo (Q19).
      // Demais setores: toggle puro (16/06/2026).
      if (printSectorToMode(s)) {
        return toggleExclusivePalmilhaSector(prev, s);
      }
      const next = new Set(prev);
      if (next.has(s)) next.delete(s); else next.add(s);
      return next;
    });
  };

  const activePalmilhaMode: PalmilhaPrintMode | null = useMemo(() => {
    for (const s of activeSectors) {
      const m = printSectorToMode(s);
      if (m) return m;
    }
    return null;
  }, [activeSectors]);
  const sectorChoices = isCaixa
    ? CAIXA_TRANSPORTE_SECTORS
    : isCartao
      ? CARTAO_FISICO_EMITTERS
      : SECTORS;
  const sectorsKey = useMemo(
    () => [...activeSectors].sort().join('|'),
    [activeSectors],
  );
  const resetPageRange = () => {
    setPageFrom(1);
    setPageTo(null);
    setA4PageTotal(0);
  };
  /** Formato 1º nível: Ficha A4 | Fardo | Caixa. */
  const setFormatA4 = () => {
    if (purpose === 'expedicao') return;
    if (purpose === 'cartoes') {
      setCartao(true);
      setCaixaSector(null);
      setCartaoMontador(false);
      resetPageRange();
      setActiveSectors((prev) => {
        const next = new Set<string>();
        for (const s of prev) {
          if (isCartaoFisicoEmitter(s)) next.add(s);
        }
        return next.size > 0 ? next : new Set(CARTAO_FISICO_EMITTERS);
      });
      return;
    }
    setCartao(false);
    setCaixaSector(null);
    setCartaoMontador(false);
    resetPageRange();
    setActiveSectors(new Set(DEFAULT_A4_SECTORS));
  };
  const setFormatFardo = () => {
    setCartao(true);
    setCaixaSector(null);
    setCartaoMontador(false);
    resetPageRange();
    setActiveSectors((prev) => {
      const next = new Set<string>();
      for (const s of prev) {
        if (isCartaoFisicoEmitter(s)) next.add(s);
      }
      return next.size > 0 ? next : new Set(CARTAO_FISICO_EMITTERS);
    });
  };
  const setFormatFardoPalmilha = () => {
    setCartao(true);
    setCaixaSector(null);
    setCartaoMontador(false);
    resetPageRange();
    setActiveSectors(new Set(['Palmilha']));
  };
  const setFormatCaixa = (sector: CaixaTransporteSector = 'Palmilha') => {
    setCaixaSector(sector);
    setCartao(false);
    setCartaoMontador(false);
    resetPageRange();
    setActiveSectors(new Set([sector]));
  };
  const setFormatMontador = () => {
    setCartao(false);
    setCaixaSector(null);
    setCartaoMontador(true);
    resetPageRange();
    setActiveSectors(new Set(['Palmilha']));
  };
  // Aliases legados usados por atalhos/handlers internos.
  const setCartaoMode = (on: boolean) => {
    if (on) setFormatFardo();
    else setFormatA4();
  };
  const setCaixaMode = (sector: CaixaTransporteSector | null) => {
    if (sector) setFormatCaixa(sector);
    else setFormatA4();
  };
  const markAllSectors = () => {
    if (isCaixa) return; // seleção única — não aplica "Todos"
    setActiveSectors(new Set(isCartao ? sectorChoices : DEFAULT_A4_SECTORS));
  };
  const clearSectors = () => setActiveSectors(new Set());
  // Imprime com o layout escolhido. flushSync força o re-render (ficha completa OU
  // reduzida) ANTES do window.print(), pra o diálogo já pegar o DOM certo.
  // Depois aguarda fontes + imagens da print-area: o layout reduzido troca as
  // fotos por thumbs de OUTRA largura (cache frio) e sem o await o snapshot
  // do print saía com fotos em branco. decode() também força o load de
  // imagens lazy fora do viewport (Firefox/Safari não carregam no print).
  // Aba de destino do PDF, aberta no CLIQUE (síncrono) — depois do await o
  // celular trata como pop-up e bloqueia.
  const printTabRef = useRef<Window | null>(null);

  const waitForPrintAssets = async () => {
    const imgs = Array.from(document.querySelectorAll<HTMLImageElement>('.print-area img'));
    const waits: Promise<unknown>[] = imgs.map(img =>
      img.complete ? Promise.resolve() : img.decode().catch(() => undefined)
    );
    waits.push(document.fonts.ready);
    // Teto de 4s — imagem que não chegou até aqui não trava a impressão.
    await Promise.race([
      Promise.allSettled(waits),
      new Promise(res => setTimeout(res, 4000)),
    ]);
  };

  /**
   * Caminho simples para desktop: entrega a prévia já conferida ao diálogo
   * nativo do navegador. Não depende de endpoint, Chromium serverless nem de
   * abertura de nova aba; o operador pode imprimir ou escolher "Salvar como PDF".
   */
  const printInBrowser = async () => {
    if (!validatePageRangeForPrint()) return;
    setPreparingNativePrint(true);
    try {
      await waitForPrintAssets();
      window.print();
    } finally {
      setPreparingNativePrint(false);
    }
  };

  const printWith = async () => {
    if (!validatePageRangeForPrint()) return;
    setGeneratingPdf(true);
    let flippedForPdf = false;
    try {
      await waitForPrintAssets();

      // PDF do servidor em vez de window.print() (10/08/2026). A ficha tem a MESMA
      // folga de 9mm da etiqueta (PaginatedSheet.PAGE_HEIGHT_MM = 288 num A4 de 297)
      // e o mesmo histórico de derramar folha em branco — o próprio arquivo registra
      // "20 páginas lógicas viraram 40 físicas". No celular, onde o Chrome ignora o
      // @page{margin:0}, isso volta a acontecer e ainda carimba URL/data no papel.
      // Serializamos o DOM JÁ PAGINADO (o auto-ajuste de fonte roda aqui, como
      // sempre) e o servidor só imprime — nenhum layout mudou.
      //
      // Inverter saída: o flip do beforeprint NÃO roda neste caminho. Espelhamos
      // o mesmo flushSync pra o HTML serializado sair na ordem da pilha face-pra-cima.
      if (effectiveReverseOutput) {
        try { flushSync(() => setPrintReversing(true)); }
        catch { setPrintReversing(true); }
        flippedForPdf = true;
      }
      const area = document.querySelector<HTMLElement>('.print-area');
      if (!area) {
        toast.error('Não encontrei a área de impressão na tela.');
        return;
      }
      await printHtmlAsPdf(serializeForPdf(area, 'Fichas de Produção'), {
        filename: `fichas-${new Date().toISOString().slice(0, 10)}`,
        title: isCartao ? 'Fardo' : isCaixa ? 'Caixa' : 'Fichas',
        landscape: isCartao || isCaixa,
        target: printTabRef.current,
      });
    } finally {
      if (flippedForPdf) {
        try { flushSync(() => setPrintReversing(false)); }
        catch { setPrintReversing(false); }
      }
      printTabRef.current = null;
      setGeneratingPdf(false);
    }
    // Restaura o layout completo no preview — sem isso, depois do "Relatório
    // simplificado" um Ctrl+P manual sairia na versão reduzida sem pedir.
    // Vale igual pro modo cartão, que ainda troca a orientação do @page.
  };

  const referenceIds = useMemo(() => [...new Set(orders.map(o => o.reference_id).filter(Boolean))], [orders]);

  // Política de agrupamento por setor — lida de sector_grouping_config
  // (Supabase). Fallback aos defaults históricos enquanto carrega ou se
  // o setor não estiver cadastrado.
  const groupingConfig = useSectorGroupingConfig();

  // Consumo previsto de matéria-prima (auditoria mai/2026 — gap vs
  // manufacturing traveler de mercado). Calculado uma vez pro set de
  // OPs visíveis e indexado por (ref, cor, qtd) pra lookup nas worksheets.
  const consumptionInputs = useMemo(
    () => orders.map((o: any) => ({
      order_id: o.id,
      reference_id: o.reference_id,
      quantity: Number(o.total_pairs ?? o.quantity ?? 0),
      color: o.color ?? null,
      size: null as number | null,
      // grade BASE (por ficha) + tiras da OP → consumo por numeração fiel ao
      // modal. `o.grid` é a grade base; o motor escala pelo total (quantity).
      grade: (o.grid ?? null) as Record<string, number> | null,
      strap_colors: Array.isArray(o.strap_colors) ? o.strap_colors : null,
      material_variant_id: (o.material_variant_id ?? null) as string | null,
    })).filter(i => i.reference_id && i.quantity > 0),
    [orders],
  );
  const {
    data: consumptionByKey,
    isLoading: consumptionLoading,
    isError: consumptionFailed,
  } = useBulkOrderConsumption(consumptionInputs);

  // Índice op_number → order pra lookup ao agregar consumo por grupo.
  const ordersByOpNumber = useMemo(() => {
    const m = new Map<string, any>();
    for (const o of orders as any[]) {
      if (o?.op_number) m.set(String(o.op_number), o);
    }
    return m;
  }, [orders]);

  /**
   * Agrega consumo de um grupo (lista de op_numbers) num único array
   * por produto. Soma `required`, mantém `consumption_per_unit`. Usado
   * pra anexar `consumption` a cada SilkColorGroup / PalmilhaGroup /
   * SoleColorBand antes do render.
   *
   * `allocatedPairsByOp`: pares REAIS de cada OP representados pelo grupo.
   * OPs splitadas em lote mantêm o op_number da OP-mãe, então o lookup resolve
   * o consumo da OP INTEIRA. O rateio precisa acontecer POR OP antes de somar:
   * um lote pode conter 50% da OP-A e 75% da OP-B, proporções que uma razão
   * global aplicada ao grupo não consegue representar corretamente.
   */
  const consumptionForOpNumbers = useMemo(
    () => (
      opNumbers: string[] | undefined,
      allocatedPairsByOp?: ReadonlyMap<string, number>,
    ): ConsumptionRow[] => {
      if (!consumptionByKey || !opNumbers || opNumbers.length === 0) return [];
      const slices: Array<{
        rows: readonly ConsumptionRow[];
        fullPairs: number;
        allocatedPairs: number;
      }> = [];
      const seenOps = new Set<string>();
      for (const op of opNumbers) {
        const opKey = String(op);
        if (seenOps.has(opKey)) continue;
        seenOps.add(opKey);
        const o = ordersByOpNumber.get(opKey);
        if (!o?.reference_id) continue;
        const qty = Number(o.total_pairs ?? o.quantity ?? 0);
        if (qty <= 0) continue;
        const allocatedPairs = allocatedPairsByOp
          ? Number(allocatedPairsByOp.get(opKey) ?? 0)
          : qty;
        if (!(allocatedPairs > 0)) continue;
        // Mesmos campos do consumptionInputs (grade + tiras na chave) — senão
        // o lookup erra quando 2 OPs têm mesma ref+cor+qtd mas grades/tiras
        // diferentes.
        const key = bulkConsumptionKey(
          o.reference_id,
          o.color,
          qty,
          (o.grid ?? null) as Record<string, number> | null,
          Array.isArray(o.strap_colors) ? o.strap_colors : null,
          (o.material_variant_id ?? null) as string | null,
          o.id,
        );
        slices.push({ rows: consumptionByKey.get(key) ?? [], fullPairs: qty, allocatedPairs });
      }
      return aggregateConsumptionByAllocatedPairs(slices, (r) => [
        r.product_id,
        r.component || '',
        r.color || '',
        r.unit || '',
        r.materialFamily || '',
        r.consumption_sector || '',
        r.consumption_sector_source || '',
        r.material_source || '',
      ].join('::'));
    },
    [consumptionByKey, ordersByOpNumber],
  );

  // P1.5: IDs das OPs/PVs já carregados — escopo de clients/silk/PV/NF.
  // Antes sale_orders/clients/silk vinham SEM filtro (catálogo inteiro).
  const orderIds = useMemo(() => orders.map((o: any) => o.id).filter(Boolean), [orders]);
  const saleOrderIds = useMemo(() => {
    const ids = new Set<string>();
    for (const o of orders as any[]) if (o.sale_order_id) ids.add(o.sale_order_id);
    return Array.from(ids).sort();
  }, [orders]);

  // Gates por setor — queries caras só quando o chip correspondente está ativo.
  const needsExpedicao = activeSectors.has('Expedição');
  const needsRelatorio = activeSectors.has('Relatório Gerencial');
  const needsPlateArea = activePalmilhaMode === 'palmilha' || activePalmilhaMode === 'so_fibra'
    || activeSectors.has('Corte Palmilha');
  const needsSoleSizeConj =
    activeSectors.has('Solagem') || activeSectors.has('Colagem');

  const { data: saleOrders = [], isFetched: saleOrdersFetched } = useQuery({
    queryKey: ['sale_orders_for_worksheets_v5', saleOrderIds],
    enabled: saleOrderIds.length > 0,
    queryFn: async () => {
      // Bug: pedia 'economic_group_id' (não existe em sale_orders — está em
      // clients) e 'total_value' (a coluna real é 'total'). Resultado: 400
      // do Supabase quebrava o print de toda OP em produção.
      const { data, error } = await (supabase as any)
        .from('sale_orders')
        // ⚠ Lista EXPLÍCITA: coluna que a ficha usa e não está aqui chega
        // `undefined` e o recurso some em silêncio. `box_grouping` liga o resumo
        // de caixas por numeração na ficha de Expedição.
        .select('id, client_id, client_name, client_cnpj, order_number, client_order_number, delivery_deadline, status, total, packaging_mode, box_grouping, representative, payment_condition, valor_frete')
        .in('id', saleOrderIds);
      if (error) throw error;
      return data || [];
    },
  });
  const saleOrdersReady = saleOrderIds.length === 0 || saleOrdersFetched;

  const clientIds = useMemo(() => {
    const ids = new Set<string>();
    for (const so of saleOrders as any[]) if (so?.client_id) ids.add(so.client_id);
    return Array.from(ids).sort();
  }, [saleOrders]);

  const { data: clientsInfo = [], isFetched: clientsFetched } = useQuery({
    queryKey: ['clients_for_expedicao_v4', clientIds],
    enabled: saleOrdersReady && clientIds.length > 0,
    queryFn: async () => {
      // Endereço completo necessário pra ficha de expedição (etiqueta correta).
      // silk_url + logo_url usados como fallback de marca na ficha de Silk.
      const { data, error } = await (supabase as any)
        .from('clients')
        .select('id, razao_social, cnpj, inscricao_estadual, endereco, numero, complemento, bairro, cidade, estado, cep, telefone, economic_group_id, silk_url, logo_url')
        .in('id', clientIds);
      if (error) throw error;
      return data || [];
    },
  });
  const clientsReady = clientIds.length === 0 || clientsFetched;

  const economicGroupIds = useMemo(() => {
    const ids = new Set<string>();
    for (const c of clientsInfo as any[]) if (c?.economic_group_id) ids.add(c.economic_group_id);
    return Array.from(ids).sort();
  }, [clientsInfo]);

  // Cascata de marca: registros do cliente + do grupo econômico + defaults
  // (client_id/economic_group_id nulos). Sem defaults a ficha de Silk perde o
  // fallback "Squad Shoes" cadastrado no solado.
  const { data: silkRegistrations = [] } = useQuery({
    queryKey: ['sole_silk_registrations', clientIds, economicGroupIds],
    enabled: saleOrdersReady && clientsReady,
    queryFn: async () => {
      const parts = ['and(client_id.is.null,economic_group_id.is.null)'];
      if (clientIds.length > 0) parts.push(`client_id.in.(${clientIds.join(',')})`);
      if (economicGroupIds.length > 0) {
        parts.push(`economic_group_id.in.(${economicGroupIds.join(',')})`);
      }
      const { data, error } = await (supabase as any)
        .from('sole_silk_registrations')
        .select('id, client_id, economic_group_id, sole_product_id, sole_type, silk_name, silk_url')
        .or(parts.join(','));
      if (error) throw error;
      return data || [];
    },
  });

  // Grupos econômicos (silk_url/logo_url) — fallback de marca quando o cliente
  // não tem silk própria mas pertence a um grupo que tem.
  const { data: economicGroupsInfo = [] } = useQuery({
    queryKey: ['economic_groups_for_silk', economicGroupIds],
    enabled: economicGroupIds.length > 0,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from('economic_groups')
        .select('id, silk_url, logo_url')
        .in('id', economicGroupIds);
      if (error) throw error;
      return data || [];
    },
  });

  // Stages só carregados quando "Relatório Gerencial" está selecionado.
  // (Query de order_costs REMOVIDA em 2026-06-12 — a seção "Custos & Margem"
  //  saiu do Relatório Gerencial a pedido do dono.)

  // Lot sizing (PR 2026-05-23): carrega lots em batch; cada OP splitada vira
  // N virtual orders. Groupings abaixo usam `expandedOrders` no lugar de `orders`
  // e incluem `_lot_number` na key — assim cada lote vira ficha separada em
  // cada setor (mantendo ergonomia de agregar OPs por solado dentro do lote).
  const { data: lotsMap } = useOrderLotsBatch(orderIds);
  // expandedOrders movido p/ DEPOIS de resolveSoleForOrder — expande `printOrders`
  // (orders já filtradas por faixa/solado), e o filtro de solado usa o lookup.

  const { data: orderStagesData = [] } = useQuery({
    queryKey: ['order_stages_for_report', orderIds],
    // Gate pelo setor: só o Relatório Gerencial consome stages — sem o gate
    // toda impressão de qualquer setor disparava a query à toa.
    enabled: orderIds.length > 0 && needsRelatorio,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from('order_stages')
        .select('order_id, stage_name, status, started_at, completed_at')
        .in('order_id', orderIds);
      if (error) throw error;
      return data || [];
    },
  });

  // NF-e emitidas vinculadas aos PVs (pra exibir número/chave na ficha de expedição)
  const { data: nfeForExpedicao = [] } = useQuery({
    queryKey: ['nfe_emitidas_for_expedicao', saleOrderIds],
    enabled: needsExpedicao && saleOrderIds.length > 0,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from('nfe_emitidas')
        .select('sale_order_id, numero, chave_acesso, status')
        .in('sale_order_id', saleOrderIds)
        .eq('status', 'autorizada');
      if (error) throw error;
      return data || [];
    },
  });

  // Transportadora do PV (pra ficha de expedição)
  const { data: saleOrdersTransport = [] } = useQuery({
    queryKey: ['sale_orders_transport', saleOrderIds],
    enabled: needsExpedicao && saleOrderIds.length > 0,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from('sale_orders')
        .select('id, transporter_id, transporters:transporter_id(name)')
        .in('id', saleOrderIds);
      if (error) throw error;
      return data || [];
    },
  });

  const { data: soleMappings = [] } = useQuery({
    queryKey: ['sole_ref_mappings_v4', referenceIds],
    enabled: referenceIds.length > 0,
    queryFn: async () => {
      // is_fachetado vive no products do solado — necessário pra disparar
      // alerta "Modelo com fachete" SOMENTE quando o solado é fachetado.
      // sole_group_id + campos extras do produto (active, quantity,
      // sole_classification) alimentam o resolveSoleForOrder (A1), que
      // espelha as prioridades P1/P2 do resolve_sole_color do banco.
      const { data, error } = await (supabase as any)
        .from('technical_sheet_sole_colors')
        .select('sheet_id, product_color, sole_product_id, sole_group_id, products:sole_product_id(id, name, color, group_id, quantity, active, sole_classification, is_fachetado)')
        .in('sheet_id', referenceIds);
      if (error) throw error;
      return data;
    },
  });

  // Pacote de embalagem por grupo de solado (pra Expedição) — movido pra
  // DEPOIS de allSoleGroupIds (A1): precisa cobrir também os grupos que só
  // aparecem via sole_group_id da ficha (P0) ou do mapping legado (P2), não
  // apenas os grupos dos produtos já vinculados em technical_sheet_sole_colors.

  // Variantes de cor por referência (pra exibir foto na ficha + fallback cor preta)
  const { data: refColorVariants = [] } = useQuery({
    queryKey: ['ref_color_variants_for_print', referenceIds],
    enabled: referenceIds.length > 0,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from('reference_color_variants')
        .select('reference_id, color, image_url')
        .in('reference_id', referenceIds);
      if (error) throw error;
      return data || [];
    },
  });

  // Imagem mestre da ficha técnica (último fallback antes do placeholder).
  // technical_sheets tem dois campos: image_url (legacy, geralmente vazio) e
  // images (jsonb array — fonte atual). Pegamos o primeiro item do array.
  const { data: refTechnicalSheets = [] } = useQuery({
    queryKey: ['ref_technical_sheets_image_v2', referenceIds],
    enabled: referenceIds.length > 0,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from('technical_sheets')
        .select('id, image_url, images')
        .in('id', referenceIds);
      if (error) throw error;
      return data || [];
    },
  });

  const { data: palmilhaMappings = [] } = useQuery({
    queryKey: ['palmilha_ref_mappings', referenceIds],
    enabled: referenceIds.length > 0,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from('technical_sheet_palmilha_colors')
        .select('sheet_id, cabedal_color, palmilha_color')
        .in('sheet_id', referenceIds);
      if (error) throw error;
      return data || [];
    },
  });

  const { data: sheetLiningFlags = [] } = useQuery({
    queryKey: ['sheet_insole_lining_v3', referenceIds],
    enabled: referenceIds.length > 0,
    queryFn: async () => {
      // sole_group_id + primary_sole_id: prioridades P0/P3 do resolveSoleForOrder
      // (A1). production_sectors: roteiro da ficha pro filtro por setor (B1).
      // upper_corte_a_fio: filtro da ficha 'Costura Cabedal' (2026-06-12).
      const { data, error } = await supabase
        .from('technical_sheets')
        .select('id, insole_has_lining, insole_ready_made, has_straps, sole_material, sole_color, sole_group_id, primary_sole_id, production_sectors, aviamento_steps, upper_material, upper_material_group_id, upper_material_product_id, upper_consumption, upper_consumption_per_size, components_accessories, lining_material, insole_material, upper_corte_a_fio, upper_sewing_pieces_per_pair, insole_perforated, knife_size_ranges, aviamento_size_ranges, shoe_category, variant_drives_upper, variant_drives_lining')
        .in('id', referenceIds);
      if (error) throw error;
      return data || [];
    },
  });

  // Ficha técnica indexada por id — base do resolveSoleForOrder (A1), do
  // filtro de roteiro por production_sectors (B1) e dos materiais (E1).
  const sheetById = useMemo(() => {
    const m = new Map<string, any>();
    for (const s of sheetLiningFlags as any[]) m.set((s as any).id, s);
    return m;
  }, [sheetLiningFlags]);

  // Variantes de material dos itens do PV — forração/cabedal efetivos do
  // Relatório Gerencial (checklist). Sem isto o print lia só o texto da ficha
  // e mostrava NAPA SOFT pra quem pinou SUDANI/MADRID no item.
  const materialVariantIds = useMemo(() => {
    const ids = new Set<string>();
    for (const o of orders as any[]) {
      const vid = o?.material_variant_id;
      if (vid) ids.add(String(vid));
    }
    return Array.from(ids).sort();
  }, [orders]);

  const { data: reportMaterialVariants = [] } = useQuery({
    queryKey: ['print_report_material_variants', materialVariantIds],
    enabled: materialVariantIds.length > 0,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from('reference_material_variants')
        .select('id, material_name, upper_material_product_id, upper_material_group_id, lining_material_product_id, lining_material_group_id, insole_material_product_id, insole_material_group_id, main_material_group_id')
        .in('id', materialVariantIds);
      if (error) throw error;
      return data || [];
    },
  });

  const reportVariantById = useMemo(() => {
    const m = new Map<string, any>();
    for (const v of reportMaterialVariants as any[]) m.set(String(v.id), v);
    return m;
  }, [reportMaterialVariants]);

  const reportMaterialGroupIds = useMemo(() => {
    const ids = new Set<string>();
    for (const v of reportMaterialVariants as any[]) {
      for (const k of [
        'upper_material_group_id', 'lining_material_group_id',
        'insole_material_group_id', 'main_material_group_id',
      ]) {
        if (v[k]) ids.add(String(v[k]));
      }
    }
    // Grupos da ficha (cabedal/forração) — material comercial do item sem variante.
    for (const s of sheetLiningFlags as any[]) {
      if (s?.upper_material_group_id) ids.add(String(s.upper_material_group_id));
    }
    return Array.from(ids).sort();
  }, [reportMaterialVariants, sheetLiningFlags]);

  const { data: reportMaterialGroups = [] } = useQuery({
    queryKey: ['print_report_material_groups', reportMaterialGroupIds],
    enabled: reportMaterialGroupIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('product_groups')
        .select('id, name')
        .in('id', reportMaterialGroupIds);
      if (error) throw error;
      return data || [];
    },
  });

  const reportGroupsById = useMemo(() => {
    const m = new Map<string, string>();
    for (const g of reportMaterialGroups as any[]) {
      if (g?.id) m.set(String(g.id), String(g.name || '').trim());
    }
    return m;
  }, [reportMaterialGroups]);

  /** Forração efetiva do item (variante do PV vence texto da ficha). */
  const resolveOrderLiningMaterial = (order: any, sheetId: string | null | undefined): string => {
    const sheet = sheetId ? sheetById.get(sheetId) : null;
    const variant = order?.material_variant_id
      ? reportVariantById.get(String(order.material_variant_id))
      : null;
    const resolved = resolveReportMaterials({
      sheet: {
        lining_material: sheet?.lining_material ?? null,
        variant_drives_lining: sheet?.variant_drives_lining === true,
      },
      variant: variant || null,
      groupsById: reportGroupsById,
    });
    return (resolved.lining || '').trim();
  };

  // Universo de grupos de solado relevantes pro print: sole_group_id da ficha
  // (P0), sole_group_id dos mappings sem produto explícito (P2) e group_id dos
  // produtos já vinculados.
  const allSoleGroupIds = useMemo(() => {
    const ids = new Set<string>();
    for (const m of soleMappings as any[]) {
      if ((m as any).sole_group_id) ids.add((m as any).sole_group_id);
      const gid = (m as any)?.products?.group_id;
      if (gid) ids.add(gid);
    }
    for (const s of sheetLiningFlags as any[]) {
      if ((s as any).sole_group_id) ids.add((s as any).sole_group_id);
    }
    return Array.from(ids).sort();
  }, [soleMappings, sheetLiningFlags]);

  const primarySoleIds = useMemo(() => {
    const ids = new Set<string>();
    for (const s of sheetLiningFlags as any[]) {
      if ((s as any).primary_sole_id) ids.add((s as any).primary_sole_id);
    }
    return Array.from(ids).sort();
  }, [sheetLiningFlags]);

  // Regras cabedal → cor do solado (PRIORIDADE 0 do resolve_sole_color do
  // banco). Campo histórico chama palmilha_color, mas é a COR-ALVO do solado.
  const { data: soleColorConjugations = [] } = useQuery({
    queryKey: ['sole_color_conjugations_for_print', allSoleGroupIds],
    enabled: allSoleGroupIds.length > 0,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from('sole_color_conjugations')
        .select('sole_group_id, cabedal_color, palmilha_color, resolution_mode, is_default, active')
        .in('sole_group_id', allSoleGroupIds)
        .eq('active', true);
      if (error) throw error;
      return data || [];
    },
  });

  // Baldes de numeração conjugada (ex.: 23/24 = 1 par físico) por grupo de
  // solado — re-bucketiza as colunas de grade da Solagem/Colagem (C1).
  // P1.5: só Solagem/Colagem consomem — não busca pra outros setores.
  const { data: soleSizeConjugations = [] } = useQuery({
    queryKey: ['sole_size_conjugations_for_print', allSoleGroupIds],
    enabled: needsSoleSizeConj && allSoleGroupIds.length > 0,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from('sole_size_conjugations')
        .select('sole_group_id, size_key, sizes, display_order')
        .in('sole_group_id', allSoleGroupIds)
        .order('display_order');
      if (error) throw error;
      return data || [];
    },
  });

  const sizeConjByGroup = useMemo(() => {
    const m = new Map<string, Array<{ size_key: string; sizes: number[] }>>();
    for (const c of soleSizeConjugations as any[]) {
      const arr = m.get(c.sole_group_id) ?? [];
      arr.push({ size_key: c.size_key, sizes: (Array.isArray(c.sizes) ? c.sizes : []).map(Number) });
      m.set(c.sole_group_id, arr);
    }
    return m;
  }, [soleSizeConjugations]);

  // Produtos dos grupos de solado (+ primary_sole_id avulsos) — candidatos das
  // prioridades P0/P2/P3 do resolveSoleForOrder (A1) e fonte do
  // sole_classification='palmilha_pronta' (B2).
  const { data: soleGroupProducts = [] } = useQuery({
    queryKey: ['sole_group_products_for_print', allSoleGroupIds, primarySoleIds],
    enabled: allSoleGroupIds.length > 0 || primarySoleIds.length > 0,
    queryFn: async () => {
      const cols = 'id, name, color, group_id, quantity, active, sole_classification, is_fachetado';
      const out: any[] = [];
      if (allSoleGroupIds.length > 0) {
        const { data, error } = await (supabase as any)
          .from('products')
          .select(cols)
          .in('group_id', allSoleGroupIds)
          .eq('active', true);
        if (error) throw error;
        out.push(...(data || []));
      }
      if (primarySoleIds.length > 0) {
        const { data, error } = await (supabase as any)
          .from('products')
          .select(cols)
          .in('id', primarySoleIds);
        if (error) throw error;
        for (const p of data || []) {
          if (!out.some(x => x.id === p.id)) out.push(p);
        }
      }
      return out;
    },
  });

  const { data: soleGroupPackaging = [] } = useQuery({
    queryKey: ['sole_group_packaging_v3', allSoleGroupIds],
    enabled: allSoleGroupIds.length > 0,
    queryFn: async () => {
      // silk_url do grupo do solado entra na cascata de fallback de marca
      // pra ficha de Silk (último nível antes do logo Squad).
      const { data, error } = await (supabase as any)
        .from('product_groups')
        .select('id, pairs_per_box_individual, pairs_per_box_master, pairs_per_box_colmeia, pairs_per_box_fitilho, silk_url')
        .in('id', allSoleGroupIds);
      if (error) throw error;
      return data || [];
    },
  });

  // Área da placa (dm²) por NOME de grupo — base da conversão dm²→placas
  // (1000×1500mm = 150 dm²/placa). Usada só pra EXIBIR a base na ficha de
  // Corte de Placa; o número de placas em si já vem convertido do motor.
  // P1.5: gate no setor — sem Corte Palmilha a query não roda.
  const { data: plateAreaByGroupName } = useQuery({
    queryKey: ['plate_area_by_group_name_v1'],
    enabled: needsPlateArea,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from('product_groups')
        .select('name, dimensions_length, dimensions_width, dimensions_unit')
        .not('dimensions_length', 'is', null)
        .not('dimensions_width', 'is', null);
      if (error) throw error;
      const m = new Map<string, number>();
      for (const g of (data || []) as any[]) {
        const area = plateAreaDm2({
          width: g?.dimensions_width,
          length: g?.dimensions_length,
          dimensionsUnit: g?.dimensions_unit || 'mm',
        });
        if (area > 0 && g?.name) m.set(String(g.name).toLowerCase(), area);
      }
      return m;
    },
  });

  // Map reference_id → facas de Corte Cabedal (P/M/G/...). Cada ref pode
  // definir buckets que agregam numerações (+ `code` opcional = código
  // físico da faca, 2026-06-12). Usado APENAS no setor Corte Cabedal —
  // fichas sem cadastro caem no comportamento individual.
  const knifeRangesByRef = useMemo(() => {
    const m = new Map<string, Array<{ label: string; sizes: string[]; code?: string }>>();
    for (const s of sheetLiningFlags as any[]) {
      const r = s.knife_size_ranges;
      if (Array.isArray(r) && r.length > 0) {
        m.set(s.id, r as Array<{ label: string; sizes: string[]; code?: string }>);
      }
    }
    return m;
  }, [sheetLiningFlags]);

  // Padrão GLOBAL de facas (faixas P/M/G). Fichas com knife_size_ranges NULL
  // HERDAM esse padrão; knife_size_ranges=[] é opt-out explícito (numeração
  // individual). (User 2026-06-16 — reutilizar entre referências.)
  const { data: knifeDefaultBoundaries = null } = useKnifeFacasDefault();
  const knifeOptOutByRef = useMemo(() => {
    const s = new Set<string>();
    for (const sh of sheetLiningFlags as any[]) {
      if (Array.isArray(sh.knife_size_ranges) && sh.knife_size_ranges.length === 0) s.add(sh.id);
    }
    return s;
  }, [sheetLiningFlags]);

  // Faixas P/M/G do AVIAMENTO (segmento próprio, independente das facas). Mesma
  // semântica: override por ref (aviamento_size_ranges com itens) → opt-out ([])
  // → padrão global (NULL herda as faixas). Usado APENAS no setor Aviamento.
  const aviamentoRangesByRef = useMemo(() => {
    const m = new Map<string, Array<{ label: string; sizes: string[] }>>();
    for (const s of sheetLiningFlags as any[]) {
      const r = s.aviamento_size_ranges;
      if (Array.isArray(r) && r.length > 0) {
        m.set(s.id, r as Array<{ label: string; sizes: string[] }>);
      }
    }
    return m;
  }, [sheetLiningFlags]);
  const { data: aviamentoDefaultBoundaries = null } = useAviamentoPmgDefault();
  const aviamentoOptOutByRef = useMemo(() => {
    const s = new Set<string>();
    for (const sh of sheetLiningFlags as any[]) {
      if (Array.isArray(sh.aviamento_size_ranges) && sh.aviamento_size_ranges.length === 0) s.add(sh.id);
    }
    return s;
  }, [sheetLiningFlags]);

  // Map reference_id → aviamento_steps[]. Cada ficha define quais etapas
  // de Aviamento aplicam (Frente, Traseira, Costura de tiras). Worksheet
  // de Aviamento usa pra renderizar checklist por etapa × numeração.
  const aviamentoStepsByRef = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const s of sheetLiningFlags as any[]) {
      if (Array.isArray(s.aviamento_steps) && s.aviamento_steps.length > 0) {
        m.set(s.id, s.aviamento_steps as string[]);
      }
    }
    return m;
  }, [sheetLiningFlags]);

  // Fallback de nome de solado quando technical_sheet_sole_colors está vazio:
  // usa technical_sheets.sole_material (texto livre cadastrado na ficha).
  // Sem isso, fichas que nunca passaram pelo SoleColorConjugationsEditor
  // mostravam "Sem Solado" no setor mesmo tendo solado definido na ficha.
  const soleMaterialByRef = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of sheetLiningFlags as any[]) {
      const raw = (s.sole_material || '').toString().trim();
      if (raw) m.set(s.id, raw);
    }
    return m;
  }, [sheetLiningFlags]);

  // Faixa etária por NUMERAÇÃO (< 33 = infantil), regra única do orderSizeBands
  // (mesma do filtro de faixa e do OrderMatrixForm). ANTES marcava infantil só
  // por shoe_category textual, que quase nunca vinha "Infantil" (vinha o ESTILO:
  // Rasteirinha, Sandália…) → fichas infantis não eram designadas. Agora deriva
  // do grid de cada OP. (fix 2026-06-09: designar INFANTIL e ADULTO.)
  type WorksheetSizeBand = 'infantil' | 'adulto' | 'misto';
  const bandFromFlags = (inf: boolean, ad: boolean): WorksheetSizeBand | undefined =>
    inf && ad ? 'misto' : inf ? 'infantil' : ad ? 'adulto' : undefined;
  // Faixa agregada de uma lista de OPs (por número).
  const bandForOps = (opNumbers?: (string | null | undefined)[] | null): WorksheetSizeBand | undefined => {
    let inf = false, ad = false;
    for (const op of (opNumbers || [])) {
      const o = op ? ordersByOpNumber.get(String(op)) : null;
      if (!o) continue;
      const b = orderSizeBands(o);
      inf = inf || b.inf; ad = ad || b.ad;
    }
    return bandFromFlags(inf, ad);
  };
  // Faixa de um grid de grade (ficha de OP única).
  const bandForGrid = (grid?: Record<string, number> | null): WorksheetSizeBand | undefined => {
    const { inf, ad } = orderSizeBands({ grid: grid || {} });
    return bandFromFlags(inf, ad);
  };

  // Materiais principais (cabedal/forro/palmilha) por referência — usados
  // pelo Relatório Gerencial pra mostrar detalhamento técnico de cada OP.
  const sheetMaterialsByRef = useMemo(() => {
    const m = new Map<string, { upper: string | null; lining: string | null; insole: string | null }>();
    for (const s of sheetLiningFlags as any[]) {
      m.set(s.id, {
        upper: (s.upper_material || null) as string | null,
        lining: (s.lining_material || null) as string | null,
        insole: (s.insole_material || null) as string | null,
      });
    }
    return m;
  }, [sheetLiningFlags]);

  // ── Lookup maps ──────────────────────────────────────────────────────────────
  // (soleColorLookup/soleNameLookup/soleFachetadoLookup removidos em 2026-06-10 —
  //  resolviam solado SÓ por technical_sheet_sole_colors + texto. Substituídos
  //  pelo resolveSoleForOrder (A1), que espelha o resolve_sole_color do banco.)

  const palmilhaLookup = useMemo(() => {
    const m = new Map<string, string>();
    for (const mapping of palmilhaMappings) {
      const key = `${mapping.sheet_id}::${(mapping.cabedal_color || '').toLowerCase()}`;
      m.set(key, mapping.palmilha_color);
    }
    return m;
  }, [palmilhaMappings]);

  const liningFlagLookup = useMemo(() => {
    const m = new Map<string, boolean>();
    for (const s of sheetLiningFlags) {
      m.set((s as any).id, (s as any).insole_has_lining !== false);
    }
    return m;
  }, [sheetLiningFlags]);

  // Solado fachetado: agora derivado do SOLADO RESOLVIDO (resolveSoleForOrder
  // — A1) via products.is_fachetado, no ponto de uso em silkMontageGroups.
  // O lookup textual por mapping foi removido junto com soleColorLookup.

  const readyMadeLookup = useMemo(() => {
    const m = new Map<string, boolean>();
    for (const s of sheetLiningFlags) {
      m.set((s as any).id, (s as any).insole_ready_made === true);
    }
    return m;
  }, [sheetLiningFlags]);

  const hasStrapsLookup = useMemo(() => {
    const m = new Map<string, boolean>();
    for (const s of sheetLiningFlags) {
      m.set((s as any).id, (s as any).has_straps === true);
    }
    return m;
  }, [sheetLiningFlags]);

  // (mesaCapacityLookup removido em 2026-06-12 junto com a faixa de KPIs da
  //  ficha de operador — capacidade/dia é métrica gerencial.)

  // ATENÇÃO: variantsByRef e tsImageByRef ficam ANTES de palmilhaGroups e
  // silkMontageGroups porque ambos memos os referenciam dentro do callback.
  // Antes estavam declarados DEPOIS (linhas 760+) — em runtime, JS bate em
  // TDZ (Temporal Dead Zone) no primeiro render: "Cannot access 'me' before
  // initialization" no bundle minificado. 18/05/2026.

  // Lookup: variantes de cor por ref (pra foto + fallback "Preto")
  const variantsByRef = useMemo(() => {
    const m = new Map<string, Array<{ color?: string; image_url?: string | null }>>();
    for (const v of refColorVariants as any[]) {
      const list = m.get(v.reference_id) ?? [];
      list.push({ color: v.color, image_url: v.image_url });
      m.set(v.reference_id, list);
    }
    return m;
  }, [refColorVariants]);

  // Lookup: imagem mestre da ficha técnica. Prioriza `images[0]` (campo atual)
  // sobre `image_url` (legacy, normalmente vazio).
  const tsImageByRef = useMemo(() => {
    const m = new Map<string, string | null>();
    for (const r of refTechnicalSheets as any[]) {
      const images = Array.isArray(r.images) ? r.images : [];
      const firstImage = images.length > 0 ? images[0] : null;
      m.set(r.id, firstImage || r.image_url || null);
    }
    return m;
  }, [refTechnicalSheets]);

  // (getSheetSectorCapacity removido em 2026-06-12 — alimentava só a faixa de
  //  KPIs "Produção/Dia · Tempo Estimado" da ficha de operador, que saiu.)

  const getBaseName = (name: string) =>
    name.replace(/\s*-\s*(Preto|Caramelo|Branco|Nude|Vermelho|Azul|Rosa|Verde|Cinza|Ouro|Prata)$/i, '').trim();

  // ── Resolução CANÔNICA de solado (A1) ──────────────────────────────────────
  // Espelha a função SQL resolve_sole_color(sheet_id, cor) nas 4 prioridades:
  //   P0 sole_color_conjugations por technical_sheets.sole_group_id
  //      (match exato lower(cabedal_color) → senão regra default `*`)
  //   P1 mapping explícito technical_sheet_sole_colors c/ sole_product_id (lower)
  //   P2 mapping legado sem sole_product_id → produto do grupo c/ MAIOR estoque
  //   P3 technical_sheets.primary_sole_id
  // Antes, 8 pontos deste arquivo resolviam SÓ por technical_sheet_sole_colors
  // + texto — 6 OPs imprimiam "Sem Solado" e 1 saía com a cor errada.
  // DEFINIDO APÓS getBaseName de propósito: o useMemo avalia no render, então
  // referenciar getBaseName antes da declaração dá TDZ ("Cannot access before
  // initialization") — crash que o tsc NÃO pega (closure).
  type ResolvedSole = {
    productId: string | null;
    productName: string | null;
    /** getBaseName(productName) — nome sem sufixo de cor. */
    baseName: string | null;
    soleColor: string | null;
    groupId: string | null;
    soleClassification: string | null;
    isFachetado: boolean;
  };
  const resolveSoleForOrder = useMemo(() => {
    // Índices construídos uma vez por snapshot de dados.
    const productsById = new Map<string, any>();
    const productsByGroup = new Map<string, any[]>();
    for (const p of soleGroupProducts as any[]) {
      productsById.set(p.id, p);
      if (p.group_id && p.active !== false) {
        const arr = productsByGroup.get(p.group_id) ?? [];
        arr.push(p);
        productsByGroup.set(p.group_id, arr);
      }
    }
    // ORDER BY quantity DESC NULLS LAST, id — igual ao SQL.
    for (const arr of productsByGroup.values()) {
      arr.sort((a, b) => (Number(b.quantity) || 0) - (Number(a.quantity) || 0) || String(a.id).localeCompare(String(b.id)));
    }
    const conjByGroup = new Map<string, any[]>();
    for (const c of soleColorConjugations as any[]) {
      const arr = conjByGroup.get(c.sole_group_id) ?? [];
      arr.push(c);
      conjByGroup.set(c.sole_group_id, arr);
    }
    const mappingsBySheet = new Map<string, any[]>();
    for (const m of soleMappings as any[]) {
      const arr = mappingsBySheet.get(m.sheet_id) ?? [];
      arr.push(m);
      mappingsBySheet.set(m.sheet_id, arr);
    }
    const norm = (s: unknown) => String(s ?? '').trim().toLowerCase();
    const fromProduct = (p: any): ResolvedSole => ({
      productId: p?.id ?? null,
      productName: p?.name ?? null,
      baseName: p?.name ? getBaseName(p.name) : null,
      soleColor: p?.color ?? null,
      groupId: p?.group_id ?? null,
      soleClassification: p?.sole_classification ?? null,
      isFachetado: p?.is_fachetado === true,
    });

    const cache = new Map<string, ResolvedSole | null>();
    return (referenceId: string | null | undefined, cabedalColor: string | null | undefined): ResolvedSole | null => {
      if (!referenceId) return null;
      const colorLower = norm(cabedalColor);
      const cacheKey = `${referenceId}::${colorLower}`;
      if (cache.has(cacheKey)) return cache.get(cacheKey)!;

      const resolve = (): ResolvedSole | null => {
        const sheet = sheetById.get(referenceId);

        // P0 — regra ativa em sole_color_conjugations pro grupo da ficha.
        const sheetGroupId = sheet?.sole_group_id || null;
        if (sheetGroupId && colorLower !== '') {
          const decision = getSoleTargetColor(cabedalColor, conjByGroup.get(sheetGroupId) || []);
          if (decision.locked) {
            if (!decision.targetColor) return null;
            const candidateId = findSoleProductForColor(
              sheetGroupId,
              decision.targetColor,
              soleGroupProducts as SoleColorProduct[],
            );
            const candidate = candidateId ? productsById.get(candidateId) : null;
            return candidate ? fromProduct(candidate) : null;
          }
        }

        const sheetMappings = (mappingsBySheet.get(referenceId) || [])
          .filter(m => norm(m.product_color) === colorLower);

        // P1 — mapping explícito com sole_product_id (produto ativo).
        const explicit = sheetMappings.find(m => m.sole_product_id && m.products && m.products.active !== false);
        if (explicit) return fromProduct(explicit.products);

        // P2 — mapping legado sem sole_product_id → produto do grupo com
        // maior estoque.
        const legacy = sheetMappings.find(m => !m.sole_product_id && m.sole_group_id);
        if (legacy) {
          const candidate = (productsByGroup.get(legacy.sole_group_id) || [])[0];
          if (candidate) return fromProduct(candidate);
        }

        // P3 — primary_sole_id da ficha técnica.
        const primaryId = sheet?.primary_sole_id || null;
        if (primaryId) {
          const p = productsById.get(primaryId);
          if (p && p.active !== false) return fromProduct(p);
        }

        return null;
      };

      const result = resolve();
      cache.set(cacheKey, result);
      return result;
    };

  }, [soleMappings, sheetById, soleGroupProducts, soleColorConjugations]);

  // Nome-base do solado resolvido (ex.: "Solado Tratorado"); '' sem resolução.
  // Substitui o antigo soleNameLookup (que só via technical_sheet_sole_colors).
  // Fallback sole_material: as FICHAS usam esse fallback pra nomear a banda —
  // o filtro de Solado precisa do MESMO nome, senão a opção não aparece no
  // chip e qualquer filtro ativo derrubava essas OPs de todas as fichas
  // silenciosamente (a guarda de reconciliação roda DEPOIS do filtro).
  const soleNameFor = (referenceId: string | null | undefined, cabedalColor: string | null | undefined): string => {
    const resolved = resolveSoleForOrder(referenceId, cabedalColor)?.baseName;
    if (resolved) return resolved;
    const fallback = referenceId ? soleMaterialByRef.get(referenceId) : null;
    return fallback ? getBaseName(fallback) : '';
  };

  // B2 — "palmilha pronta" EFETIVA: flag da ficha OR produto do solado
  // resolvido com sole_classification='palmilha_pronta' (zera corte de
  // palmilha/forração independente da flag da ficha — mesma regra do banco).
  const isEffectiveReadyMade = (sheetId: string | null | undefined, cabedalColor: string | null | undefined): boolean => {
    if (!sheetId) return false;
    if (readyMadeLookup.get(sheetId) === true) return true;
    const cls = resolveSoleForOrder(sheetId, cabedalColor)?.soleClassification;
    return cls === 'palmilha_pronta' || cls === 'palmilha_pronta_unicolor_padronizado';
  };

  // B1 — roteiro da ficha (technical_sheets.production_sectors): a OP só entra
  // na ficha de um setor que está no roteiro dela. production_sectors null/[]
  // (fichas antigas) = sem restrição (sheetHasSector trata como "tem todos").
  const orderInRoteiro = (referenceId: string | null | undefined, sector: string): boolean => {
    if (!referenceId) return true;
    return sheetHasSector(sheetById.get(referenceId), sector);
  };
  // Grupo agregado (lista de OPs): mantém o grupo se AO MENOS uma OP tem o
  // setor no roteiro — não some com quantidades em grupos mistos.
  const opsInRoteiro = (opNumbers: (string | null | undefined)[] | undefined, sector: string): boolean => {
    if (!opNumbers || opNumbers.length === 0) return true;
    return opNumbers.some(op => {
      const o = op ? ordersByOpNumber.get(String(op)) : null;
      return !o || orderInRoteiro(o.reference_id, sector);
    });
  };

  // ── Filtros de impressão: opções de solado + orders filtradas ──────────────
  // soleOptions vem de TODAS as orders (lista todos os solados, mesmo os filtrados
  // fora). printOrders aplica faixa (infantil/adulto, por numeração) + solado(s).
  // expandedOrders e as fichas abaixo passam a usar printOrders; as QUERIES acima
  // (referenceIds/soleMappings…) seguem em `orders` completo p/ carregar tudo.
  const soleOptions = useMemo(() => {
    const set = new Set<string>();
    for (const o of orders as any[]) {
      const sole = soleNameFor(o.reference_id, o.color);
      if (sole) set.add(sole);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orders, resolveSoleForOrder]);

  const printOrders = useMemo(() => {
    return (orders as any[]).filter(o => {
      if (sizeFilter !== 'all') {
        const { inf, ad } = orderSizeBands(o);
        // OP sem grade classificável NÃO pode sumir dos dois filtros
        // silenciosamente — sem faixa identificável, entra em ambos.
        const unclassified = !inf && !ad;
        if (!unclassified) {
          if (sizeFilter === 'infantil' && !inf) return false;
          if (sizeFilter === 'adulto' && !ad) return false;
        }
      }
      if (soleFilter.size > 0) {
        const sole = soleNameFor(o.reference_id, o.color);
        if (!soleFilter.has(sole)) return false;
      }
      return true;
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orders, sizeFilter, soleFilter, resolveSoleForOrder]);

  const ambiguousConsumptionMaterials = useMemo(() => {
    if (!consumptionByKey) return [];
    const labels = new Set<string>();
    for (const order of printOrders) {
      const quantity = Number(order.total_pairs ?? order.quantity ?? 0);
      if (!order.reference_id || quantity <= 0) continue;
      const key = bulkConsumptionKey(
        order.reference_id,
        order.color,
        quantity,
        (order.grid ?? null) as Record<string, number> | null,
        Array.isArray(order.strap_colors) ? order.strap_colors : null,
        (order.material_variant_id ?? null) as string | null,
        order.id,
      );
      for (const row of consumptionByKey.get(key) ?? []) {
        if (row.consumption_sector_source !== 'ambiguous') continue;
        const color = String(row.color || '').trim();
        labels.add(`${row.product_name}${color && color !== '—' ? ` · ${color}` : ''}`);
      }
    }
    return Array.from(labels).sort((left, right) => left.localeCompare(right, 'pt-BR'));
  }, [consumptionByKey, printOrders]);

  const expandedOrders = useMemo(
    () => expandOrdersByLots(printOrders as any[], lotsMap),
    [printOrders, lotsMap],
  ) as (typeof orders[number] & LotMetadata)[];

  // ── Razão social por PV ──────────────────────────────────────────────────
  // Todas as fichas de operador mostram o cliente além do número do PV
  // (pedido user 09/06/2026). Mapa número-do-PV → razão social, resolvido via
  // sale_orders.client_id → clients.razao_social (fallback client_name).
  const clientNameByPv = useMemo(() => {
    const clientById = new Map<string, any>();
    for (const c of clientsInfo as any[]) clientById.set((c as any).id, c);
    const m = new Map<string, string>();
    for (const so of saleOrders as any[]) {
      if (!so.order_number) continue;
      const client = so.client_id ? clientById.get(so.client_id) : null;
      const name = client?.razao_social || so.client_name || null;
      if (name) m.set(so.order_number, name);
    }
    return m;
  }, [clientsInfo, saleOrders]);

  // Razão social(es) distintas pros PVs de uma ficha (lista todos os clientes
  // quando a ficha agrega vários pedidos — confirmado com o user 09/06/2026).
  const clientNamesForPvs = (pvs: (string | null | undefined)[] = []): string[] => {
    const set = new Set<string>();
    for (const pv of pvs) {
      const n = pv ? clientNameByPv.get(pv) : undefined;
      if (n) set.add(n);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  };

  // Lookup OP → PV / pedido cliente / razão — alimenta a faixa do topo A4.
  const orderIdentityByOp = useMemo(() => {
    type SaleOrderLite = {
      id: string;
      order_number?: string | null;
      client_order_number?: string | null;
      client_name?: string | null;
    };
    const soById = new Map<string, SaleOrderLite>();
    for (const so of saleOrders as SaleOrderLite[]) {
      if (so?.id) soById.set(so.id, so);
    }
    const m = new Map<string, {
      opNumber?: string | null;
      pvNumber?: string | null;
      clientOrderNumber?: string | null;
      clientName?: string | null;
    }>();
    for (const order of printOrders) {
      const op = order.op_number ? String(order.op_number) : null;
      if (!op) continue;
      const so = order.sale_order_id ? soById.get(order.sale_order_id) : undefined;
      const pv = order.sale_order_number || so?.order_number || null;
      m.set(op, {
        opNumber: op,
        pvNumber: pv,
        clientOrderNumber: so?.client_order_number ?? null,
        clientName: (pv && clientNameByPv.get(pv)) || so?.client_name || null,
      });
    }
    return m;
  }, [printOrders, saleOrders, clientNameByPv]);

  const resolveInsoleColor = (sheetId: string, cabedelColorLower: string, cabedelColorName: string, isReadyMade: boolean) => {
    if (isReadyMade) {
      return cabedelColorName?.toLowerCase().includes('preto') ? 'Preto' : 'Caramelo';
    }
    const palmilhaKey = `${sheetId}::${cabedelColorLower}`;
    return palmilhaLookup.get(palmilhaKey) || palmilhaLookup.get(`${sheetId}::__default__`) || cabedelColorName;
  };

  // ── Silk lookup ───────────────────────────────────────────────────────────────
  // Cascata completa pra GARANTIR que a ficha de Silk sempre tenha imagem da marca:
  //   1. sole_silk_registrations (cliente → grupo econômico → default)
  //   2. clients.silk_url (cliente direto)
  //   3. clients.logo_url (back-compat)
  //   4. economic_groups.silk_url (grupo econômico)
  //   5. economic_groups.logo_url (back-compat)
  //   6. product_groups.silk_url (silk default do solado)
  //   7. logo Squad Shoes (último fallback)
  const getOrderSilk = (order: any): { silk_name: string; silk_url: string | null } | undefined => {
    // A1/F1: solado pela resolução CANÔNICA (P0→P3 do resolve_sole_color),
    // com match de cor case-insensitive — antes era find por
    // technical_sheet_sole_colors com `===` case-sensitive na cor.
    const resolvedSole = resolveSoleForOrder(order.reference_id, order.color);
    const soleProductId = resolvedSole?.productId || null;
    const soleGroupId = resolvedSole?.groupId || null;
    // BUG fix 20/05/2026: early return aqui quebrava a cascata quando a ficha
    // não tinha mapping em technical_sheet_sole_colors (caía no fallback
    // textual sole_material). Resultado: silk do cliente NUNCA aparecia
    // nessas fichas — o user reportou logomarca não aparecendo na ficha de
    // operador de Silk. Removido — fallback de cliente/grupo/Squad sempre roda.

    const saleOrder = saleOrders.find((so: any) => so.id === order.sale_order_id);
    const clientId = saleOrder?.client_id;
    const clientRecord = clientId ? (clientsInfo as any[]).find((c: any) => c.id === clientId) : null;
    const economicGroupId = clientRecord?.economic_group_id;
    const baseSoleName = resolvedSole?.baseName || null;

    // Nível 1: sole_silk_registrations — busca específica → grupo → default.
    // F2: espelha o RPC resolve_item_brand — match por sole_product_id tem
    // prioridade; fallback por sole_type (nome) só vale em registros legados
    // SEM sole_product_id, comparado case-insensitive.
    const matchesSole = (s: any): boolean =>
      (!!soleProductId && s.sole_product_id === soleProductId) ||
      (!s.sole_product_id && !!baseSoleName && !!s.sole_type
        && getBaseName(s.sole_type).toLowerCase() === baseSoleName.toLowerCase());
    const findSilkRegistration = (cId?: string | null, gId?: string | null) => {
      const candidates = silkRegistrations.filter((s: any) => {
        const matchesCtx = cId
          ? s.client_id === cId
          : gId
            ? (s.economic_group_id === gId && !s.client_id)
            : (!s.client_id && !s.economic_group_id);
        return matchesCtx && matchesSole(s);
      });
      return candidates.find((s: any) => !!soleProductId && s.sole_product_id === soleProductId) || candidates[0];
    };
    const regClient = clientId ? findSilkRegistration(clientId) : undefined;
    const regGroup = economicGroupId ? findSilkRegistration(null, economicGroupId) : undefined;
    const regDefault = findSilkRegistration(null, null);
    const silk = regClient || regGroup || regDefault;
    // F2: o NOME da marca segue a cascata canônica do resolve_item_brand
    // (cliente → grupo econômico → default do solado → 'Squad Shoes'),
    // independente de onde a URL da imagem vier (cascata visual abaixo).
    const brandName =
      (regClient?.silk_name || '').trim() ||
      (regGroup?.silk_name || '').trim() ||
      (regDefault?.silk_name || '').trim() ||
      'Squad Shoes';
    if (silk?.silk_url) return { silk_name: brandName, silk_url: silk.silk_url };

    // Nível 2-3: cliente direto (silk_url > logo_url) — fallback visual.
    if (clientRecord?.silk_url) return { silk_name: brandName, silk_url: clientRecord.silk_url };
    if (clientRecord?.logo_url) return { silk_name: brandName, silk_url: clientRecord.logo_url };

    // Nível 4-5: grupo econômico
    if (economicGroupId) {
      const groupRecord = (economicGroupsInfo as any[]).find((g: any) => g.id === economicGroupId);
      if (groupRecord?.silk_url) return { silk_name: brandName, silk_url: groupRecord.silk_url };
      if (groupRecord?.logo_url) return { silk_name: brandName, silk_url: groupRecord.logo_url };
    }

    // Nível 6: silk default do grupo do solado (pedido user 20/05/2026:
    // "caso o lojista ou o grupo de calçados não tenha logomarca cadastrada
    // irá utilizar no Solado"). Cascata explícita: cliente → grupo → solado.
    if (soleGroupId) {
      const soleGroup = (soleGroupPackaging as any[]).find((p: any) => p.id === soleGroupId);
      if (soleGroup?.silk_url) return { silk_name: brandName, silk_url: soleGroup.silk_url };
    }

    // Nível 7: logo Squad — fallback absoluto pra ficha não sair em branco.
    return { silk_name: brandName, silk_url: logoSquad };
  };

  const getOrderColors = (order: any) => {
    const sheetId = order.reference_id;
    const cabedelColor = (order.color || '').toLowerCase();
    // A1: cor do solado pela resolução canônica (P0→P3), não mais só pelo
    // mapping textual de technical_sheet_sole_colors.
    const soleColor = resolveSoleForOrder(sheetId, order.color)?.soleColor || null;
    const insoleHasLining = liningFlagLookup.get(sheetId) !== false;
    // B2: pronta na cor EFETIVA (flag da ficha OR solado palmilha_pronta).
    const insoleReadyMade = isEffectiveReadyMade(sheetId, order.color);
    const hasStraps = hasStrapsLookup.get(sheetId) === true;
    let insoleColor: string | null = null;
    if (!insoleHasLining) {
      const palmilhaKey = `${sheetId}::${cabedelColor}`;
      insoleColor = palmilhaLookup.get(palmilhaKey) || palmilhaLookup.get(`${sheetId}::__default__`) || null;
    }
    return { soleColor, insoleColor, insoleReadyMade, hasStraps };
  };

  // ── Palmilha groups (Corte Palmilha — consolidated by sole+insole) ───────────
  const { palmilhaGroups, allSizes: palmilhaAllSizes } = useMemo(() => {
    const groupMap = new Map<string, PalmilhaGroup & { readyMade: boolean }>();
    const sizeSet = new Set<string>();
    for (const order of expandedOrders) {
      const sheetId = order.reference_id;
      if (!sheetId) continue;
      // B1: OP fora do roteiro de Corte Palmilha não entra na ficha do setor
      // (production_sectors da ficha; null/[] = sem restrição).
      if (!orderInRoteiro(sheetId, 'Corte Palmilha')) continue;
      // B2: pronta na cor efetiva (flag OR solado palmilha_pronta).
      const isReadyMade = isEffectiveReadyMade(sheetId, order.color);
      const cabedelColorLower = (order.color || '').toLowerCase();
      const cabedelColorName = order.variant?.color_name || order.color || '';
      const insoleColor = resolveInsoleColor(sheetId, cabedelColorLower, cabedelColorName, isReadyMade);
      // A1: solado pela resolução canônica (P0→P3).
      const rawSoleName = resolveSoleForOrder(sheetId, order.color)?.productName || '';
      // Fallback: se a resolução canônica não achar produto, usa o
      // sole_material textual da ficha técnica. Antes caía em "Sem
      // Solado" mesmo com a ficha tendo solado definido.
      const fallbackSole = soleMaterialByRef.get(sheetId) || '';
      const soleName = rawSoleName
        ? getBaseName(rawSoleName)
        : (fallbackSole ? getBaseName(fallbackSole) : 'Sem Solado');
      // Agrupa por SOLADO + LOTE (PR lot-sizing 2026-05-23). Lote 0 =
      // OP não-splitada (comportamento atual). Lote N = N-ésimo lote de
      // OPs splitadas. Pedido do user 2026-05-23: cortador só precisa de
      // qty por numeração, por solado — cabedal/tiras/cor/pronta-vs-cortar
      // não segmentam. Lots de OPs do MESMO solado agregam (lote 1 de
      // OP-A + lote 1 de OP-B viram a mesma ficha).
      const lotNum = order._lot_number ?? 0;
      const lotTotal = order._total_lots ?? 0;
      const key = `${soleName}::lot${lotNum}`;
      if (!groupMap.has(key)) {
        groupMap.set(key, {
          soleName, insoleColor: '—', totalPairs: 0, grade: {},
          baseGrade: {},
          baseGradeSum: 0, fichas: 0, mixedGrades: false,
          readyMade: isReadyMade,
          refs: [],  // Refs não exibidas mais — pedido 22/05/2026: cortador
                    // foca só em (solado, cor da palmilha, quantidades), sem
                    // ver ref-a-ref. Mantido o campo no tipo pra compat.
          opNumbers: [],
          pvNumbers: [],
          lotInfo: lotTotal > 1 ? { number: lotNum, total: lotTotal } : undefined,
        });
      }
      const group = groupMap.get(key)!;
      // readyMade do grupo = true só se TODAS as OPs forem pronta. Basta
      // uma "cortar" pra rebaixar (cortador precisa da tally e ausência
      // do alerta "Pronta na cor").
      if (!isReadyMade) group.readyMade = false;
      if (order.op_number && !group.opNumbers.includes(order.op_number)) {
        group.opNumbers.push(order.op_number);
      }
      if (order.sale_order_number && !group.pvNumbers.includes(order.sale_order_number)) {
        group.pvNumbers.push(order.sale_order_number);
      }
      // Scaling: grid cru × multiplier = pares reais. O corrugado (12/15/18)
      // + nº de fichas + curva de 1 ficha vêm do resolveFicha (7º passe) —
      // o grid pode ser curva-base OU grade total do pedido.
      const baseGrid = (order.grid || {}) as Record<string, number>;
      const baseSum = Object.values(baseGrid).reduce((s, v) => s + (Number(v) || 0), 0);
      const orderTotal = Number(order.total_pairs ?? 0);
      addAllocatedPairs(ensureAllocatedPairs(group), order.op_number, orderTotal);
      const multiplier = baseSum > 0 ? orderTotal / baseSum : 0;
      const ficha = resolveFicha(orderTotal, baseGrid);
      group.baseGrade = foldFichaIntoGroup(group, ficha, ficha.baseCurve, group.baseGrade);
      // Largest-remainder (Hamilton) por OP: a grade escalada soma EXATO
      // orderTotal. Math.round por tamanho deixava a soma off por ±N (operador
      // via "Total 26" mas a grade somava 24).
      const scaledGrade = scaleGradeWithLargestRemainder(baseGrid, multiplier, orderTotal);
      for (const [size, scaled] of Object.entries(scaledGrade)) {
        if (scaled > 0) { group.grade[size] = (group.grade[size] || 0) + scaled; sizeSet.add(size); }
      }
      group.totalPairs = Object.values(group.grade).reduce((s, v) => s + v, 0);
    }
    // Posteriori check: baseGradeSum × fichas deve igualar totalPairs.
    // Se não, há fichas fracionárias / grades inconsistentes → mixed.
    for (const g of groupMap.values()) {
      if (g.baseGradeSum > 0 && g.fichas > 0 && g.baseGradeSum * g.fichas !== g.totalPairs) {
        g.mixedGrades = true;
      }
    }
    const sortedSizes = Array.from(sizeSet).sort((a, b) => {
      const na = parseFloat(a), nb = parseFloat(b);
      return isNaN(na) || isNaN(nb) ? a.localeCompare(b) : na - nb;
    });
    const groups = Array.from(groupMap.values()).sort((a, b) => {
      const cmp = a.soleName.localeCompare(b.soleName);
      if (cmp !== 0) return cmp;
      // Tie-break: lote 1 vem antes de lote 2 vem antes de não-splitado (0).
      const aLot = a.lotInfo?.number ?? 999;
      const bLot = b.lotInfo?.number ?? 999;
      return aLot - bLot;
    });
    return { palmilhaGroups: groups, allSizes: sortedSizes };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expandedOrders, readyMadeLookup, palmilhaLookup, resolveSoleForOrder, sheetById]);

  // ── Setores agrupados por estratégia (config dinâmica) ────────────────────
  // Lê de sector_grouping_config (Supabase) com fallback aos defaults.
  // Antes era hardcoded — agora admin altera via SQL sem redeploy.
  //
  // 'sole_color': refs distintas com mesmo solado+cor compartilham 1 ficha
  //               (operador foca no material — cortador, costureira).
  //               Renderizado via SilkMontageWorkSheet path (silkMontageGroups).
  // 'ref_color':  refs distintas NUNCA se fundem. Montagem vai pelo
  //               OperatorWorkSheet via groupedWorksheets
  //               (= groupOrdersByRefColor).
  //
  // Overrides da CAMADA DE IMPRESSÃO (2026-06-12, pedidos do dono — a config
  // do fluxo de produção não muda):
  //  - Aviamento: por REFERÊNCIA (aviamentoGroups) — solado é irrelevante.
  //  - Silk: por SOLADO+COR compacto com logomarca (entra no
  //    silkMontageGroups mesmo com strategy 'ref_color' na config).
  const SOLE_COLOR_GROUPED_SECTORS = useMemo(
    () => {
      // 2026-06-12: o setor de FICHA 'Costura' (config/DB) virou dois setores
      // de impressão — 'Acabamento Palmilha' + 'Costura Cabedal'. A config
      // (sector_grouping_config) continua com a linha única 'Costura' (é o
      // setor do FLUXO de produção); expande aqui só pra camada de fichas.
      const fromConfig = groupingConfig.getSectorsByStrategy('sole_color');
      return fromConfig.flatMap(s =>
        s === 'Costura' ? (['Acabamento Palmilha', 'Costura Cabedal'] as const) : [s],
      ) as GroupedSector[];
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [groupingConfig.data],
  );

  // ── Silk / Corte Forração / Costura / Aviamento — builder compartilhado ───
  // (variantsByRef + tsImageByRef movidos pra antes de palmilhaGroups —
  //  ver comentário lá em cima sobre TDZ)
  // 2026-06-12: extraído do antigo memo silkMontageGroups pra servir DOIS
  // agrupamentos: por SOLADO (Corte Forração / Corte Cabedal / Costura* /
  // Silk) e por REFERÊNCIA (Aviamento — o setor monta o cabedal; o solado é
  // irrelevante pra eles, então 1 ficha por modelo com seções por cor).
  const buildColorGroupedSheets = (
    groupBy: 'sole' | 'reference',
    partitionUpperEligibility = false,
  ): SoleSilkGroup[] => {
    // Map: groupKey → { displayName, colorMap }.
    //  - groupBy='sole': groupKey é a IDENTIDADE do solado (sole_product_id
    //    quando há mapping real; sheetId quando cai no fallback de
    //    sole_material textual). displayName = getBaseName do produto/textual.
    //  - groupBy='reference': groupKey é a IDENTIDADE da referência (mesma
    //    regra de fallback do groupOrdersByRefColor — refs distintas NUNCA
    //    se fundem). displayName = nome do modelo.
    const soleMap = new Map<string, { displayName: string; colorMap: Map<string, SilkColorGroup> }>();

    // Assinatura ordenada das tiras de uma OP. Usada como sufixo na chave de
    // agrupamento: OPs com mesmo (solado, cor cabedal) mas tiras de cores
    // DIFERENTES devem virar fichas separadas em Aviamento/Costura/Montagem
    // — antes a chave ignorava tiras e cospia 1 ficha só com as tiras da 1ª
    // OP, virando fantasma as tiras das demais (bug reportado 2026-05-18).
    // Modelos sem tiras: retorna '' (não muda nada — comportamento atual).
    const computeStrapSignature = (order: PrintableOrderStrapSnapshot): string =>
      operatorStrapGroupingSignature(printableOperatorStraps(order), order.color);

    for (const order of expandedOrders) {
      const sheetId = order.reference_id;
      const upperEligibility = getUpperWorkEligibility(sheetById.get(sheetId));
      const needsUpperCut = upperEligibility.requiresUpperCut;
      const requiresUpperSewing = upperEligibility.requiresUpperSewing;
      const cabedelColorLower = (order.color || '').toLowerCase();
      const colorName = order.variant?.color_name || order.color || '';
      const colorHex = order.variant?.color_hex;
      const strapSig = computeStrapSignature(order);
      // Lot sizing (PR 2026-05-23): lot vira parte da chave de cor. Lotes
      // diferentes de mesma cor viram fichas separadas. Lote 0 = OPs não
      // splitadas (comportamento atual).
      const lotNum = order._lot_number ?? 0;
      const lotTotal = order._total_lots ?? 0;
      const lotSuffix = lotTotal > 1 ? `::lot${lotNum}` : '';
      // Chave do colorMap = cor cabedal + assinatura de tiras + lote.
      const baseColorKey = strapSig
        ? `${colorName}::${strapSig}${lotSuffix}`
        : `${colorName}${lotSuffix}`;
      const colorKey = partitionUpperEligibility
        ? `${baseColorKey}::${upperEligibility.partitionKey}`
        : baseColorKey;

      // A1: solado pela resolução canônica (P0→P3 do resolve_sole_color).
      const resolvedSole = resolveSoleForOrder(sheetId, order.color);
      const rawSoleName = resolvedSole?.productName || '';
      // Fallback: se a resolução canônica não achar produto, usa o
      // sole_material textual da ficha técnica. Antes caía em "Sem
      // Solado" mesmo com a ficha tendo solado definido.
      const fallbackSole = soleMaterialByRef.get(sheetId) || '';
      const soleName = rawSoleName
        ? getBaseName(rawSoleName)
        : (fallbackSole ? getBaseName(fallbackSole) : 'Sem Solado');
      // Chave de agrupamento por SOLADO — pelo GRUPO do produto (= MODELO
      // do solado, mesma identidade do título impresso). FIX 2026-06-12
      // (dono: "Corte de forração tá duplicado / vários setores repetindo"):
      // a chave anterior era o sole_product_id, que é um SKU POR COR — um PV
      // com N cores de cabedal resolvia N produtos do MESMO solado e o maço
      // imprimia N grupos consecutivos todos com o MESMO título (getBaseName
      // tira o sufixo de cor). Fallback textual (sole_material) continua POR
      // FICHA (sheetId) pra fichas distintas com mesmo label "01" não
      // colidirem (bug 2026-05-19: SP117/SP119). Ver worksheet/soleGroupKey.ts.
      const soleKey = soleGroupKey(resolvedSole, fallbackSole, sheetId);

      // Agrupamento por REFERÊNCIA (Aviamento, 2026-06-12): chave = identidade
      // da ref com o MESMO fallback do groupOrdersByRefColor (reference_id →
      // reference_name → id da própria OP), garantindo que refs distintas
      // nunca se fundam mesmo com reference_id vazio.
      const groupKey = groupBy === 'reference'
        ? `ref::${String(
            sheetId ?? (order as any).reference_name ?? `op-${(order as any).id ?? order.op_number ?? Math.random()}`,
          ).trim()}`
        : soleKey;
      const groupTitle = groupBy === 'reference'
        ? (order.reference_name || order.reference_code || 'Sem Referência')
        : soleName;

      if (!soleMap.has(groupKey)) soleMap.set(groupKey, { displayName: groupTitle, colorMap: new Map() });
      const soleEntry = soleMap.get(groupKey)!;
      const colorMap = soleEntry.colorMap;

      // Flags pra filtrar setores de Corte — calculadas POR OP (a chave do
      // colorMap não inclui a ref, então fichas técnicas DISTINTAS caem no
      // mesmo grupo; antes as flags eram calculadas só na criação da chave e
      // congelavam o valor da 1ª OP iterada — conforme a ordem, a ficha de
      // Corte Forração sumia ou o Corte Cabedal incluía modelos de tira).
      // Agregadas por OR logo abaixo.
      //  - Corte Forração: cores cuja palmilha PRECISA ser forrada
      //    (insole_has_lining=true E não pronta na cor efetiva — B2)
      //  - Corte Cabedal: referências com consumo de cabedal, mesmo que também
      //    tenham tiras habilitadas.
      //  - Costura Cabedal (2026-06-12): cabedal a cortar E ficha NÃO é
      //    corte a fio (upper_corte_a_fio=false → cabedal passa por costura)
      const requiresLiningCut = (liningFlagLookup.get(sheetId) === true)
        && !isEffectiveReadyMade(sheetId, order.color);

      // Variantes/foto da cor exata desta OP — hoisted (2026-07-22) pra
      // alimentar refImages tanto na criação do grupo quanto na agregação das
      // refs subsequentes que compartilham a mesma cor (faixa de fotos do
      // Corte Forração).
      const variants = variantsByRef.get(sheetId) || [];
      const exactVariant = variants.find(v => (v.color || '').toLowerCase() === cabedelColorLower);

      if (!colorMap.has(colorKey)) {
        // Sempre calcula silk + alerts (independente do sector). O componente
        // decide via theme se renderiza. Permite reutilizar o mesmo memo em
        // modo printAll (todos os setores no mesmo arquivo).
        const silk = getOrderSilk(order);
        const alerts: SectorAlert[] = [];
        // Fachete: só dispara alerta se o SOLADO RESOLVIDO (A1) pra esse
        // cabedal+cor tem is_fachetado=true (definido no cadastro de Solados).
        // Antes checava liningFlag (forração da palmilha) — falso-positivo.
        const isSoleFachetado = resolvedSole?.isFachetado === true;
        if (isSoleFachetado) {
          alerts.push({ text: 'Solado fachetado — duplicar corte de forração do salto', variant: 'warning' });
        }
        // Sequência de tiras na ordem da ficha técnica (TIRA 1, TIRA 2, ...).
        // Renderizada no Aviamento pra o operador montar na ordem certa.
        // A posição no array é a posição técnica. UUID identifica a linha, mas
        // não carrega ordem; snapshots antigos inteiramente numéricos seguem
        // ordenados pelo helper de compatibilidade.
        const strapColorsRaw = printableOperatorStraps(order);
        const strapsOrdered = operatorStrapSequence(strapColorsRaw);
        // Resolução de faixa P/M/G do Aviamento (mesma do grid: override por ref →
        // padrão global → sem faixa). Usada pra quebrar a MEDIDA da tira por faixa,
        // porque cada numeração tem um comprimento (consumption_per_size).
        const aviRangesStrap = aviamentoRangesByRef.get(sheetId) || null;
        const useDefaultAviStrap = !aviRangesStrap && !aviamentoOptOutByRef.has(sheetId)
          && Array.isArray(aviamentoDefaultBoundaries) && aviamentoDefaultBoundaries.length > 0;
        const bandForSizeStrap = (size: string): string | null => {
          if (aviRangesStrap) return aviRangesStrap.find(r => Array.isArray(r.sizes) && r.sizes.includes(size))?.label ?? null;
          if (useDefaultAviStrap) return pmgLabelForSize(size, aviamentoDefaultBoundaries!);
          return null;
        };
        const strapsAsComponents = strapsOrdered.map((s, strapIndex) => {
          // Medida da tira em CM por PAR (strap_colors[].consumption[_per_size] já é
          // cm/par — ver GradingCadTab "comprimento base (cm)"). Quebra por faixa
          // P/M/G (cada tamanho tem um comprimento); usa o MAIOR cm da faixa.
          const cps = (s?.consumption_per_size && typeof s.consumption_per_size === 'object')
            ? s.consumption_per_size : {};
          const bandCm: Record<string, number> = {};
          const bandOrder: string[] = [];
          for (const size of Object.keys(cps).sort((a, b) => Number(a) - Number(b))) {
            const v = Number(cps[size]) || 0;
            if (!(v > 0)) continue;
            const band = bandForSizeStrap(size);
            if (!band) continue;
            if (!(band in bandCm)) bandOrder.push(band);
            bandCm[band] = Math.max(bandCm[band] ?? 0, Math.round(v * 10) / 10);
          }
          const cmBands = bandOrder.map(b => ({ band: b, cm: bandCm[b] }));
          // Medida crua por NUMERAÇÃO (cm/par). Quando a grade do Aviamento sai por
          // numeração individual (ref sem faixa P/M/G cadastrada), o grid unificado
          // usa isto pra preencher cada coluna (34, 35, …); o cmBands cobre o caso
          // P/M/G. Sem isto, fichas sem faixa não mostravam medida nenhuma.
          const cmBySize: Record<string, number> = {};
          for (const size of Object.keys(cps)) {
            const v = Number(cps[size]) || 0;
            if (v > 0) cmBySize[size] = Math.round(v * 10) / 10;
          }
          return {
            position: strapIndex + 1,
            technicalStrapLineId: s?.technical_strap_line_id || s?.id || undefined,
            name: s?.label || `TIRA ${strapIndex + 1}`,
            material: effectiveOperatorStrapMaterial(s),
            qty: undefined,
            // O snapshot por linha é autoritativo. Pedidos antigos, nos quais
            // a tira ainda não repetia a cor no JSON, seguem a cor principal.
            color: effectiveOperatorStrapColor(s, colorName),
            cm: Number(s?.consumption) > 0 ? Math.round(Number(s.consumption) * 10) / 10 : undefined,
            cmBands: cmBands.length >= 2 ? cmBands : undefined,
            cmBySize: Object.keys(cmBySize).length > 0 ? cmBySize : undefined,
          };
        });

        colorMap.set(colorKey, {
          color: colorName,
          // Flag exclusiva das tiras; não informa mais se existe cabedal.
          hasStraps: hasStrapsLookup.get(sheetId) === true,
          colorHex,
          combinedGrid: {},
          baseGrid: {},
          baseGradeSum: 0,
          fichas: 0,
          mixedGrades: false,
          totalPairs: 0,
          variantImageUrl: exactVariant?.image_url || null,
          alternateVariants: variants,
          technicalSheetImageUrl: tsImageByRef.get(sheetId) || null,
          // Fotos POR REFERÊNCIA (preenchido logo abaixo, uma vez por sheetId).
          refImages: [],
          alerts: alerts.length > 0 ? alerts : undefined,
          opNumbers: [],
          pvNumbers: [],
          silk,
          components: strapsAsComponents.length > 0 ? strapsAsComponents : undefined,
          refs: [],
          requiresLiningCut,
          requiresUpperCut: needsUpperCut,
          requiresUpperSewing,
          piecesPerPair: (() => {
            const n = Number((sheetById.get(sheetId) as any)?.upper_sewing_pieces_per_pair);
            return Number.isFinite(n) && n >= 1 ? Math.min(24, Math.round(n)) : 2;
          })(),
          leftoverNapas: leftoverLabelsFromSheet(sheetById.get(sheetId)),
          aviamentoSteps: aviamentoStepsByRef.get(sheetId) || [],
          lotInfo: lotTotal > 1 ? { number: lotNum, total: lotTotal } : undefined,
        });
      }

      const cg = colorMap.get(colorKey)!;
      // OR das flags entre as OPs do grupo: se QUALQUER ficha do grupo exige
      // o corte, a ficha do setor imprime (semântica igual ao opsInRoteiro
      // de grupos mistos — não some com quantidades).
      cg.requiresLiningCut = cg.requiresLiningCut === true || requiresLiningCut;
      cg.requiresUpperCut = cg.requiresUpperCut === true || needsUpperCut;
      cg.requiresUpperSewing = cg.requiresUpperSewing === true || requiresUpperSewing;
      {
        const leftoverNames = leftoverLabelsFromSheet(sheetById.get(sheetId));
        if (leftoverNames.length) {
          const existing = new Set(cg.leftoverNapas || []);
          leftoverNames.forEach((name) => existing.add(name));
          cg.leftoverNapas = Array.from(existing);
        }
      }
      // OR do alerta de fachetado entre as OPs (2026-06-12): no agrupamento
      // por REFERÊNCIA (Aviamento), solados DISTINTOS caem na mesma cor — se
      // qualquer OP resolve solado fachetado, o alerta tem que aparecer
      // (antes só a 1ª OP do colorKey definia os alerts).
      if (resolvedSole?.isFachetado === true) {
        const fachetadoText = 'Solado fachetado — duplicar corte de forração do salto';
        if (!cg.alerts?.some(a => a.text === fachetadoText)) {
          cg.alerts = [...(cg.alerts || []), { text: fachetadoText, variant: 'warning' }];
        }
      }
      cg.opNumbers.push(order.op_number);
      if (order.sale_order_number && !cg.pvNumbers.includes(order.sale_order_number)) {
        cg.pvNumbers.push(order.sale_order_number);
      }
      // Acumula refs (sandálias) dessa cor+solado pra exibir o REF code no card.
      // A chave é code OU name (31/07/2026): há ficha cadastrada com
      // `code` VAZIO — a DS20 do PV-00147 é uma delas. Com a guarda antiga
      // (`if (refCode)`) ela era descartada em silêncio, e o card de OFF WHITE
      // saía identificando 2 das 3 referências que o cortador tem na mão.
      const refCode = order.reference_code || '';
      const refName = order.reference_name || '';
      const refKey = refCode || refName;
      // insolePerforated (2026-10-10): a marca de palmilha furada viaja POR
      // referência — o card funde N refs na mesma cor e o destaque precisa
      // saber se vale pro card inteiro ou só pra algumas (PalmilhaFuradaBanner).
      if (refKey && !cg.refs!.some((r: any) => (r.code || r.name) === refKey)) {
        cg.refs!.push({
          code: refCode,
          name: refName,
          insolePerforated: (sheetById.get(sheetId) as any)?.insole_perforated === true,
        });
      }
      // Foto POR REFERÊNCIA (2026-07-22): uma entrada por ficha técnica distinta
      // que compartilha esta cor, pra a faixa de miniaturas do Corte Forração
      // mostrar TODAS as refs da cor. Dedup por sheetId.
      if (sheetId) {
        // Acumula os PARES por referência (soma das OPs dessa ref na cor) —
        // usado pra mostrar o total do modelo dentro da foto quando o card
        // agrupa >1 modelo. Dedup por sheetId; soma se a ref repetir.
        const existingRi = cg.refImages!.find((ri: any) => ri.sheetId === sheetId);
        if (existingRi) {
          (existingRi as any).pairs = ((existingRi as any).pairs || 0) + Number(order.total_pairs ?? 0);
        } else {
          cg.refImages!.push({
            sheetId,
            refName: order.reference_name || order.reference_code || undefined,
            refCode: order.reference_code || undefined,
            pairs: Number(order.total_pairs ?? 0),
            liningMaterial: resolveOrderLiningMaterial(order, sheetId) || undefined,
            variantImageUrl: exactVariant?.image_url || null,
            alternateVariants: variants,
            technicalSheetImageUrl: tsImageByRef.get(sheetId) || null,
          });
        }
      }
      // Mantém combinedGrid (escalado) pra exibir "Pares" total. O corrugado
      // (12/15/18) + fichas + curva de 1 ficha pro "Por Ficha (Np)" vêm do
      // resolveFicha (7º passe) — o grid pode ser curva-base OU grade total.
      const baseGrid = (order.grid || {}) as Record<string, number>;
      const baseSum = Object.values(baseGrid).reduce((s, v) => s + (Number(v) || 0), 0);
      const orderTotal = Number(order.total_pairs ?? 0);
      addAllocatedPairs(ensureAllocatedPairs(cg), order.op_number, orderTotal);
      const multiplier = baseSum > 0 ? orderTotal / baseSum : 0;
      const ficha = resolveFicha(orderTotal, baseGrid);
      // Fichas (corrugados) por REFERÊNCIA — mesma conta do rodapé da grade.
      // Soma na entrada de foto criada acima; a faixa vermelha do card mostra
      // fichas por modelo (não pares) quando agrupa >1 modelo (2026-07-22).
      if (sheetId) {
        const riForFichas = cg.refImages!.find((ri: any) => ri.sheetId === sheetId);
        if (riForFichas) (riForFichas as any).fichas = ((riForFichas as any).fichas || 0) + ficha.fichas;
      }
      cg.baseGrid = foldFichaIntoGroup(cg, ficha, ficha.baseCurve, cg.baseGrid);
      // Knife mapping da ficha técnica desta OP (P/M/G/...). NULL se não
      // cadastrado — neste caso o knifeGrid recebe a numeração literal como
      // chave (fallback transparente, comportamento idêntico a combinedGrid).
      // Resolução de faca da ficha: override próprio (knife_size_ranges com
      // itens) → opt-out ([] = sem faca, numeração individual) → padrão global
      // (NULL herda as faixas P/M/G). Sem override e sem padrão = literal.
      const knifeRanges = knifeRangesByRef.get(sheetId) || null;
      const knifeOptedOut = knifeOptOutByRef.has(sheetId);
      const useDefaultFacas = !knifeRanges && !knifeOptedOut
        && Array.isArray(knifeDefaultBoundaries) && knifeDefaultBoundaries.length > 0;
      // Faixas P/M/G do Aviamento — mesma resolução (override → opt-out →
      // padrão global), grid SEPARADO (cg.aviamentoGrid) consumido só na ficha
      // de Aviamento. Sem cadastro e sem padrão = numeração literal.
      const aviamentoRanges = aviamentoRangesByRef.get(sheetId) || null;
      const aviamentoOptedOut = aviamentoOptOutByRef.has(sheetId);
      const useDefaultAviamento = !aviamentoRanges && !aviamentoOptedOut
        && Array.isArray(aviamentoDefaultBoundaries) && aviamentoDefaultBoundaries.length > 0;
      // Largest-remainder por OP: combinedGrid soma EXATO orderTotal (Math.round
      // por tamanho deixava a soma off por ±N).
      const scaledGrade = scaleGradeWithLargestRemainder(baseGrid, multiplier, orderTotal);
      for (const [size, scaled] of Object.entries(scaledGrade)) {
        if (scaled > 0) {
          cg.combinedGrid[size] = (cg.combinedGrid[size] ?? 0) + scaled;
          // knifeGrid: agrupa por faca (override OU padrão global); senão literal.
          let bucketKey = size;
          if (knifeRanges) {
            const bucket = knifeRanges.find(b => Array.isArray(b.sizes) && b.sizes.includes(size));
            if (bucket) bucketKey = bucket.label;
          } else if (useDefaultFacas) {
            const label = facaLabelForSize(size, knifeDefaultBoundaries!);
            if (label) bucketKey = label;
          }
          cg.knifeGrid = cg.knifeGrid || {};
          cg.knifeGrid[bucketKey] = (cg.knifeGrid[bucketKey] ?? 0) + scaled;
          // aviamentoGrid: override da ref → padrão global do Aviamento →
          // facas de Corte (mesmo P/M/G do cabedal) → numeração literal.
          // Sem o fallback nas facas, refs como o SP130 (aviamento_size_ranges
          // NULL e sem aviamento_pmg_default) saíam número a número, enquanto
          // Corte/Costura já herdavam knife_facas_default (pedido t146u/t147u:
          // P/M/G em todas as fichas de cabedal).
          let aviKey = size;
          if (aviamentoRanges) {
            const bucket = aviamentoRanges.find(b => Array.isArray(b.sizes) && b.sizes.includes(size));
            if (bucket) aviKey = bucket.label;
          } else if (useDefaultAviamento) {
            const label = pmgLabelForSize(size, aviamentoDefaultBoundaries!);
            if (label) aviKey = label;
          } else if (!aviamentoOptedOut) {
            if (knifeRanges) {
              const bucket = knifeRanges.find(b => Array.isArray(b.sizes) && b.sizes.includes(size));
              if (bucket) aviKey = bucket.label;
            } else if (useDefaultFacas) {
              const label = facaLabelForSize(size, knifeDefaultBoundaries!);
              if (label) aviKey = label;
            }
          }
          cg.aviamentoGrid = cg.aviamentoGrid || {};
          cg.aviamentoGrid[aviKey] = (cg.aviamentoGrid[aviKey] ?? 0) + scaled;
        }
      }
      cg.totalPairs = Object.values(cg.combinedGrid).reduce((s, v) => s + v, 0);

      // ── Quebra por MATERIAL DE FORRAÇÃO (2026-07-22) ──────────────────────
      // Consumido SÓ pelo Corte Forração (mergeForracaoWithinSole). Mesma cor
      // de cabedal + napa de forração diferente NÃO pode virar 1 card só — o
      // cortador puxaria um rolo achando que é tudo igual (bug PV-00148:
      // CAPUCCINO tinha Napa Soft + Napa Madrid no mesmo card). Captura aqui,
      // onde a grade escalada por OP (scaledGrade) e a ficha ainda existem;
      // Silk/Costura/Corte Cabedal ignoram este campo (agrupam como antes).
      //
      // 2026-09-24: usa a forração EFETIVA do item (variante do PV), não só o
      // texto estático da ficha — DS53 GLOW METALIC ≠ NAPA SOFT da ficha.
      {
        const liningMat = resolveOrderLiningMaterial(order, sheetId);
        const liningKey = liningMat.toUpperCase() || '∅';
        cg.liningBreakdown = cg.liningBreakdown || new Map();
        let lb = cg.liningBreakdown.get(liningKey);
        if (!lb) {
          lb = { material: liningMat, combinedGrid: {}, totalPairs: 0, fichas: 0, baseGrid: {}, mixedGrades: false, opNumbers: [], pvNumbers: [] };
          cg.liningBreakdown.set(liningKey, lb);
        }
        for (const [size, scaled] of Object.entries(scaledGrade)) {
          if (scaled > 0) lb.combinedGrid[size] = (lb.combinedGrid[size] ?? 0) + scaled;
        }
        lb.totalPairs = Object.values(lb.combinedGrid).reduce((s, v) => s + v, 0);
        addAllocatedPairs(ensureAllocatedPairs(lb), order.op_number, orderTotal);
        // Mesma folding de ficha/corrugado do grupo (baseGradeSum/fichas/mixed).
        lb.baseGrid = foldFichaIntoGroup(lb, ficha, ficha.baseCurve, lb.baseGrid);
        if (order.op_number) lb.opNumbers.push(order.op_number);
        if (order.sale_order_number && !lb.pvNumbers.includes(order.sale_order_number)) {
          lb.pvNumbers.push(order.sale_order_number);
        }
      }
    }

    // Posteriori check em TODOS os colorMaps: baseGradeSum × fichas deve
    // igualar totalPairs. Se não, marca mixedGrades pra worksheet omitir
    // a linha "Por Ficha (Np) × N fichas" que não bate matematicamente.
    for (const { colorMap } of soleMap.values()) {
      for (const cg of colorMap.values()) {
        if (cg.baseGradeSum > 0 && cg.fichas > 0 && cg.baseGradeSum * cg.fichas !== cg.totalPairs) {
          cg.mixedGrades = true;
        }
      }
    }

    return Array.from(soleMap.values())
      .map(({ displayName, colorMap }) => {
        // Sequenciamento por cor (claras → escuras) — minimiza changeover
        // de máquina/linha em Silk/Costura/Aviamento. Bate com prática de
        // mixed-model sequencing (Lectra + literatura de footwear lean).
        const colorGroups = Array.from(colorMap.values()).sort((a, b) => compareColors(a.color, b.color));
        const totalPairs = colorGroups.reduce((s, g) => s + g.totalPairs, 0);
        return { soleName: displayName, colorGroups, totalPairs, groupKind: groupBy };
      })
      .sort((a, b) => a.soleName.localeCompare(b.soleName, 'pt-BR'));
  };

  // Setores que usam o agrupamento por SOLADO+COR. 'Aviamento' SAI (agora
  // agrupa por referência — aviamentoGroups abaixo); 'Silk' ENTRA na camada
  // de impressão (pedido do dono 2026-06-12: mesmo agrupamento do Corte
  // Forração), independente da estratégia 'ref_color' em
  // sector_grouping_config (que continua valendo pro fluxo de produção).
  const silkMontageGroups = useMemo<SoleSilkGroup[] | null>(() => {
    const soleSheetSectors: GroupedSector[] = [
      ...SOLE_COLOR_GROUPED_SECTORS.filter(s => s !== 'Aviamento'),
      ...(SOLE_COLOR_GROUPED_SECTORS.includes('Silk') ? [] : ['Silk' as GroupedSector]),
    ];
    // Trio Palmilha unificado também precisa do builder solado+cor.
    const needsPalmilhaColorSheets = activePalmilhaMode != null;
    if (!needsPalmilhaColorSheets && !soleSheetSectors.some(s => activeSectors.has(s))) return null;
    return buildColorGroupedSheets('sole');

  // knifeDefaultBoundaries vem de query SEPARADA (useKnifeFacasDefault) — sem ele
  // nas deps, o memo não recomputava quando o padrão de facas carregava async →
  // Corte Cabedal ficava número-a-número. (PV-00142, 2026-06-17.)
  }, [expandedOrders, activeSectors, activePalmilhaMode, soleMappings, silkRegistrations, saleOrders, variantsByRef, tsImageByRef, liningFlagLookup, soleMaterialByRef, sheetMaterialsByRef, resolveSoleForOrder, sheetById, clientsInfo, economicGroupsInfo, soleGroupPackaging, SOLE_COLOR_GROUPED_SECTORS, knifeDefaultBoundaries, knifeOptOutByRef, knifeRangesByRef, aviamentoDefaultBoundaries, aviamentoOptOutByRef, aviamentoRangesByRef, reportVariantById, reportGroupsById]);

  // Corte Cabedal + Costura Cabedal: 1 ficha por REFERÊNCIA (dono 2026-09-23).
  // Antes Cabedal agregava por solado+cor e fundia LA01+SP201 no mesmo card
  // OFF WHITE (PV-00197) — o cortador corta por chute/modelo, não pela cor.
  const upperSectorGroups = useMemo<SoleSilkGroup[] | null>(() => {
    if (!activeSectors.has('Corte Cabedal')) return null;
    return buildColorGroupedSheets('reference', true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expandedOrders, activeSectors, soleMappings, silkRegistrations, saleOrders, variantsByRef, tsImageByRef, liningFlagLookup, soleMaterialByRef, sheetMaterialsByRef, resolveSoleForOrder, sheetById, clientsInfo, economicGroupsInfo, soleGroupPackaging, knifeDefaultBoundaries, knifeOptOutByRef, knifeRangesByRef, aviamentoDefaultBoundaries, aviamentoOptOutByRef, aviamentoRangesByRef, reportVariantById, reportGroupsById]);

  // Costura Cabedal: 1 ficha por REFERÊNCIA, seções por cor (2026-09-23).
  // Antes reaproveitava upperSectorGroups (sole+cor) e fundia LA01+SP201 no
  // mesmo card OFF WHITE do PV-00197 — errado: a costureira trabalha por modelo.
  const costuraCabedalGroups = useMemo<SoleSilkGroup[] | null>(() => {
    if (!activeSectors.has('Costura Cabedal')) return null;
    return buildColorGroupedSheets('reference', true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expandedOrders, activeSectors, soleMappings, silkRegistrations, saleOrders, variantsByRef, tsImageByRef, liningFlagLookup, soleMaterialByRef, sheetMaterialsByRef, resolveSoleForOrder, sheetById, clientsInfo, economicGroupsInfo, soleGroupPackaging, knifeDefaultBoundaries, knifeOptOutByRef, knifeRangesByRef, aviamentoDefaultBoundaries, aviamentoOptOutByRef, aviamentoRangesByRef, reportVariantById, reportGroupsById]);

  // ── Aviamento: por REFERÊNCIA (modelo), seções por cor ────────────────────
  // Pedido do dono (2026-06-12): o Aviamento só monta o cabedal — o solado é
  // irrelevante. 1 ficha por referência, com as cores (e assinatura de tiras
  // + lote, herdadas do builder) como seções internas.
  const aviamentoGroups = useMemo<SoleSilkGroup[] | null>(() => {
    if (!activeSectors.has('Aviamento')) return null;
    return buildColorGroupedSheets('reference');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expandedOrders, activeSectors, soleMappings, silkRegistrations, saleOrders, variantsByRef, tsImageByRef, liningFlagLookup, soleMaterialByRef, resolveSoleForOrder, sheetById, clientsInfo, economicGroupsInfo, soleGroupPackaging, knifeDefaultBoundaries, knifeOptOutByRef, knifeRangesByRef, aviamentoDefaultBoundaries, aviamentoOptOutByRef, aviamentoRangesByRef]);

  // Foto grande por referência (Aviamento A4): sessão só.
  // Default: só M100 / S-039 (quando elegíveis no lote). As demais começam
  // desmarcadas; "Todas" / "Nenhuma" e o clique individual continuam manuais.
  const aviamentoHeroEligible = useMemo(
    () => listAviamentoHeroEligibleGroups(aviamentoGroups),
    [aviamentoGroups],
  );
  const aviamentoHeroEligibleSig = useMemo(
    () => aviamentoHeroEligible.map((r) => r.key).slice().sort().join('|'),
    [aviamentoHeroEligible],
  );
  const [heroPhotoRefKeys, setHeroPhotoRefKeys] = useState<Set<string>>(() => new Set());
  const heroEligibleSigRef = useRef<string>('');
  useEffect(() => {
    if (aviamentoHeroEligibleSig === heroEligibleSigRef.current) return;
    heroEligibleSigRef.current = aviamentoHeroEligibleSig;
    setHeroPhotoRefKeys(new Set(
      aviamentoHeroEligible
        .filter((r) => DEFAULT_HERO_PHOTO_LABELS.has(normalizeHeroPhotoLabel(r.label)))
        .map((r) => r.key),
    ));
  }, [aviamentoHeroEligible, aviamentoHeroEligibleSig]);
  const showAviamentoHeroToolbar = isA4
    && activeSectors.has('Aviamento')
    && aviamentoHeroEligible.length > 0;
  const toggleHeroPhotoRef = (key: string) => {
    setHeroPhotoRefKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  const markAllHeroPhotos = () => {
    setHeroPhotoRefKeys(new Set(aviamentoHeroEligible.map((r) => r.key)));
  };
  const clearHeroPhotos = () => {
    setHeroPhotoRefKeys(new Set());
  };

  // ── Solagem / Colagem: consolidated by sole color ────────────────────────────
  // B1 (2026-06-10): as bandas passam a ser calculadas POR SETOR — uma OP só
  // entra na ficha de Solagem/Colagem se o setor está no roteiro da ficha
  // técnica dela (production_sectors). Como os roteiros podem divergir entre
  // os dois setores, o memo devolve um conjunto de bandas pra cada um.
  type SolagemSectorData = { bands: SoleColorBand[]; allSizes: string[]; grandTotal: number; expectedTotal: number };
  const solagemData = useMemo<{ solagem: SolagemSectorData | null; colagem: SolagemSectorData | null } | null>(() => {
    if (!includesSector('Solagem') && !includesSector('Colagem')) return null;

    const buildForSector = (sectorName: 'Solagem' | 'Colagem'): SolagemSectorData => {
      const soleColorMap = new Map<string, {
        grade: Record<string, number>; totalPairs: number;
        baseGrade: Record<string, number>; baseGradeSum: number; fichas: number;
        mixedGrades: boolean;
        corrugadosMistos?: boolean; fichasAproximadas?: boolean;
        refs: Array<{ key: string; code: string; name: string; color: string; image_url: string | null }>;
        opNumbers: string[]; pvNumbers: string[];
        soleColor: string;
        soleType: string;
        lotInfo?: { number: number; total: number };
      }>();
      const sizeSet = new Set<string>();
      // C1: re-bucketiza um grid pelos baldes conjugados do solado (23/24…)
      // somando os números individuais que caem no mesmo balde.
      const bucketizeGrid = (
        grid: Record<string, number>,
        conjugations: Array<{ size_key: string; sizes: number[] }> | undefined,
      ): Record<string, number> => {
        const out: Record<string, number> = {};
        for (const [size, qty] of Object.entries(grid)) {
          const k = bucketSizeKey(size, conjugations);
          out[k] = (out[k] ?? 0) + (Number(qty) || 0);
        }
        return out;
      };
      let expectedTotal = 0;

      for (const order of expandedOrders) {
        const sheetId = order.reference_id;
        // B1: OP cujo roteiro (production_sectors) não inclui este setor não
        // entra na ficha. Fichas antigas com roteiro null/[] = sem restrição.
        if (!orderInRoteiro(sheetId, sectorName)) continue;
        expectedTotal += Number((order as any).total_pairs ?? 0);
        const cabedelColorLower = (order.color || '').toLowerCase();
        // A1: solado pela resolução canônica (P0→P3 do resolve_sole_color),
        // não mais só pelo mapping textual de technical_sheet_sole_colors.
        const resolvedSole = resolveSoleForOrder(sheetId, order.color);
        const soleColor = resolvedSole?.soleColor || '';
        const soleType = resolvedSole?.baseName || '';
        // C1: baldes conjugados de numeração do GRUPO do solado resolvido —
        // a coluna da ficha bate com o balde físico do estoque (stock_grade).
        const conjugations = resolvedSole?.groupId ? sizeConjByGroup.get(resolvedSole.groupId) : undefined;
        // Tipo + cor do solado entram na chave: cores de CABEDAL diferentes com o
        // MESMO solado+cor de solado CONSOLIDAM (480 + 480 → 960); solados/cores de
        // solado diferentes NÃO se fundem.
        // ⚠ CRÍTICO (auditoria 2026-06-08): quando a ref NÃO resolve solado
        // (soleType='' E soleColor=''), consolidar por "::" fundiria cores de
        // cabedal DISTINTAS numa banda só (ex.: STash STX CARAMELO+OFF WHITE+
        // PRETO = 1 banda de 36 em vez de 3 de 12). Sem resolução, cada
        // (ref, cor do cabedal) vira sua própria banda, rotulada pela cor do
        // cabedal (fallback — o certo é cadastrar o solado da ref).
        const hasSoleMapping = soleType !== '' || soleColor !== '';
        const bandColorLabel = soleColor || (order.color || 'Sem Cor');
        // Lot sizing (PR 2026-05-23): lote vira parte da chave da banda de
        // cor. Lotes diferentes da mesma cor viram bandas separadas.
        const lotNum = order._lot_number ?? 0;
        const lotTotal = order._total_lots ?? 0;
        const bandKey = (hasSoleMapping
          ? `${soleType}::${soleColor}`
          : `nomap::${sheetId}::${cabedelColorLower}`)
          + (lotTotal > 1 ? `::lot${lotNum}` : '');

        if (!soleColorMap.has(bandKey)) {
          soleColorMap.set(bandKey, {
            grade: {}, totalPairs: 0,
            baseGrade: {},
            baseGradeSum: 0, fichas: 0, mixedGrades: false,
            refs: [],
            opNumbers: [], pvNumbers: [],
            soleColor: bandColorLabel, soleType,
            lotInfo: lotTotal > 1 ? { number: lotNum, total: lotTotal } : undefined,
          });
        }
        const band = soleColorMap.get(bandKey)!;
        if (order.op_number && !band.opNumbers.includes(order.op_number)) {
          band.opNumbers.push(order.op_number);
        }
        if (order.sale_order_number && !band.pvNumbers.includes(order.sale_order_number)) {
          band.pvNumbers.push(order.sale_order_number);
        }
        // Acumula referências (sandálias) com foto pra exibir no header da ficha.
        // ⚠ Mesma armadilha já corrigida no agrupamento de cards (ver o comentário
        // em ~2255): guardar por `refCode` sozinho DESCARTA em silêncio a ficha
        // sem código. Medido em 11/08/2026: 2 das 53 fichas não têm `code`, e
        // elas respondem por 6 OPs abertas — que sumiam do header da ficha.
        // `name` nunca é vazio (0 de 53), então a chave cai nele.
        const refCode = order.reference_code || '';
        const refName = order.reference_name || '';
        const refColor = order.color || '';
        const refKey = `${refCode || refName}::${refColor}`;
        if ((refCode || refName) && !band.refs.some(r => r.key === refKey)) {
          const variants = variantsByRef.get(sheetId) || [];
          const exactImg = variants.find(v => (v.color || '').toLowerCase() === cabedelColorLower)?.image_url;
          const pretoImg = !exactImg
            ? variants.find(v => v.image_url && /^preto$/i.test((v.color || '').trim()))?.image_url
            : null;
          const tsImg = tsImageByRef.get(sheetId) || null;
          band.refs.push({
            key: refKey,
            code: refCode,
            name: order.reference_name || '',
            color: refColor,
            image_url: exactImg || pretoImg || tsImg || null,
          });
        }
        // Scaling + corrugado (7º passe): resolveFicha roda na grade ORIGINAL
        // (antes do bucketing de conjugadas) e a curva de 1 ficha é bucketizada
        // DEPOIS — assim a linha "Por Ficha" bate com as colunas da banda
        // (baldes físicos do estoque) sem perder a divisibilidade da curva.
        const baseGrid = (order.grid || {}) as Record<string, number>;
        const baseSum = Object.values(baseGrid).reduce((s: number, v) => s + (Number(v) || 0), 0);
        const orderTotal = Number(order.total_pairs ?? 0);
        addAllocatedPairs(ensureAllocatedPairs(band), order.op_number, orderTotal);
        const multiplier = baseSum > 0 ? orderTotal / baseSum : 0;
        const ficha = resolveFicha(orderTotal, baseGrid);
        band.baseGrade = foldFichaIntoGroup(
          band,
          ficha,
          ficha.baseCurve ? bucketizeGrid(ficha.baseCurve, conjugations) : null,
          band.baseGrade,
        );
        // Largest-remainder (Hamilton) por OP: cada OP escala EXATAMENTE pro seu
        // total — antes o Math.round por número podia driftar ±N na soma da banda
        // (as demais fichas já usavam largest-remainder; só esta ficava no round).
        // Guard baseSum>0: com grade vazia/zerada o largest-remainder distribuiria
        // o orderTotal em números errados (pares fantasma).
        if (baseSum > 0 && orderTotal > 0) {
          const scaledGrid = scaleGradeWithLargestRemainder(baseGrid, multiplier, orderTotal);
          for (const [size, qty] of Object.entries(scaledGrid)) {
            const q = Number(qty) || 0;
            if (q > 0) {
              // C1: número individual que cai num balde conjugado do solado
              // vira a chave do balde (somando) — bate com o estoque físico.
              const key = bucketSizeKey(size, conjugations);
              band.grade[key] = (band.grade[key] ?? 0) + q;
              sizeSet.add(key);
            }
          }
        }
        band.totalPairs = Object.values(band.grade).reduce((s, v) => s + v, 0);
      }

      // Posteriori check: baseGradeSum × fichas deve igualar totalPairs.
      // Se não, há fichas fracionárias ou grades inconsistentes → mixed.
      for (const band of soleColorMap.values()) {
        if (band.baseGradeSum > 0 && band.fichas > 0 && band.baseGradeSum * band.fichas !== band.totalPairs) {
          band.mixedGrades = true;
        }
      }

      const allSizes = Array.from(sizeSet).sort((a, b) => {
        const na = parseFloat(a), nb = parseFloat(b);
        return isNaN(na) || isNaN(nb) ? a.localeCompare(b) : na - nb;
      });
      const bands: SoleColorBand[] = Array.from(soleColorMap.values())
        // soleColor + lotInfo já presentes no objeto interno (chave do map
        // agora é bandKey = cor::lotN ou cor). Spread leva tudo incluindo lotInfo.
        .map((v) => ({ ...v }))
        .sort((a, b) => {
          const cmp = a.soleColor.localeCompare(b.soleColor, 'pt-BR');
          if (cmp !== 0) return cmp;
          // Tie-break: lote 1 antes de lote 2 antes de não-splitado.
          const aLot = a.lotInfo?.number ?? 999;
          const bLot = b.lotInfo?.number ?? 999;
          return aLot - bLot;
        });
      const grandTotal = bands.reduce((s, b) => s + b.totalPairs, 0);
      // Guarda de reconciliação: toda OP do roteiro entra numa banda, então a
      // soma das bandas DEVE igualar a soma dos pares dessas OPs. Se divergir →
      // OP perdida numa chave ou duplicada (lote): a ficha mostra aviso
      // vermelho (pega regressão futura). expectedTotal acumulado no loop já
      // exclui OPs fora do roteiro do setor (B1).

      return { bands, allSizes, grandTotal, expectedTotal };
    };

    return {
      solagem: includesSector('Solagem') ? buildForSector('Solagem') : null,
      colagem: includesSector('Colagem') ? buildForSector('Colagem') : null,
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expandedOrders, activeSectors, resolveSoleForOrder, sheetById, sizeConjByGroup, variantsByRef, tsImageByRef]);

  // ── Expedição: por cliente (LOJA-A-LOJA), com info de embalagem ──────────
  // Acabamento agora segue mesma lógica de Aviamento (sole+color), per user.
  const expedicaoGroups = useMemo<ExpedicaoCustomerGroup[] | null>(() => {
    if (!includesSector('Expedição')) return null;

    const clientById = new Map<string, any>();
    for (const c of clientsInfo as any[]) clientById.set((c as any).id, c);

    const groupPackagingById = new Map<string, any>();
    for (const g of soleGroupPackaging as any[]) {
      groupPackagingById.set((g as any).id, g);
    }

    // Resolve sole info por order. pairs_per_box usa o TIPO de caixa do MODO do
    // PV (colmeia/master = caixa COLETIVA, 12 padrão), não a individual — antes
    // a expedição usava sempre pairs_per_box_individual, divergindo da NF.
    const resolveSoleInfo = (order: any, mode: string | null | undefined): { soleName: string | null; pairsPerBox: number | null } => {
      // A1: solado pela resolução canônica (P0→P3 do resolve_sole_color).
      const resolvedSole = resolveSoleForOrder(order.reference_id, order.color);
      const soleName = resolvedSole?.baseName || null;
      const groupId = resolvedSole?.groupId;
      const grp = groupId ? groupPackagingById.get(groupId) : null;
      const collType = collectiveTypeForMode(mode);
      const field = collType === 'master' ? 'pairs_per_box_master'
        : collType === 'colmeia' ? 'pairs_per_box_colmeia'
        : collType === 'fitilho' ? 'pairs_per_box_fitilho'
        : 'pairs_per_box_individual';
      const cadastrado = grp ? Number(grp[field]) || 0 : 0;
      // pairsPerVolumeForMode aplica o default 12 (coletiva) / 1 (fitilho-amarrado)
      // quando não há valor cadastrado — espelha a NF.
      const pairsPerBox = pairsPerVolumeForMode(mode, cadastrado);
      return { soleName, pairsPerBox };
    };

    // Lookups extras: NF emitida + transportadora
    const nfeByOrder = new Map<string, any>();
    for (const n of nfeForExpedicao as any[]) {
      if (!nfeByOrder.has(n.sale_order_id)) nfeByOrder.set(n.sale_order_id, n);
    }
    const transportByOrder = new Map<string, string | null>();
    for (const t of saleOrdersTransport as any[]) {
      transportByOrder.set(t.id, (t.transporters as any)?.name || null);
    }

    // B1: mesmo filtro de roteiro dos demais setores — OP cuja ficha técnica
    // não tem 'Expedição' em production_sectors não entra no romaneio (era o
    // único setor sem o filtro; ex.: BT01 ficava fora do roteiro de Expedição
    // mas imprimia a ficha mesmo assim).
    const expedicaoOrders = printOrders.filter(o => orderInRoteiro(o.reference_id, 'Expedição'));

    // Agrupa por client_id (fallback: sale_order_id pra avulsos)
    const map = new Map<string, ExpedicaoCustomerGroup>();
    for (const order of expedicaoOrders) {
      const so = (saleOrders as any[]).find((s: any) => s.id === order.sale_order_id);
      const clientId = so?.client_id || `__order_${order.sale_order_id ?? order.id}`;
      const client = so?.client_id ? clientById.get(so.client_id) : null;
      const nfe = order.sale_order_id ? nfeByOrder.get(order.sale_order_id) : null;
      const transport = order.sale_order_id ? transportByOrder.get(order.sale_order_id) : null;

      const { soleName, pairsPerBox } = resolveSoleInfo(order, (so as any)?.packaging_mode);

      if (!map.has(clientId)) {
        map.set(clientId, {
          client_id: clientId,
          client_name: client?.razao_social || so?.client_name || 'Sem cliente',
          client_cnpj: client?.cnpj || so?.client_cnpj || null,
          client_ie: client?.inscricao_estadual || null,
          client_endereco: client?.endereco || null,
          client_numero: client?.numero || null,
          client_complemento: client?.complemento || null,
          client_bairro: client?.bairro || null,
          client_city: client?.cidade || null,
          client_estado: client?.estado || null,
          client_cep: client?.cep || null,
          client_telefone: client?.telefone || null,
          sale_order_number: so?.order_number || null,
          sale_order_numbers: so?.order_number ? [so.order_number] : [],
          nfe_numero: nfe?.numero || null,
          nfe_numeros: nfe?.numero ? [String(nfe.numero)] : [],
          nfe_chave: nfe?.chave_acesso || null,
          transport_name: transport,
          box_grouping: (so as any)?.box_grouping || null,
          orders: [],
        });
      }
      const cust = map.get(clientId)!;
      // Resolve foto via cascata: variante exata > variante "Preto" > images[0] master.
      const orderColorLower = (order.color || '').toLowerCase();
      const orderVariants = variantsByRef.get(order.reference_id) || [];
      const exactImg = orderVariants.find(v => (v.color || '').toLowerCase() === orderColorLower)?.image_url;
      const pretoImg = !exactImg
        ? orderVariants.find(v => v.image_url && /^preto$/i.test((v.color || '').trim()))?.image_url
        : null;
      const tsImg = tsImageByRef.get(order.reference_id) || null;
      // Scaling: o grid da OP vem em base (soma=12); a Expedição precisa
      // exibir os pares REAIS por numeração. Sem scale, as colunas mostram
      // 1,2,2,3,2,1,1 mas o total mostra 420 — inconsistente pro conferente.
      const baseGridForExp = (order.grid || {}) as Record<string, number>;
      const baseSumExp = Object.values(baseGridForExp).reduce((s: number, v) => s + (Number(v) || 0), 0);
      const orderTotalExp = Number(order.total_pairs ?? 0);
      const multExp = baseSumExp > 0 ? orderTotalExp / baseSumExp : 0;
      // A10 (auditoria): largest-remainder p/ as células por numeração SOMAREM o Total
      // (a Expedição é o documento de conferência par-a-par antes do faturamento).
      const scaledGridExp = scaleGradeWithLargestRemainder(baseGridForExp, multExp, orderTotalExp);
      if (so?.order_number && !(cust.sale_order_numbers || []).includes(so.order_number)) {
        cust.sale_order_numbers = [...(cust.sale_order_numbers || []), so.order_number];
      }
      if (nfe?.numero) {
        const n = String(nfe.numero);
        if (!(cust.nfe_numeros || []).includes(n)) {
          cust.nfe_numeros = [...(cust.nfe_numeros || []), n];
        }
      }
      cust.orders.push({
        id: order.id,
        op_number: order.op_number,
        reference_id: order.reference_id,
        reference_code: order.reference_code,
        reference_name: order.reference_name,
        image_url: exactImg || pretoImg || tsImg || null,
        color: order.color,
        total_pairs: orderTotalExp,
        grid: scaledGridExp,
        sole_name: soleName,
        pairs_per_box: pairsPerBox,
        packaging_mode: (so as any)?.packaging_mode ?? null,
      });
    }

    return Array.from(map.values()).sort((a, b) => a.client_name.localeCompare(b.client_name, 'pt-BR'));
  // sheetById entra nas deps porque orderInRoteiro (filtro B1 acima) lê dele.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [printOrders, saleOrders, clientsInfo, resolveSoleForOrder, soleGroupPackaging, nfeForExpedicao, saleOrdersTransport, activeSectors, variantsByRef, tsImageByRef, sheetById]);

  // ── Ref+Cor groups: Montagem ───────────────────────────────────────────────
  // Histórico: Silk e Montagem mudaram pra ref+cor em 20/05/2026; em
  // 2026-06-12 o Silk VOLTOU pro agrupamento solado+cor (silkMontageGroups,
  // layout compacto com logomarca) — só Montagem permanece aqui. Colagem
  // consolida por solado via solagemData.
  const groupedWorksheets = useMemo(() => {
    if (!includesSector('Montagem')) return null;
    return groupOrdersByRefColor(printOrders);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [printOrders, activeSectors]);

  // ── Acabamento: OPs com o setor no roteiro (B1) ────────────────────────────
  // Filtra expandedOrders pelo production_sectors da ficha — OP sem Acabamento
  // no roteiro não imprime ficha do setor. Usado no render E no sheetCount.
  const acabamentoOrders = useMemo(
    () => (includesSector('Acabamento')
      ? expandedOrders.filter(o => orderInRoteiro((o as any).reference_id, 'Acabamento'))
      : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [expandedOrders, activeSectors, sheetById],
  );

  // ── Relatório Gerencial: 1 documento da seleção (todos os PVs juntos) ────
  const reportBundle = useMemo<{ saleOrders: ReportSaleOrder[]; reportOrders: ReportOrder[] } | null>(() => {
    if (!includesSector('Relatório Gerencial')) return null;

    const clientById = new Map<string, any>();
    for (const c of clientsInfo as any[]) clientById.set((c as any).id, c);

    // (Indexação de order_costs REMOVIDA em 2026-06-12 — Custos & Margem
    //  saiu do Relatório Gerencial a pedido do dono.)
    const stagesByOrderId = new Map<string, ReportStage[]>();
    for (const s of orderStagesData as any[]) {
      const arr = stagesByOrderId.get(s.order_id) ?? [];
      arr.push({
        stage_name: s.stage_name,
        status: s.status,
        started_at: s.started_at,
        completed_at: s.completed_at,
      });
      stagesByOrderId.set(s.order_id, arr);
    }

    // Resolve sole info por order
    const groupPackagingById = new Map<string, number | null>();
    for (const g of soleGroupPackaging as any[]) {
      groupPackagingById.set((g as any).id, (g as any).pairs_per_box_individual);
    }
    const resolveSoleName = (order: any): string | null => {
      const sheetId = order.reference_id;
      // A1: solado pela resolução canônica (P0→P3 do resolve_sole_color).
      const name = resolveSoleForOrder(sheetId, order.color)?.productName;
      if (name) return getBaseName(name);
      // Fallback: usa sole_material da ficha técnica quando não resolve.
      const fallback = soleMaterialByRef.get(sheetId);
      return fallback ? getBaseName(fallback) : null;
    };

    // Agrupa orders por sale_order_id
    const map = new Map<string, { saleOrder: ReportSaleOrder; reportOrders: ReportOrder[] }>();
    for (const order of printOrders) {
      const so = (saleOrders as any[]).find((s: any) => s.id === order.sale_order_id);
      if (!so) continue; // pula avulsos
      const client = clientById.get(so.client_id);

      if (!map.has(so.id)) {
        map.set(so.id, {
          saleOrder: {
            id: so.id,
            order_number: so.order_number,
            client_order_number: so.client_order_number,
            client_name: client?.razao_social || so.client_name || null,
            client_cnpj: client?.cnpj || so.client_cnpj || null,
            client_ie: client?.inscricao_estadual || null,
            client_phone: client?.telefone || null,
            client_email: (client as any)?.email || null,
            client_address: [client?.endereco, client?.bairro, client?.cep].filter(Boolean).join(' · ') || null,
            client_city: client?.cidade || null,
            client_state: client?.estado || null,
            client_logo_url: client?.logo_url || client?.silk_url || null,
            representative: (so as any).representative || (so as any).representante || null,
            payment_condition: (so as any).payment_condition || (so as any).condicao_pagamento || null,
            delivery_deadline: so.delivery_deadline,
            status: so.status,
            total_value: (so as any).total ?? (so as any).total_value ?? null,
            packaging_mode: (so as any).packaging_mode || null,
            freight_value: (so as any).valor_frete ?? null,
            notes: (so as any).notes || (so as any).observacoes || null,
          },
          reportOrders: [],
        });
      }
      const g = map.get(so.id)!;

      // Imagem: cascata variante-exata > variante-Preto > ficha-técnica
      const orderColorLower = (order.color || '').toLowerCase();
      const orderVariants = variantsByRef.get(order.reference_id) || [];
      const exactImg = orderVariants.find(v => (v.color || '').toLowerCase() === orderColorLower)?.image_url;
      const pretoImg = !exactImg
        ? orderVariants.find(v => v.image_url && /^preto$/i.test((v.color || '').trim()))?.image_url
        : null;
      const tsImg = tsImageByRef.get(order.reference_id) || null;

      // Silk via cascata padrão (cliente/grupo/solado/squad).
      const silkInfo = getOrderSilk(order);

      // Tiras configuradas no item de venda, na posição técnica do snapshot.
      const strapColorsRaw = Array.isArray((order as any).strap_colors)
        ? ((order as any).strap_colors as Array<any>)
        : [];
      const straps = operatorStrapSequence(strapColorsRaw)
        .map((s: any) => ({
          label: s?.label || undefined,
          color: s?.color || undefined,
          group_name: s?.group_name || undefined,
        }));

      // Grade escalada pra pares reais (igual ao Expedição).
      const baseGrid = ((order as any).grid as Record<string, number>) || {};
      const baseSum = Object.values(baseGrid).reduce((s: number, v) => s + (Number(v) || 0), 0);
      const orderTotal = Number(order.total_pairs ?? 0);
      const mult = baseSum > 0 ? orderTotal / baseSum : 0;
      // A10 (auditoria): largest-remainder p/ as células somarem o Total no Relatório Gerencial.
      const scaledGrade = scaleGradeWithLargestRemainder(baseGrid, mult, orderTotal);
      // Curva de 1 corrugado (Por Ficha) — mesma resolução das fichas de operador.
      const fichaRes = resolveFicha(orderTotal, baseGrid);

      // Pares/caixa do solado — grupo do solado RESOLVIDO (A1).
      const soleGroupId = resolveSoleForOrder(order.reference_id, order.color)?.groupId ?? null;
      const pairsPerBox = soleGroupId
        ? ((soleGroupPackaging as any[]).find((g: any) => g.id === soleGroupId)?.pairs_per_box_individual ?? null)
        : null;

      // Checklist gerencial (2026-09-24): elegibilidade por roteiro + sinais
      // de cabedal/forração — mesmo critério do cartão físico / fichas.
      const sheet = sheetById.get(order.reference_id);
      const upper = getUpperWorkEligibility(sheet);
      const requiresLiningCut = (liningFlagLookup.get(order.reference_id) === true)
        && !isEffectiveReadyMade(order.reference_id, order.color);
      const productionSectors = Array.isArray(sheet?.production_sectors)
        ? (sheet!.production_sectors as string[])
        : null;

      // Materiais efetivos: variante do item do PV vence o texto da ficha
      // (NAPA SOFT na ficha ≠ NAPA MADRID pinada no item — checklist 2026-09-24).
      const sheetMats = sheetMaterialsByRef.get(order.reference_id) || { upper: null, lining: null, insole: null };
      const variant = order.material_variant_id
        ? reportVariantById.get(String(order.material_variant_id))
        : null;
      const resolvedMats = resolveReportMaterials({
        sheet: {
          upper_material: sheet?.upper_material ?? sheetMats.upper,
          upper_material_group_id: sheet?.upper_material_group_id ?? null,
          lining_material: sheet?.lining_material ?? sheetMats.lining,
          insole_material: sheet?.insole_material ?? sheetMats.insole,
          variant_drives_upper: sheet?.variant_drives_upper === true,
          variant_drives_lining: sheet?.variant_drives_lining === true,
        },
        variant: variant || null,
        groupsById: reportGroupsById,
      });

      g.reportOrders.push({
        id: order.id,
        op_number: order.op_number,
        sale_order_number: so.order_number || null,
        reference_code: order.reference_code,
        reference_name: order.reference_name,
        color: order.color,
        sole_name: resolveSoleName(order),
        total_pairs: orderTotal,
        status: order.status,
        due_date: order.due_date,
        stages: stagesByOrderId.get(order.id) || [],
        image_url: exactImg || pretoImg || tsImg || null,
        silk_url: silkInfo?.silk_url || null,
        silk_name: silkInfo?.silk_name || null,
        grade: Object.keys(scaledGrade).length > 0 ? scaledGrade : null,
        corrugado_grade: fichaRes.baseCurve,
        // Fichas: MESMO motor canônico dos demais setores (resolveFicha). A conta
        // antiga (`Math.round(orderTotal / baseSum)`) assumia que a grade sempre
        // chega como CURVA-BASE — mas em 239 das 266 OPs ela chega como GRADE TOTAL
        // (Σgrade == quantity), e aí baseSum === orderTotal e o relatório estampava
        // "1 ficha" pra uma OP de 120 pares que o Corte conta como 10 corrugados.
        // É exatamente o bug que fichaSize.ts documenta no 7º passe; só este bloco
        // tinha ficado pra trás. O round também arredondava pra baixo (350/12 → 29).
        fichas: fichaRes.fichas > 0 ? fichaRes.fichas : null,
        straps,
        item_material: resolvedMats.item,
        upper_material: resolvedMats.upper,
        lining_material: resolvedMats.lining,
        insole_material: resolvedMats.insole,
        pairs_per_box: pairsPerBox,
        production_sectors: productionSectors,
        requires_upper_cut: upper.requiresUpperCut,
        requires_upper_sewing: upper.requiresUpperSewing,
        requires_lining_cut: requiresLiningCut,
      });
    }

    const groups = Array.from(map.values()).sort((a, b) =>
      (a.saleOrder.order_number || '').localeCompare(b.saleOrder.order_number || '', 'pt-BR'),
    );
    if (groups.length === 0) return null;
    // 1 documento: lista de PVs ordenada + todas as OPs da seleção.
    return {
      saleOrders: groups.map((g) => g.saleOrder),
      reportOrders: groups.flatMap((g) => g.reportOrders),
    };
    // silkRegistrations/economicGroupsInfo entram nas deps porque getOrderSilk
    // os lê — sem eles, se a query resolvesse por último o memo não recomputava
    // e o relatório imprimia pra sempre a logo fallback (race em rede lenta).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [printOrders, saleOrders, clientsInfo, resolveSoleForOrder, soleGroupPackaging, orderStagesData, activeSectors, variantsByRef, tsImageByRef, sheetMaterialsByRef, silkRegistrations, economicGroupsInfo, sheetById, liningFlagLookup, reportVariantById, reportGroupsById, needsRelatorio]);

  // ── Fardo (cartão físico): 1 por corrugado cheio × OP × setor emissor ─────
  const { cartaoFisicoCards, fardoRemainderPairs } = useMemo((): {
    cartaoFisicoCards: CartaoFisicoCard[];
    fardoRemainderPairs: number;
  } => {
    if (!isCartao && !needFardoCards) return { cartaoFisicoCards: [], fardoRemainderPairs: 0 };
    const selectedEmitters = isCartao ? activeSectors : new Set<string>(['Palmilha']);
    const out: CartaoFisicoCard[] = [];
    let remainder = 0;
    for (const sector of CARTAO_FISICO_EMITTERS) {
      if (!selectedEmitters.has(sector)) continue;
      const inputs = printOrders.map((order: any) => {
        const sheetId = order.reference_id as string | undefined;
        const sheet = sheetId ? sheetById.get(sheetId) : null;
        const upper = getUpperWorkEligibility(sheet);
        let eligible = true;
        if (sector === 'Corte Cabedal') {
          eligible = upper.requiresUpperCut;
        } else if (sector === 'Costura Cabedal') {
          eligible = orderInRoteiro(sheetId, sector) && upper.requiresUpperSewing;
        } else if (sector === 'Palmilha') {
          eligible = orderInRoteiro(sheetId, 'Palmilha · Fibra')
            || orderInRoteiro(sheetId, 'Palmilha · Forração')
            || orderInRoteiro(sheetId, 'Corte Palmilha')
            || orderInRoteiro(sheetId, 'Corte Forração');
        } else {
          // Aviamento
          eligible = orderInRoteiro(sheetId, sector);
        }

        const refLabel = order.reference_code || order.reference_name || '';
        const colorLower = (order.color || '').toLowerCase();
        const variants = sheetId ? (variantsByRef.get(sheetId) || []) : [];
        const exactVariant = variants.find((v: any) => (v.color || '').toLowerCase() === colorLower);
        const imageUrl = exactVariant?.image_url
          || variants.find((v: any) => v.image_url)?.image_url
          || (sheetId ? tsImageByRef.get(sheetId) : null)
          || null;

        const pv = order.sale_order_number || null;
        let materialLabel: string | null = null;
        if (sector === 'Palmilha') {
          materialLabel = resolveOrderLiningMaterial(order, sheetId)
            || soleNameFor(sheetId, order.color)
            || null;
        }

        return {
          opNumber: String(order.op_number || ''),
          pvLabel: pv,
          clientName: pv ? (clientNameByPv.get(pv) || null) : null,
          referenceLabel: refLabel || null,
          color: order.color || null,
          materialLabel,
          imageUrl,
          totalPairs: Number(order.total_pairs) || 0,
          grid: (order.grid ?? null) as Record<string, number> | null,
          eligible,
        };
      });
      const args = {
        sectorName: sector,
        sectorDisplayLabel: sectorLabel(sector),
        orders: inputs,
      };
      out.push(...buildCartaoFisicoCards(args));
      remainder += sumFardoRemainderPairs(args);
    }
    return { cartaoFisicoCards: assignBatchCounters(out), fardoRemainderPairs: remainder };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCartao, needFardoCards, activeSectors, printOrders, sheetById, liningFlagLookup, variantsByRef, tsImageByRef, sheetMaterialsByRef, resolveSoleForOrder, clientNameByPv]);

  // Chunk sequencial: folhas de até 18 na ordem de leitura (k/N sobe na mesma folha).
  const cartaoFisicoPages = useMemo(
    () => chunkPages(cartaoFisicoCards, CARTAO_FISICO_PER_PAGE),
    [cartaoFisicoCards],
  );

  // ── Caixa de transporte: chunk de corrugados cheios por OP × setor ────────
  const cartaoCaixaCards = useMemo((): CartaoCaixaCard[] => {
    if (!caixaSector && !needCaixaCards) return [];
    const sector: CaixaTransporteSector = caixaSector ?? 'Palmilha';
    const inputs = printOrders.map((order: any) => {
      const sheetId = order.reference_id as string | undefined;
      const sheet = sheetId ? sheetById.get(sheetId) : null;
      const upper = getUpperWorkEligibility(sheet);
      let eligible = true;
      if (sector === 'Costura Cabedal') {
        eligible = orderInRoteiro(sheetId, sector) && upper.requiresUpperSewing;
      } else if (sector === 'Palmilha') {
        eligible = orderInRoteiro(sheetId, 'Palmilha · Fibra')
          || orderInRoteiro(sheetId, 'Palmilha · Forração')
          || orderInRoteiro(sheetId, 'Corte Palmilha')
          || orderInRoteiro(sheetId, 'Corte Forração');
      } else if (sector === 'Aviamento') {
        eligible = orderInRoteiro(sheetId, sector);
      }

      const refLabel = order.reference_code || order.reference_name || '';
      const colorLower = (order.color || '').toLowerCase();
      const variants = sheetId ? (variantsByRef.get(sheetId) || []) : [];
      const exactVariant = variants.find((v: any) => (v.color || '').toLowerCase() === colorLower);
      const imageUrl = exactVariant?.image_url
        || variants.find((v: any) => v.image_url)?.image_url
        || (sheetId ? tsImageByRef.get(sheetId) : null)
        || null;

      const pv = order.sale_order_number || null;
      let materialLabel: string | null = null;
      if (sector === 'Palmilha') {
        materialLabel = resolveOrderLiningMaterial(order, sheetId) || null;
      }

      return {
        opNumber: String(order.op_number || ''),
        pvLabel: pv,
        clientName: pv ? (clientNameByPv.get(pv) || null) : null,
        referenceLabel: refLabel || null,
        color: order.color || null,
        materialLabel,
        imageUrl,
        totalPairs: Number(order.total_pairs) || 0,
        grid: (order.grid ?? null) as Record<string, number> | null,
        eligible,
      };
    });
    return assignBatchCounters(buildCartaoCaixaCards({
      sectorName: sector,
      // Palmilha: sem Origem no cartão.
      sectorDisplayLabel: sector === 'Palmilha' ? '' : sectorLabel(sector),
      orders: inputs,
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caixaSector, needCaixaCards, printOrders, sheetById, liningFlagLookup, variantsByRef, tsImageByRef, sheetMaterialsByRef, clientNameByPv]);

  const cartaoCaixaPages = useMemo(
    () => chunkCaixaPages(cartaoCaixaCards, CAIXA_TRANSPORTE_PER_PAGE),
    [cartaoCaixaCards],
  );

  // ── Pacote da OP: Palmilha A4 → Fardo → Caixa num PDF só ──────────────────
  // Inventário = o que já está calculado/medido nesta tela. Nada é gravado.
  const pacoteInventario = useMemo((): PacoteInventario => ({
    palmilhaFolhas: pacoteFolhasPalmilha,
    fardoCartoes: needFardoCards ? cartaoFisicoCards.length : 0,
    caixaFichas: needCaixaCards ? cartaoCaixaCards.map((card) => card.fichasNaCaixa) : [],
  }), [pacoteFolhasPalmilha, needFardoCards, needCaixaCards, cartaoFisicoCards, cartaoCaixaCards]);
  const pacoteInventarioKey = `${pacoteInventario.palmilhaFolhas}|${pacoteInventario.fardoCartoes}|${pacoteInventario.caixaFichas.join(',')}`;
  // Inventário mudou (OPs/setores/folhas) → volta a "tudo marcado".
  useEffect(() => { setPacoteSel(null); }, [pacoteInventarioKey]);
  // A contagem de folhas vem do DOM já paginado (PaginatedSheet).
  useEffect(() => {
    if (!isA4 || !palmilhaInSectors) {
      setPacoteFolhasPalmilha(0);
      return;
    }
    setPacoteFolhasPalmilha(contarFolhasPalmilha(document));
  });
  const pacoteSelecaoEfetiva = useMemo(
    () => normalizarSelecao(pacoteInventario, pacoteSel ?? selecaoCompleta(pacoteInventario)),
    [pacoteInventario, pacoteSel],
  );
  const pacotePlano = useMemo(
    () => buildPacotePlano(pacoteInventario, pacoteSelecaoEfetiva),
    [pacoteInventario, pacoteSelecaoEfetiva],
  );
  const pacoteContexto = useMemo(() => {
    const pvs = [...new Set(printOrders.map((o: { sale_order_number?: string }) => o.sale_order_number).filter(Boolean))];
    const ops = [...new Set(printOrders.map((o: { op_number?: string }) => o.op_number).filter(Boolean))];
    const head = (list: unknown[]) => (list.length > 2 ? `${list.slice(0, 2).join(', ')} +${list.length - 2}` : list.join(', '));
    return [head(pvs), head(ops)].filter(Boolean).join(' · ');
  }, [printOrders]);

  const printPacote = async () => {
    if (pacoteGerando) return;
    const plano = pacotePlano;
    if (plano.totalFolhas === 0) {
      toast.error('Nada marcado para imprimir. Marque ao menos uma folha ou cartão.');
      return;
    }
    setPacoteGerando(true);
    try {
      const palmilhaHtml = clonarPalmilhaHtml(document, plano.itens.palmilha);
      if (plano.itens.palmilha.length > 0 && !palmilhaHtml) {
        toast.error('Não encontrei as fichas Palmilha na tela. Aguarde a conferência terminar e tente de novo.');
        setPrintTabStage(printTabRef.current, 'preparing', 'Não encontrei as fichas Palmilha na tela.');
        return;
      }
      const fardoPages = reempacotar(
        escolherPorIndice(cartaoFisicoCards, plano.itens.fardo),
        CARTAO_FISICO_PER_PAGE,
      ).map((page) => [...page]);
      const caixaPages = reempacotar(
        escolherPorIndice(cartaoCaixaCards, plano.itens.caixa),
        CAIXA_TRANSPORTE_PER_PAGE,
      ).map((page) => [...page]);
      // Monta o documento fora da tela e serializa o DOM pronto — mesmo caminho
      // do "Gerar PDF" das fichas, só que com @page nomeado (retrato + paisagem).
      flushSync(() => setPacoteJob({ palmilhaHtml, fardoPages, caixaPages, selo: plano.selo }));
      await waitForPrintAssets();
      const root = document.querySelector<HTMLElement>('[data-op-package-root]');
      if (!root) {
        toast.error('Não consegui montar o pacote para impressão.');
        return;
      }
      await printHtmlAsPdf(serializeForPdf(root, 'Pacote da OP'), {
        filename: `pacote-op-${new Date().toISOString().slice(0, 10)}${plano.parcial ? '-2via' : ''}`,
        title: 'Pacote da OP',
        // Orientação vem do @page nomeado de cada trecho (preferCSSPageSize).
        landscape: false,
        target: printTabRef.current,
      });
    } finally {
      try { flushSync(() => setPacoteJob(null)); } catch { setPacoteJob(null); }
      printTabRef.current = null;
      setPacoteGerando(false);
    }
  };

  // ── Cartão do Montador: códigos persistidos na RPC idempotente ────────────
  const montadorOrderIds = useMemo(
    () => printOrders.map((order: { id?: string; op_id?: string }) => String(order.id || order.op_id || '')).filter(Boolean),
    [printOrders],
  );
  const {
    data: fichaCartoesRows = [],
    isLoading: fichaCartoesLoading,
    isError: fichaCartoesError,
    error: fichaCartoesErrorObj,
    refetch: refetchFichaCartoes,
  } = useEnsureFichaCartoes(montadorOrderIds, isCartaoMontador);

  const cartaoMontadorCards = useMemo(() => {
    if (!isCartaoMontador) return [];
    const metaById = new Map<string, (typeof printOrders)[number]>();
    for (const order of printOrders) {
      const id = String(order.id || order.op_id || '');
      if (id) metaById.set(id, order);
    }
    return (fichaCartoesRows as FichaCartaoRow[]).map((row) => {
      const order = metaById.get(row.order_id);
      const pv = row.sales_order_number || order?.sale_order_number || '';
      return {
        ...row,
        opNumber: row.op_number || order?.op_number || '',
        pvLabel: pv || undefined,
        clientName: (order?.client_name || (pv ? clientNameByPv.get(pv) : '') || '') || undefined,
        referenceLabel: [order?.reference_code, order?.reference_name].filter(Boolean)[0] || undefined,
        color: order?.color || undefined,
      };
    });
  }, [isCartaoMontador, fichaCartoesRows, printOrders, clientNameByPv]);

  const cartaoMontadorPages = useMemo(
    () => chunkCartaoMontadorPages(cartaoMontadorCards),
    [cartaoMontadorCards],
  );

  // Total de folhas físicas do maço (cartão/caixa = wrappers; A4 = nós .pagi-page).
  const documentPageTotal = isCaixa
    ? cartaoCaixaPages.length
    : isCartao
      ? cartaoFisicoPages.length
      : isCartaoMontador
        ? cartaoMontadorPages.length
        : a4PageTotal;
  const pageRange = useMemo(
    () => clampPageRange(
      pageFrom,
      pageTo ?? Math.max(1, documentPageTotal),
      Math.max(1, documentPageTotal),
    ),
    [pageFrom, pageTo, documentPageTotal],
  );
  // Faixa aplicada ANTES do reverse-print — só estas folhas entram no DOM.
  const cartaoFisicoPagesInRange = useMemo(
    () => cartaoFisicoPages.slice(pageRange.from - 1, pageRange.to),
    [cartaoFisicoPages, pageRange.from, pageRange.to],
  );
  const cartaoCaixaPagesInRange = useMemo(
    () => cartaoCaixaPages.slice(pageRange.from - 1, pageRange.to),
    [cartaoCaixaPages, pageRange.from, pageRange.to],
  );
  const cartaoMontadorPagesInRange = useMemo(
    () => cartaoMontadorPages.slice(pageRange.from - 1, pageRange.to),
    [cartaoMontadorPages, pageRange.from, pageRange.to],
  );

  // Reset De/Até → Todas ao mudar setores (modo já reseta em setCartaoMode).
  useEffect(() => {
    setPageFrom(1);
    setPageTo(null);
  }, [sectorsKey]);

  // Clampa se o total encolheu e a faixa ficou inválida.
  useEffect(() => {
    if (documentPageTotal <= 0) return;
    setPageFrom((f) => {
      const next = clampPageRange(f, pageTo ?? documentPageTotal, documentPageTotal);
      return next.from;
    });
    setPageTo((t) => {
      if (t == null) return null;
      const next = clampPageRange(pageFrom, t, documentPageTotal);
      return next.to >= documentPageTotal && next.from === 1 ? null : next.to;
    });
  // Só reage a mudança de total — não a cada digitação.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentPageTotal]);

  const selectAllPages = () => {
    setPageFrom(1);
    setPageTo(null);
  };

  const pageRangeIsAll = pageRange.from === 1 && pageRange.to === Math.max(1, documentPageTotal);
  const pageRangeLabel = documentPageTotal <= 0
    ? '—'
    : pageRangeIsAll
      ? `Todas as ${documentPageTotal}`
      : `Folhas ${pageRange.from}–${pageRange.to} de ${documentPageTotal}`;

  const validatePageRangeForPrint = (): boolean => {
    if (documentPageTotal <= 0) return true;
    const rawFrom = Number(pageFrom);
    const rawTo = pageTo == null ? documentPageTotal : Number(pageTo);
    if (
      !Number.isFinite(rawFrom) || !Number.isFinite(rawTo)
      || rawFrom < 1 || rawTo < rawFrom || rawTo > documentPageTotal
    ) {
      toast.error('Faixa de folhas inválida. Ajuste De/Até antes de imprimir.');
      return false;
    }
    return true;
  };

  // ── Contagem total de fichas que vão pra impressão ─────────────────────────
  // Soma as fichas de cada setor ATIVO. Cada componente memoizado já filtra
  // pelo activeSectors, então palmilhaGroups/silkMontageGroups/solagemData/
  // expedicaoGroups/reportBundle são vazios pra setores não-marcados.
  const sheetCount = useMemo(() => {
    if (isCaixa) return cartaoCaixaCards.length;
    if (isCartao) return cartaoFisicoCards.length;
    if (isCartaoMontador) return cartaoMontadorCards.length;
    let total = 0;
    if (activePalmilhaMode && (silkMontageGroups || []).length > 0) total += 1;
    if (activeSectors.has('Corte Palmilha') && palmilhaGroups.length > 0) total += 1;
    if (activeSectors.has('Solagem') && solagemData?.solagem && solagemData.solagem.bands.length > 0) total += 1;
    // Corte Cabedal: 1 maço contínuo por setor (vários grupos = 1 por referência).
    // Conta 1 se sobra alguma cor após requiresUpperCut (modelos 100% tiras
    // não entram; contar 1 habilitava print em branco).
    const smGroups = silkMontageGroups || [];
    const upperGroups = upperSectorGroups || [];
    if (activeSectors.has('Corte Cabedal') && upperGroups.some(g =>
      g.colorGroups.some(cg => cg.requiresUpperCut === true))) total += 1;
    // Fluxo contínuo por setor (2026-06-12): Corte Forração, Costura*, Silk,
    // Aviamento, Montagem e Acabamento agora imprimem UM maço por setor
    // (header agregado + sub-header por grupo) — cada um conta 1 ficha
    // quando tem ao menos um grupo válido.
    if (!activePalmilhaMode && activeSectors.has('Corte Forração') && smGroups.some(g =>
      g.colorGroups.some(cg => cg.requiresLiningCut === true && opsInRoteiro(cg.opNumbers, 'Corte Forração')))) total += 1;
    // Mapeamento de roteiro: Acabamento Palmilha testa 'Costura'.
    // Costura Cabedal testava 'Corte Cabedal' — resíduo da era do proxy, quando os
    // dois setores de costura ainda não existiam separados (split na migration
    // 20261001120000). O RENDER já usa a identidade (`roteiroSectorFor = s => s`);
    // só esta contagem ficou pra trás. Medido no banco: das 52 fichas técnicas
    // NENHUMA tem 'Corte Cabedal' em production_sectors e 16 têm 'Costura Cabedal'
    // sem ele — o teste era FALSE pra 100% das fichas, então o setor nunca somava e
    // `sheetCount === 0` desabilitava os dois botões de imprimir (2921/2924).
    if (activeSectors.has('Acabamento Palmilha') && smGroups.some(g =>
      g.colorGroups.some(cg => opsInRoteiro(cg.opNumbers, 'Costura')))) total += 1;
    if (activeSectors.has('Costura Cabedal') && (costuraCabedalGroups || []).some(g =>
      g.colorGroups.some(cg => cg.requiresUpperSewing === true && opsInRoteiro(cg.opNumbers, 'Costura Cabedal')))) total += 1;
    if (activeSectors.has('Aviamento') && (aviamentoGroups || []).some(g =>
      g.colorGroups.some(cg => opsInRoteiro(cg.opNumbers, 'Aviamento')))) total += 1;
    if (activeSectors.has('Silk') && smGroups.some(g =>
      g.colorGroups.some(cg => opsInRoteiro(cg.opNumbers, 'Silk')))) total += 1;
    if (activeSectors.has('Montagem') && groupedWorksheets
      && groupedWorksheets.some(g => orderInRoteiro(g.representative?.reference_id, 'Montagem'))) total += 1;
    // Colagem consolida por solado (1 ficha, igual à Solagem).
    if (activeSectors.has('Colagem') && solagemData?.colagem && solagemData.colagem.bands.length > 0) total += 1;
    // Acabamento: 1 maço com sub-header por OP (B1: só OPs no roteiro).
    if (activeSectors.has('Acabamento') && acabamentoOrders.length > 0) total += 1;
    if (activeSectors.has('Expedição') && expedicaoGroups) total += expedicaoGroups.length;
    if (activeSectors.has('Relatório Gerencial') && reportBundle) total += 1;
    return total;
    // opsInRoteiro/orderInRoteiro são closures recriadas a cada render — fora
    // das deps de propósito (mesmo padrão dos memos vizinhos); os dados que
    // elas leem chegam via silkMontageGroups/upperSectorGroups/groupedWorksheets.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCaixa, isCartao, isCartaoMontador, cartaoCaixaCards, cartaoFisicoCards, cartaoMontadorCards, activeSectors, activePalmilhaMode, palmilhaGroups, solagemData, silkMontageGroups, upperSectorGroups, costuraCabedalGroups, aviamentoGroups, groupedWorksheets, acabamentoOrders.length, expedicaoGroups, reportBundle]);

  const today = new Date().toLocaleDateString('pt-BR');
  const printPairCount = printOrders.reduce((total, order) => total + (Number(order.total_pairs) || 0), 0);
  const failedPrintQueryCount = failedQueries + (consumptionFailed ? 1 : 0);
  const hasAmbiguousConsumptionRouting = ambiguousConsumptionMaterials.length > 0;
  // Cartão físico / caixa não usam consumo de materiais — não esperam nem
  // bloqueiam por consumptionLoading / roteamento ambíguo.
  const skipConsumptionGate = isCartao || isCaixa || isCartaoMontador || purpose === 'expedicao';
  const printBlocked = activeSectors.size === 0
    || sheetCount === 0
    || initialQueriesLoading
    || (isCartaoMontador && (fichaCartoesLoading || fichaCartoesError))
    || (!skipConsumptionGate && consumptionLoading)
    || (skipConsumptionGate ? failedQueries > 0 : failedPrintQueryCount > 0)
    || (!skipConsumptionGate && hasAmbiguousConsumptionRouting);
  const printBlockedTitle = (isCartaoMontador && fichaCartoesLoading)
    ? 'Gerando os códigos únicos dos cartões…'
    : (isCartaoMontador && fichaCartoesError)
      ? (fichaCartoesErrorObj instanceof Error
        ? fichaCartoesErrorObj.message
        : 'Não foi possível gerar os códigos dos cartões. Tente de novo.')
    : (!skipConsumptionGate && consumptionLoading)
      ? 'O consumo dos materiais ainda está sendo calculado'
      : (skipConsumptionGate ? failedQueries > 0 : failedPrintQueryCount > 0)
        ? 'Consultas de dados falharam — recarregue a página antes de imprimir'
        : (!skipConsumptionGate && hasAmbiguousConsumptionRouting)
          ? 'Há materiais com mais de um setor configurado — corrija a ficha técnica antes de imprimir'
          : undefined;

  const formatModeKey = isCaixa ? `cx-${caixaSector}` : isCartao ? 'c' : isCartaoMontador ? 'm' : 'a4';
  const headerTitle = purpose === 'expedicao'
    ? 'Ficha de conferência'
    : isCaixa
      ? `Caixa ${caixaSector || 'Palmilha'}`
      : isCartao
        ? 'Fardo'
        : isCartaoMontador
          ? 'Cartão do Montador'
          : 'Fichas de operador';
  const headerSubtitle = purpose === 'expedicao'
    ? 'Uma ficha por cliente/CNPJ, com todos os pedidos da impressão. Endereço, documentos e checklist de saída para conferir na bancada.'
    : isCaixa
      ? 'Caixa de transporte por OP — até 6 cartões por A4 paisagem (parcial incluso).'
      : isCartao
        ? (fardoRemainderPairs > 0
          ? `Um cartão por corrugado cheio (12/15/18), por OP. ${fardoRemainderPairs.toLocaleString('pt-BR')} par${fardoRemainderPairs === 1 ? '' : 'es'} de sobra sem cartão.`
          : 'Um cartão por corrugado cheio (12/15/18), por OP — acompanha o fardo na saída do setor.')
        : isCartaoMontador
          ? 'Um cartão por ficha cheia (12/15/18) e um cartão da sobra quando houver. Código único persistido — reimprimir reutiliza o mesmo código.'
          : 'Revise a rota e o conteúdo antes de emitir o arquivo.';
  const countLabel = (isCartao || isCaixa || isCartaoMontador) ? 'CARTÕES' : 'FICHAS';

  return (
    <PrintPageRangeProvider
      key={`${formatModeKey}-${sectorsKey}`}
      from={pageRange.from}
      to={pageRange.to}
      onDocumentPageCount={onA4PageTotal}
    >
    {/* print:p-0 print:space-y-0 — sem isso o p-6 (24px) + a margem do
       space-y-6 na .print-area (o <style> é irmão anterior) somavam ~13mm
       de deslocamento ACIMA da primeira folha em print (visibility:hidden
       preserva layout; o reset de @media print só alcança body>div/main>div)
       → a 1ª página de TODO maço vazava o pé pra uma folha em branco. */}
    <div className="space-y-5 p-3 sm:p-6 print:p-0 print:space-y-0">
      <EtiquetaFardoElginDialog
        open={elginFardoOpen}
        onOpenChange={setElginFardoOpen}
        orderIds={montadorOrderIds}
        orders={printOrders.map((order: { id?: string; op_id?: string; op_number?: string; sale_order_number?: string; color?: string; reference_code?: string; reference_name?: string; grade?: Record<string, number> | null }) => ({
          id: String(order.id || order.op_id || ''),
          op_number: order.op_number,
          sale_order_number: order.sale_order_number,
          color: order.color,
          reference_code: order.reference_code,
          reference_name: order.reference_name,
          grade: order.grade || null,
        })).filter((o) => o.id)}
      />
      <style>{printStyles}</style>
      {/* Modo CARTÃO / CAIXA: A4 PAISAGEM. Injetado SÓ nesses modos porque
          troca a orientação do @page, que é global. */}
      {(isCartao || isCartaoMontador) && <style>{cartaoStyles}</style>}
      {includeFardoAppendix && <style>{fardoAppendixStyles}</style>}
      {isCaixa && <style>{caixaStyles}</style>}
      {includeCaixaAppendix && <style>{caixaAppendixStyles}</style>}

      {/* ── Painel de conferência (no-print) ── */}
      <section className="no-print relative z-30 border border-l-4 border-border border-l-primary bg-background shadow-sm md:sticky md:top-3">
        <div className="grid gap-4 p-4 lg:grid-cols-[minmax(260px,1fr)_auto_auto] lg:items-center">
          <div className="flex min-w-0 items-start gap-3">
            <Button variant="ghost" size="icon" onClick={onBack} aria-label="Voltar à seleção de OPs" className="shrink-0">
              <ArrowLeft className="h-4 w-4" weight="bold" />
            </Button>
            <div className="min-w-0">
              <p className="eyebrow">ETAPA 02 · CONFERÊNCIA</p>
              <h1 className="mt-0.5 font-display text-2xl uppercase leading-none tracking-wide">
                {headerTitle}
              </h1>
              <p className="mt-1 text-xs text-muted-foreground">
                {headerSubtitle}
              </p>
            </div>
          </div>

          <dl className="grid grid-cols-3 divide-x divide-border border-y border-border/70 py-2 lg:border-y-0 lg:py-0">
            <div className="px-3 text-center">
              <dt className="eyebrow">OPS</dt>
              <dd className="font-mono text-sm font-bold tabular-nums">{printOrders.length}</dd>
            </div>
            <div className="px-3 text-center">
              <dt className="eyebrow">PARES</dt>
              <dd className="font-mono text-sm font-bold tabular-nums">{printPairCount.toLocaleString('pt-BR')}</dd>
            </div>
            <div className="px-3 text-center">
              <dt className="eyebrow">{countLabel}</dt>
              <dd className="font-mono text-sm font-bold tabular-nums">{sheetCount}</dd>
            </div>
          </dl>

          <div className="flex flex-wrap items-center gap-2 lg:justify-end">
            <div className="inline-flex flex-wrap border border-border bg-muted/30 p-0.5" aria-label="Formato da prévia" hidden={purpose === 'expedicao'}>
              {purpose !== 'cartoes' && purpose !== 'expedicao' && (
              <button
                type="button"
                onClick={() => setFormatA4()}
                aria-pressed={isA4}
                className={`inline-flex h-8 items-center gap-1.5 px-3 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${isA4 ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
                title="Ficha de operador em A4"
              >
                <FileText className="h-3.5 w-3.5" /> Ficha A4
              </button>
              )}
              <button
                type="button"
                onClick={() => setFormatFardo()}
                aria-pressed={isCartao}
                className={`inline-flex h-8 items-center gap-1.5 px-3 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${isCartao ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
                title="Fardo: 1 cartão por corrugado cheio (12/15/18), recortável em A4 horizontal"
              >
                <Cards className="h-3.5 w-3.5" /> Fardo
              </button>
              <button
                type="button"
                onClick={() => setFormatCaixa(caixaSector && isCaixaTransporteSector(caixaSector) ? caixaSector : 'Palmilha')}
                aria-pressed={isCaixa}
                className={`inline-flex h-8 items-center gap-1.5 px-3 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${isCaixa ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
                title="Caixa de transporte: Palmilha (15 fichas/caixa), Costura Cabedal (30→Aviamento), Aviamento (30→Colagem)"
              >
                <Cards className="h-3.5 w-3.5" /> Caixa
              </button>
              <button
                type="button"
                onClick={() => setFormatMontador()}
                aria-pressed={isCartaoMontador}
                className={`inline-flex h-8 items-center gap-1.5 px-3 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${isCartaoMontador ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
                title="Cartão do Montador: 1 cartão por ficha (12/15/18) + sobra, com código único e QR, recortável em A4 horizontal (15/folha)"
              >
                <QrCode className="h-3.5 w-3.5" /> Cartão do Montador
              </button>
            </div>

            {(isCartao || isCartaoMontador || (purpose === 'cartoes' && isCaixa)) && (
              <button
                type="button"
                onClick={() => setElginFardoOpen(true)}
                disabled={montadorOrderIds.length === 0}
                className="inline-flex h-9 items-center gap-1.5 border border-border px-3 text-xs font-semibold text-foreground transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                title="Gera o .zpl das etiquetas térmicas 50×30 (par palmilha + montador) para a Elgin L42 Pro."
              >
                <Barcode className="h-3.5 w-3.5" /> Etiquetas do fardo (Elgin)
              </button>
            )}
            {purpose === 'cartoes' && (
              <button
                type="button"
                onClick={() => setPacoteOpen((v) => !v)}
                aria-pressed={pacoteOpen}
                data-testid="op-package-open"
                className={`inline-flex h-9 items-center gap-1.5 border px-3 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${pacoteOpen ? 'border-primary/40 bg-primary/10 text-primary' : 'border-border text-foreground hover:bg-muted/40'}`}
                title="Um único PDF na ordem Palmilha A4 (retrato) → Fardo → Caixa (paisagem). Permite reimprimir só uma parte, com o selo 2ª VIA."
              >
                <Layers className="h-3.5 w-3.5" /> Imprimir pacote da OP
              </button>
            )}

            {isA4 && palmilhaInSectors && (
              <div className="inline-flex flex-wrap items-center gap-2">
                <label
                  className="inline-flex h-9 cursor-pointer items-center gap-1.5 border border-border px-2 text-xs"
                  title="Mostra na prévia os cartões de palmilha já prontos (18/folha, com linhas de recorte). A impressão sai em A4 paisagem pelo botão ao lado — o PDF das fichas A4 não mistura orientação."
                >
                  <input
                    type="checkbox"
                    className="h-3.5 w-3.5 accent-primary"
                    checked={includePalmilhaFardo}
                    onChange={(e) => setIncludePalmilhaFardo(e.target.checked)}
                  />
                  <span className="font-semibold">Incluir cartões do fardo</span>
                  {includePalmilhaFardo && cartaoFisicoCards.length > 0 && (
                    <span className="font-mono tabular-nums text-muted-foreground">
                      {cartaoFisicoCards.length}·{cartaoFisicoPages.length} fl.
                    </span>
                  )}
                </label>
                <button
                  type="button"
                  onClick={setFormatFardoPalmilha}
                  disabled={cartaoFisicoCards.length === 0}
                  className="inline-flex h-9 items-center gap-1.5 border border-border px-3 text-xs font-semibold text-foreground transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                  title="Abre o formato Fardo já com todos os cartões de palmilha desta OP, prontos para recortar e colocar com a palmilha física."
                >
                  <Cards className="h-3.5 w-3.5" /> Imprimir cartões do fardo
                </button>
                <button
                  type="button"
                  onClick={() => setElginFardoOpen(true)}
                  disabled={montadorOrderIds.length === 0}
                  className="inline-flex h-9 items-center gap-1.5 border border-border px-3 text-xs font-semibold text-foreground transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                  title="Gera o .zpl das etiquetas térmicas 50×30 (par palmilha + montador) para a Elgin L42 Pro. Os cartões A4 do fardo continuam disponíveis."
                >
                  <Barcode className="h-3.5 w-3.5" /> Etiquetas do fardo (Elgin)
                </button>
                <button
                  type="button"
                  onClick={() => setPacoteOpen((v) => !v)}
                  aria-pressed={pacoteOpen}
                  data-testid="op-package-open"
                  className={`inline-flex h-9 items-center gap-1.5 border px-3 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${pacoteOpen ? 'border-primary/40 bg-primary/10 text-primary' : 'border-border text-foreground hover:bg-muted/40'}`}
                  title="Um único PDF na ordem Palmilha A4 (retrato) → Fardo → Caixa (paisagem). Permite reimprimir só uma parte, com o selo 2ª VIA."
                >
                  <Layers className="h-3.5 w-3.5" /> Imprimir pacote da OP
                </button>
                <label
                  className="inline-flex h-9 cursor-pointer items-center gap-1.5 border border-border px-2 text-xs"
                  title="Mostra na prévia os cartões que acompanham a caixa de 15 fichas de palmilha (6/folha, com linhas de recorte). A impressão sai em A4 paisagem pelo botão ao lado."
                >
                  <input
                    type="checkbox"
                    className="h-3.5 w-3.5 accent-primary"
                    checked={includePalmilhaCaixa}
                    onChange={(e) => setIncludePalmilhaCaixa(e.target.checked)}
                  />
                  <span className="font-semibold">Incluir cartões da caixa</span>
                  {includePalmilhaCaixa && cartaoCaixaCards.length > 0 && (
                    <span className="font-mono tabular-nums text-muted-foreground">
                      {cartaoCaixaCards.length}·{cartaoCaixaPages.length} fl.
                    </span>
                  )}
                </label>
                <button
                  type="button"
                  onClick={() => setFormatCaixa('Palmilha')}
                  disabled={cartaoCaixaCards.length === 0}
                  className="inline-flex h-9 items-center gap-1.5 border border-border px-3 text-xs font-semibold text-foreground transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                  title="Abre o formato Caixa já com todos os cartões de palmilha desta OP (1 cartão por caixa de 15 fichas), prontos para recortar e colocar na caixa física."
                >
                  <Package className="h-3.5 w-3.5" /> Imprimir cartões da caixa
                </button>
              </div>
            )}

            <div
              className="inline-flex h-9 items-center gap-1.5 border border-border px-2 text-xs"
              title="Folhas físicas do maço (prévia = impressão = PDF)"
            >
              <span className="font-semibold text-muted-foreground">Folhas</span>
              <label className="sr-only" htmlFor="print-page-from">De</label>
              <input
                id="print-page-from"
                type="number"
                min={1}
                max={Math.max(1, documentPageTotal)}
                value={pageRange.from}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  setPageFrom(Number.isFinite(n) ? n : 1);
                  if (pageTo == null) setPageTo(documentPageTotal || 1);
                }}
                className="h-7 w-12 border border-border bg-background px-1.5 text-center font-mono text-xs tabular-nums text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              <span className="text-muted-foreground">–</span>
              <label className="sr-only" htmlFor="print-page-to">Até</label>
              <input
                id="print-page-to"
                type="number"
                min={1}
                max={Math.max(1, documentPageTotal)}
                value={pageRange.to}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  setPageTo(Number.isFinite(n) ? n : 1);
                }}
                className="h-7 w-12 border border-border bg-background px-1.5 text-center font-mono text-xs tabular-nums text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              <button
                type="button"
                onClick={selectAllPages}
                className="px-1.5 font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Todas
              </button>
              <span className="hidden font-mono text-[10px] tabular-nums text-muted-foreground sm:inline">
                {pageRangeLabel}
              </span>
            </div>

            <button
              type="button"
              onClick={toggleReverseOutput}
              aria-pressed={effectiveReverseOutput}
              title={effectiveReverseOutput
                ? 'Ligado: emite da última página para a primeira, adequado à impressora que empilha com a face para cima (Palmilha no topo da pilha).'
                : 'Desligado: emite na ordem normal do documento.'}
              className={`inline-flex h-9 items-center gap-1.5 border px-3 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${effectiveReverseOutput ? 'border-primary/40 bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:text-foreground'}`}
            >
              <ArrowsClockwise className="h-3.5 w-3.5" /> Inverter saída
              {effectiveReverseOutput && <Check className="h-3.5 w-3.5" weight="bold" />}
            </button>

            {!coarsePointer && (
              <Button
                variant="outline"
                onClick={() => { void printInBrowser(); }}
                className="gap-2"
                disabled={printBlocked || preparingNativePrint || generatingPdf}
                title={printBlockedTitle || 'Abre o diálogo do navegador. Você pode imprimir ou escolher “Salvar como PDF”.'}
              >
                {preparingNativePrint || initialQueriesLoading || (!skipConsumptionGate && consumptionLoading)
                  ? <Loader2 className="h-4 w-4 animate-spin" />
                  : <Printer className="h-4 w-4" />}
                Imprimir
              </Button>
            )}
            <Button
              onClick={() => { printTabRef.current = openPrintTab(); void printWith(); }}
              className="gap-2"
              disabled={printBlocked || preparingNativePrint || generatingPdf}
              title={printBlockedTitle || (coarsePointer
                ? 'Gera um PDF padronizado no servidor, indicado para celular e tablet.'
                : 'Gera o mesmo PDF do servidor Chromium (idêntico ao do celular). Preferível ao “Salvar como PDF” do Chrome.')}
            >
              {generatingPdf || initialQueriesLoading || (!skipConsumptionGate && consumptionLoading) ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}
              Gerar PDF
            </Button>
          </div>
        </div>

        {(skipConsumptionGate ? failedQueries > 0 : failedPrintQueryCount > 0) && (
          <div className="flex items-start gap-2 border-y border-destructive/30 bg-destructive/10 px-4 py-2.5 text-xs text-destructive" role="alert">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" weight="fill" />
            <span><strong>{(skipConsumptionGate ? failedQueries : failedPrintQueryCount)} consulta{(skipConsumptionGate ? failedQueries : failedPrintQueryCount) > 1 ? 's falharam' : ' falhou'}.</strong> Cliente, solado ou consumo podem sair incompletos. Recarregue a página antes de emitir.</span>
          </div>
        )}

        {showOperatorA4 && consumptionLoading && (
          <div className="flex items-center gap-2 border-y border-border bg-muted/30 px-4 py-2.5 text-xs text-muted-foreground" role="status">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
            Calculando os materiais de cada setor. A emissão será liberada quando a conferência terminar.
          </div>
        )}

        {showOperatorA4 && hasAmbiguousConsumptionRouting && (
          <div className="flex items-start gap-2 border-y border-destructive/30 bg-destructive/10 px-4 py-2.5 text-xs text-destructive" role="alert">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" weight="fill" />
            <span>
              <strong>Destino de material conflitante.</strong> Estes materiais aparecem em mais de um setor da mesma ficha: {' '}
              {ambiguousConsumptionMaterials.slice(0, 4).join(' · ')}
              {ambiguousConsumptionMaterials.length > 4 ? ` · +${ambiguousConsumptionMaterials.length - 4}` : ''}.
              {' '}Corrija o setor na ficha técnica antes de emitir.
            </span>
          </div>
        )}

        {/* 2º nível: chips de setor (A4 multi, Fardo multi, Caixa seleção única). */}
        {isCartaoMontador && (
          <div className="border-t border-border/70 px-4 py-3 text-xs text-muted-foreground">
            Setor: <span className="font-semibold text-foreground">Palmilha</span>
            {' — '}os cartõezinhos nascem na emissão desta gestão e o montador guarda um por ficha até o fim do pedido.
          </div>
        )}
        {!isCartaoMontador && purpose !== 'expedicao' && (
        <div className="border-t border-border/70 px-4 py-3">
          <div className="mb-2 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-primary" />
              <p className="text-xs font-bold uppercase tracking-wide">
                {isCaixa ? 'Setor da caixa' : isCartao ? 'Setores do fardo' : 'Rota de produção'}
              </p>
              <span className="font-mono text-[10px] text-muted-foreground">
                {isCaixa ? `1/${sectorChoices.length}` : `${activeSectors.size}/${sectorChoices.length}`}
              </span>
            </div>
            {!isCaixa && (
              <div className="flex items-center gap-1 text-xs">
                <button type="button" onClick={markAllSectors} className="px-2 py-1 font-semibold text-primary hover:underline">Todos</button>
                <span className="text-border">/</span>
                <button type="button" onClick={clearSectors} className="px-2 py-1 text-muted-foreground hover:text-foreground hover:underline">Limpar</button>
              </div>
            )}
          </div>
          <div className="overflow-x-auto pb-1">
            <div className="flex min-w-max" role="group" aria-label="Setores incluídos na impressão">
              {sectorChoices.map((sector, index) => {
                const active = isCaixa
                  ? caixaSector === sector
                  : activeSectors.has(sector);
                return (
                  <button
                    key={sector}
                    type="button"
                    onClick={() => toggleSector(sector)}
                    className={`group relative flex h-14 w-36 items-center gap-2 border-y border-r px-2.5 text-left transition-colors first:border-l focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${active ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background text-muted-foreground hover:bg-muted/50 hover:text-foreground'} ${isA4 && sector === 'Relatório Gerencial' ? 'ml-3 border-l' : ''}`}
                    aria-pressed={active}
                  >
                    <span className={`flex h-7 w-7 shrink-0 items-center justify-center border font-mono text-[10px] font-bold ${active ? 'border-primary-foreground/50' : 'border-border bg-muted/40'}`}>
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <span className="text-[11px] font-semibold leading-tight">{sectorLabel(sector)}</span>
                    {active && <Check className="absolute right-1.5 top-1.5 h-3 w-3" weight="bold" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
        )}

        {/* Foto grande por referência — só A4 · Aviamento, refs com imagem. */}
        {showAviamentoHeroToolbar && (
          <div className="border-t border-primary/30 bg-primary/5 px-4 py-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <p className="text-xs font-bold uppercase tracking-wide">Foto do produto</p>
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {heroPhotoRefKeys.size}/{aviamentoHeroEligible.length}
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  Marcado = foto grande na ficha de Aviamento (ajuda o operador a ver o modelo).
                </p>
              </div>
              <div className="flex items-center gap-1 text-xs">
                <button
                  type="button"
                  onClick={markAllHeroPhotos}
                  className="px-2 py-1 font-semibold text-primary hover:underline"
                >
                  Todas
                </button>
                <span className="text-border">/</span>
                <button
                  type="button"
                  onClick={clearHeroPhotos}
                  className="px-2 py-1 text-muted-foreground hover:text-foreground hover:underline"
                >
                  Nenhuma
                </button>
              </div>
            </div>
            <div
              className="flex max-h-48 flex-col gap-1 overflow-y-auto"
              role="group"
              aria-label="Referências com foto grande na ficha de Aviamento"
            >
              {aviamentoHeroEligible.map((ref) => {
                const active = heroPhotoRefKeys.has(ref.key);
                return (
                  <label
                    key={ref.key}
                    className={`flex h-9 w-full cursor-pointer items-center gap-2 border px-3 text-xs transition-colors focus-within:ring-2 focus-within:ring-ring ${active ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background text-muted-foreground hover:bg-muted/40 hover:text-foreground'}`}
                  >
                    <input
                      type="checkbox"
                      checked={active}
                      onChange={() => toggleHeroPhotoRef(ref.key)}
                      className="h-3.5 w-3.5 shrink-0 accent-primary"
                    />
                    <span className="min-w-0 truncate font-semibold uppercase">{ref.label}</span>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        {/* Filtros de conteúdo: secundários à rota, mas sempre visíveis. */}
        <div className="flex flex-wrap items-start gap-x-6 gap-y-2 border-t border-border/70 bg-muted/20 px-4 py-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="eyebrow mr-1">FAIXA</span>
            {(['all', 'infantil', 'adulto'] as const).map(filter => (
              <button
                key={filter}
                type="button"
                onClick={() => setSizeFilter(filter)}
                className={`border px-2.5 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${sizeFilter === filter ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background text-muted-foreground hover:text-foreground'}`}
                aria-pressed={sizeFilter === filter}
              >
                {filter === 'all' ? 'Todas' : filter === 'infantil' ? 'Infantil' : 'Adulto'}
              </button>
            ))}
            {sizeFilter !== 'all' && (
              <span className="ml-1 text-[11px] text-warning">Grade mista entra inteira e recebe a tarja MISTO.</span>
            )}
          </div>
          {soleOptions.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="eyebrow mr-1">SOLADO</span>
              <button
                type="button"
                onClick={() => setSoleFilter(new Set())}
                className={`border px-2.5 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${soleFilter.size === 0 ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background text-muted-foreground hover:text-foreground'}`}
                aria-pressed={soleFilter.size === 0}
              >
                Todos
              </button>
              {soleOptions.map(sole => {
                const active = soleFilter.has(sole);
                return (
                  <button
                    key={sole}
                    type="button"
                    onClick={() => setSoleFilter(previous => {
                      const next = new Set(previous);
                      if (next.has(sole)) next.delete(sole); else next.add(sole);
                      return next;
                    })}
                    className={`border px-2.5 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${active ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background text-muted-foreground hover:text-foreground'}`}
                    aria-pressed={active}
                  >
                    {sole}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {((showOperatorA4 && palmilhaInSectors) || purpose === 'cartoes') && pacoteOpen && (
        <PacoteOpPrintPanel
          inventario={pacoteInventario}
          selecao={pacoteSelecaoEfetiva}
          onSelecaoChange={setPacoteSel}
          plano={pacotePlano}
          gerando={pacoteGerando}
          contexto={pacoteContexto}
          onImprimir={() => { printTabRef.current = openPrintTab(); void printPacote(); }}
        />
      )}

      {isCartaoMontador && (fichaCartoesLoading || fichaCartoesError) && (
        <div className="no-print flex items-center justify-between gap-3 border border-border bg-muted/30 px-4 py-3 text-sm">
          <p className="min-w-0 text-foreground">
            {fichaCartoesLoading
              ? 'Gerando os códigos únicos dos cartões no banco (reimpressão reutiliza os mesmos códigos)…'
              : printBlockedTitle}
          </p>
          {fichaCartoesError && (
            <Button type="button" variant="outline" size="sm" onClick={() => { void refetchFichaCartoes(); }}>
              Tentar de novo
            </Button>
          )}
        </div>
      )}

      {/* ── Print area ── */}
      <div className="worksheet-preview-shell">
      <div className={`print-area space-y-0${(isCartao || isCartaoMontador) ? ' cartao-grid' : ''}${isCaixa ? ' caixa-grid' : ''}`}>
      {/* Saída invertida (2026-07-24): durante o print, o provider liga a
          inversão nas páginas de cada PaginatedSheet e o ReversibleStack
          inverte a ordem dos maços de setor — juntos, reversão completa do
          documento página a página. No modo Cartão físico / Caixa os filhos
          top-level são wrappers `.cartao-page` / `.caixa-page` (chunk
          sequencial): inverter por FOLHA. Faixa De/Até já omitiu folhas fora
          do intervalo antes desta inversão. */}
      <ReversePrintContext.Provider value={printReversing}>
      <PrintOrderIdentityProvider value={orderIdentityByOp}>
      <PrintContinuityProvider key={`cont-${formatModeKey}-${sectorsKey}`}>
      <ReversibleStack reverse={printReversing}>

        {/* Cartão físico — 1 por corrugado cheio × OP × setor emissor.
            Fora de .page-break pra o CSS do modo cartão não esconder.
            Páginas = chunkPages sequencial; só a faixa De/Até no DOM. */}
        {isCartao && cartaoFisicoPagesInRange.map((pageCards, pageIdx) => (
          <FardoPage key={`cartao-page-${pageRange.from - 1 + pageIdx}`} cards={pageCards} />
        ))}

        {/* Caixa de transporte — 6 por A4 paisagem; parcial incluso. */}
        {isCaixa && cartaoCaixaPagesInRange.map((pageCards, pageIdx) => (
          <CaixaPage key={`caixa-page-${pageRange.from - 1 + pageIdx}`} cards={pageCards} />
        ))}

        {/* Cartão do Montador — 15 por A4 paisagem, com linha de recorte. */}
        {isCartaoMontador && cartaoMontadorPagesInRange.map((pageCards, pageIdx) => (
          <div key={`montador-page-${pageRange.from - 1 + pageIdx}`} className="cartao-page">
            {pageCards.map((card) => (
              <CartaoMontador
                key={card.id || `${card.order_id}-${card.ficha_index}-${card.codigo}`}
                codigo={card.codigo}
                opNumber={card.opNumber}
                pvLabel={card.pvLabel}
                clientName={card.clientName}
                referenceLabel={card.referenceLabel}
                color={card.color}
                fichaIndex={card.ficha_index}
                totalFichas={card.total_fichas}
                pares={card.pares}
                isSobra={card.is_sobra}
              />
            ))}
          </div>
        ))}

        {/* ── Palmilha unificada (Fibra + Forração) ── */}
        {showOperatorA4 && activePalmilhaMode && (() => {
          const smGroups = silkMontageGroups || [];
          if (smGroups.length === 0) return null;
          const opsNeedFibra = new Set<string>();
          const opsNeedForracao = new Set<string>();
          for (const order of expandedOrders) {
            const sheetId = order.reference_id;
            const op = order.op_number;
            if (!sheetId || !op) continue;
            if (orderInRoteiro(sheetId, 'Corte Fibra') && !isEffectiveReadyMade(sheetId, order.color)) {
              opsNeedFibra.add(String(op));
            }
            if (orderInRoteiro(sheetId, 'Corte Forração')) {
              opsNeedForracao.add(String(op));
            }
          }
          const built = buildPalmilhaUnifiedGroups({
            mode: activePalmilhaMode,
            soleGroups: smGroups,
            opsNeedFibra,
            opsNeedForracao,
            resolvePlateGroup: (opNumbers) => {
              for (const order of expandedOrders) {
                if (!opNumbers.includes(String(order.op_number))) continue;
                const mats = sheetMaterialsByRef.get(order.reference_id);
                if (mats?.insole) return mats.insole;
              }
              return '';
            },
            consumptionForOps: (opNumbers) => {
              const rows = consumptionForOpNumbers(opNumbers);
              return [
                ...filterConsumptionForSector(rows, 'Corte Fibra'),
                ...filterConsumptionForSector(rows, 'Corte Forração'),
              ].map(r => ({
                ...r,
                // Área da placa pra conversão dm²→placa no card
                ...(r.component === 'Palmilha' ? {} : {}),
              }));
            },
            clientNamesForPvs,
          });
          // Anexa areaDm2 nas plateOps
          for (const g of built.groups) {
            for (const c of g.cards) {
              c.plateOps = (c.plateOps || []).map(p => ({
                ...p,
                areaDm2: plateAreaByGroupName?.get((p.name || '').toLowerCase()) || 0,
              }));
            }
          }
          if (built.groups.length === 0) return null;
          return (
            <div className="page-break" {...{ [PACOTE_PALMILHA_ATTR]: PACOTE_PALMILHA_VALUE }}>
              <PalmilhaUnifiedWorkSheet
                mode={activePalmilhaMode}
                groups={built.groups}
                allSizes={built.allSizes}
                sizeBand={bandForOps(built.groups.flatMap(g => g.cards.flatMap(c => c.opNumbers || [])))}
              />
            </div>
          );
        })()}

        {/* ── Setores agrupados (Corte Cabedal, Acabamento Palmilha,
            Costura Cabedal, Aviamento por referência, Silk por solado) ──
            Corte Forração SAI deste loop quando o trio Palmilha está ativo
            (já saiu no bloco unificado acima). */}
        {showOperatorA4 && (() => {
          const smGroups = silkMontageGroups || [];
          const upperGroups = upperSectorGroups || [];
          const costuraGroups = costuraCabedalGroups || [];
          const aviGroups = aviamentoGroups || [];
          if (smGroups.length === 0 && upperGroups.length === 0 && costuraGroups.length === 0 && aviGroups.length === 0) return null;

          // Filtro por setor: cada setor precisa de critérios específicos.
          // Corte Forração: só cores cuja palmilha precisa de forração.
          // Corte Cabedal: só referências com consumo de cabedal; tiras podem
          // coexistir e seguem seu próprio fluxo.
          // Outros setores: renderizam tudo.
          // Pedido em 15/05/2026: cada setor mostrar SÓ as quantidades que
          // se aplicam a ele — antes ambos exibiam todas as cores, inflando
          // os números pra cortador.
          // Setor de FICHA → setor testado no roteiro (production_sectors).
          // Desde a divisão da costura em setores de fluxo reais (2026-10-01,
          // migration 20261001120000) o mapeamento é IDENTIDADE: 'Costura
          // Palmilha' e 'Costura Cabedal' existem no roteiro da ficha. Antes
          // eram camada só de impressão e precisavam de proxy ('Costura' e
          // 'Corte Cabedal'), o que fazia a ficha de Costura Cabedal sair pra
          // modelo errado. `sheetHasSector` ainda resolve o legado 'Costura'
          // pra palmilha, então ficha não migrada continua imprimindo.
          const roteiroSectorFor = (sector: GroupedSector): string => sector;

          const filterGroupForSector = (group: SoleSilkGroup, sector: GroupedSector): SoleSilkGroup | null => {
            // B1: exclui colorGroups cujas OPs NÃO têm o setor no roteiro
            // (production_sectors da ficha técnica). Vale pra TODOS os setores
            // agrupados; 'Corte Cabedal' é sub-etapa de Corte (não existe em
            // production_sectors), então não filtra por roteiro — segue só o
            // critério requiresUpperCut abaixo.
            let filtered = sector === 'Corte Cabedal'
              ? group.colorGroups
              : group.colorGroups.filter(cg => opsInRoteiro(cg.opNumbers, roteiroSectorFor(sector)));
            if (sector === 'Corte Forração') {
              filtered = filtered.filter(cg => cg.requiresLiningCut === true);
            } else if (sector === 'Corte Cabedal') {
              filtered = filtered.filter(cg => cg.requiresUpperCut === true);
            } else if (sector === 'Costura Cabedal') {
              // Só modelos cujo cabedal passa por costura (corte a fio = não).
              filtered = filtered.filter(cg => cg.requiresUpperSewing === true);
            }
            if (filtered.length === 0) return null;
            const totalPairs = filtered.reduce((s, g) => s + g.totalPairs, 0);
            // Spread preserva groupKind ('reference' do Aviamento) e clientNames.
            return { ...group, colorGroups: filtered, totalPairs };
          };

          // Renderiza os setores sole+cor MARCADOS, em ordem de fluxo de fábrica.
          // Quando Corte Forração E Corte Cabedal estão ambos marcados (default),
          // viram um relatório só na sequência — sub-etapas de Corte que rodam em
          // paralelo (regra confirmada pelo user em 15/05/2026: 'Corte Cabedal
          // deve estar no mesmo relatório que Corte Forração').
          // Silk VOLTOU pra esse fluxo em 2026-06-12 (pedido do dono): mesmo
          // agrupamento solado+cor do Corte Forração, layout compacto com a
          // logomarca resolvida (cliente → grupo econômico → solado → Squad).
          // Montagem continua por REF+COR via groupedWorksheets abaixo.
          // Aviamento (2026-06-12) renderiza de aviamentoGroups (1 ficha por
          // REFERÊNCIA, seções por cor) — mantém a posição no fluxo.
          const flowOrder: GroupedSector[] = activePalmilhaMode
            ? ['Corte Cabedal', 'Acabamento Palmilha', 'Costura Cabedal', 'Aviamento', 'Silk']
            : ['Corte Forração', 'Corte Cabedal', 'Acabamento Palmilha', 'Costura Cabedal', 'Aviamento', 'Silk'];
          const sectorsToRender: GroupedSector[] = flowOrder.filter(s => activeSectors.has(s));

          // Corte Cabedal (2026-09-23): por REFERÊNCIA — não funde modelos
          // distintos mesmo com a mesma cor/material (PV-00197). O agregado
          // "Todos os solados" / mergeColorsAcrossSoles foi REVOGADO.

          // Corte Forração (pedido user 09/06/2026): agrupar pela COR BASE DO
          // CALÇADO (= cor do produto = cor em que a forração é cortada) dentro
          // de cada solado. Itens de refs/tiras diferentes com a MESMA cor base
          // viram UMA linha (a ref é indiferente pro cortador); só o solado
          // separa as fichas. ANTES agrupava pela liningColor mapeada, que
          // ficava em branco ("NÃO CADASTRADA") — a cor da forração É a cor base.
          const mergeForracaoWithinSole = (group: SoleSilkGroup): SoleSilkGroup | null => {
            // B1: além do critério de forração, a OP precisa ter Corte
            // Forração no roteiro (production_sectors) da ficha dela.
            const filtered = group.colorGroups.filter(cg =>
              cg.requiresLiningCut === true && opsInRoteiro(cg.opNumbers, 'Corte Forração'));
            if (filtered.length === 0) return null;
            // Expande cada cor em 1 pseudo-grupo POR MATERIAL de forração
            // (2026-07-22). Cor com napa única → 1 entrada (idêntico ao
            // anterior). Cor com >1 napa (PV-00148 CAPUCCINO = Napa Soft +
            // Napa Madrid) → N entradas, pra o operador não cortar 2 napas
            // achando que é 1. A napa vira parte da chave de agrupamento e é
            // mostrada como chip no card.
            const expanded: SilkColorGroup[] = [];
            for (const cg of filtered) {
              const bd = cg.liningBreakdown;
              if (bd && bd.size > 1) {
                for (const lb of bd.values()) {
                  // Escopa as fotos/pares por MODELO à napa desta divisão — uma
                  // ref pertence a uma única napa (lining_material da ficha), então
                  // o card de cada napa só mostra os modelos dela.
                  const lbMatKey = (lb.material || '').trim().toUpperCase();
                  const allRefImages = cg.refImages || [];
                  const scoped = allRefImages.filter((ri: any) =>
                    (ri.liningMaterial || sheetMaterialsByRef.get(ri.sheetId || '')?.lining || '').trim().toUpperCase() === lbMatKey);
                  // Rede de segurança (31/07/2026): se o escopo por napa zerar a
                  // lista — ficha sem lining_material cadastrado, id ausente do
                  // lookup —, NÃO deixar cair na lista vazia. `collectCompactThumbs`
                  // trataria isso como "sem fotos por referência" e cairia no
                  // fallback escalar: UMA foto, sem legenda, num card que cobre
                  // vários modelos. Era exatamente o sintoma reportado no
                  // PV-00148 (OFF WHITE · NAPA SOFT, 132 pares = 3 refs, 1 foto).
                  // Mostrar as refs todas da cor erra por excesso e é visível;
                  // mostrar uma foto anônima erra por omissão e engana o cortador.
                  const matRefImages = scoped.length > 0 ? scoped : allRefImages;
                  const materialGroup = copyAllocatedPairs({
                    ...cg,
                    liningMaterial: lb.material || undefined,
                    refImages: matRefImages,
                    combinedGrid: { ...lb.combinedGrid },
                    knifeGrid: undefined,
                    aviamentoGrid: undefined,
                    baseGrid: lb.baseGrid ? { ...lb.baseGrid } : undefined,
                    baseGradeSum: lb.baseGradeSum,
                    fichas: lb.fichas,
                    mixedGrades: lb.mixedGrades,
                    corrugadosMistos: lb.corrugadosMistos,
                    fichasAproximadas: lb.fichasAproximadas,
                    totalPairs: lb.totalPairs,
                    opNumbers: [...lb.opNumbers],
                    pvNumbers: [...lb.pvNumbers],
                  }, lb);
                  expanded.push(materialGroup);
                }
              } else {
                const only = bd && bd.size === 1 ? Array.from(bd.values())[0] : null;
                if (only) {
                  expanded.push(copyAllocatedPairs({
                    ...cg,
                    liningMaterial: only.material || undefined,
                  }, only));
                } else {
                  expanded.push(cg);
                }
              }
            }
            const byColor = new Map<string, SilkColorGroup>();
            for (const cg of expanded) {
              const colorKey = (cg.color || '').trim().toUpperCase() || '∅';
              const matKey = (cg.liningMaterial || '').trim().toUpperCase();
              const materialKey = matKey ? `${colorKey}::${matKey}` : colorKey;
              const groupKey = `${materialKey}::${lotPartitionKey(cg.lotInfo)}`;
              const existing = byColor.get(groupKey);
              if (!existing) {
                const cloned = copyAllocatedPairs({
                  ...cg,
                  combinedGrid: { ...cg.combinedGrid },
                  knifeGrid: cg.knifeGrid ? { ...cg.knifeGrid } : undefined,
                  opNumbers: [...cg.opNumbers],
                  pvNumbers: cg.pvNumbers ? [...cg.pvNumbers] : [],
                  // PRESERVA as referências (31/07/2026). Isto era `refs: []`, e
                  // como o card compacto tira os chips de referência daqui, NENHUM
                  // card de Corte Forração jamais mostrou referência — em nenhum PV.
                  // O `refs: []` veio do agregado do Corte Cabedal (22/05/2026),
                  // onde o cortador corta a cor e a ref é indiferente; aqui é o
                  // oposto: o card funde N modelos e o operador precisa saber
                  // quais são pra conferir o que tem na mão (PV-00147: DS20 +
                  // DS22 + S-039 na mesma cor).
                  refs: [...(cg.refs || [])],
                  // Cópia PROFUNDA — as entradas de foto são mutadas (soma de
                  // pares no dedup abaixo); copiar os objetos evita corromper o
                  // array de origem (compartilhado com outros setores/renders).
                  refImages: (cg.refImages || []).map((ri: any) => ({ ...ri })),
                }, cg);
                byColor.set(groupKey, cloned);
              } else {
                existing.totalPairs += cg.totalPairs;
                mergeAllocatedPairs(ensureAllocatedPairs(existing), allocatedPairsOf(cg));
                for (const [size, qty] of Object.entries(cg.combinedGrid)) {
                  existing.combinedGrid[size] = (existing.combinedGrid[size] || 0) + qty;
                }
                if (cg.knifeGrid) {
                  existing.knifeGrid = existing.knifeGrid || {};
                  for (const [k, v] of Object.entries(cg.knifeGrid)) existing.knifeGrid[k] = (existing.knifeGrid[k] || 0) + v;
                }
                existing.fichas = (existing.fichas || 0) + (cg.fichas || 0);
                for (const op of cg.opNumbers) if (!existing.opNumbers.includes(op)) existing.opNumbers.push(op);
                if (cg.pvNumbers && existing.pvNumbers) {
                  for (const pv of cg.pvNumbers) if (!existing.pvNumbers.includes(pv)) existing.pvNumbers.push(pv);
                }
                // Junta as REFERÊNCIAS das cores fundidas (31/07/2026). Sem isto,
                // só as refs da primeira cor fundida sobreviveriam — e o card
                // ficaria identificando parte dos modelos que ele cobre.
                // Dedup por code-ou-name, mesma chave do acúmulo no builder
                // (há ficha com `code` vazio; ver o comentário lá).
                existing.refs = existing.refs || [];
                for (const r of (cg.refs || [])) {
                  const key = r.code || r.name;
                  if (key && !existing.refs.some((x: any) => (x.code || x.name) === key)) {
                    existing.refs.push({ ...r });
                  }
                }
                // Junta as fotos por referência das cores fundidas (dedup por
                // sheetId) — a faixa mostra 1 foto por ref da cor no card.
                existing.refImages = existing.refImages || [];
                for (const ri of (cg.refImages || [])) {
                  const found = existing.refImages.find((x: any) => x.sheetId === ri.sheetId);
                  if (found) {
                    (found as any).pairs = ((found as any).pairs || 0) + ((ri as any).pairs || 0);
                    (found as any).fichas = ((found as any).fichas || 0) + ((ri as any).fichas || 0);
                  } else existing.refImages.push({ ...ri });
                }
                // Ao fundir refs/tiras distintas numa mesma cor base, a grade
                // "por ficha" deixa de ter sentido único → marca mixed (a
                // worksheet omite a linha "Por Ficha × N", mantém o total).
                // O tally continua somando fichas; corrugados distintos entre
                // refs fundidas viram "corrugados mistos" no título (7º passe).
                existing.mixedGrades = true;
                if (cg.fichasAproximadas) existing.fichasAproximadas = true;
                if (cg.corrugadosMistos || existing.baseGradeSum !== cg.baseGradeSum) {
                  existing.corrugadosMistos = true;
                }
              }
            }
            const colorGroups = Array.from(byColor.values())
              .sort((a, b) => compareColors(a.color, b.color));
            return {
              ...group,
              colorGroups,
              totalPairs: colorGroups.reduce((s, g) => s + g.totalPairs, 0),
            };
          };

          // Enriquece um SoleSilkGroup com a razão social dos clientes dos
          // PVs. (O "Consumo Previsto" saiu das fichas de operador em
          // 2026-06-12 — só a ficha REDUZIDA ainda mostra consumo.)
          const withClientNames = (group: SoleSilkGroup): SoleSilkGroup => ({
            ...group,
            clientNames: clientNamesForPvs(group.colorGroups.flatMap(cg => cg.pvNumbers || [])),
          });

          // Ficha REDUZIDA do SoleSilk: 1 por solado, POR COR (cada cor = total +
          // mini-grade por número), grade agregada = soma das cores.

          // ── Fluxo contínuo por setor (2026-06-12, pedido do dono) ──
          // Em vez de 1 ficha (.page-break + header gigante) POR GRUPO, cada
          // setor vira UM PaginatedSheet com TODOS os grupos em sequência:
          // header agregado 1× + sub-header fino por grupo + cards + rodapé
          // por grupo. A faixa "N/TOTAL" do PaginatedSheet conta o maço
          // inteiro do setor; o sectorLabel é só o nome do setor.
          return sectorsToRender.flatMap(sectorName => {
            // Monta a lista de grupos do setor (mesmos filtros de antes).
            let groupsForSector: SoleSilkGroup[];
            if (sectorName === 'Corte Cabedal') {
              // Corte Cabedal (2026-09-23): por REFERÊNCIA — não funde modelos
              // no mesmo card de cor (PV-00197 LA01+SP201 OFF WHITE).
              groupsForSector = upperGroups
                .map(group => filterGroupForSector(group, 'Corte Cabedal'))
                .filter((g): g is SoleSilkGroup => g !== null);
            } else if (sectorName === 'Aviamento') {
              // Aviamento: grupos por REFERÊNCIA (sub-header por referência;
              // a foto do produto sai no 1º card de cada cor).
              groupsForSector = aviGroups
                .map(group => filterGroupForSector(group, 'Aviamento'))
                .filter((g): g is SoleSilkGroup => g !== null);
            } else if (sectorName === 'Costura Cabedal') {
              // Costura Cabedal (2026-09-23): por REFERÊNCIA — não funde modelos
              // no mesmo card de cor (PV-00197 LA01+SP201 OFF WHITE).
              groupsForSector = costuraGroups
                .map(group => filterGroupForSector(group, 'Costura Cabedal'))
                .filter((g): g is SoleSilkGroup => g !== null);
            } else if (sectorName === 'Corte Forração') {
              // Corte Forração: grupos por solado, cores fundidas pela COR
              // BASE do calçado (= cor em que a forração é cortada).
              groupsForSector = smGroups
                .map(group => mergeForracaoWithinSole(group))
                .filter((g): g is SoleSilkGroup => g !== null);
            } else {
              // Acabamento Palmilha / Silk: grupos por solado.
              groupsForSector = smGroups
                .map(group => filterGroupForSector(group, sectorName))
                .filter((g): g is SoleSilkGroup => g !== null);
            }
            if (groupsForSector.length === 0) return [];
            // Faixas P/M/G nas fichas de cabedal (Corte, Costura e Aviamento).
            // Cabeçalho da grade mostra o range de cada faixa (P 34-35).
            // facaRanges une as numerações por label entre as refs do maço
            // (override da ficha ou padrão global expandido). No Aviamento,
            // se não há aviamento_size_ranges / padrão próprio, herda as
            // facas de Corte para as três fichas usarem a mesma divisão.
            const isCabedalPmgSector = sectorName === 'Corte Cabedal'
              || sectorName === 'Costura Cabedal'
              || sectorName === 'Aviamento';
            const facaRanges: Record<string, string[]> | undefined = isCabedalPmgSector
              ? (() => {
                  const m = new Map<string, Set<string>>();
                  for (const order of expandedOrders) {
                    const sheetId = (order as any).reference_id;
                    if (!sheetId) continue;
                    const sheet = sheetById.get(sheetId);
                    if (sectorName === 'Corte Cabedal' && !requiresUpperCut(sheet)) continue;
                    const sizes = Object.keys(order.grid || {});
                    let ranges: Array<{ label: string; sizes: string[] }> | undefined;
                    if (sectorName === 'Aviamento') {
                      ranges = aviamentoRangesByRef.get(sheetId);
                      if ((!ranges || ranges.length === 0) && !aviamentoOptOutByRef.has(sheetId)
                          && Array.isArray(aviamentoDefaultBoundaries) && aviamentoDefaultBoundaries.length > 0) {
                        ranges = expandPmgByBoundaries(sizes, aviamentoDefaultBoundaries);
                      }
                      // Sem faixa própria de Aviamento: herda as facas de cabedal.
                      if ((!ranges || ranges.length === 0) && !aviamentoOptOutByRef.has(sheetId)) {
                        ranges = knifeRangesByRef.get(sheetId);
                        if ((!ranges || ranges.length === 0)
                            && !knifeOptOutByRef.has(sheetId)
                            && Array.isArray(knifeDefaultBoundaries) && knifeDefaultBoundaries.length > 0) {
                          ranges = expandFacasByBoundaries(sizes, knifeDefaultBoundaries);
                        }
                      }
                    } else {
                      ranges = knifeRangesByRef.get(sheetId);
                      if ((!ranges || ranges.length === 0)
                          && !knifeOptOutByRef.has(sheetId)
                          && Array.isArray(knifeDefaultBoundaries) && knifeDefaultBoundaries.length > 0) {
                        ranges = expandFacasByBoundaries(sizes, knifeDefaultBoundaries);
                      }
                    }
                    if (!ranges) continue;
                    for (const r of ranges) {
                      if (!m.has(r.label)) m.set(r.label, new Set());
                      for (const s of r.sizes) m.get(r.label)!.add(String(s));
                    }
                  }
                  if (m.size === 0) return undefined;
                  const out: Record<string, string[]> = {};
                  for (const [label, set] of m) out[label] = Array.from(set).sort((a, b) => parseInt(a) - parseInt(b));
                  return out;
                })()
              : undefined;
            // Enriquecimento por grupo: clientes + faixa etária (selo do
            // sub-header). Faixa agregada do setor vai no header.
            // Consumo (motor canônico = modal do PV) anexado nos setores de
            // corte E no Aviamento — a ficha filtra pelo componente: forro no
            // Corte Forração, cabedal no Corte Cabedal, e tiras (em metros) no
            // Aviamento (bloco "Consumo de Tiras · Metros" + "Total Geral" das
            // tiras de todas as fichas somadas). A fonte é a MESMA do modal do
            // PV/débito (strap_colors → metros = cm/par ÷ 100), então bate por
            // construção com o que a fábrica separa/consome.
            const enriched = groupsForSector.map(g => ({
              ...withClientNames(g),
              sizeBand: bandForOps(g.colorGroups.flatMap(cg => cg.opNumbers || [])),
              colorGroups: g.colorGroups.map(cg => ({
                ...cg,
                consumption: filterConsumptionForSector(
                  consumptionForOpNumbers(cg.opNumbers, allocatedPairsOf(cg)), sectorName),
              })),
            }));
            return [
              <div key={`${sectorName}-maco`} className="page-break">
                <SilkMontageWorkSheet
                  sectorLabel={sectorName}
                  groups={enriched}
                  sector={sectorName}
                  facaRanges={facaRanges}
                  sizeBand={bandForOps(enriched.flatMap(g => g.colorGroups.flatMap(cg => cg.opNumbers || [])))}
                  heroPhotoGroupKeys={sectorName === 'Aviamento' ? heroPhotoRefKeys : undefined}
                />
              </div>,
            ];
          });
        })()}

        {/* ── Guarda de reconciliação: bandas de solado vs pares do pedido ──
            B1: bandas agora são POR SETOR (roteiro pode divergir entre Solagem
            e Colagem), então a guarda também roda por setor.
            .page-break próprio (fix da revisão 2026-07-24): sem folha
            dedicada o aviso colava na folha do sibling SEGUINTE na emissão —
            com a Saída invertida esse sibling é a ÚLTIMA página do maço
            ANTERIOR (aviso impresso no topo da folha do setor errado, e a
            soma aviso+página cheia podia fragmentar com as metades trocadas
            na pilha). Folha própria = unidade página-alinhada que a inversão
            posiciona corretamente; custa 1 folha só quando há divergência. */}
        {showOperatorA4 && solagemData && ([['Solagem', solagemData.solagem], ['Colagem', solagemData.colagem]] as const)
          .filter((entry): entry is ['Solagem' | 'Colagem', NonNullable<typeof solagemData.solagem>] =>
            !!entry[1] && entry[1].grandTotal !== entry[1].expectedTotal)
          .map(([sec, d]) => (
          <div key={`reconc-${sec}`} className="page-break">
            <div
              className="keep-together"
              style={{ border: '2px solid #C00000', background: '#fff', padding: '8px 12px', margin: '8px 0',
                color: '#C00000', fontFamily: "'Fira Sans', sans-serif", fontSize: '13px', fontWeight: 700,
                WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' }}
            >
              ⚠ RECONCILIAÇÃO ({sec}): as bandas de solado somam {d.grandTotal} pares, mas as OPs do
              pedido somam {d.expectedTotal} (diferença de {Math.abs(d.grandTotal - d.expectedTotal)}).
              Verifique se alguma OP ficou fora de banda ou foi duplicada (lote).
            </div>
          </div>
        ))}

        {/* ── Colagem: consolidada por TIPO + COR do solado (igual à Solagem) ──
            Pedido user 2026-06-08: a ficha de operador de solado da Colagem deve
            SOMAR as cores de cabedal que compartilham o mesmo solado+cor do solado
            — antes dividia por ref+cor do cabedal (480 + 480), agora consolida
            (960). Reusa solagemData (bandas próprias do setor — roteiro B1). */}
        {showOperatorA4 && includesSector('Colagem') && (() => {
          const data = solagemData?.colagem;
          if (!data || data.bands.length === 0) return null;
          return <div className="page-break">
              <SolagemWorkSheet
                sector="Colagem"
                bands={data.bands.map(band => ({ ...band,
                  consumption: filterConsumptionForSector(consumptionForOpNumbers(band.opNumbers, allocatedPairsOf(band)), 'Colagem'),
                }))}
                allSizes={data.allSizes}
                grandTotal={data.grandTotal}
                sizeBand={bandForOps(data.bands.flatMap(b => b.opNumbers || []))}
                clientNames={clientNamesForPvs(data.bands.flatMap(b => b.pvNumbers || []))}
              />
            </div>;
        })()}

        {/* ── Setores agrupados por Ref + Cor: Montagem ──
            20/05/2026: Silk e Montagem por ref+cor (refs distintas nunca fundem).
            Colagem SAIU daqui em 2026-06-08 → consolida por solado (bloco acima).
            Silk SAIU em 2026-06-12 → agrupamento solado+cor compacto com a
            logomarca (silkMontageGroups, bloco de setores agrupados acima). */}
        {showOperatorA4 && groupedWorksheets && (['Montagem'] as const).flatMap((sectorName) => {
          if (!includesSector(sectorName)) return [];
          // B1: só imprime a ficha do setor pra grupos cuja ficha técnica tem
          // o setor no roteiro (production_sectors; null/[] = sem restrição).
          const sectorGroups = groupedWorksheets
            .filter((group) => orderInRoteiro(group.representative?.reference_id, sectorName));
          if (sectorGroups.length === 0) return [];
          // Foto via cascata: variante exata > variante "Preto" > images[0] master.
          const resolveGroupImage = (representative: any) => {
            const repColorLower = (representative.color || '').toLowerCase();
            const variantsList = variantsByRef.get(representative.reference_id) || [];
            const exactVariant = variantsList.find(v => (v.color || '').toLowerCase() === repColorLower);
            const pretoVariant = !exactVariant?.image_url
              ? variantsList.find(v => v.image_url && /^preto$/i.test((v.color || '').trim()))
              : null;
            const tsImage = tsImageByRef.get(representative.reference_id) || null;
            return { resolvedImageUrl: exactVariant?.image_url || pretoVariant?.image_url || tsImage, tsImage };
          };
          // ── Maço contínuo (2026-06-12): UM OperatorWorkSheet pro setor
          // inteiro — header agregado 1× + sub-header por grupo ref+cor. ──
          const items = sectorGroups.map((group) => {
            const { representative } = group;
            const { resolvedImageUrl, tsImage } = resolveGroupImage(representative);
            const syntheticOrder = {
              ...representative,
              // Sobrescreve variant.variant_image_url pra getProductImage usar
              variant: {
                ...(representative.variant || {}),
                variant_image_url: resolvedImageUrl || (representative.variant?.variant_image_url ?? null),
              },
              master: {
                ...(representative.master || {}),
                main_image_url: tsImage || (representative.master?.main_image_url ?? null),
              },
              // grid: passa a BASE (12p de 1 ficha) e o total real em total_pairs;
              // OperatorWorkSheet escala internamente e calcula fichas corretamente.
              // EXCEÇÃO grades mistas: a base da 1ª OP não representa o grupo
              // (infantil+adulta na mesma ref+cor) — passa a combinada e a
              // worksheet omite "Por Ficha" via prop mixedGrades.
              grid: group.mixedGrades ? group.combinedGrid : group.baseGrid,
              total_pairs: group.totalPairs,
              due_date: group.latestDueDate || representative.due_date,
              op_number: group.opNumbers[0],
            };
            const silk = getOrderSilk(representative);
            const { soleColor, insoleColor, insoleReadyMade, hasStraps } = getOrderColors(representative);
            // Sequência de tiras (TIRA 1, TIRA 2, ...) na ordem da ficha técnica.
            const strapsRaw = Array.isArray((representative as any).strap_colors)
              ? ((representative as any).strap_colors as Array<any>)
              : [];
            const strapColorsOrdered = operatorStrapSequence(strapsRaw);
            return {
              order: syntheticOrder,
              silk,
              soleColor,
              insoleColor,
              insoleReadyMade,
              hasStraps,
              strapColors: strapColorsOrdered,
              opNumbers: group.opNumbers,
              consumption: filterConsumptionForSector(consumptionForOpNumbers(group.opNumbers, allocatedPairsOf(group)), sectorName),
              sizeBand: bandForOps(group.opNumbers),
              clientName: clientNamesForPvs(group.pvNumbers).join(' · ') || undefined,
              mixedGrades: group.mixedGrades,
              // Resolução de corrugado AGREGADA do grupo (7º passe): a soma
              // de fichas das OPs é mais fiel que re-derivar do grid combinado
              // (ex.: 10×12 + 6×15 = 16 fichas, não 14×15). Booleans explícitos
              // pra worksheet NÃO cair no fallback interno quando o grupo já
              // resolveu (?? trataria undefined como "sem info").
              fichas: group.fichas > 0 ? group.fichas : undefined,
              corrugado: group.baseGradeSum > 0 ? group.baseGradeSum : undefined,
              corrugadosMistos: group.corrugadosMistos === true,
              fichasAproximadas: group.fichas > 0 ? group.fichasAproximadas === true : undefined,
            };
          });
          const allPvs = Array.from(new Set(sectorGroups.flatMap(g => g.pvNumbers || []).filter(Boolean)))
            .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
          return [
            <div key={`${sectorName.toLowerCase()}-maco`} className="page-break">
              <OperatorWorkSheet
                sectorLabel={sectorName}
                sector={sectorName}
                items={items}
                pvNumbers={allPvs}
                clientNames={clientNamesForPvs(allPvs)}
                sizeBand={bandForOps(sectorGroups.flatMap(g => g.opNumbers || []))}
              />
            </div>,
          ];
        })}

        {/* ── Solagem ──
            Renderizada DEPOIS de Colagem e Montagem (2026-07-24): a sequência
            de fábrica é Colagem (6) → Montagem (7) → Solagem (8), então a ficha
            do operador tem que sair nessa ordem. Antes a Solagem vinha ANTES de
            Colagem/Montagem — o maço saía com o último passo do solado na
            frente ("de trás pra frente"). Ordem canônica: SECTORS /
            CANONICAL_STAGE_ORDER / DISPLAY_SECTORS. */}
        {showOperatorA4 && includesSector('Solagem') && (() => {
          const data = solagemData?.solagem;
          if (!data || data.bands.length === 0) return null;
          return <div className="page-break">
              <SolagemWorkSheet
                bands={data.bands.map(band => ({ ...band,
                  consumption: filterConsumptionForSector(consumptionForOpNumbers(band.opNumbers, allocatedPairsOf(band)), 'Solagem'),
                }))}
                allSizes={data.allSizes}
                grandTotal={data.grandTotal}
                sizeBand={bandForOps(data.bands.flatMap(b => b.opNumbers || []))}
                clientNames={clientNamesForPvs(data.bands.flatMap(b => b.pvNumbers || []))}
              />
            </div>;
        })()}

        {/* ── Acabamento: pedido individual cliente-a-cliente, em maço único ──
            User pediu em 2026-05: 'Setor de acabamento não tem agrupamento
            nenhum, é o pedido individual cliente a cliente' — cada OP segue
            sendo um GRUPO próprio (sub-header por OP), mas desde 2026-06-12
            todas fluem CONTÍNUAS no mesmo maço do setor (sem ficha nova com
            header gigante por OP). Lot sizing: expandedOrders → OPs splitadas
            viram N grupos (1 por lote). B1: acabamentoOrders já filtradas
            pelo roteiro (production_sectors). */}
        {showOperatorA4 && includesSector('Acabamento') && (() => {
          if (acabamentoOrders.length === 0) return null;
          const resolveOrderImage = (order: any) => {
            const repColorLower = (order.color || '').toLowerCase();
            const variantsList = variantsByRef.get(order.reference_id) || [];
            const exactVariant = variantsList.find(v => (v.color || '').toLowerCase() === repColorLower);
            const pretoVariant = !exactVariant?.image_url
              ? variantsList.find(v => v.image_url && /^preto$/i.test((v.color || '').trim()))
              : null;
            const tsImage = tsImageByRef.get(order.reference_id) || null;
            return { resolvedImageUrl: exactVariant?.image_url || pretoVariant?.image_url || tsImage, tsImage };
          };
          // Pares/caixa do solado pra contagem de caixas no Acabamento.
          // Reusa EXATAMENTE a mesma fonte/lógica da Expedição (resolveSoleInfo):
          // grupo do solado RESOLVIDO (A1) + tipo de caixa do packaging_mode do PV
          // (colmeia/master = coletiva 12 padrão), via pairsPerVolumeForMode.
          // Acabamento agrupa por OP (não por loja), mas o solado é por-OP, então
          // a resolução é idêntica. Se não resolver grupo, omite (componente cai
          // no fallback 12 sozinho).
          const groupPackagingByIdAcab = new Map<string, any>();
          for (const g of soleGroupPackaging as any[]) {
            groupPackagingByIdAcab.set((g as any).id, g);
          }
          const resolveAcabPairsPerBox = (order: any): number | undefined => {
            const soleGroupId = resolveSoleForOrder(order.reference_id, order.color)?.groupId ?? null;
            if (!soleGroupId) return undefined;
            const grp = groupPackagingByIdAcab.get(soleGroupId);
            if (!grp) return undefined;
            const so = (saleOrders as any[]).find((s: any) => s.id === order.sale_order_id);
            const mode = (so as any)?.packaging_mode;
            const collType = collectiveTypeForMode(mode);
            const field = collType === 'master' ? 'pairs_per_box_master'
              : collType === 'colmeia' ? 'pairs_per_box_colmeia'
              : collType === 'fitilho' ? 'pairs_per_box_fitilho'
              : 'pairs_per_box_individual';
            const cadastrado = Number(grp[field]) || 0;
            return pairsPerVolumeForMode(mode, cadastrado);
          };
          const items = acabamentoOrders.map((order) => {
            const { resolvedImageUrl, tsImage } = resolveOrderImage(order);
            const syntheticOrder = {
              ...order,
              variant: {
                ...(order.variant || {}),
                variant_image_url: resolvedImageUrl || (order.variant?.variant_image_url ?? null),
              },
              master: {
                ...(order.master || {}),
                main_image_url: tsImage || (order.master?.main_image_url ?? null),
              },
            };
            const silk = getOrderSilk(order);
            const { soleColor, insoleColor, insoleReadyMade, hasStraps } = getOrderColors(order);
            const strapsRaw = Array.isArray((order as any).strap_colors)
              ? ((order as any).strap_colors as Array<any>)
              : [];
            const strapColorsOrdered = operatorStrapSequence(strapsRaw);
            const acabPairsPerBox = resolveAcabPairsPerBox(order);
            const opNumbers = [order.op_number].filter(Boolean);
            const allocatedPairsByOp = new Map<string, number>();
            addAllocatedPairs(
              allocatedPairsByOp,
              order.op_number,
              Number(order.total_pairs ?? order.quantity ?? 0),
            );
            return {
              order: syntheticOrder,
              silk,
              soleColor,
              insoleColor,
              insoleReadyMade,
              hasStraps,
              strapColors: strapColorsOrdered,
              // Só anexa quando o grupo do solado resolveu (senão omite e o
              // componente cai no fallback item.pairsPerBox ?? order.pairs_per_box ?? 12).
              ...(acabPairsPerBox != null ? { pairsPerBox: acabPairsPerBox } : {}),
              consumption: filterConsumptionForSector(consumptionForOpNumbers(
                opNumbers, allocatedPairsByOp), 'Acabamento'),
              opNumbers,
              clientName: clientNamesForPvs([(order as any).sale_order_number]).join(' · ') || undefined,
              lotInfo:
                (order as any)._total_lots && (order as any)._total_lots > 1
                  ? { number: (order as any)._lot_number, total: (order as any)._total_lots }
                  : undefined,
              sizeBand: bandForGrid((order as any).grid),
            };
          });
          const allPvs = Array.from(new Set(
            acabamentoOrders.map((o: any) => o.sale_order_number).filter(Boolean),
          )).sort((a, b) => String(b).localeCompare(String(a), undefined, { numeric: true })) as string[];
          return (
            <div key="acab-maco" className="page-break">
              <OperatorWorkSheet
                sectorLabel="Acabamento"
                sector="Acabamento"
                items={items}
                pvNumbers={allPvs}
                clientNames={clientNamesForPvs(allPvs)}
                sizeBand={bandForOps(acabamentoOrders.map((o: any) => o.op_number).filter(Boolean))}
              />
            </div>
          );
        })()}

        {/* ── Expedição: 1 ficha por cliente/CNPJ ── */}
        {showExpedicaoSheet && expedicaoGroups && expedicaoGroups.map((group) => (
          <div key={`exped-${group.client_id}`} className="page-break">
            <ExpedicaoWorkSheet sectorLabel={`Expedição · ${group.client_name}`} group={group} sizeBand={bandForOps(group.orders.map((o: any) => o.op_number).filter(Boolean))} />
          </div>
        ))}

        {/* ── Relatório Gerencial: 1 checklist da seleção (2026-10) ──
            Cabeçalho lista PV·razão; linhas REF+COR fundidas entre PVs.
            Sem R$ — visão de chão pra marcar à mão. */}
        {showOperatorA4 && includesSector('Relatório Gerencial') && reportBundle && (
          <div key="report-bundle" className="page-break">
            <ManagementReport
              sectorLabel="Relatório Gerencial"
              saleOrders={reportBundle.saleOrders}
              orders={reportBundle.reportOrders}
              date={today}
            />
          </div>
        )}
      </ReversibleStack>
      </PrintContinuityProvider>
      </PrintOrderIdentityProvider>
      </ReversePrintContext.Provider>
      </div>
      {includeFardoAppendix && cartaoFisicoPages.length > 0 && (
        <div className="fardo-appendix" data-fardo-appendix="" aria-label="Prévia dos cartões do fardo">
          <div className="fardo-appendix-banner">
            <strong>Cartões do fardo · Palmilha</strong>
            {' — '}
            {cartaoFisicoCards.length} cartão{cartaoFisicoCards.length === 1 ? '' : 's'} em {cartaoFisicoPages.length} folha{cartaoFisicoPages.length === 1 ? '' : 's'} (18/folha, com linhas de recorte).
            {' '}Não entram no PDF das fichas A4 (orientação diferente). Use «Imprimir cartões do fardo» — já saem prontos para recortar e colocar com a palmilha física.
          </div>
          {cartaoFisicoPages.map((pageCards, pageIdx) => (
            <FardoPage key={`fardo-appendix-${pageIdx}`} cards={pageCards} />
          ))}
        </div>
      )}
      {includeCaixaAppendix && cartaoCaixaPages.length > 0 && (
        <div className="caixa-appendix" data-caixa-appendix="" aria-label="Prévia dos cartões da caixa">
          <div className="fardo-appendix-banner">
            <strong>Cartões da caixa · Palmilha</strong>
            {' — '}
            {cartaoCaixaCards.length} cartão{cartaoCaixaCards.length === 1 ? '' : 's'} em {cartaoCaixaPages.length} folha{cartaoCaixaPages.length === 1 ? '' : 's'} (15 fichas/caixa, 6/folha, com linhas de recorte).
            {' '}Não entram no PDF das fichas A4. Use «Imprimir cartões da caixa» — já saem prontos para recortar e colocar na caixa física.
          </div>
          {cartaoCaixaPages.map((pageCards, pageIdx) => (
            <CaixaPage key={`caixa-appendix-${pageIdx}`} cards={pageCards} />
          ))}
        </div>
      )}
      </div>
      {pacoteJob && (
        <div
          className="no-print"
          aria-hidden="true"
          style={{ position: 'fixed', left: '-12000px', top: 0, width: '297mm', pointerEvents: 'none' }}
        >
          <PacoteOpDocument
            palmilhaHtml={pacoteJob.palmilhaHtml}
            fardoPages={pacoteJob.fardoPages}
            caixaPages={pacoteJob.caixaPages}
            selo={pacoteJob.selo}
            layoutStyles={fardoPageLayoutStyles + caixaPageLayoutStyles}
          />
        </div>
      )}
    </div>
    </PrintPageRangeProvider>
  );
};

export default PrintWorkSheetsPage;
