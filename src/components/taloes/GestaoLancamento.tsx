import { useEffect, useMemo, useState } from 'react';
import { CaretDown, CaretRight, Minus, Plus } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { SearchInput } from '@/components/ui/search-input';
import {
  canonicalStage,
  codigoTalao,
  distribuirLancamento,
  setorLancaPorNumeracao,
  type Grade,
  type TalaoOp,
} from '@/lib/taloes';
import {
  diasAtraso,
  distribuirFichas,
  distribuirPorTaloes,
  fichasFaltando,
  paresPorFicha,
  somaPorNumero,
  numerosDaLinha,
  saldoPorRefCor,
  setoresDaGestao,
  type ParteLancamento,
  type SaldoRefCor,
} from '@/lib/gestaoLancamento';

export interface GestaoLancamentoProps {
  ops: TalaoOp[];
  /** Grava as partes (uma por talão) — a página chama apontar_talao para cada uma. */
  onLancar: (setor: string, linha: SaldoRefCor, partes: ParteLancamento[]) => Promise<void> | void;
  busy?: boolean;
  aviso?: string | null;
  setorInicial?: string | null;
  onSetor?: (setor: string) => void;
}

function somar(g: Grade): number {
  return Object.values(g).reduce((s, v) => s + (v > 0 ? v : 0), 0);
}

function opCurta(op: string): string {
  return op.replace(/^OP-\d{4}-/, '');
}

/**
 * Gestão · lançar produção no sistema.
 * Setor → ref/cor → número → quantidade. A tela mostra só o saldo que falta.
 */
