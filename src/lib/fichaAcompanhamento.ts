/**
 * Ficha de acompanhamento do pedido (PV) — papel A4 PAISAGEM do encarregado.
 *
 * Retrato estático do pedido na hora da impressão: cabeçalho do PV, e por
 * referência × cor a foto, a grade, a OP, o prestador do Ateliê e a lista dos
 * talões com a rota REAL de setores da OP (order_stages). Cada célula é um
 * quadrado para marcar à caneta + espaço para dia e visto. O que já estava
 * feito quando a ficha saiu vem impresso como "OK".
 *
 * Só leitura: montar/imprimir a ficha não grava nada.
 */
import { ATELIER_PIPELINE_LABEL, ATELIER_SECTOR_STAGE, type AtelierPipelineStatus, type AtelierSector } from '@/lib/atelier';
import {
  canonicalStage,
  codigoTalao,
  fichaParesDaGrade,
  fotoTalao,
  gradeTotal,
  nomeSetorCanonico,
  sortSizes,
  type Grade,
  type Talao,
  type TalaoOp,
} from '@/lib/taloes';

// ── Entradas (já lidas do banco) ─────────────────────────────────────────────

export interface PedidoCabecalho {
  id: string;
  order_number: string;
  status: string | null;
  client_name: string | null;
  client_order_number: string | null;
  delivery_deadline: string | null;
  billing_week: string | null;
  notes: string | null;
  min_billing_date: string | null;
}

/** Job do Ateliê (cabedal_prep_jobs) com o nome do prestador e a OS já resolvidos. */
export interface JobAtelierFicha {
  sector: string;
  pipeline_status: string;
  pairs: number;
  received_pairs: number | null;
  color: string | null;
  reference_code: string | null;
  execution_mode: string | null;
  prestador: string | null;
  os: string | null;
  target_end: string | null;
}

/** Linha do kit pendente de um lote do Ateliê (list_atelier_lots.debits). */
export interface KitPendenteFicha {
  lote: string;
  color: string | null;
  produto: string;
  unidade: string | null;
  falta: number;
}

/** Item do PV (sale_order_items): `grade` é a grade de UMA ficha/caixa; `quantity` o total de pares. */
export interface ItemGradePedido {
  item_id: string;
  reference_id: string | null;
  color: string | null;
  grade: Grade | null;
  quantity: number;
  fichas: number | null;
  created_at?: string | null;
}

/** OP do PV (orders) com o item de origem — liga o bloco da ficha às grades do pedido. */
export interface VinculoOp {
  order_id: string;
  op: string;
  sale_order_item_id: string | null;
  reference_id: string | null;
}

export interface EntradaFicha {
  pedido: PedidoCabecalho;
  ops: TalaoOp[];
  jobs: JobAtelierFicha[];
  kitPendente: KitPendenteFicha[];
  /** Itens do PV (grade individual). Sem itens, a grade sai da própria OP quando fecha em 12/15/18. */
  itens?: ItemGradePedido[];
  vinculos?: VinculoOp[];
  /** ISO do momento da impressão (para "situação em"). */
  agora: string;
}

// ── Saída ───────────────────────────────────────────────────────────────────

export type EstadoCelula = 'ok' | 'parcial' | 'aberto';

export interface CelulaSetor {
  estado: EstadoCelula;
  feito: number;
  total: number;
}

export interface LinhaTalao {
  codigo: string;
  n: number;
  pares: number;
  grade: Grade;
  celulas: CelulaSetor[];
}

export interface SetorColuna {
  nome: string;
  /** Rótulo curto de 1–2 linhas para o cabeçalho da coluna. */
  rotulo: [string, string?];
  /** Setor feito no Ateliê nesta OP (Costura Cabedal / Aviamento). */
  atelie: boolean;
  /** Prestador do setor, quando já tem (vai no cabeçalho da coluna). */
  prestador: string | null;
}

/**
 * Linha AZUL do cabeçalho da OP: a grade individual do pedido (uma ficha/caixa,
 * ex. 1-1-2-3-2-2-1 = 12) e quantas grades dela. Várias grades da mesma
 * referência + cor = uma linha cada; abaixo vem a linha VERMELHA com o total.
 */
export interface LinhaGradePedido {
  rotulo: string;
  grade: Grade;
  /** Pares de UMA grade. */
  pares: number;
  /** Quantas grades (fichas). */
  qtd: number;
  /** Pares desta grade no pedido (pares × qtd). */
  quantidade: number;
  /** Grade de OUTRA OP da mesma ref + cor (só para conferência). */
  outraOp: string | null;
}

