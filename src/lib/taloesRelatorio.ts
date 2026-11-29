import { faltaTotal, nomeSetorCanonico, setorAtual, type TalaoOp } from '@/lib/taloes';
import { roteiroDasOps } from '@/lib/taloesComponentes';
import { endOfCalendarWeek, startOfCalendarWeek, toLocalISODate, weekStartISO } from '@/lib/purchaseProjectionWeekly';

export const DIAS_SEMANA = ['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom'] as const;
export type DiaSemana = (typeof DIAS_SEMANA)[number];

export interface CapacidadeSetor {
  setor: string;
  meta_dia: number;
}

export interface PointingSemanal {
  stage_name: string;
  quantity: number;
  created_at: string;
}

export interface SetorRelatorio {
  setor: string;
  meta_dia: number;
  meta_semana: number;
  lancados: Record<DiaSemana, number> & { total: number };
  taloes_concluidos: number;
  taloes_abertos: number;
  pares_falta: number;
  vs_meta: number;
}

export interface FaltaOpRelatorio {
  op: string;
  pv: string;
  pedido_cliente: string | null;
  client: string | null;
  ref: string | null;
  color: string | null;
  setor: string;
  pares_falta: number;
  prazo: string | null;
  atraso_dias: number;
}

export interface RelatorioSemanalTaloes {
  week_start: string;
  week_end: string;
  week_label: string;
  dias_uteis: number;
  setores: SetorRelatorio[];
  falta_por_op: FaltaOpRelatorio[];
  atrasos: FaltaOpRelatorio[];
  totais: { lancados: number; meta: number; taloes_abertos: number; atrasos: number };
}

const DOW_TO_DIA: DiaSemana[] = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];

export function etiquetaSemana(weekStart: string): string {
  const ini = weekStart.slice(8, 10) + '/' + weekStart.slice(5, 7);
  const end = toLocalISODate(endOfCalendarWeek(new Date(`${weekStart}T00:00:00`)));
  const fim = end.slice(8, 10) + '/' + end.slice(5, 7);
  return `${ini} a ${fim}`;
}

export function diasUteisNaSemana(weekStart: string): number {
  // Segunda a sexta presentes na janela (semana cheia = 5).
  return 5;
}

function vazioLancados(): Record<DiaSemana, number> & { total: number } {
  return { seg: 0, ter: 0, qua: 0, qui: 0, sex: 0, sab: 0, dom: 0, total: 0 };
}

function diaDe(iso: string): DiaSemana {
  // aceita timestamptz; usa a data em America/Sao_Paulo quando possível
  const d = new Date(iso);
  return DOW_TO_DIA[d.getDay()];
}

