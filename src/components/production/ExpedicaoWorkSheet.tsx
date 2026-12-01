import React from 'react';
import { Truck, Package, MapPin, Phone, Receipt } from '@phosphor-icons/react';
import { adaptiveTableFont, floorSafeScale } from './worksheet/adaptiveFont';
import { thumbUrl } from '@/lib/imageThumb';
import { TallyBox } from './worksheet/TallyBox';
import { TALLY_SIZE } from './worksheet/density';
import { WorksheetHeader } from './worksheet/WorksheetHeader';
import { HeaderIdentification } from './worksheet/HeaderIdentification';
import { PaginatedSheet, type SheetBlock } from './worksheet/PaginatedSheet';
import { usePrintOrderIdentity } from './worksheet/PrintOrderIdentityContext';
import { pageIdentityForOps } from './worksheet/pageIdentity';
import { formatOpNumber } from './worksheet/stageOrder';
import {
  formatAddressLine, formatCnpj, formatIe, formatPhone,
  qrValueForPvs, uniquePvNumbers,
} from '@/lib/brDocuments';
import { summarizeExpedicaoEmbalagem } from '@/lib/expedicaoEmbalagem';

export interface ExpedicaoOrder {
  id: string;
  op_number?: string;
  reference_id?: string;
  reference_code?: string;
  reference_name?: string;
  color?: string;
  total_pairs: number;
  grid?: Record<string, number>;
  pairs_per_box?: number | null;
  sole_name?: string | null;
  /** URL da foto do produto (variante exata ou fallback). */
  image_url?: string | null;
  /** Modo de embalagem do PV desta OP (colmeia, individual_fitilho…). */
  packaging_mode?: string | null;
}

export interface ExpedicaoCustomerGroup {
  client_id: string;
  client_name: string;
  client_cnpj?: string | null;
  client_ie?: string | null;
  client_endereco?: string | null;
  client_numero?: string | null;
  client_complemento?: string | null;
  client_bairro?: string | null;
  client_city?: string | null;
  client_estado?: string | null;
  client_cep?: string | null;
  client_telefone?: string | null;
  sale_order_number?: string | null;
  /** Todos os PVs deste cliente/CNPJ nesta impressão (cabeçalho e QR). */
  sale_order_numbers?: string[] | null;
  /** NF emitida vinculada ao pedido (se houver). */
  nfe_numero?: string | null;
  nfe_numeros?: string[] | null;
  nfe_chave?: string | null;
  /** Transportadora destinada (de sale_order.transport_company). */
  transport_name?: string | null;
  /** Montagem das caixas do PV (`sale_orders.box_grouping`). Em
   *  `numeracao_unica` a ficha ganha o resumo de CAIXAS POR NUMERAÇÃO, que é
   *  o que a expedição confere na bancada. Ausente = pedido tradicional. */
  box_grouping?: string | null;
  orders: ExpedicaoOrder[];
}

interface Props {
  group: ExpedicaoCustomerGroup;
  /** Faixa etária (por numeração) — selo INFANTIL/ADULTO no header. */
  sizeBand?: 'infantil' | 'adulto' | 'misto';
  /** Rótulo da faixa de cabeçalho de página (PaginatedSheet). */
  sectorLabel?: string;
}

/** Linhas por chunk da tabela "Itens · Conferência". Cada chunk vira um
 *  bloco atômico no PaginatedSheet com thead repetido — nenhuma linha é
 *  cortada ao meio e a faixa de setor aparece em toda página. ~14 linhas
 *  (foto 36px + paddings ≈ 46px/linha) cabem com folga numa página. */
const ITEM_ROWS_PER_CHUNK = 14;

/** Células do resumo de caixas por numeração. Cores fixas e sem primitives —
 *  regra de componente de print (docs/PRINT_SPEC.md). */
const celRotulo: React.CSSProperties = {
  border: '1px solid #000',
  padding: '1px 6px',
  fontFamily: "'Fira Code', monospace",
  fontSize: '8.5px',
  letterSpacing: '0.08em',
  color: '#C00000',
  fontWeight: 700,
  textAlign: 'left',
  whiteSpace: 'nowrap',
};

const celNum: React.CSSProperties = {
  border: '1px solid #000',
  padding: '1px 0',
  textAlign: 'center',
  fontFamily: "'Anton', Impact, sans-serif",
  color: '#000',
  lineHeight: 1.05,
};