export interface BlocoOp {
  op: TalaoOp;
  /** Grades individuais do pedido (azul), na ordem dos itens do PV. */
  gradesPedido: LinhaGradePedido[];
  /** Rótulo da linha vermelha: "TOTAL" ou "TOTAL OP" quando há grade de outra OP. */
  rotuloTotal: string;
  opCurta: string;
  sizes: string[];
  setores: SetorColuna[];
  linhas: LinhaTalao[];
  /** "Aviamento: Claudio · OS-00395 · Recebido e conferido 960/960". */
  atelie: string[];
  alertas: string[];
  /** Pares de cada setor já feitos na OP inteira (rodapé da tabela). */
  feitosPorSetor: number[];
  /**
   * Colunas agrupadas por família: Palmilha (grade por numeração), Cabedal
   * (faixas P/M/G da ficha técnica, ou total quando só há um tamanho) e Par.
   * Dentro de cada grupo os setores seguem a ordem da rota da OP.
   */
  grupos: GrupoColunas[];
  /** Faixas do Cabedal na OP inteira (resumo do cabeçalho). */
  faixasCabedalOp: Array<{ rotulo: string; numeros: string; pares: number; sizes: string[] }> | null;
}

export type FamiliaSetor = 'palmilha' | 'cabedal' | 'par';

export interface ColunaQtd {
  rotulo: string;
  /** Numerações somadas nesta coluna (vazio = todas = total do talão). */
  sizes: string[];
}

export interface GrupoColunas {
  familia: FamiliaSetor;
  titulo: string;
  qtd: ColunaQtd[];
  /** Índices em `setores` / `celulas`, na ordem da rota. */
  setores: number[];
}

/**
 * Família do setor (para o que a ficha mostra na quantidade):
 *  · Palmilha — Fibra, Forração, Acabamento Palmilha: grade por numeração.
 *  · Cabedal — Corte Cabedal, Corte de Tiras, Costura Cabedal, Aviamento: faixas P/M/G da ficha técnica.
 *  · Par — Silk, Colagem, Montagem, Solagem, Acabamento, Expedição: total de pares.
 */
export function familiaDoSetor(nome: string): FamiliaSetor {
  const c = canonicalStage(nomeSetorCanonico(nome));
  if (c.includes('palmilha') || c.includes('fibra') || c.includes('forracao')) return 'palmilha';
  if (['corte cabedal', 'corte de tiras', 'costura cabedal', 'aviamento'].includes(c)) return 'cabedal';
  return 'par';
}

type Faca = { label: string; sizes: string[] };

/** Faixas do setor de Cabedal: Corte de Tiras usa as próprias e, sem cadastro, as do Cabedal. */
function facasDoSetorFicha(op: TalaoOp, nome: string): Faca[] | null {
  const tiras = canonicalStage(nomeSetorCanonico(nome)) === 'corte de tiras';
  const f = (tiras ? (op.facasTiras?.length ? op.facasTiras : op.facasCabedal) : op.facasCabedal) ?? null;
  return f && f.length > 1 ? f.map((x) => ({ label: x.label, sizes: x.sizes.map(String) })) : null;
}

function faixaNumeros(sizes: string[]): string {
  const o = sortSizes(sizes);
  if (o.length === 0) return '';
  return o.length === 1 ? o[0] : `${o[0]}–${o[o.length - 1]}`;
}

export function somaGrade(grade: Grade, sizes: string[]): number {
  if (!sizes.length) return gradeTotal(grade);
  return sizes.reduce((s, k) => s + (Number(grade[k]) || 0), 0);
}

export interface FichaAcompanhamento {
  pedido: PedidoCabecalho;
  blocos: BlocoOp[];
  totalPares: number;
  totalTaloes: number;
  alertasPedido: string[];
  situacaoEm: string;
}

// ── Rótulos ─────────────────────────────────────────────────────────────────