export function GestaoLancamento({ ops, onLancar, busy, aviso, setorInicial, onSetor }: GestaoLancamentoProps) {
  const setores = useMemo(() => setoresDaGestao(ops), [ops]);
  const [setor, setSetor] = useState<string>(setorInicial || '');
  const [busca, setBusca] = useState('');
  const [aberta, setAberta] = useState<string | null>(null);

  useEffect(() => {
    if (setorInicial) setSetor(setorInicial);
  }, [setorInicial]);
  // Sem setor escolhido: começa no primeiro com saldo.
  const faltaPorSetor = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of setores) m.set(s, saldoPorRefCor(ops, s).reduce((acc, r) => acc + r.total, 0));
    return m;
  }, [ops, setores]);
  const setorAtivo = setor && setores.some((s) => canonicalStage(s) === canonicalStage(setor))
    ? setores.find((s) => canonicalStage(s) === canonicalStage(setor))!
    : (setores.find((s) => (faltaPorSetor.get(s) ?? 0) > 0) ?? setores[0] ?? '');

  const linhas = useMemo(() => (setorAtivo ? saldoPorRefCor(ops, setorAtivo) : []), [ops, setorAtivo]);
  const filtradas = useMemo(() => {
    const q = busca.trim().toLowerCase();
    if (!q) return linhas;
    return linhas.filter((r) =>
      [r.ref, r.color, ...r.ops.flatMap((o) => [o.op, o.pv, o.client ?? ''])].join(' ').toLowerCase().includes(q));
  }, [linhas, busca]);

  const escolher = (nome: string) => {
    setSetor(nome);
    setAberta(null);
    onSetor?.(nome);
  };

  const porNumeracao = setorAtivo ? setorLancaPorNumeracao(setorAtivo) : true;

  return (
    <section aria-label="Lançar produção" className="flex flex-col gap-3" data-gestao-lancamento="1">
      <div>
        <h2 className="text-lg font-semibold">Lançar produção</h2>
        <p className="text-sm text-muted-foreground">
          Escolha o setor, a ref/cor e diga quanto foi feito em cada número. A tela mostra só o que falta.
        </p>
      </div>
      {aviso && <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-600">{aviso}</div>}

      <div>
        <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">1 · Setor</div>
        <div className="-mx-3 flex gap-2 overflow-x-auto px-3 pb-1 lg:mx-0 lg:flex-wrap lg:px-0" role="radiogroup" aria-label="Setor">
          {setores.map((nome) => {
            const on = canonicalStage(nome) === canonicalStage(setorAtivo);
            const f = faltaPorSetor.get(nome) ?? 0;
            return (
              <button
                key={nome}
                type="button"
                role="radio"
                aria-checked={on}
                data-setor-lancar={nome}
                onClick={() => escolher(nome)}
                className={`min-h-14 shrink-0 rounded-md border px-3 py-1.5 text-left ${on ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background'}`}
              >
                <div className="whitespace-nowrap text-sm font-semibold">{nome}</div>
                <div className={`whitespace-nowrap text-[11px] ${on ? 'opacity-90' : 'text-muted-foreground'}`}>
                  {f > 0 ? `faltam ${f.toLocaleString('pt-BR')} p` : 'em dia'}
                </div>
              </button>
            );
          })}
        </div>
        {setores.length === 0 && (
          <div className="rounded-md border border-border bg-card p-4 text-sm text-muted-foreground">Nenhuma OP aberta com talões.</div>
        )}
      </div>

      {setorAtivo && (
        <div>
          <div className="mb-1 flex items-end justify-between gap-2">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              2 · Ref / cor em {setorAtivo}
            </div>
            <div className="text-[11px] text-muted-foreground">{porNumeracao ? 'por número' : 'só o total'}</div>
          </div>
          <SearchInput
            className="mb-2"
            inputClassName="h-12 text-base lg:h-10 lg:text-sm"
            value={busca}
            onChange={setBusca}
            placeholder="Buscar ref, cor, OP ou pedido"
            aria-label="Buscar ref ou cor"
            hideHint
          />
          {filtradas.length === 0 && (
            <div className="rounded-md border border-border bg-card p-4 text-sm text-muted-foreground">
              {busca.trim() ? `Nada pendente em ${setorAtivo} para “${busca.trim()}”.` : `Nada pendente em ${setorAtivo}.`}
            </div>
          )}
          <div className="flex flex-col gap-2">
            {filtradas.map((linha) => (
              <LinhaRefCor
                key={linha.key}
                linha={linha}
                setor={setorAtivo}
                porNumeracao={porNumeracao}
                aberta={aberta === linha.key}
                onToggle={() => setAberta((k) => (k === linha.key ? null : linha.key))}
                busy={busy}
                onLancar={(partes) => onLancar(setorAtivo, linha, partes)}
              />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

interface LinhaProps {
  linha: SaldoRefCor;
  setor: string;
  porNumeracao: boolean;
  aberta: boolean;
  onToggle: () => void;
  busy?: boolean;
  onLancar: (partes: ParteLancamento[]) => Promise<void> | void;
}

function LinhaRefCor({ linha, setor, porNumeracao, aberta, onToggle, busy, onLancar }: LinhaProps) {
  const [qtd, setQtd] = useState<Grade>({});
  const [erro, setErro] = useState<string | null>(null);
  const [fichas, setFichas] = useState(0);
  const [resumo, setResumo] = useState<ParteLancamento[] | null>(null);
  useEffect(() => { setQtd({}); setErro(null); setFichas(0); setResumo(null); }, [setor, linha.key]);
  const fichasFalta = fichasFaltando(linha);
  const ppf = linha.ops.length ? paresPorFicha(linha.ops[0]) : 0;
  const setFichasN = (v: number) => { setErro(null); setResumo(null); setFichas(Math.max(0, Math.min(fichasFalta, Math.trunc(v) || 0))); };
  const prepararFichas = () => {
    try {
      const partes = distribuirFichas(linha.itens, fichas);
      if (!partes.length) { setErro('Informe ao menos 1 ficha.'); return; }
      setResumo(partes);
    } catch (e) { setErro((e as Error).message); }
  };
  const gravarFichas = async () => {
    if (!resumo) return;
    try {
      await onLancar(resumo);
      setResumo(null);
      setFichas(0);
    } catch (e) { setErro((e as Error).message); }
  };

  const numeros = numerosDaLinha(linha);
  const marcado = somar(qtd);
  const atraso = diasAtraso(linha.prazo);
  const set = (k: string, v: number) => {
    setErro(null);
    setQtd((m) => ({ ...m, [k]: Math.max(0, Math.min(linha.falta[k] ?? 0, Math.trunc(v) || 0)) }));
  };
  const setTotal = (v: number) => { setErro(null); setQtd(distribuirLancamento(linha.falta, v)); };

  const lancar = async (sizes: Grade) => {
    try {
      const partes = distribuirPorTaloes(linha.itens, sizes);
      if (!partes.length) { setErro('Marque ao menos 1 par.'); return; }
      await onLancar(partes);
      setQtd({});
    } catch (e) {
      setErro((e as Error).message);
    }
  };

  return (
    <article className={`rounded-lg border bg-card ${aberta ? 'border-primary' : 'border-border'}`} data-refcor={linha.key}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={aberta}
        className="flex min-h-16 w-full items-center gap-2 p-3 text-left"
      >
        {aberta ? <CaretDown className="h-5 w-5 shrink-0" aria-hidden /> : <CaretRight className="h-5 w-5 shrink-0" aria-hidden />}
        <div className="min-w-0 flex-1">
          <div className="text-base font-bold leading-tight">{linha.ref} · {linha.color}</div>
          <div className="truncate text-xs text-muted-foreground">
            {linha.ops.map((o) => `${opCurta(o.op)} (${o.pv})`).join(' · ')}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div className="font-mono text-lg font-bold leading-tight">{linha.total.toLocaleString('pt-BR')}</div>
          <div className={`text-[11px] ${atraso ? 'text-destructive' : 'text-muted-foreground'}`}>
            {atraso ? `faltam · atrasado ${atraso} d` : 'pares faltam'}
          </div>
        </div>
      </button>

      {aberta && (
        <div className="border-t border-border p-3">
          <div className="mb-3 rounded-md border border-primary/40 bg-primary/5 p-2" data-fichas="1">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Fichas cortadas{ppf ? ` · 1 ficha = ${ppf} pares` : ''}
            </div>
            <div className="mt-1 flex items-center gap-2">
              <Button type="button" variant="outline" className="h-12 w-12 p-0" disabled={!fichas || busy} onClick={() => setFichasN(fichas - 1)} aria-label="Menos 1 ficha">
                <Minus className="h-5 w-5" aria-hidden />
              </Button>
              <input
                inputMode="numeric"
                aria-label="Fichas cortadas"
                value={fichas || ''}
                placeholder="0"
                onChange={(e) => setFichasN(Number(e.target.value.replace(/\D/g, '')))}
                disabled={fichasFalta === 0}
                className="h-12 w-20 rounded-md border border-border bg-background text-center font-mono text-2xl font-bold"
              />
              <Button type="button" variant="outline" className="h-12 w-12 p-0" disabled={fichas >= fichasFalta || busy} onClick={() => setFichasN(fichas + 1)} aria-label="Mais 1 ficha">
                <Plus className="h-5 w-5" aria-hidden />
              </Button>
              <div className="text-sm leading-tight">
                <div>faltam <b className="font-mono">{fichasFalta}</b> fichas</div>
                <div className="text-[11px] text-muted-foreground">10 fichas ≈ 1 talão</div>
              </div>
            </div>
            {!resumo && (
              <Button type="button" className="mt-2 h-12 w-full text-base" disabled={!fichas || busy} onClick={prepararFichas}>
                Conferir {fichas || ''} fichas ({fichas * ppf} pares)
              </Button>
            )}
            {resumo && (
              <div className="mt-2 rounded-md border border-border bg-background p-2 text-sm" role="region" aria-label="Resumo das fichas">
                <div className="font-semibold">Vai lançar {fichas} fichas · {resumo.reduce((s, p) => s + somar(p.sizes), 0)} pares em {setor}</div>
                <ul className="mt-1 space-y-0.5 text-[13px]">
                  {resumo.map((p) => (
                    <li key={p.talao.id}>
                      <span className="font-mono font-bold">{codigoTalao(p.op.op, p.talao.n)}</span>
                      {' · '}{somar(p.sizes)} p ({Object.entries(p.sizes).map(([k, v]) => `${k}:${v}`).join(' ')})
                    </li>
                  ))}
                </ul>
                <div className="mt-1 text-[12px] text-muted-foreground">
                  Por número: {Object.entries(somaPorNumero(resumo)).sort((a, b) => Number(a[0]) - Number(b[0])).map(([k, v]) => `${k}: ${v}`).join(' · ')}
                </div>
                <div className="mt-2 flex gap-2">
                  <Button type="button" variant="outline" className="h-12 flex-1" onClick={() => setResumo(null)} disabled={busy}>Cancelar</Button>
                  <Button type="button" className="h-12 flex-1 font-semibold" onClick={gravarFichas} disabled={busy}>
                    {busy ? 'Lançando…' : 'Confirmar e lançar'}
                  </Button>
                </div>
              </div>
            )}
          </div>
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            ou 3 · Quanto foi feito {porNumeracao ? 'em cada número' : '(total)'}
          </div>
          {porNumeracao ? (
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
              {numeros.map((k) => {
                const f = linha.falta[k] ?? 0;
                const m = qtd[k] ?? 0;
                return (
                  <div
                    key={k}
                    data-numero={k}
                    className={`flex items-center gap-2 rounded-md border p-1.5 ${f === 0 ? 'border-border bg-muted/40 opacity-60' : 'border-border bg-background'}`}
                  >
                    <div className="w-11 text-center text-xl font-bold">{k}</div>
                    <div className="flex-1 text-sm leading-tight">
                      <span className="text-muted-foreground">falta </span>
                      <span className="font-mono text-lg font-bold">{f - m}</span>
                      {m > 0 && <div className="text-[11px] text-muted-foreground">de {f}</div>}
                    </div>
                    <Button type="button" variant="outline" className="h-11 w-11 p-0" disabled={!m} onClick={() => set(k, m - 1)} aria-label={`Menos 1 no ${k}`}>
                      <Minus className="h-5 w-5" aria-hidden />
                    </Button>
                    <input
                      inputMode="numeric"
                      aria-label={`Quantidade no ${k}`}
                      value={m || ''}
                      placeholder="0"
                      onChange={(e) => set(k, Number(e.target.value.replace(/\D/g, '')))}
                      disabled={f === 0}
                      className="h-11 w-14 rounded-md border border-border bg-background text-center font-mono text-lg font-bold"
                    />
                    <Button type="button" variant="outline" className="h-11 w-11 p-0" disabled={m >= f} onClick={() => set(k, m + 1)} aria-label={`Mais 1 no ${k}`}>
                      <Plus className="h-5 w-5" aria-hidden />
                    </Button>
                    <Button type="button" variant="ghost" className="h-11 px-2 text-xs" disabled={f === 0 || m === f} onClick={() => set(k, f)} aria-label={`Tudo do ${k}`}>
                      Tudo
                    </Button>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" className="h-12 w-12 p-0" disabled={!marcado} onClick={() => setTotal(marcado - 1)} aria-label="Menos 1 par">
                <Minus className="h-5 w-5" aria-hidden />
              </Button>
              <input
                inputMode="numeric"
                aria-label="Total a lançar"
                value={marcado || ''}
                placeholder="0"
                onChange={(e) => setTotal(Number(e.target.value.replace(/\D/g, '')))}
                className="h-12 w-24 rounded-md border border-border bg-background text-center font-mono text-2xl font-bold"
              />
              <Button type="button" variant="outline" className="h-12 w-12 p-0" disabled={marcado >= linha.total} onClick={() => setTotal(marcado + 1)} aria-label="Mais 1 par">
                <Plus className="h-5 w-5" aria-hidden />
              </Button>
              <div className="text-sm text-muted-foreground">falta {linha.total - marcado}</div>
            </div>
          )}

          {erro && <div role="alert" className="mt-2 rounded-md bg-red-500/10 p-2 text-sm text-red-600">{erro}</div>}
          <p className="mt-2 text-[11px] text-muted-foreground">
            A quantidade entra nos talões desta ref/cor, da OP mais atrasada para a mais nova.
          </p>
          <div className="mt-2 flex flex-col gap-2 sm:flex-row">
            <Button
              type="button"
              className="h-14 flex-1 text-base font-semibold sm:h-11"
              disabled={!marcado || busy}
              onClick={() => lancar(qtd)}
            >
              {busy ? 'Lançando…' : `Lançar ${marcado} pares`}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-12 flex-1 sm:h-11"
              disabled={busy || linha.total === 0}
              onClick={() => {
                if (window.confirm(`Lançar tudo que falta de ${linha.ref} · ${linha.color} em ${setor} (${linha.total} pares)?`)) {
                  void lancar({ ...linha.falta });
                }
              }}
            >
              Lançar tudo que falta ({linha.total})
            </Button>
          </div>
        </div>
      )}
    </article>
  );
}
