import { canonicalStage, faltaTotal, gradeTotal, nomeSetorCanonico, type Talao, type TalaoOp } from '@/lib/taloes';
import type { OsTaloes } from '@/lib/taloesOs';

export const PALMILHA_FINAL = 'Acabamento Palmilha';
export const SOLADO_SETOR = 'Solagem';
export const CABEDAL_INTERNO_FINAL = 'Colagem';
export const CABEDAL_PRESTADOR_SETOR = 'Costura Cabedal';

export const ROTEIRO_ORDEM = [
  'Palmilha · Fibra',
  'Palmilha · Forração',
  'Corte Cabedal',
  'Corte de Tiras',
  'Acabamento Palmilha',
  'Costura Cabedal',
  'Aviamento',
  'Silk',
  'Colagem',
  'Montagem',
  'Solagem',
  'Acabamento',
  'Expedição',
];

/** Roteiro real da OP (os estágios dela), sem inventar Corte Cabedal. */
export function roteiroDaOp(op: Pick<TalaoOp, 'stages'>): string[] {
  const names = (op.stages ?? []).slice().sort((a, b) => a.order - b.order).map((s) => s.name);
  return names.length ? names : [];
}

/** União dos roteiros das OPs, na ordem canônica da fábrica. */
export function roteiroDasOps(ops: Pick<TalaoOp, 'stages'>[]): string[] {
  const seen = new Map<string, string>();
  for (const op of ops) {
    for (const name of roteiroDaOp(op)) {
      const display = nomeSetorCanonico(name);
      const key = canonicalStage(display);
      if (!seen.has(key)) seen.set(key, display);
    }
  }
  const extra: string[] = [];
  const ordered: string[] = [];
  for (const nome of ROTEIRO_ORDEM) {
    const key = canonicalStage(nome);
    if (seen.has(key)) {
      ordered.push(seen.get(key)!);
      seen.delete(key);
    }
  }
  for (const name of seen.values()) extra.push(name);
  return [...ordered, ...extra];
}

export function opTemCabedalPrestador(op: Pick<TalaoOp, 'stages'>): boolean {
  return roteiroDaOp(op).some((s) => canonicalStage(s) === canonicalStage(CABEDAL_PRESTADOR_SETOR));
}

export function setorCompleto(talao: Talao, stage: string): boolean {
  if (!talao.grade || Object.keys(talao.grade).length === 0) return false;
  return faltaTotal(talao, stage) === 0 && gradeTotal(talao.grade) > 0;
}

/** Completa palmilha/solado/cabedal a partir dos lançamentos e das OS (funciona mesmo antes da migration). */
export function completarComponentes(ops: TalaoOp[], osList: OsTaloes[] = []): TalaoOp[] {
  return ops.map((op) => ({
    ...op,
    lots: op.lots.map((t) => completarTalao(op, t, osList)),
  }));
}

export function completarTalao(op: TalaoOp, talao: Talao, osList: OsTaloes[] = []): Talao {
  const item = osList.flatMap((o) => o.itens.map((i) => ({ os: o, i }))).find((x) => x.i.lotId === talao.id);
  const palmilhaPronto = talao.palmilhaPronto ?? setorCompleto(talao, PALMILHA_FINAL);
  const soladoPronto = talao.soladoPronto ?? setorCompleto(talao, SOLADO_SETOR);

  let cabedal = talao.cabedal;
  if (!cabedal) {
    if (item) {
      const st = item.i.status;
      cabedal = {
        modo: 'prestador',
        status: st === 'retornado' ? 'pronto' : st === 'enviado' ? 'na_rua' : 'aguardando',
        prestador: item.os.prestador,
        os: item.os.os,
      };
    } else if (opTemCabedalPrestador(op)) {
      cabedal = {
        modo: 'prestador',
        status: setorCompleto(talao, CABEDAL_PRESTADOR_SETOR) ? 'pronto' : 'aguardando',
        prestador: null,
        os: null,
      };
    } else {
      cabedal = {
        modo: 'interno',
        status: setorCompleto(talao, CABEDAL_INTERNO_FINAL) ? 'pronto' : 'aguardando',
        prestador: null,
        os: null,
      };
    }
  }
  return { ...talao, palmilhaPronto, soladoPronto, cabedal };
}

/** Dono (admin) e encarregado (gerente — não há papel "encarregado" no sistema). */
export function podeVerGerenciamentoTaloes(roles: readonly string[], isAdmin = false): boolean {
  if (isAdmin) return true;
  return roles.includes('admin') || roles.includes('gerente');
}