const ROTULO_SETOR: Record<string, [string, string?]> = {
  'Palmilha · Fibra': ['Palmilha', 'Fibra'],
  'Palmilha · Forração': ['Palmilha', 'Forração'],
  'Corte Cabedal': ['Corte', 'Cabedal'],
  'Corte de Tiras': ['Corte', 'Tiras'],
  'Acabamento Palmilha': ['Acab.', 'Palmilha'],
  'Costura Cabedal': ['Costura', 'Cabedal'],
  Aviamento: ['Aviamento'],
  Silk: ['Silk'],
  Colagem: ['Colagem'],
  Montagem: ['Montagem'],
  Solagem: ['Solagem'],
  Acabamento: ['Acaba-', 'mento'],
  'Expedição': ['Expedição'],
};

export function rotuloSetor(nome: string): [string, string?] {
  const canon = nomeSetorCanonico(nome);
  return ROTULO_SETOR[canon] ?? [canon];
}

const ESPERA: Record<string, string> = {
  aguardando_prestador: 'Aguardando o cabedal do prestador',
  aguardando_material: 'Aguardando material',
  aguardando_solado: 'Aguardando solado',
};

export function dataBR(iso: string | null | undefined): string {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return y && m && d ? `${d}/${m}/${y}` : iso;
}

function num(v: number): string {
  return Math.round(v * 100) / 100 === Math.round(v) ? String(Math.round(v)) : v.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
}

const norm = (s: string | null | undefined) => (s ?? '').trim().toUpperCase();

// ── Montagem ────────────────────────────────────────────────────────────────

function feitoNoTalao(talao: Talao, setor: string): number {
  const alvo = canonicalStage(setor);
  let total = 0;
  for (const [st, g] of Object.entries(talao.done ?? {})) {
    if (canonicalStage(st) === alvo) total += gradeTotal(g);
  }
  return total;
}

function stageAtelier(sector: string): string | null {
  return (ATELIER_SECTOR_STAGE as Record<string, string>)[sector as AtelierSector] ?? null;
}

function rotuloJob(j: JobAtelierFicha): string {
  const setor = stageAtelier(j.sector) ?? j.sector;
  const status = ATELIER_PIPELINE_LABEL[j.pipeline_status as AtelierPipelineStatus] ?? j.pipeline_status;
  const quem = j.prestador ? j.prestador.trim() : (j.execution_mode === 'internal' ? 'interno' : 'ainda sem prestador');
  const recebido = j.received_pairs && j.received_pairs > 0 ? ` ${j.received_pairs}/${j.pairs}` : ` · ${j.pairs} pares`;
  const os = j.os ? ` · ${j.os}` : '';
  const volta = j.target_end && !['received_at_factory', 'done'].includes(j.pipeline_status) ? ` · prazo de volta ${dataBR(j.target_end)}` : '';
  return `${setor}: ${quem}${os} · ${status}${recebido}${volta}`;
}

function limparGrade(g: Grade | null | undefined): Grade {
  const out: Grade = {};
  for (const [k, v] of Object.entries(g ?? {})) {
    const n = Math.floor(Number(v) || 0);
    if (n > 0 && !k.startsWith('_')) out[k] = n;
  }
  return out;
}

const chaveGrade = (g: Grade) => sortSizes(Object.keys(g)).map((k) => `${k}:${g[k]}`).join('|');

/** Grade de UMA ficha tirada da própria OP (OP antiga sem item): só quando divide exato. */
export function gradeDerivadaDaOp(op: Pick<TalaoOp, 'grade' | 'quantity'>): LinhaGradePedido[] {
  const g = limparGrade(op.grade);
  const total = Number(op.quantity) || gradeTotal(g);
  const ficha = fichaParesDaGrade(g, total);
  if (!ficha) return [];
  const qtd = total / ficha;
  if (!Number.isInteger(qtd) || qtd <= 0 || !Object.values(g).every((v) => v % qtd === 0)) return [];
  const um: Grade = {};
  for (const k of Object.keys(g)) um[k] = g[k] / qtd;
  if (gradeTotal(um) !== ficha) return [];
  return [{ rotulo: 'GRADE', grade: um, pares: ficha, qtd, quantidade: total, outraOp: null }];
}

/**
 * Grades individuais do pedido para o bloco da OP: os itens do PV com a mesma
 * referência + cor (grades iguais somam). Grade de item que virou OUTRA OP
 * aparece marcada com o nº dela; o total vermelho é sempre o desta OP.
 */