/** Monta o relatório semanal no cliente (consulta leve). */
export function montarRelatorioSemanal(args: {
  weekStart: string;
  ops: TalaoOp[];
  pointings?: PointingSemanal[];
  capacidades?: CapacidadeSetor[];
  setorFiltro?: string | null;
  hoje?: string;
}): RelatorioSemanalTaloes {
  const weekStart = weekStartISO(args.weekStart);
  const weekEnd = toLocalISODate(endOfCalendarWeek(new Date(`${weekStart}T00:00:00`)));
  const hoje = args.hoje ?? toLocalISODate(new Date());
  const uteis = diasUteisNaSemana(weekStart);
  const capByCanon = new Map<string, number>();
  for (const c of args.capacidades ?? []) {
    const key = nomeSetorCanonico(c.setor);
    capByCanon.set(key, Math.max(capByCanon.get(key) ?? 0, c.meta_dia || 0));
  }

  const setoresNomes = roteiroDasOps(args.ops);
  const filtro = args.setorFiltro ? nomeSetorCanonico(args.setorFiltro) : null;
  const visiveis = filtro ? setoresNomes.filter((s) => nomeSetorCanonico(s) === filtro) : setoresNomes;

  const setores: SetorRelatorio[] = visiveis.map((setor) => {
    const key = nomeSetorCanonico(setor);
    const meta_dia = capByCanon.get(key) ?? 0;
    const meta_semana = meta_dia * uteis;
    const lancados = vazioLancados();
    for (const p of args.pointings ?? []) {
      if (nomeSetorCanonico(p.stage_name) !== key) continue;
      const dia = diaDe(p.created_at);
      const q = Math.max(0, Math.trunc(Number(p.quantity) || 0));
      lancados[dia] += q;
      lancados.total += q;
    }
    let taloes_concluidos = 0;
    let taloes_abertos = 0;
    let pares_falta = 0;
    for (const op of args.ops) {
      if (!op.stages.some((s) => nomeSetorCanonico(s.name) === key)) continue;
      for (const l of op.lots) {
        const falta = faltaTotal(l, setor);
        if (falta <= 0) taloes_concluidos += 1;
        else {
          taloes_abertos += 1;
          pares_falta += falta;
        }
      }
    }
    return {
      setor,
      meta_dia,
      meta_semana,
      lancados,
      taloes_concluidos,
      taloes_abertos,
      pares_falta,
      vs_meta: lancados.total - meta_semana,
    };
  });

  const falta_por_op: FaltaOpRelatorio[] = [];
  for (const op of args.ops) {
    for (const l of op.lots) {
      const setor = setorAtual(op, l);
      if (!setor) continue;
      if (filtro && nomeSetorCanonico(setor) !== filtro) continue;
      const pares = faltaTotal(l, setor);
      if (pares <= 0) continue;
      const prazo = op.deadline ?? null;
      let atraso_dias = 0;
      if (prazo && prazo < hoje) {
        const a = new Date(`${prazo}T00:00:00`);
        const b = new Date(`${hoje}T00:00:00`);
        atraso_dias = Math.max(0, Math.round((b.getTime() - a.getTime()) / 86_400_000));
      }
      const existing = falta_por_op.find((r) => r.op === op.op && nomeSetorCanonico(r.setor) === nomeSetorCanonico(setor));
      if (existing) existing.pares_falta += pares;
      else {
        falta_por_op.push({
          op: op.op,
          pv: op.pv,
          pedido_cliente: op.pedido_cliente,
          client: op.client,
          ref: op.ref,
          color: op.color,
          setor,
          pares_falta: pares,
          prazo,
          atraso_dias,
        });
      }
    }
  }
  falta_por_op.sort((a, b) => b.atraso_dias - a.atraso_dias || a.op.localeCompare(b.op));
  const atrasos = falta_por_op.filter((r) => r.atraso_dias > 0);

  const abertosUnicos = new Set<string>();
  for (const op of args.ops) {
    for (const l of op.lots) {
      if (setorAtual(op, l)) abertosUnicos.add(l.id);
    }
  }

  return {
    week_start: weekStart,
    week_end: weekEnd,
    week_label: etiquetaSemana(weekStart),
    dias_uteis: uteis,
    setores,
    falta_por_op,
    atrasos,
    totais: {
      lancados: setores.reduce((s, r) => s + r.lancados.total, 0),
      meta: setores.reduce((s, r) => s + r.meta_semana, 0),
      taloes_abertos: abertosUnicos.size,
      atrasos: atrasos.length,
    },
  };
}

export function semanaAnterior(weekStart: string): string {
  const d = startOfCalendarWeek(new Date(`${weekStart}T00:00:00`));
  d.setDate(d.getDate() - 7);
  return toLocalISODate(d);
}

export function semanaSeguinte(weekStart: string): string {
  const d = startOfCalendarWeek(new Date(`${weekStart}T00:00:00`));
  d.setDate(d.getDate() + 7);
  return toLocalISODate(d);
}

export function csvRelatorioSemanal(rel: RelatorioSemanalTaloes): string {
  const linhas: string[] = [];
  const q = (v: string | number | null | undefined) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  linhas.push('Relatório semanal de talões,' + q(rel.week_label));
  linhas.push('');
  linhas.push(['Setor', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom', 'Total lançado', 'Meta semana', 'Vs meta', 'Talões abertos', 'Talões concluídos', 'Pares falta'].join(','));
  for (const s of rel.setores) {
    linhas.push([
      q(s.setor), s.lancados.seg, s.lancados.ter, s.lancados.qua, s.lancados.qui, s.lancados.sex, s.lancados.sab, s.lancados.dom,
      s.lancados.total, s.meta_semana, s.vs_meta, s.taloes_abertos, s.taloes_concluidos, s.pares_falta,
    ].join(','));
  }
  linhas.push('');
  linhas.push(['OP', 'Pedido', 'Ped. cliente', 'Ref', 'Cor', 'Setor', 'Pares falta', 'Prazo', 'Atraso (dias)'].join(','));
  for (const r of rel.falta_por_op) {
    linhas.push([q(r.op), q(r.pv), q(r.pedido_cliente), q(r.ref), q(r.color), q(r.setor), r.pares_falta, q(r.prazo), r.atraso_dias].join(','));
  }
  return linhas.join('\n');
}