/**
 * Ficha de Expedição — uma por cliente/CNPJ. Mostra:
 *   - Endereço completo + CNPJ + IE + telefone (pra etiqueta correta)
 *   - NF emitida (número + final da chave)
 *   - Transportadora
 *   - Resumo de embalagem por solado + tally de caixas conferidas
 *   - Lista de OPs com checkbox de conferência por linha
 *   - Checklist final (NF impressa / etiqueta / romaneio)
 */
export const ExpedicaoWorkSheet = ({ group, sizeBand, sectorLabel }: Props) => {
  const totalPairs = group.orders.reduce((s, o) => s + (o.total_pairs || 0), 0);
  const allOps = group.orders.map((o) => o.op_number).filter(Boolean) as string[];
  const pvNumbers = uniquePvNumbers(group.sale_order_numbers, group.sale_order_number);
  const nfeNumeros = uniquePvNumbers(group.nfe_numeros, group.nfe_numero);
  const embalagem = summarizeExpedicaoEmbalagem(group.orders);
  const orderIdentityByOp = usePrintOrderIdentity();
  const pageIdentity = pageIdentityForOps(
    sectorLabel || `Expedição · ${group.client_name}`,
    allOps,
    orderIdentityByOp,
  );

  const { boxesBySole, totalBoxes, totalCaixaPairs, volumesBySole, totalVolumes, totalVolumePairs, soVolumes, misto } = embalagem;

  const sizeSet = new Set<string>();
  for (const o of group.orders) {
    for (const [size, qty] of Object.entries(o.grid || {})) {
      if ((Number(qty) || 0) > 0) sizeSet.add(size);
    }
  }
  const allSizes = Array.from(sizeSet).sort((a, b) => {
    const na = parseFloat(a), nb = parseFloat(b);
    return isNaN(na) || isNaN(nb) ? a.localeCompare(b) : na - nb;
  });

  // Fontes/larguras adaptativas (2026-06-12): a tabela de itens tem 7 colunas
  // fixas + 1 por numeração — com grade mista infantil+adulto passa de 20
  // colunas e o CSS de print (table-layout: fixed + overflow: hidden) CORTAVA
  // o conteúdo com fonte fixa. Fonte, padding e larguras encolhem juntos.
  const longestSizeKey = allSizes.reduce((m, s) => Math.max(m, s.length), 0);
  const ft = adaptiveTableFont(7 + allSizes.length, longestSizeKey);
  const dense = allSizes.length > 12;
  // Coluna de numeração precisa caber DOIS conteúdos sem quebrar (nowrap):
  //   (a) a CHAVE do header (conjugada "33/34" = 5 chars, fonte headerPx)
  //   (b) o VALOR do corpo (até 3 dígitos: "105", "140", fonte cellPx)
  // Antes só media (a) → valores de 3 dígitos estouravam e quebravam "10/5".
  const maxCellDigits = group.orders.reduce((m, o) => {
    for (const s of allSizes) {
      const v = o.grid?.[s];
      if (v) m = Math.max(m, String(v).length);
    }
    return m;
  }, 1);
  const headerW = Math.ceil(longestSizeKey * ft.headerPx * 0.65) + 4;
  const bodyW = Math.ceil(maxCellDigits * ft.cellPx * 0.62) + 4;
  const sizeColWidth = Math.max(18, headerW, bodyW);
  const colW = {
    op: dense ? 42 : 48,
    cor: dense ? 48 : 56,
    solado: dense ? 56 : 70,
    total: dense ? 36 : 40,
  };

  // Endereço completo formatado (número + complemento; CEP com máscara).
  const { linha1: enderecoLinha1, linha2: enderecoLinha2 } = formatAddressLine({
    endereco: group.client_endereco,
    numero: group.client_numero,
    complemento: group.client_complemento,
    bairro: group.client_bairro,
    cidade: group.client_city,
    estado: group.client_estado,
    cep: group.client_cep,
  });

  // ── Blocos atômicos pro PaginatedSheet (2026-06-12) ──
  // Header → embalagem → tally de caixas → tabela de itens em CHUNKS de
  // linhas (thead repetido por chunk) → checklist final + rodapé.
  const headerBlock = (
      <WorksheetHeader
        sector="Expedição"
        icon={Truck}
        sizeBand={sizeBand}
        identification={
          // PV adaptativo + razão social em vermelho logo abaixo (2026-06-12)
          // — o campo "Cliente" pequeno saiu, a razão social é o destaque.
          <HeaderIdentification
            pvNumbers={pvNumbers}
            clientNames={[group.client_name]}
          >
            <div className="flex items-baseline gap-3 flex-wrap text-[10px] font-mono text-black tracking-widest uppercase">
              {group.client_cnpj && <span>CNPJ {formatCnpj(group.client_cnpj)}</span>}
              {group.client_ie && <span>IE {formatIe(group.client_ie)}</span>}
              {group.client_telefone && (
                <span className="flex items-center gap-1"><Phone className="h-3 w-3" weight="bold" />{formatPhone(group.client_telefone)}</span>
              )}
            </div>
            {(enderecoLinha1 || enderecoLinha2) && (
              <div className="text-[10px] text-black leading-tight mt-0.5 font-mono tracking-wider">
                <MapPin className="h-3 w-3 inline mr-1 text-black" weight="bold" />
                {enderecoLinha1 && <span className="font-bold uppercase">{enderecoLinha1}</span>}
                {enderecoLinha2 && <span className="ml-1 uppercase">· {enderecoLinha2}</span>}
              </div>
            )}
            <div className="flex items-center gap-3 mt-1 flex-wrap text-[10px] font-mono tracking-widest uppercase">
              {nfeNumeros.length > 0 && (
                <span className="text-black flex items-center gap-1">
                  <Receipt className="h-3 w-3" weight="bold" />
                  NF-e <span className="font-bold">{nfeNumeros.join(' · ')}</span>
                  {group.nfe_chave && nfeNumeros.length === 1 && <span>…{group.nfe_chave.slice(-6)}</span>}
                </span>
              )}
              {group.transport_name && (
                <span className="text-black">
                  Transp. <span className="font-bold">{group.transport_name}</span>
                </span>
              )}
              <span className="text-black">
                {group.orders.length} ite{group.orders.length === 1 ? 'm' : 'ns'} ·{' '}
                <span className="font-bold">{totalPairs} pares</span>
              </span>
            </div>
          </HeaderIdentification>
        }
        qrValue={qrValueForPvs(pvNumbers)}
        qrLabel={pvNumbers.length === 1 ? pvNumbers[0] : (pvNumbers.length ? `${pvNumbers.length} PVs` : 'EXPED.')}
        index={`OP ${formatOpNumber('Expedição')} / EXPEDIÇÃO`}
        badgeLabel="Ficha de Conferência"
      />
  );

  const anton = { fontFamily: "'Anton', Impact, sans-serif", fontSize: '25px', letterSpacing: '-0.02em' } as const;

  // Resumo de caixas coletivas — só para PVs que não são fitilho/amarrado.
  const embalagemBlock = totalBoxes > 0 ? (
      <div className="mb-1">
        <div className="flex items-baseline justify-between mb-1">
          <div className="flex items-center gap-2">
            <Package className="h-4 w-4 text-black" weight="bold" />
            <span className="section-label" style={{ color: '#000' }}>
              02 / Embalagem · Caixas Coletivas{misto ? ' (parte do pedido)' : ''}
            </span>
          </div>
          <div className="flex items-stretch gap-3 shrink-0">
            <div className="text-right">
              <span className="section-label block" style={{ color: '#000' }}>Caixas</span>
              <span className="text-black leading-none block mt-0.5" style={anton}>{totalBoxes}</span>
            </div>
            <div className="text-right border-l border-black pl-3">
              <span className="section-label block" style={{ color: '#000' }}>Pares</span>
              <span className="text-black leading-none block mt-0.5" style={anton}>{totalCaixaPairs}</span>
            </div>
          </div>
        </div>
        <table className="w-full text-xs" style={{ borderCollapse: 'collapse', border: '1px solid #000' }}>
          <thead>
            <tr style={{ borderBottom: '1.5px solid #000' }}>
              <th className="section-label py-1 px-2 text-left" style={{ color: '#000' }}>Solado</th>
              <th className="section-label py-1 px-2 text-right" style={{ color: '#000' }}>Pares</th>
              <th className="section-label py-1 px-2 text-right" style={{ color: '#000' }}>Pares / Caixa</th>
              <th className="section-label py-1 px-2 text-right" style={{ color: '#000' }}>Caixas</th>
            </tr>
          </thead>
          <tbody>
            {boxesBySole.map((b, i) => (
              <tr key={i} style={{ borderBottom: '1px solid #000' }}>
                <td className="py-1 px-2 font-bold text-black uppercase">{b.soleName}</td>
                <td className="py-1 px-2 text-right font-mono text-black">{b.pairs}</td>
                <td className="py-1 px-2 text-right font-mono text-black">{b.pairsPerBox}</td>
                <td className="py-1 px-2 text-right font-mono font-bold text-black">{b.boxes}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
  ) : null;

  // Fitilho / amarrado: 1 par = 1 volume. Sem tally gigante de "caixas".
  const volumesBlock = totalVolumes > 0 ? (
      <div className="mb-1">
        <div className="flex items-baseline justify-between mb-1">
          <div className="flex items-center gap-2">
            <Package className="h-4 w-4 text-black" weight="bold" />
            <span className="section-label" style={{ color: '#000' }}>
              {misto ? '02b' : '02'} / Embalagem · Volumes (fitilho / amarrado)
            </span>
          </div>
          <div className="flex items-stretch gap-3 shrink-0">
            <div className="text-right">
              <span className="section-label block" style={{ color: '#000' }}>Volumes</span>
              <span className="text-black leading-none block mt-0.5" style={anton}>{totalVolumes}</span>
            </div>
            <div className="text-right border-l border-black pl-3">
              <span className="section-label block" style={{ color: '#000' }}>Pares</span>
              <span className="text-black leading-none block mt-0.5" style={anton}>{totalVolumePairs}</span>
            </div>
          </div>
        </div>
        <p className="mb-1 text-[10px] font-mono uppercase tracking-wider text-black">
          1 par = 1 volume · conferir quantidade, não caixa coletiva
        </p>
        <table className="w-full text-xs" style={{ borderCollapse: 'collapse', border: '1px solid #000' }}>
          <thead>
            <tr style={{ borderBottom: '1.5px solid #000' }}>
              <th className="section-label py-1 px-2 text-left" style={{ color: '#000' }}>Solado</th>
              <th className="section-label py-1 px-2 text-right" style={{ color: '#000' }}>Pares</th>
              <th className="section-label py-1 px-2 text-right" style={{ color: '#000' }}>Volumes</th>
            </tr>
          </thead>
          <tbody>
            {volumesBySole.map((b, i) => (
              <tr key={i} style={{ borderBottom: '1px solid #000' }}>
                <td className="py-1 px-2 font-bold text-black uppercase">{b.soleName}</td>
                <td className="py-1 px-2 text-right font-mono text-black">{b.pairs}</td>
                <td className="py-1 px-2 text-right font-mono font-bold text-black">{b.volumes}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
  ) : null;

  // Tally só para caixas coletivas (nunca para 1.000+ volumes de fitilho).
  const tallyBlock = totalBoxes > 0 ? (
    <TallyBox count={totalBoxes} pairsPerCard={1} unit="caixas" title="Caixas conferidas · marcar cada caixa coletiva" size={TALLY_SIZE} />
  ) : null;

  const checkItem = (label: string) => (
    <span className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-black">
      <span
        aria-hidden="true"
        style={{ display: 'inline-block', width: 12, height: 12, border: '1.5px solid #000', background: '#fff' }}
      />
      {label}
    </span>
  );

  const checklistBlock = (
    <div className="mt-1 mb-1" data-testid="expedicao-checklist">
      <span className="section-label mb-1 block" style={{ color: '#000' }}>
        {soVolumes && totalBoxes === 0 ? '03' : '04'} / Checklist de saída
      </span>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border border-black px-2 py-1.5">
        {checkItem('NF impressa')}
        {checkItem('Etiqueta')}
        {checkItem('Romaneio')}
      </div>
    </div>
  );

  // ── Itens · Conferência — tabela longa quebrada em CHUNKS de linhas ──
  // Cada chunk é um bloco atômico (tabela própria com thead repetido).
  // Nenhuma linha é cortada ao meio; o heading "03 / ..." vive no MESMO
  // bloco do 1º chunk (nunca vira órfão no pé da página); o tfoot com o
  // total só aparece no último chunk.
  const itemChunks: ExpedicaoOrder[][] = [];
  for (let i = 0; i < group.orders.length; i += ITEM_ROWS_PER_CHUNK) {
    itemChunks.push(group.orders.slice(i, i + ITEM_ROWS_PER_CHUNK));
  }
  if (itemChunks.length === 0) itemChunks.push([]);

  const itemsHead = (
          <thead>
            <tr style={{ borderBottom: '1.5px solid #000' }}>
              {/* Larguras enxutas: sob table-layout fixed, a coluna Referência
                  (sem width) recebe só a sobra — com grade mista infantil+adulto
                  (14+ numerações) as larguras antigas (40/60/70/90/26/50) deixavam
                  ~35px pra Referência e o nome quebrava letra a letra no papel. */}
              <th className="section-label py-1 px-1 text-center" style={{ color: '#000', width: 44, borderRight: '1px solid #000' }}>Foto</th>
              <th className="section-label py-1 px-1 text-left" style={{ color: '#000', width: colW.op, borderRight: '1px solid #000' }}>OP</th>
              <th className="section-label py-1 px-1 text-left" style={{ color: '#000', borderRight: '1px solid #000' }}>Referência</th>
              <th className="section-label py-1 px-1 text-left" style={{ color: '#000', width: colW.cor, borderRight: '1px solid #000' }}>Cor</th>
              <th className="section-label py-1 px-1 text-left" style={{ color: '#000', width: colW.solado, borderRight: '1px solid #000' }}>Solado</th>
              {allSizes.map(s => (
                <th
                  key={s}
                  className="text-black font-bold"
                  style={{ width: sizeColWidth, fontSize: `${ft.headerPx}px`, fontFamily: "'Fira Code', monospace", borderRight: '1px solid #000', padding: `${ft.padY}px 1px`, lineHeight: 1.2, whiteSpace: 'nowrap' }}
                >
                  {s}
                </th>
              ))}
              <th className="section-label py-1 px-1 text-right" style={{ color: '#000', width: colW.total, borderRight: '1px solid #000' }}>Total</th>
              <th className="section-label py-1 text-center" style={{ color: '#000', width: 24 }}>OK</th>
            </tr>
          </thead>
  );

  const renderItemRow = (o: ExpedicaoOrder) => (
              <tr key={o.id} style={{ borderBottom: '1px solid #000' }}>
                <td className="p-1 text-center" style={{ borderRight: '1px solid #000' }}>
                  {o.image_url ? (
                    <img src={thumbUrl(o.image_url, 36) || o.image_url} alt={o.reference_code || ''} width={36} height={36} loading="eager" className="w-9 h-9 object-contain mix-blend-multiply bg-white inline-block" />
                  ) : (
                    <div className="w-9 h-9 bg-white inline-block" style={{ border: '1px solid #000' }} />
                  )}
                </td>
                {/* Texto pode quebrar em 2 linhas (lineHeight 1.2, sem nowrap) —
                    nunca cortar. Fonte adaptativa pela qtd de colunas. */}
                <td className="px-1 font-mono text-black" style={{ borderRight: '1px solid #000', fontSize: `${ft.textPx}px`, padding: `${ft.padY}px 2px`, lineHeight: 1.2 }}>{o.op_number || '—'}</td>
                <td className="px-1 text-black" style={{ borderRight: '1px solid #000', fontSize: `${ft.textPx}px`, padding: `${ft.padY}px 2px`, lineHeight: 1.2 }}>
                  <span className="font-bold uppercase">{o.reference_name || o.reference_code || '—'}</span>
                </td>
                <td className="px-1 uppercase" style={{ borderRight: '1px solid #000', color: '#C00000', fontWeight: 800, fontSize: `${ft.textPx}px`, padding: `${ft.padY}px 2px`, lineHeight: 1.2 }}>{o.color || '—'}</td>
                <td className="px-1 text-black" style={{ borderRight: '1px solid #000', fontSize: `${ft.textPx}px`, padding: `${ft.padY}px 2px`, lineHeight: 1.2 }}>{o.sole_name || '—'}</td>
                {allSizes.map(s => (
                  <td
                    key={s}
                    className="text-center font-mono font-bold text-black"
                    style={{ borderRight: '1px solid #000', fontSize: `${ft.cellPx}px`, padding: `${ft.padY}px 1px`, lineHeight: 1.2, whiteSpace: 'nowrap' }}
                  >
                    {o.grid?.[s] || ''}
                  </td>
                ))}
                <td
                  className="px-1 text-right font-mono font-bold text-black"
                  style={{ fontSize: `${ft.cellPx + 1}px`, borderRight: '1px solid #000', padding: `${ft.padY}px 2px`, lineHeight: 1.2 }}
                >
                  {o.total_pairs || 0}
                </td>
                <td className="py-1 text-center">
                  <span className="inline-block w-4 h-4" style={{ border: '1.5px solid #000' }} />
                </td>
              </tr>
  );

  const itemsFoot = (
          <tfoot>
            <tr style={{ borderTop: '1.5px solid #000' }}>
              <td
                colSpan={5 + allSizes.length}
                className="py-1 px-2 text-right section-label"
                style={{ color: '#000', borderRight: '1px solid #000' }}
              >
                Total da Loja
              </td>
              <td
                className="py-1 px-1 text-right text-black"
                style={{
                  fontFamily: "'Anton', Impact, sans-serif",
                  fontSize: '16px',
                  letterSpacing: '-0.02em',
                  lineHeight: '1',
                  borderRight: '1px solid #000',
                }}
              >
                {totalPairs}
              </td>
              <td />
            </tr>
          </tfoot>
  );

  const itemBlocks = itemChunks.map((chunk, ci) => {
    const isFirst = ci === 0;
    const isLast = ci === itemChunks.length - 1;
    return (
      <div key={`items-${ci}`} className="mt-1">
        {isFirst && (
          <div className="flex items-baseline justify-between mb-1">
            <span className="section-label" style={{ color: '#000' }}>03 / Itens · Conferência</span>
            <span className="font-mono text-[10px] text-black tracking-widest uppercase">
              {group.orders.length} {group.orders.length !== 1 ? 'itens' : 'item'}
            </span>
          </div>
        )}
        <table className="w-full text-xs" style={{ borderCollapse: 'collapse', tableLayout: 'fixed', border: '1px solid #000' }}>
          {itemsHead}
          <tbody>
            {chunk.map(renderItemRow)}
          </tbody>
          {isLast && itemsFoot}
        </table>
      </div>
    );
  });

  /**
   * Resumo CAIXAS POR NUMERAÇÃO — só em pedido `numeracao_unica`.
   *
   * É a folha que a expedição confere na bancada: por referência × cor, quantas
   * caixas de cada número saem. Substitui a planilha que o dono mantinha à mão.
   *
   * A conta é direta porque no modo numeração única cada caixa fecha com um
   * número só: `caixas = pares_da_numeração / capacidade`. `orders.grid` já vem
   * MULTIPLICADO (Σ = total de pares da OP), então não se multiplica por fichas
   * aqui — a convenção oposta é a de `sale_order_items.grade`.
   *
   * ⚠ Só aparece no modo novo. No pedido tradicional a caixa leva a curva
   * inteira, e "caixas por numeração" não descreveria a carga.
   */
  const isNumeracaoUnica = group.box_grouping === 'numeracao_unica';

  const resumoNumeracao = isNumeracaoUnica ? (() => {
    const linhas = group.orders.map((o) => {
      const capacidade = Number(o.pairs_per_box) || 0;
      const grade = o.grid || {};
      const numeros = Object.keys(grade)
        .filter((s) => (Number(grade[s]) || 0) > 0)
        .sort((a, b) => Number(a) - Number(b));
      const celulas = numeros.map((s) => {
        const pares = Number(grade[s]) || 0;
        return { size: s, pares, caixas: capacidade > 0 ? Math.ceil(pares / capacidade) : 0 };
      });
      return {
        // Referência primeiro, código depois — mesma precedência da seção de
        // itens (linha ~334) e do ManagementReport. A expedição confere pela
        // REFERÊNCIA (DS22), não pelo código interno (903925), e esta seção
        // nasceu com a ordem invertida.
        ref: o.reference_name || o.reference_code || '—',
        cor: o.color || '',
        capacidade,
        celulas,
        totalCaixas: celulas.reduce((s, c) => s + c.caixas, 0),
        totalPares: celulas.reduce((s, c) => s + c.pares, 0),
      };
    }).filter((l) => l.celulas.length > 0);

    if (linhas.length === 0) return null;
    const totalCaixas = linhas.reduce((s, l) => s + l.totalCaixas, 0);
    const totalPares = linhas.reduce((s, l) => s + l.totalPares, 0);
    const capacidades = [...new Set(linhas.map((l) => l.capacidade).filter((c) => c > 0))];

    return (
      <div className="mb-1">
        <div className="flex items-baseline justify-between mb-1">
          <div className="flex items-center gap-2">
            <Package className="h-4 w-4 text-black" weight="bold" />
            <span className="section-label" style={{ color: '#000' }}>
              Caixas por Numeração · Conferência
            </span>
          </div>
          <div className="flex items-end gap-3 shrink-0">
            <div className="text-right">
              <span className="section-label block" style={{ color: '#000' }}>Caixas</span>
              <span className="block leading-none" style={{ fontFamily: "'Anton', Impact, sans-serif", fontSize: '25px', color: '#C00000' }}>
                {totalCaixas}
              </span>
            </div>
            <div className="text-right">
              <span className="section-label block" style={{ color: '#000' }}>Pares</span>
              <span className="block leading-none" style={{ fontFamily: "'Anton', Impact, sans-serif", fontSize: '25px' }}>
                {totalPares}
              </span>
            </div>
            {capacidades.length === 1 && (
              <div className="text-right">
                <span className="section-label block" style={{ color: '#000' }}>Pares/cx</span>
                <span className="block leading-none" style={{ fontFamily: "'Anton', Impact, sans-serif", fontSize: '18px' }}>
                  {capacidades[0]}
                </span>
              </div>
            )}
          </div>
        </div>

        {linhas.map((l, i) => (
          <div key={`${l.ref}-${l.cor}-${i}`} style={{ border: '1.5px solid #000', marginBottom: '4px' }}>
            <div className="flex items-baseline gap-2" style={{ borderBottom: '1.5px solid #000', padding: '2px 6px' }}>
              <span style={{ fontFamily: "'Anton', Impact, sans-serif", fontSize: '15px' }}>{l.ref}</span>
              {l.cor && (
                <span style={{ fontFamily: "'Anton', Impact, sans-serif", fontSize: '13px', color: '#C00000' }}>{l.cor}</span>
              )}
              <span className="ml-auto" style={{ fontFamily: "'Fira Code', monospace", fontSize: '9px', color: '#000' }}>
                {l.totalCaixas} CX · {l.totalPares} PARES
              </span>
            </div>
            <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
              <tbody>
                <tr>
                  <td style={{ ...celRotulo, width: '78px' }}>NUMERAÇÃO</td>
                  {l.celulas.map((c) => (
                    <td key={`n-${c.size}`} style={{ ...celNum, fontSize: '15px' }}>{c.size}</td>
                  ))}
                  <td style={{ ...celNum, fontSize: '13px', background: '#EEE' }}>TOTAL</td>
                </tr>
                <tr>
                  <td style={{ ...celRotulo, width: '78px' }}>CAIXAS</td>
                  {l.celulas.map((c) => (
                    <td key={`c-${c.size}`} style={{ ...celNum, fontSize: '20px' }}>{c.caixas}</td>
                  ))}
                  <td style={{ ...celNum, fontSize: '20px', background: '#EEE' }}>{l.totalCaixas}</td>
                </tr>
                <tr>
                  <td style={{ ...celRotulo, width: '78px' }}>PARES</td>
                  {l.celulas.map((c) => (
                    <td key={`p-${c.size}`} style={{ ...celNum, fontSize: '11px' }}>{c.pares}</td>
                  ))}
                  <td style={{ ...celNum, fontSize: '11px', background: '#EEE' }}>{l.totalPares}</td>
                </tr>
              </tbody>
            </table>
          </div>
        ))}
      </div>
    );
  })() : null;

  const blocks: SheetBlock[] = [
    headerBlock,
    ...(resumoNumeracao ? [{ node: resumoNumeracao }] : []),
    ...(embalagemBlock ? [embalagemBlock] : []),
    ...(tallyBlock ? [tallyBlock] : []),
    ...(volumesBlock ? [volumesBlock] : []),
    ...itemBlocks,
    checklistBlock,
  ];

  // Piso do auto-fit vindo do CONTEÚDO: o bucket mais denso desta ficha decide
  // o quanto o PaginatedSheet pode encolher sem furar os pisos tipográficos.
  // Sem isto o AUTO_FIT_FLOOR global (0.80) encolhia por cima de fontes que já
  // estavam no piso. Decisão do dono 31/07/2026: legibilidade vence densidade.
  const minScale = floorSafeScale(ft);
  return (
    <PaginatedSheet
      sectorLabel={sectorLabel || `Expedição · ${group.client_name}`}
      pageIdentity={pageIdentity}
      blocks={blocks}
      minScale={minScale}
    />
  );
};