export function gradesDoBloco(
  op: TalaoOp,
  itens: ItemGradePedido[] | undefined,
  vinculos: VinculoOp[] | undefined,
): { linhas: LinhaGradePedido[]; rotuloTotal: string } {
  const vs = vinculos ?? [];
  const v = vs.find((x) => x.order_id === op.order_id);
  const lista = itens ?? [];
  const proprio = v?.sale_order_item_id ? lista.find((i) => i.item_id === v.sale_order_item_id) : undefined;
  const refId = proprio?.reference_id ?? v?.reference_id ?? null;
  const grupo = refId
    ? lista
      .filter((i) => i.reference_id === refId && norm(i.color) === norm(op.color) && gradeTotal(limparGrade(i.grade)) > 0)
      .sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? '') || a.item_id.localeCompare(b.item_id))
    : [];
  const opDoItem = new Map(vs.filter((x) => x.sale_order_item_id).map((x) => [x.sale_order_item_id as string, x]));
  const desta = (i: ItemGradePedido) => {
    const o = opDoItem.get(i.item_id);
    return !o || o.order_id === op.order_id;
  };
  const somaDesta = grupo.filter(desta).reduce((s, i) => s + (Number(i.quantity) || 0), 0);
  // OP sem vínculo com item (antiga) e os itens não fecham com ela: usa a grade da própria OP.
  if (!grupo.length || (!proprio && somaDesta !== op.quantity)) {
    return { linhas: gradeDerivadaDaOp(op), rotuloTotal: 'TOTAL' };
  }
  const linhas: LinhaGradePedido[] = [];
  const idx = new Map<string, number>();
  for (const i of grupo) {
    const g = limparGrade(i.grade);
    const pares = gradeTotal(g);
    const quantidade = Number(i.quantity) || 0;
    const qtd = quantidade % pares === 0 ? quantidade / pares : Number(i.fichas) || Math.round(quantidade / pares);
    const outra = desta(i) ? null : opDoItem.get(i.item_id)?.op.replace(/^OP-\d{4}-/, '') ?? null;
    const chave = `${chaveGrade(g)}#${outra ?? ''}`;
    const j = idx.get(chave);
    if (j === undefined) {
      idx.set(chave, linhas.length);
      linhas.push({ rotulo: '', grade: g, pares, qtd, quantidade, outraOp: outra });
    } else {
      linhas[j].qtd += qtd;
      linhas[j].quantidade += quantidade;
    }
  }
  // Só as grades desta OP primeiro; as de outra OP (conferência) depois.
  linhas.sort((a, b) => Number(a.outraOp != null) - Number(b.outraOp != null));
  const letras = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  linhas.forEach((l, n) => { l.rotulo = linhas.length === 1 ? 'GRADE' : `GRADE ${letras[n] ?? n + 1}`; });
  return { linhas, rotuloTotal: linhas.some((l) => l.outraOp) ? 'TOTAL OP' : 'TOTAL' };
}

