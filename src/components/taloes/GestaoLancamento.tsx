import { useEffect, useMemo, useState } from 'react';
import { CaretDown, CaretRight, Minus, Plus } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { SearchInput } from '@/components/ui/search-input';
import { FeitoFalta } from '@/components/taloes/FeitoFalta';
import { GradePedido } from '@/components/taloes/GradePedido';
import { useMinWidth } from '@/hooks/useMinWidth';
import { feitoSemNumero, gradeDaFichaRefCor, gradeRefCor, progressoRefCor, progressoSetor, type Progresso } from '@/lib/gestaoProgresso';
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

  // iPad paisagem e desktop: lista à esquerda, painel de lançamento (grade + fichas) à direita.
  const lado = useMinWidth(1024);
  const selecionada = lado
    ? (filtradas.find((r) => r.key === aberta) ?? filtradas[0] ?? null)
    : null;
  const chaveAberta = lado ? (selecionada?.key ?? null) : aberta;

  // Confirmação depois de salvar: mostra o feito/falta já atualizado (lido do painel, não calculado à parte).
  const [confirmacao, setConfirmacao] = useState<Confirmacao | null>(null);
  useEffect(() => { setConfirmacao(null); }, [setorAtivo]);
  const lancarEConfirmar = async (linha: SaldoRefCor, partes: ParteLancamento[]) => {
    await onLancar(setorAtivo, linha, partes);
    const pares = partes.reduce((acc, p) => acc + somar(p.sizes), 0);
    const ppf = linha.ops.length ? paresPorFicha(linha.ops[0]) : 0;
    setConfirmacao({ key: linha.key, setor: setorAtivo, pares, fichas: ppf ? Math.round(pares / ppf) : 0, quando: new Date() });
  };

  const progSetorAtivo = setorAtivo ? progressoSetor(ops, setorAtivo) : null;

  const painel = (linha: SaldoRefCor) => (
    <PainelLancamento
      linha={linha}
      setor={setorAtivo}
      ops={ops}
      porNumeracao={porNumeracao}
      busy={busy}
      confirmacao={confirmacao?.key === linha.key && confirmacao.setor === setorAtivo ? confirmacao : null}
      onFecharConfirmacao={() => setConfirmacao(null)}
      onLancar={(partes) => lancarEConfirmar(linha, partes)}
    />
  );

  return (
    <section aria-label="Lançar produção" className="flex flex-col gap-3" data-gestao-lancamento="1">
      {aviso && <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-600">{aviso}</div>}

      <div>
        <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">1 · Setor · feito/falta de fichas</div>
        <div className="-mx-3 flex gap-2 overflow-x-auto px-3 pb-1 md:mx-0 md:grid md:grid-cols-4 md:overflow-visible md:px-0 lg:grid-cols-6" role="radiogroup" aria-label="Setor">
          {setores.map((nome) => {
            const on = canonicalStage(nome) === canonicalStage(setorAtivo);
            const prog = progressoSetor(ops, nome);
            const usaFichas = prog.fichas.total > 0;
            const f = faltaPorSetor.get(nome) ?? 0;
            return (
              <button
                key={nome}
                type="button"
                role="radio"
                aria-checked={on}
                data-setor-lancar={nome}
                onClick={() => escolher(nome)}
                className={`min-h-16 w-36 shrink-0 rounded-md border px-3 py-2 text-left md:w-auto ${on ? 'border-foreground bg-foreground text-background' : 'border-border bg-background'}`}
              >
                <div className="whitespace-nowrap text-sm font-semibold">{nome}</div>
                {usaFichas ? (
                  <div className="mt-1.5">
                    <FeitoFalta prog={prog.fichas} size="sm" invertido={on} />
                  </div>
                ) : (
                  <div className={`whitespace-nowrap text-[11px] ${on ? 'opacity-90' : 'text-muted-foreground'}`}>
                    {f > 0 ? `faltam ${f.toLocaleString('pt-BR')} p` : 'em dia'}
                  </div>
                )}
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
          <div className="mb-1 flex flex-wrap items-end justify-between gap-x-2 gap-y-0.5">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              2 · Ref / cor em {setorAtivo}
            </div>
            {progSetorAtivo && progSetorAtivo.fichas.total > 0 && (
              <div className="font-mono text-[11px] text-muted-foreground" data-resumo-setor={`${progSetorAtivo.fichas.feito}/${progSetorAtivo.fichas.falta}`}>
                setor: {progSetorAtivo.fichas.feito.toLocaleString('pt-BR')}/{progSetorAtivo.fichas.falta.toLocaleString('pt-BR')} de {progSetorAtivo.fichas.total.toLocaleString('pt-BR')} fichas
              </div>
            )}
          </div>
          <SearchInput
            className="mb-2"
            inputClassName="h-12 text-base md:h-12 lg:h-11 lg:text-sm"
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
          <div className={lado ? 'grid grid-cols-[minmax(20rem,26rem)_minmax(0,1fr)] items-start gap-4' : ''}>
            <div className={`flex flex-col gap-2 ${lado ? 'max-h-[calc(100dvh-20rem)] overflow-y-auto pr-1' : ''}`} data-lista-refcor="1">
              {filtradas.map((linha) => (
                <CartaoRefCor
                  key={linha.key}
                  linha={linha}
                  prog={progressoRefCor(ops, setorAtivo, linha.key).fichas}
                  aberta={chaveAberta === linha.key}
                  lado={lado}
                  onToggle={() => setAberta((k) => (lado ? linha.key : k === linha.key ? null : linha.key))}
                >
                  {!lado && chaveAberta === linha.key ? painel(linha) : null}
                </CartaoRefCor>
              ))}
            </div>
            {lado && selecionada && (
              <div className="sticky top-2 rounded-lg border border-primary bg-card" data-painel-lado="1">
                {painel(selecionada)}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

interface Confirmacao {
  key: string;
  setor: string;
  pares: number;
  fichas: number;
  quando: Date;
}

interface CartaoProps {
  linha: SaldoRefCor;
  prog: Progresso;
  aberta: boolean;
  lado: boolean;
  onToggle: () => void;
  children?: React.ReactNode;
}

/** Cabeçalho da ref/cor na lista: feito/falta (fichas) com o total visível. No iPhone/iPad retrato abre o painel embaixo; no paisagem seleciona o painel ao lado. */
function CartaoRefCor({ linha, prog, aberta, lado, onToggle, children }: CartaoProps) {
  const atraso = diasAtraso(linha.prazo);
  const semFichas = prog.total === 0;
  return (
    <article className={`rounded-lg border bg-card ${aberta ? 'border-primary' : 'border-border'}`} data-refcor={linha.key}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={aberta}
        className="flex min-h-[4.5rem] w-full items-center gap-2 p-3 text-left"
      >
        {!lado && (aberta ? <CaretDown className="h-5 w-5 shrink-0" aria-hidden /> : <CaretRight className="h-5 w-5 shrink-0" aria-hidden />)}
        <div className="min-w-0 flex-1">
          <div className="text-base font-bold leading-tight">{linha.ref} · {linha.color}</div>
          <div className="truncate text-xs text-muted-foreground">
            {linha.ops.map((o) => `${opCurta(o.op)} (${o.pv})`).join(' · ')}
          </div>
          {atraso > 0 && <div className="mt-0.5 text-[11px] font-semibold text-destructive">atrasado {atraso} d</div>}
        </div>
        <div className="w-32 shrink-0 text-right">
          {semFichas ? (
            <>
              <div className="font-mono text-lg font-bold leading-tight">{linha.total.toLocaleString('pt-BR')}</div>
              <div className="text-[11px] text-muted-foreground">pares faltam</div>
            </>
          ) : (
            <FeitoFalta prog={prog} className="text-right" />
          )}
        </div>
      </button>
      {children ? <div className="border-t border-border">{children}</div> : null}
    </article>
  );
}

interface PainelProps {
  linha: SaldoRefCor;
  setor: string;
  ops: TalaoOp[];
  porNumeracao: boolean;
  busy?: boolean;
  confirmacao: Confirmacao | null;
  onFecharConfirmacao: () => void;
  onLancar: (partes: ParteLancamento[]) => Promise<void> | void;
}

/**
 * Painel de lançamento de uma ref/cor: grade do pedido (feito/falta por número), lançamento por FICHAS
 * (o jeito do chão: corta de 10 em 10 fichas) e, recolhido, o ajuste por número que já existia.
 */
function PainelLancamento({ linha, setor, ops, porNumeracao, busy, confirmacao, onFecharConfirmacao, onLancar }: PainelProps) {
  const [qtd, setQtd] = useState<Grade>({});
  const [erro, setErro] = useState<string | null>(null);
  const [fichas, setFichas] = useState(0);
  const [resumo, setResumo] = useState<ParteLancamento[] | null>(null);
  useEffect(() => { setQtd({}); setErro(null); setFichas(0); setResumo(null); }, [setor, linha.key]);
  const prog = progressoRefCor(ops, setor, linha.key);
  const celulas = gradeRefCor(ops, setor, linha.key);
  const fichasFalta = fichasFaltando(linha);
  const ppf = linha.ops.length ? paresPorFicha(linha.ops[0]) : 0;
  // Número já com o que vai entrar: o resumo do "Conferir" ou, enquanto digita, as fichas escolhidas.
  const acrescimo: Grade | null = useMemo(() => {
    if (resumo) return somaPorNumero(resumo);
    if (!fichas) return null;
    try { return somaPorNumero(distribuirFichas(linha.itens, fichas)); } catch { return null; }
  }, [resumo, fichas, linha.itens]);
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
    <div className="flex flex-col gap-3 p-3" data-painel-lancamento={linha.key}>
      {confirmacao && (
        <div role="status" className="rounded-md border border-emerald-500/40 bg-emerald-500/10 p-3" data-confirmacao-lancamento="1">
          <div className="flex items-start justify-between gap-2">
            <div className="text-sm font-semibold text-emerald-600">
              ✓ Lançado em {confirmacao.setor}: {confirmacao.fichas} {confirmacao.fichas === 1 ? 'ficha' : 'fichas'} ({confirmacao.pares} pares)
            </div>
            <button type="button" onClick={onFecharConfirmacao} className="-m-2 min-h-11 min-w-11 p-2 text-xs text-muted-foreground underline" aria-label="Fechar aviso">fechar</button>
          </div>
          <div className="mt-1 text-sm">
            Agora: <b className="font-mono">{prog.fichas.feito.toLocaleString('pt-BR')}/{prog.fichas.falta.toLocaleString('pt-BR')}</b> de {prog.fichas.total.toLocaleString('pt-BR')} fichas (feito/falta)
          </div>
        </div>
      )}

      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-lg font-bold leading-tight">{linha.ref} · {linha.color}</div>
          <div className="text-xs text-muted-foreground">{linha.ops.map((o) => `${opCurta(o.op)} (${o.pv})`).join(' · ')} · {setor}</div>
        </div>
        {prog.fichas.total > 0 && <FeitoFalta prog={prog.fichas} size="lg" className="w-36 shrink-0 text-right" />}
      </div>

      <GradePedido
        celulas={celulas}
        fichas={prog.fichas}
        acrescimo={acrescimo}
        semNumero={feitoSemNumero(ops, setor, linha.key)}
        ficha={gradeDaFichaRefCor(ops, linha.key)}
      />

      <div className="rounded-md border border-primary/40 bg-primary/5 p-2" data-fichas="1">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          3 · Fichas cortadas{ppf ? ` · 1 ficha = ${ppf} pares` : ''}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-2">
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
          <Button type="button" variant="outline" className="h-12 px-3 text-sm" disabled={fichasFalta === 0 || fichas === 10 || busy} onClick={() => setFichasN(Math.min(10, fichasFalta))}>
            +10 (1 talão)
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
            <div className="mt-0.5 font-mono text-[13px]">
              depois: {(prog.fichas.feito + fichas).toLocaleString('pt-BR')}/{(prog.fichas.falta - fichas).toLocaleString('pt-BR')} de {prog.fichas.total.toLocaleString('pt-BR')} fichas
            </div>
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
        <p className="mt-2 text-[11px] text-muted-foreground">
          As fichas entram nos talões desta ref/cor, da OP mais atrasada para a mais nova.
        </p>
      </div>

      <details className="rounded-md border border-border bg-background" data-ajuste-numero="1">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 px-3 text-sm font-semibold">
          <span>Ajuste por número (fora de ficha inteira)</span>
          <CaretRight className="h-4 w-4" aria-hidden />
        </summary>
        <div className="border-t border-border p-3">
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            Quanto foi feito {porNumeracao ? 'em cada número' : '(total)'}
          </div>
          {porNumeracao ? (
            <div className="grid grid-cols-1 gap-1.5 xl:grid-cols-2">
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
                    <Button type="button" variant="outline" className="h-11 w-11 shrink-0 p-0" disabled={!m} onClick={() => set(k, m - 1)} aria-label={`Menos 1 no ${k}`}>
                      <Minus className="h-5 w-5" aria-hidden />
                    </Button>
                    <input
                      inputMode="numeric"
                      aria-label={`Quantidade no ${k}`}
                      value={m || ''}
                      placeholder="0"
                      onChange={(e) => set(k, Number(e.target.value.replace(/\D/g, '')))}
                      disabled={f === 0}
                      className="h-11 w-14 shrink-0 rounded-md border border-border bg-background text-center font-mono text-lg font-bold"
                    />
                    <Button type="button" variant="outline" className="h-11 w-11 shrink-0 p-0" disabled={m >= f} onClick={() => set(k, m + 1)} aria-label={`Mais 1 no ${k}`}>
                      <Plus className="h-5 w-5" aria-hidden />
                    </Button>
                    <Button type="button" variant="ghost" className="h-11 min-w-11 shrink-0 px-2 text-xs" disabled={f === 0 || m === f} onClick={() => set(k, f)} aria-label={`Tudo do ${k}`}>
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
          <div className="mt-2 flex flex-col gap-2 sm:flex-row">
            <Button type="button" className="h-12 shrink-0 text-base font-semibold sm:flex-1" disabled={!marcado || busy} onClick={() => lancar(qtd)}>
              {busy ? 'Lançando…' : `Lançar ${marcado} pares`}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-12 shrink-0 sm:flex-1"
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
      </details>
      {erro && <div role="alert" className="rounded-md bg-red-500/10 p-2 text-sm text-red-600">{erro}</div>}
    </div>
  );
}
