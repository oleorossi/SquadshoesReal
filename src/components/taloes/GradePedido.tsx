import { Check } from '@phosphor-icons/react';
import type { CelulaGrade, GradeDaFicha, Progresso } from '@/lib/gestaoProgresso';
import { sortSizes, type Grade } from '@/lib/taloes';

interface Props {
  celulas: CelulaGrade[];
  titulo?: string;
  /** Resumo em fichas (ex.: 35/80 → "faltam 45"). Sem isso, o resumo sai em pares. */
  fichas?: Progresso;
  /** Pares que ainda vão entrar (fichas digitadas ou resumo do "Conferir"): mostra o número já com o acréscimo. */
  acrescimo?: Grade | null;
  /** Pares apontados no total do setor, sem número (aviso de limitação dos dados). */
  semNumero?: number;
  /** Grade individual da ficha (pares de cada número em 1 ficha: 12, 15, 18…). */
  ficha?: GradeDaFicha | null;
}

const fmt = (n: number) => n.toLocaleString('pt-BR');

/**
 * Grade do pedido, número a número: cada número em destaque com `feito/total` (ex.: 34 → 20/80)
 * e quanto falta ("falta 60"). Tudo DERIVADO do que já foi lançado por ficha (grade do talão ×
 * lot_size_breakdown) — só leitura, não há preenchimento por número. Quebra em colunas
 * (3 no iPhone, 5 de sm em diante) para ficar legível sem rolagem horizontal.
 */
export function GradePedido({ celulas, titulo = 'Grade do pedido · feito/total por número (pares)', fichas, acrescimo, semNumero, ficha }: Props) {
  if (!celulas.length) return null;
  const total = celulas.reduce((s, c) => s + c.total, 0);
  const feito = celulas.reduce((s, c) => s + c.feito, 0);
  const resumo = fichas && fichas.total > 0
    ? { f: fichas.feito, t: fichas.total, falta: fichas.falta, un: fichas.total === 1 ? 'ficha' : 'fichas' }
    : { f: feito, t: total, falta: Math.max(0, total - feito), un: 'pares' };
  return (
    <section aria-label="Grade do pedido" className="rounded-md border border-border bg-background p-2.5" data-grade-pedido="1">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <h4 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{titulo}</h4>
        <span className="font-mono text-xs" data-resumo-fichas={`${resumo.f}/${resumo.t}`}>
          <b>{fmt(resumo.f)}/{fmt(resumo.t)}</b> {resumo.un} · <span className={resumo.falta > 0 ? 'font-semibold' : 'font-semibold text-emerald-600'}>{resumo.falta > 0 ? `faltam ${fmt(resumo.falta)}` : 'completo'}</span>
        </span>
      </div>
      {ficha && ficha.pares > 0 && (
        <div className="mb-2 rounded-md border border-dashed border-border bg-muted/40 p-2" data-grade-ficha={ficha.pares}>
          <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Grade da ficha (1 ficha)</span>
            <span className="font-mono text-xs font-bold">{ficha.pares} pares por ficha</span>
          </div>
          <ul className="flex flex-wrap gap-1" aria-label="Pares de cada número em uma ficha">
            {sortSizes(Object.keys(ficha.grade)).map((k) => (
              <li key={k} className="inline-flex min-h-8 items-center gap-1 rounded-md border border-border bg-background px-1.5 font-mono text-sm" data-ficha-numero={k}>
                <span className="font-bold">{k}</span>
                <span className="text-muted-foreground">×</span>
                <span className="font-bold">{ficha.grade[k]}</span>
              </li>
            ))}
          </ul>
          {!ficha.uniforme && <p className="mt-1 text-[11px] text-muted-foreground">As OPs desta ref/cor têm fichas com grades diferentes; mostrando a da primeira.</p>}
        </div>
      )}
      <ul className="grid grid-cols-3 gap-1.5 sm:grid-cols-5" aria-label="Feito e total por número">
        {celulas.map((c) => {
          const mais = Math.min(Math.max(0, Math.trunc(Number(acrescimo?.[c.numero]) || 0)), c.falta);
          const feitoMostrado = c.feito + mais;
          const falta = c.falta - mais;
          const pct = c.total > 0 ? Math.min(100, Math.round((feitoMostrado / c.total) * 100)) : 0;
          const completo = falta === 0 && c.total > 0;
          return (
            <li
              key={c.numero}
              data-numero-grade={c.numero}
              data-feito-total={`${feitoMostrado}/${c.total}`}
              data-falta={falta}
              className={`rounded-lg border p-2 ${mais > 0 ? 'border-primary bg-primary/5' : completo ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-border bg-card'}`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="inline-flex h-8 min-w-[2.25rem] items-center justify-center rounded-md bg-foreground px-1.5 font-mono text-lg font-bold leading-none text-background" aria-label={`Número ${c.numero}`}>
                  {c.numero}
                </span>
                {mais === 0 && completo && <Check className="h-5 w-5 text-emerald-600" weight="bold" aria-label="completo" />}
              </div>
              <div className="mt-1.5 whitespace-nowrap font-mono text-xl font-bold leading-none">
                {fmt(feitoMostrado)}<span className="text-muted-foreground">/</span>{fmt(c.total)}
              </div>
              <div className={`mt-1 flex items-center justify-between gap-1 whitespace-nowrap text-xs leading-tight ${completo ? 'font-semibold text-emerald-600' : 'text-muted-foreground'}`}>
                <span>{completo ? 'completo' : <>falta <b className="font-mono text-sm text-foreground">{fmt(falta)}</b></>}</span>
                {mais > 0 && <span className="rounded bg-primary px-1 font-mono text-[11px] font-bold text-primary-foreground" data-acrescimo={mais}>+{fmt(mais)}</span>}
              </div>
              {ficha?.grade[c.numero] ? (
                <div className="mt-0.5 whitespace-nowrap text-[11px] text-muted-foreground" data-por-ficha={ficha.grade[c.numero]}>{ficha.grade[c.numero]} por ficha</div>
              ) : null}
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
                <div className={`h-full rounded-full ${mais > 0 ? 'bg-primary' : 'bg-emerald-500'}`} style={{ width: `${pct}%` }} />
              </div>
            </li>
          );
        })}
      </ul>
      {!!semNumero && semNumero > 0 && (
        <p className="mt-2 text-xs text-muted-foreground" data-sem-numero={semNumero}>
          Mais {fmt(semNumero)} pares foram apontados no total do setor, sem número — não entram na grade acima.
        </p>
      )}
    </section>
  );
}
