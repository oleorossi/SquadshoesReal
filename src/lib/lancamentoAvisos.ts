/**
 * Avisos do lançamento em lote (apontar_talao_lote com limitar ao saldo).
 *
 * Regra: lança o que cabe, avisa o resto e não trava os outros setores. O banco
 * devolve um status por item (mesma ordem do pedido):
 *  - lancado    entrou tudo;
 *  - limitado   entrou só o saldo (o resto passava do que falta no setor/talão);
 *  - fechado    nada somou: os pares já estavam no setor antes dos talões, só fechou o talão;
 *  - sem_saldo  nada a lançar (talão já completo ou setor sem saldo);
 *  - pulado     o setor recusou (ex.: setor anterior não finalizado) — os outros itens entraram.
 */
export type StatusItemLote = 'lancado' | 'limitado' | 'fechado' | 'sem_saldo' | 'pulado';

export interface ItemResultadoLote {
  stage_name: string;
  status?: StatusItemLote | null;
  motivo?: string | null;
  pedido?: number;
  lancado?: number;
  fechado?: number;
}

export interface ResultadoLoteAvisos {
  pares_pedidos?: number;
  pares_lancados?: number;
  pares_fechados?: number;
  results?: ItemResultadoLote[];
}

export interface LinhaAviso {
  setor: string;
  status: Exclude<StatusItemLote, 'lancado'>;
  /** Frase curta, pronta pra tela. */
  texto: string;
}

export interface ResumoAvisos {
  /** nada = nenhum par entrou nem fechou; atencao = entrou com avisos. */
  tom: 'nada' | 'atencao';
  titulo: string;
  linhas: LinhaAviso[];
}

const p = (n: number) => `${n.toLocaleString('pt-BR')} ${n === 1 ? 'par' : 'pares'}`;
const t = (n: number) => `${n} ${n === 1 ? 'talão' : 'talões'}`;
const ORDEM: Record<LinhaAviso['status'], number> = { pulado: 0, sem_saldo: 1, limitado: 2, fechado: 3 };

/** Motivo do banco sem o prefixo repetido do setor (ex.: 'Setor "Colagem": não pode…'). */
function limparMotivo(setor: string, motivo: string | null | undefined): string {
  const m = (motivo ?? '').trim();
  return m.replace(new RegExp(`^Setor\\s+"${setor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"\\s*:\\s*`, 'i'), '').replace(/\.$/, '');
}

/**
 * Junta os itens por setor+status e devolve as frases do aviso.
 * Sem item fora do normal → null (lançamento limpo, só o "Lançado").
 */
export function resumirAvisosLote(res: ResultadoLoteAvisos | null | undefined): ResumoAvisos | null {
  const itens = res?.results ?? [];
  const grupos = new Map<string, { setor: string; status: LinhaAviso['status']; n: number; pedido: number; lancado: number; fechado: number; motivo: string }>();
  for (const it of itens) {
    const st = it.status ?? 'lancado';
    if (st === 'lancado') continue;
    const k = `${it.stage_name}|${st}`;
    const g = grupos.get(k) ?? { setor: it.stage_name, status: st, n: 0, pedido: 0, lancado: 0, fechado: 0, motivo: limparMotivo(it.stage_name, it.motivo) };
    g.n += 1;
    g.pedido += Math.max(0, it.pedido ?? 0);
    g.lancado += Math.max(0, it.lancado ?? 0);
    g.fechado += Math.max(0, it.fechado ?? 0);
    grupos.set(k, g);
  }
  if (grupos.size === 0) return null;

  const linhas: LinhaAviso[] = [...grupos.values()]
    .sort((a, b) => ORDEM[a.status] - ORDEM[b.status] || a.setor.localeCompare(b.setor, 'pt-BR'))
    .map((g) => {
      let texto: string;
      switch (g.status) {
        case 'pulado':
          texto = `não lançou (${t(g.n)}): ${g.motivo || 'o setor recusou'}. Os outros setores foram gravados.`;
          break;
        case 'sem_saldo':
          texto = `${t(g.n)} sem nada a lançar: ${g.motivo || 'já estava completo'}`;
          break;
        case 'limitado':
          texto = `lançou ${p(g.lancado)} de ${p(g.pedido)}; o resto passava do saldo do setor${g.fechado ? ` (fechou ${p(g.fechado)} já lançados antes)` : ''}.`;
          break;
        default:
          texto = `${p(g.fechado)} já estavam lançados no setor antes dos talões: só fechou ${t(g.n)}, sem somar pares.`;
      }
      return { setor: g.setor, status: g.status, texto };
    });

  const lancou = Math.max(0, res?.pares_lancados ?? 0);
  const fechou = Math.max(0, res?.pares_fechados ?? 0);
  if (lancou === 0 && fechou === 0) {
    return { tom: 'nada', titulo: 'Nada foi lançado', linhas };
  }
  const n = linhas.length;
  return {
    tom: 'atencao',
    titulo: lancou > 0
      ? `Lançou ${p(lancou)} · ${n} ${n === 1 ? 'aviso' : 'avisos'}`
      : `Talões fechados (${p(fechou)}) · nada somou no setor`,
    linhas,
  };
}

/** Texto único (toast / leitor de tela). */
export function textoAvisos(r: ResumoAvisos): string {
  return `${r.titulo}. ${r.linhas.map((l) => `${l.setor}: ${l.texto}`).join(' ')}`;
}