export function montarFichaAcompanhamento(e: EntradaFicha): FichaAcompanhamento {
  const hoje = e.agora.slice(0, 10);
  const ops = e.ops
    .filter((o) => norm(o.pv) === norm(e.pedido.order_number))
    .slice()
    .sort((a, b) => (a.ref ?? '').localeCompare(b.ref ?? '') || (a.color ?? '').localeCompare(b.color ?? '') || a.op.localeCompare(b.op));

  const blocos: BlocoOp[] = ops.map((op) => {
    const jobsOp = e.jobs.filter((j) => norm(j.color) === norm(op.color) && (!j.reference_code || !op.ref || norm(j.reference_code) === norm(op.ref)));
    const stages = op.stages.slice().sort((a, b) => a.order - b.order);
    const setores: SetorColuna[] = stages.map((s) => {
      const jobs = jobsOp.filter((j) => stageAtelier(j.sector) === nomeSetorCanonico(s.name));
      const nomes = [...new Set(jobs.map((j) => j.prestador?.trim()).filter(Boolean) as string[])];
      return {
        nome: s.name,
        rotulo: rotuloSetor(s.name),
        atelie: jobs.length > 0,
        prestador: nomes.length === 1 ? nomes[0] : nomes.length > 1 ? `${nomes.length} prestadores` : null,
      };
    });
    const linhas: LinhaTalao[] = op.lots.slice().sort((a, b) => a.n - b.n).map((l) => ({
      codigo: codigoTalao(op.op, l.n),
      n: l.n,
      pares: l.quantity,
      grade: l.grade ?? {},
      celulas: stages.map((s) => {
        const total = l.quantity;
        // Setor fechado na OP (lançamento por OP ou etapa sem apontamento) conta como feito no talão.
        const feito = s.status === 'concluido' ? total : Math.min(total, feitoNoTalao(l, s.name));
        const estado: EstadoCelula = feito >= total && total > 0 ? 'ok' : feito > 0 ? 'parcial' : 'aberto';
        return { estado, feito, total };
      }),
    }));
    const feitosPorSetor = stages.map((s) => (s.status === 'concluido' ? Math.max(s.total, op.quantity) : s.processed));
    const sizesOp = sortSizes(Object.keys(op.grade ?? {}).filter((k) => !k.startsWith('_')));

    // Grupos de colunas: Palmilha → Cabedal (um por conjunto de faixas) → Par.
    const grupos: GrupoColunas[] = [];
    const idxPalm = stages.map((s, i) => (familiaDoSetor(s.name) === 'palmilha' ? i : -1)).filter((i) => i >= 0);
    if (idxPalm.length) {
      grupos.push({ familia: 'palmilha', titulo: 'PALMILHA · grade', qtd: sizesOp.map((k) => ({ rotulo: k, sizes: [k] })), setores: idxPalm });
    }
    const cab = new Map<string, GrupoColunas>();
    stages.forEach((s, i) => {
      if (familiaDoSetor(s.name) !== 'cabedal') return;
      const f = facasDoSetorFicha(op, s.name);
      const chave = f ? f.map((x) => `${x.label}:${x.sizes.join(',')}`).join('|') : 'total';
      const g = cab.get(chave) ?? {
        familia: 'cabedal' as const,
        titulo: f ? `CABEDAL · ${f.map((x) => x.label).join('/')} da ficha técnica` : 'CABEDAL · 1 tamanho',
        qtd: f ? f.map((x) => ({ rotulo: x.label, sizes: x.sizes })) : [{ rotulo: 'TOTAL', sizes: [] }],
        setores: [],
      };
      g.setores.push(i);
      cab.set(chave, g);
    });
    grupos.push(...cab.values());
    const idxPar = stages.map((s, i) => (familiaDoSetor(s.name) === 'par' ? i : -1)).filter((i) => i >= 0);
    if (idxPar.length) grupos.push({ familia: 'par', titulo: 'PAR', qtd: [{ rotulo: 'PARES', sizes: [] }], setores: idxPar });

    const facasCab = stages.find((s) => familiaDoSetor(s.name) === 'cabedal' && canonicalStage(nomeSetorCanonico(s.name)) !== 'corte de tiras');
    const fOp = facasCab ? facasDoSetorFicha(op, facasCab.name) : (op.facasCabedal && op.facasCabedal.length > 1 ? op.facasCabedal : null);
    const faixasCabedalOp = fOp
      ? fOp.map((x) => ({ rotulo: x.label, numeros: faixaNumeros(x.sizes.map(String)), pares: somaGrade(op.grade ?? {}, x.sizes.map(String)), sizes: x.sizes.map(String) }))
      : null;

    const alertas: string[] = [];
    for (const k of e.kitPendente.filter((k) => norm(k.color) === norm(op.color))) {
      alertas.push(`Kit incompleto (${k.lote}): faltam ${num(k.falta)} ${k.unidade ?? ''} de ${k.produto}`.replace(/\s+/g, ' ').trim());
    }
    if (op.wait_reason && ESPERA[op.wait_reason] && !(op.wait_reason === 'aguardando_prestador' && jobsOp.every((j) => ['received_at_factory', 'done'].includes(j.pipeline_status)) && jobsOp.length)) {
      alertas.push(ESPERA[op.wait_reason]);
    }
    const foto = fotoTalao(op);
    if (foto.match === 'missing') alertas.push(`Sem foto de ${op.ref ?? ''} ${op.color ?? ''} na ficha técnica`.replace(/\s+/g, ' '));

    const gp = gradesDoBloco(op, e.itens, e.vinculos);
    return {
      op,
      gradesPedido: gp.linhas,
      rotuloTotal: gp.rotuloTotal,
      opCurta: op.op.replace(/^OP-\d{4}-/, ''),
      sizes: sizesOp,
      setores,
      linhas,
      atelie: jobsOp
        .slice()
        .sort((a, b) => (stageAtelier(a.sector) ?? '').localeCompare(stageAtelier(b.sector) ?? ''))
        .map(rotuloJob),
      alertas,
      feitosPorSetor,
      grupos,
      faixasCabedalOp,
    };
  });

  const alertasPedido: string[] = [];
  const prazo = e.pedido.delivery_deadline;
  if (prazo && prazo < hoje) alertasPedido.push(`Prazo de entrega vencido em ${dataBR(prazo)}`);
  if (ops.length === 0) alertasPedido.push('Este pedido ainda não tem OP com talões. A ficha mostra só o cabeçalho.');

  const d = new Date(e.agora);
  const situacaoEm = Number.isNaN(d.getTime())
    ? e.agora
    : `${d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })} ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' })}`;

  return {
    pedido: e.pedido,
    blocos,
    totalPares: ops.reduce((s, o) => s + (o.quantity || 0), 0),
    totalTaloes: ops.reduce((s, o) => s + o.lots.length, 0),
    alertasPedido,
    situacaoEm,
  };
}

