import { useMemo, useState } from 'react';
import { Printer, DownloadSimple, CaretLeft, CaretRight } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { TalaoOp } from '@/lib/taloes';
import { roteiroDasOps } from '@/lib/taloesComponentes';
import { csvRelatorioSemanal, DIAS_SEMANA, semanaAnterior, semanaSeguinte, type RelatorioSemanalTaloes } from '@/lib/taloesRelatorio';
import { GerenciamentoTaloesPrint } from '@/components/taloes/GerenciamentoTaloesPrintWork';
import { FASE_PRODUCAO_LABEL, faseProducao, type FaseProducao } from '@/lib/sectors';

interface Props {
  ops: TalaoOp[];
  rel: RelatorioSemanalTaloes | null;
  loading?: boolean;
  erro?: string | null;
  weekStart: string;
  onWeekStart: (week: string) => void;
  setor: string;
  onSetor: (setor: string) => void;
  /** Atalho: escolhe o setor no módulo de lançamento (mesma página). */
  onLancarSetor?: (setor: string) => void;
}

export function GerenciamentoTaloes({ ops, rel, loading, erro, weekStart, onWeekStart, setor, onSetor, onLancarSetor }: Props) {
  const [imp, setImp] = useState(false);
  const setoresFiltro = useMemo(() => roteiroDasOps(ops), [ops]);
  const setoresPorFase = useMemo(() => {
    const fases: FaseProducao[] = ['preparacao', 'costura', 'montagem', 'finalizacao', 'expedicao'];
    return fases
      .map((fase) => ({ fase, rows: rel?.setores.filter((s) => faseProducao(s.setor) === fase) ?? [] }))
      .filter((g) => g.rows.length > 0);
  }, [rel]);

  const baixarCsv = () => {
    if (!rel) return;
    const blob = new Blob([csvRelatorioSemanal(rel)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `relatorio-taloes-${rel.week_start}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  if (imp && rel) {
    return (
      <div className="p-2">
        <div className="mb-3 flex gap-2 print:hidden">
          <Button onClick={() => window.print()}>Imprimir</Button>
          <Button variant="outline" onClick={() => setImp(false)}>Voltar</Button>
        </div>
        <GerenciamentoTaloesPrint rel={rel} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h2 className="text-lg font-semibold">Gerenciamento · relatório semanal</h2>
          <p className="text-sm text-muted-foreground">
            Para o dono e o encarregado: lançamentos da semana, o que falta e a meta de cada setor.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" className="h-11 lg:h-9" onClick={() => onWeekStart(semanaAnterior(weekStart))} aria-label="Semana anterior">
            <CaretLeft className="h-4 w-4" /> Semana anterior
          </Button>
          <div className="min-w-40 rounded-md border border-border bg-card px-3 py-2 text-center text-sm font-medium">
            {rel?.week_label ?? '…'}
          </div>
          <Button variant="outline" className="h-11 lg:h-9" onClick={() => onWeekStart(semanaSeguinte(weekStart))} aria-label="Próxima semana">
            Semana seguinte <CaretRight className="h-4 w-4" />
          </Button>
          <Select value={setor} onValueChange={onSetor}>
            <SelectTrigger className="h-11 w-56 lg:h-9" aria-label="Filtrar por setor">
              <SelectValue placeholder="Setor" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__todos__">Todos os setores</SelectItem>
              {setoresFiltro.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button variant="outline" className="h-11 lg:h-9" disabled={!rel} onClick={() => setImp(true)}>
            <Printer className="mr-1 h-4 w-4" /> Imprimir
          </Button>
          <Button variant="outline" className="h-11 lg:h-9" disabled={!rel} onClick={baixarCsv}>
            <DownloadSimple className="mr-1 h-4 w-4" /> Exportar CSV
          </Button>
        </div>
      </div>

      {erro && (
        <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          Não foi possível carregar o relatório: {erro}
        </div>
      )}
      {loading && !rel && <div className="text-sm text-muted-foreground">Carregando relatório da semana…</div>}

      {rel && (
        <>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            <Kpi label="Lançados na semana" valor={rel.totais.lancados} />
            <Kpi label="Meta da semana" valor={rel.totais.meta} />
            <Kpi label="Talões em aberto" valor={rel.totais.taloes_abertos} />
            <Kpi label="OPs atrasadas" valor={rel.totais.atrasos} alerta={rel.totais.atrasos > 0} />
          </div>

          <section className="rounded-lg border border-border bg-card p-3">
            <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide">Por setor · pares lançados</h3>
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-muted-foreground">
                    <th className="py-2 pr-2">Setor</th>
                    {DIAS_SEMANA.map((d) => <th key={d} className="px-1 py-2 text-right font-medium capitalize">{d}</th>)}
                    <th className="px-1 py-2 text-right">Total</th>
                    <th className="px-1 py-2 text-right">Meta</th>
                    <th className="px-1 py-2 text-right">Vs meta</th>
                    <th className="px-1 py-2 text-right">Abertos</th>
                    <th className="px-1 py-2 text-right">Concluídos</th>
                    <th className="px-1 py-2 text-right">Falta</th>
                    {onLancarSetor && <th className="px-1 py-2 text-right print:hidden">Lançar</th>}
                  </tr>
                </thead>
                <tbody>
                  {setoresPorFase.flatMap((g) => [
                    <tr key={`fase-${g.fase}`} className="bg-muted/50">
                      <td colSpan={12} className="py-1.5 pr-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        {FASE_PRODUCAO_LABEL[g.fase]}{g.fase === 'preparacao' ? ' · corte (palmilha, cabedal e tiras)' : ''}
                      </td>
                    </tr>,
                    ...g.rows.map((s) => (
                    <tr key={s.setor} className="border-b border-border/60">
                      <td className="py-2 pr-2 font-medium">{s.setor}</td>
                      {DIAS_SEMANA.map((d) => <td key={d} className="px-1 py-2 text-right font-mono">{s.lancados[d] || '—'}</td>)}
                      <td className="px-1 py-2 text-right font-mono font-bold">{s.lancados.total}</td>
                      <td className="px-1 py-2 text-right font-mono">{s.meta_semana}</td>
                      <td className={`px-1 py-2 text-right font-mono ${s.vs_meta < 0 ? 'text-destructive' : 'text-emerald-600'}`}>{s.vs_meta}</td>
                      <td className="px-1 py-2 text-right font-mono">{s.taloes_abertos}</td>
                      <td className="px-1 py-2 text-right font-mono">{s.taloes_concluidos}</td>
                      <td className="px-1 py-2 text-right font-mono">{s.pares_falta}</td>
                      {onLancarSetor && (
                        <td className="px-1 py-2 text-right print:hidden">
                          <Button variant="outline" size="sm" className="h-9" onClick={() => onLancarSetor(s.setor)}>
                            Lançar
                          </Button>
                        </td>
                      )}
                    </tr>
                    )),
                  ])}
                </tbody>
              </table>
            </div>
            <div className="flex flex-col gap-2 lg:hidden">
              {setoresPorFase.map((g) => (
                <div key={g.fase} className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    {FASE_PRODUCAO_LABEL[g.fase]}{g.fase === 'preparacao' ? ' · corte (palmilha, cabedal e tiras)' : ''}
                  </div>
                  {g.rows.map((s) => (
                <article key={s.setor} className="rounded-md border border-border bg-background p-3">
                  <div className="font-semibold">{s.setor}</div>
                  <div className="mt-2 grid grid-cols-4 gap-1 text-center text-xs">
                    {DIAS_SEMANA.map((d) => (
                      <div key={d}>
                        <div className="uppercase text-muted-foreground">{d}</div>
                        <div className="font-mono text-sm font-bold">{s.lancados[d] || '—'}</div>
                      </div>
                    ))}
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-1 text-sm">
                    <div>Total {s.lancados.total} · meta {s.meta_semana}</div>
                    <div className={s.vs_meta < 0 ? 'text-destructive' : 'text-emerald-600'}>Vs meta {s.vs_meta}</div>
                    <div>Abertos {s.taloes_abertos} · concl. {s.taloes_concluidos}</div>
                    <div>Falta {s.pares_falta} p</div>
                  </div>
                  {onLancarSetor && (
                    <Button variant="outline" className="mt-2 h-11 w-full print:hidden" onClick={() => onLancarSetor(s.setor)}>
                      Lançar neste setor
                    </Button>
                  )}
                </article>
              ))}
                </div>
              ))}
            </div>
          </section>

          <section className="rounded-lg border border-border bg-card p-3">
            <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide">O que falta por OP / pedido</h3>
            {rel.falta_por_op.length === 0 && <p className="text-sm text-muted-foreground">Nada em aberto nesta semana.</p>}
            <div className="hidden overflow-x-auto lg:block">
              {rel.falta_por_op.length > 0 && (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-muted-foreground">
                      <th className="py-2 pr-2">OP</th>
                      <th className="py-2 pr-2">Pedido</th>
                      <th className="py-2 pr-2">Ped. cliente</th>
                      <th className="py-2 pr-2">Ref / cor</th>
                      <th className="py-2 pr-2">Setor</th>
                      <th className="py-2 text-right">Falta</th>
                      <th className="py-2 text-right">Prazo</th>
                      <th className="py-2 text-right">Atraso</th>
                      {onLancarSetor && <th className="py-2 text-right print:hidden">Lançar</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {rel.falta_por_op.map((r) => (
                      <tr key={`${r.op}-${r.setor}`} className="border-b border-border/60">
                        <td className="py-2 pr-2 font-mono font-medium">{r.op}</td>
                        <td className="py-2 pr-2">{r.pv}</td>
                        <td className="py-2 pr-2 font-mono">{r.pedido_cliente ?? '—'}</td>
                        <td className="py-2 pr-2">{r.ref} {r.color}</td>
                        <td className="py-2 pr-2">{r.setor}</td>
                        <td className="py-2 text-right font-mono font-bold">{r.pares_falta}</td>
                        <td className="py-2 text-right font-mono">{r.prazo ?? '—'}</td>
                        <td className={`py-2 text-right font-mono ${r.atraso_dias ? 'text-destructive font-bold' : ''}`}>{r.atraso_dias ? `${r.atraso_dias} d` : '—'}</td>
                      {onLancarSetor && (
                        <td className="py-2 text-right print:hidden">
                          <Button variant="ghost" size="sm" className="h-9" onClick={() => onLancarSetor(r.setor)}>Lançar</Button>
                        </td>
                      )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <ul className="flex flex-col gap-2 lg:hidden">
              {rel.falta_por_op.map((r) => (
                <li key={`${r.op}-${r.setor}`} className="rounded-md border border-border bg-background p-3">
                  <div className="font-mono font-bold">{r.op}</div>
                  <div className="text-sm">{r.pv}{r.pedido_cliente ? ` · Ped. cliente ${r.pedido_cliente}` : ''} · {r.ref} {r.color}</div>
                  <div className="mt-1 text-sm">{r.setor} · falta <b>{r.pares_falta}</b> p</div>
                  <div className={`text-sm ${r.atraso_dias ? 'text-destructive' : 'text-muted-foreground'}`}>
                    Prazo {r.prazo ?? '—'}{r.atraso_dias ? ` · atrasado ${r.atraso_dias} d` : ''}
                  </div>
                  {onLancarSetor && (
                    <Button variant="outline" className="mt-2 h-11 w-full" onClick={() => onLancarSetor(r.setor)}>
                      Lançar neste setor
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}

function Kpi({ label, valor, alerta }: { label: string; valor: number; alerta?: boolean }) {
  return (
    <div className={`rounded-md border p-3 ${alerta ? 'border-destructive/40 bg-destructive/10' : 'border-border bg-card'}`}>
      <div className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={`font-mono text-2xl font-bold ${alerta ? 'text-destructive' : ''}`}>{valor.toLocaleString('pt-BR')}</div>
    </div>
  );
}