// ── Paginação (A4 paisagem, alturas fixas em mm) ─────────────────────────────

/** Área útil da folha A4 paisagem com margem de 7 mm. */
/**
 * Área da folha dentro da A4 paisagem (297×210) com margem de 7 mm (283×196),
 * MENOS 4 mm de folga em cada sentido. Com a folha do tamanho exato da área
 * imprimível, o arredondamento do Chrome no Mac (pt/px) deixava cada folha uma
 * fração maior que a página: a sobra virava uma página em branco entre as
 * folhas e a borda direita era cortada.
 */
export const FOLHA_ACOMP_W_MM = 279;
export const FOLHA_ACOMP_H_MM = 192;

export const ALTURA = {
  cabecalhoPedido: 34,
  alertaPedido: 6,
  /** Cabeçalho da OP: foto de 30 mm + respiro. As linhas de Ateliê/aviso correm ao lado da foto. */
  cabecalhoOp: 34,
  /** Respiro + título da OP (medido: 3 + 7,7 + 0,5 + bordas), sem as linhas da tabela. */
  cabecalhoOpTexto: 12,
  /** Cada linha da tabela do cabeçalho: nº, grade azul (uma por grade) e total vermelho. */
  linhaGrade: 4.6,
  linhaInfo: 4,
  cabecalhoTabela: 15,
  linha: 10.5,
  rodapeTabela: 6,
  continua: 6,
  vao: 3,
  rodapeFolha: 9,
} as const;

export interface PedacoBloco {
  bloco: BlocoOp;
  linhas: LinhaTalao[];
  /** Primeiro pedaço do bloco (leva o cabeçalho da OP completo). */
  inicio: boolean;
  /** Último pedaço (leva o rodapé com o total por setor). */
  fim: boolean;
}

export interface FolhaFicha {
  numero: number;
  /** Altura da linha do talão (mm) — a mesma em todas as folhas do documento. */
  linhaMm: number;
  cabecalhoPedido: boolean;
  pedacos: PedacoBloco[];
}

/**
 * Altura do cabeçalho da OP: título + tabela (nº, grades azuis, total vermelho)
 * + linhas de Ateliê/aviso; no mínimo a foto.
 */
export function alturaInfoBloco(b: Pick<BlocoOp, 'atelie' | 'alertas'> & { gradesPedido?: unknown[] }): number {
  const linhasTabela = 2 + (b.gradesPedido?.length ?? 0);
  const texto = ALTURA.cabecalhoOpTexto + linhasTabela * ALTURA.linhaGrade;
  return Math.max(ALTURA.cabecalhoOp, texto + (b.atelie.length + b.alertas.length) * ALTURA.linhaInfo);
}

/** Linha mínima (piso) e máxima do talão: a maior que mantém o nº de folhas do piso. */
export const LINHA_MIN_MM = ALTURA.linha;
export const LINHA_MAX_MM = 15;

/**
 * Empacota os blocos em folhas. Bloco que não cabe inteiro quebra por talão, com "continua".
 * Sem `linhaMm`, usa a MAIOR altura de linha (até 15 mm) que não aumenta o nº de
 * folhas — sobra de papel vira espaço de caneta, nunca fonte menor.
 */
export function paginarFicha(f: FichaAcompanhamento, linhaMm?: number): FolhaFicha[] {
  if (linhaMm == null) {
    const piso = paginarFicha(f, LINHA_MIN_MM);
    for (let h = LINHA_MAX_MM; h > LINHA_MIN_MM; h -= 0.5) {
      const t = paginarFicha(f, h);
      if (t.length <= piso.length) return t;
    }
    return piso;
  }
  const L = linhaMm;
  const folhas: FolhaFicha[] = [];
  const util = FOLHA_ACOMP_H_MM - ALTURA.rodapeFolha;
  let atual: FolhaFicha = { numero: 1, linhaMm: L, cabecalhoPedido: true, pedacos: [] };
  let usado = ALTURA.cabecalhoPedido + f.alertasPedido.length * ALTURA.alertaPedido;
  const novaFolha = () => {
    folhas.push(atual);
    atual = { numero: folhas.length + 1, linhaMm: L, cabecalhoPedido: false, pedacos: [] };
    usado = 0;
  };

  for (const bloco of f.blocos) {
    let restantes = bloco.linhas.slice();
    let inicio = true;
    while (restantes.length > 0 || inicio) {
      const topo = (inicio ? alturaInfoBloco(bloco) : ALTURA.continua) + ALTURA.cabecalhoTabela;
      const vao = atual.pedacos.length ? ALTURA.vao : 0;
      const livre = util - usado - vao - topo;
      const inteiro = restantes.length * L + ALTURA.rodapeTabela;
      // Bloco inteiro cabe nesta folha?
      if (inteiro <= livre) {
        atual.pedacos.push({ bloco, linhas: restantes, inicio, fim: true });
        usado += vao + topo + inteiro;
        restantes = [];
        inicio = false;
        break;
      }
      const cabem = Math.floor((livre - ALTURA.continua) / L);
      // Prefere começar o bloco numa folha nova a deixar só 1–2 talões no pé da folha.
      if (cabem < Math.min(3, restantes.length) && atual.pedacos.length > 0) {
        novaFolha();
        continue;
      }
      const n = Math.max(1, cabem);
      atual.pedacos.push({ bloco, linhas: restantes.slice(0, n), inicio, fim: n >= restantes.length });
      restantes = restantes.slice(n);
      inicio = false;
      novaFolha();
    }
  }
  if (atual.pedacos.length || folhas.length === 0) folhas.push(atual);
  return folhas.filter((fl, i) => fl.pedacos.length > 0 || fl.cabecalhoPedido || i === 0);
}

export const ROTA_FICHA_ACOMPANHAMENTO = '/producao/taloes/acompanhamento';

/** URL da ficha: um PV, vários PVs (em sequência) ou `todos` (todos os pedidos com talões em produção). */
export function urlFichaAcompanhamento(pv: string | string[] | 'todos', extra: Record<string, string> = {}): string {
  const p = new URLSearchParams(pv === 'todos' ? { todos: '1', ...extra } : { pv: Array.isArray(pv) ? pv.join(',') : pv, ...extra });
  return `${ROTA_FICHA_ACOMPANHAMENTO}?${p.toString()}`;
}

/** Linha do seletor do Relatório do encarregado (um PV com talões em produção). */
export interface PedidoParaRelatorio {
  pv: string;
  client: string | null;
  refs: string[];
  ops: number;
  taloes: number;
  pares: number;
  deadline: string | null;
}

export function pedidosParaRelatorio(ops: TalaoOp[]): PedidoParaRelatorio[] {
  const m = new Map<string, PedidoParaRelatorio>();
  for (const o of ops) {
    const p = m.get(o.pv) ?? { pv: o.pv, client: o.client, refs: [], ops: 0, taloes: 0, pares: 0, deadline: o.deadline };
    const rc = [o.ref, o.color].filter(Boolean).join(' ');
    if (rc && !p.refs.includes(rc)) p.refs.push(rc);
    p.ops += 1;
    p.taloes += o.lots.length;
    p.pares += o.quantity || 0;
    if (o.deadline && (!p.deadline || o.deadline < p.deadline)) p.deadline = o.deadline;
    m.set(o.pv, p);
  }
  return [...m.values()].sort((a, b) => a.pv.localeCompare(b.pv));
}

const semAcento = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Busca digitada (PV, cliente, referência ou cor). "255" acha PV-00255. */
export function filtrarPedidosRelatorio(lista: PedidoParaRelatorio[], busca: string): PedidoParaRelatorio[] {
  const termos = semAcento(busca).split(/\s+/).filter(Boolean);
  if (!termos.length) return lista;
  return lista.filter((p) => {
    const alvo = semAcento([p.pv, p.pv.replace(/^PV-0*/, ''), p.client ?? '', ...p.refs].join(' '));
    return termos.every((t) => alvo.includes(t.replace(/^pv-?0*/, '') || t));
  });
}
