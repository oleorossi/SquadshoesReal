import { useEffect, useMemo, useState } from 'react';
import { CaretDown, CaretRight, Minus, Plus } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { SearchInput } from '@/components/ui/search-input';
import { FeitoFalta } from '@/components/taloes/FeitoFalta';
import { LinhaRazaoSocial } from '@/components/taloes/LinhaRazaoSocial';
import { GradePedido } from '@/components/taloes/GradePedido';
import { SeletorSetoresCompacto, type ItemSetorCompacto } from '@/components/taloes/SeletorSetoresCompacto';
import { ehSetorCorte, setorPorFaca } from '@/lib/modoCorte';
import { matchesAllTerms } from '@/lib/search';
import { useMinWidth } from '@/hooks/useMinWidth';
import { SoleShortageAlert } from '@/components/production/SoleShortageAlert';
import { feitoSemNumero, gradeDaFichaRefCor, gradeRefCor, progressoRefCor, progressoSetor, comUnidade, textoFeitoFalta, type Progresso } from '@/lib/gestaoProgresso';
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
  rotuloLancamento,
  rotuloPedidoOps,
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
  /** Ao tocar um setor de corte, volta ao Modo corte com esse setor marcado. */
  onModoCorte?: (setor: string) => void;
  /** Abre o histórico da OP para desfazer ou corrigir um setor. */
  onHistorico?: (op: TalaoOp) => void;
}

function somar(g: Grade): number {
  return Object.values(g).reduce((s, v) => s + (v > 0 ? v : 0), 0);
}

/**
 * Gestão · lançar produção no sistema.
 * Setor → pedido + ref/cor → número → quantidade. A tela mostra só o saldo que falta deste pedido.
 */
export function GestaoLancamento({ ops, onLancar, busy, aviso, setorInicial, onSetor, onModoCorte, onHistorico }: GestaoLancamentoProps) {
  const setores = useMemo(() => setoresDaGestao(ops), [ops]);
  // Aviso de solado (Solagem): só OPs ainda abertas.
  const opsAbertasIds = useMemo(() => ops.filter((o) => o.status !== 'Finalizado').map((o) => o.order_id), [ops]);
  const largo = useMinWidth(768);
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
    if (!busca.trim()) return linhas;
    return linhas.filter((r) => matchesAllTerms(
      [r.ref, r.color, ...r.ops.flatMap((o) => [o.op, o.pv, o.client ?? ''])],
      busca,
    ));
  }, [linhas, busca]);

  const escolher = (nome: string) => {
    if (onModoCorte && ehSetorCorte(nome)) {
      onModoCorte(nome);
      return;
    }
    setSetor(nome);
    setAberta(null);
    onSetor?.(nome);
  };

  const itensSetores: ItemSetorCompacto[] = useMemo(() => setores.map((nome) => {
    const on = canonicalStage(nome) === canonicalStage(setorAtivo) && !(onModoCorte && ehSetorCorte(nome));
    const prog = progressoSetor(ops, nome);
    const usaFichas = prog.fichas.total > 0;
    const f = faltaPorSetor.get(nome) ?? 0;
    return {
      nome,
      selecionado: on,
      porFaca: setorPorFaca(nome),
      progressoFichas: usaFichas ? prog.fichas : null,
      faltaPares: usaFichas ? undefined : f,
    };
  }), [setores, setorAtivo, ops, faltaPorSetor, onModoCorte]);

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
        <SeletorSetoresCompacto
          itens={itensSetores}
          selecao="single"
          aria-label="Setor"
          onEscolher={escolher}
          dataAttrs={(nome) => ({ 'data-setor-lancar': nome })}
        />
        {setores.length === 0 && (
          <div className="rounded-md border border-border bg-card p-4 text-sm text-muted-foreground">Nenhuma OP aberta com talões.</div>
        )}
      </div>

      {setorAtivo && canonicalStage(setorAtivo) === canonicalStage('Solagem') && (
        <SoleShortageAlert orderIds={opsAbertasIds} compact={!largo} />
      )}

      {setorAtivo && (
        <div>
          <div className="mb-1 flex flex-wrap items-end justify-between gap-x-2 gap-y-0.5">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              2 · Ref / cor em {setorAtivo}
            </div>
            {progSetorAtivo && progSetorAtivo.fichas.total > 0 && (
              <div className="font-mono text-[11px] text-muted-foreground" data-resumo-setor={`${progSetorAtivo.fichas.feito}/${progSetorAtivo.fichas.falta}`}>
                setor: {textoFeitoFalta(progSetorAtivo.fichas)} · de {comUnidade(progSetorAtivo.fichas.total)}
              </div>
            )}
          </div>
          <SearchInput
            className="mb-2"
            inputClassName="h-12 text-base md:h-12 lg:h-11 lg:text-sm"
            value={busca}
            onChange={setBusca}
            placeholder="Buscar ref, cor, OP, pedido ou cliente"
            aria-label="Buscar ref ou cor"
            hideHint
          />
          {filtradas.length === 0 && (
            <div className="rounded-md border border-border bg-card p-4 text-sm text-muted-foreground">
              {busca.trim() ? `Nada pendente em ${setorAtivo} para “${busca.trim()}”.` : `Nada pendente em ${setorAtivo}.`}
            </div>
          )}
          <div className={lado ? 'grid grid-cols-[minmax(19rem,22rem)_minmax(0,1fr)] items-start gap-4' : ''}>
            <div className={`flex flex-col gap-2 ${lado ? 'max-h-[calc(100dvh-20rem)] overflow-y-auto pr-1' : ''}`} data-lista-refcor="1">
              {filtradas.map((linha) => (
                <CartaoRefCor
                  key={linha.key}
                  linha={linha}
                  prog={progressoRefCor(ops, setorAtivo, linha.key).fichas}
                  aberta={chaveAberta === linha.key}
                  lado={lado}
                  onHistorico={onHistorico}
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
  onHistorico?: (op: TalaoOp) => void;
  children?: React.ReactNode;
}

/** Cabeçalho da ref/cor na lista: feito/falta (fichas) com o total visível. No iPhone/iPad retrato abre o painel embaixo; no paisagem seleciona o painel ao lado. */
function CartaoRefCor({ linha, prog, aberta, lado, onToggle, onHistorico, children }: CartaoProps) {
  const atraso = diasAtraso(linha.prazo);
  const semFichas = prog.total === 0;
  const pedido = rotuloPedidoOps(linha.ops);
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
          <LinhaRazaoSocial ops={linha.ops} className="text-sm font-semibold text-foreground" />
          <div className="truncate text-xs text-muted-foreground" title={pedido}>{pedido}</div>
          {atraso > 0 && <div className="mt-0.5 text-[11px] font-semibold text-destructive">atrasado {atraso} d</div>}
        </div>
        <div className="w-32 shrink-0 text-right">
          {semFichas ? (
            <>
              <div className="font-mono text-lg font-bold leading-tight">{comUnidade(linha.total, 'pares')}</div>
              <div className="text-[11px] text-muted-foreground">faltam</div>
            </>
          ) : (
            <FeitoFalta prog={prog} className="text-right" />
          )}
        </div>
      </button>
      {onHistorico && (
        <div className="flex flex-wrap gap-2 border-t border-border px-3 py-2">
          {linha.ops.map((op) => (
            <Button
              key={op.order_id}
              type="button"
              variant="outline"
              className="h-11"
              data-historico-op={op.order_id}
              onClick={() => onHistorico(op)}
            >
              Histórico / Corrigir
            </Button>
          ))}
        </div>
      )}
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
              ✓ Lançado em {confirmacao.setor}: {comUnidade(confirmacao.fichas)} ({comUnidade(confirmacao.pares, 'pares')})
            </div>
            <button type="button" onClick={onFecharConfirmacao} className="-m-2 min-h-11 min-w-11 p-2 text-xs text-muted-foreground underline" aria-label="Fechar aviso">fechar</button>
          </div>
          <div className="mt-1 text-sm">
            Agora (já salvo): <b>{textoFeitoFalta(prog.fichas)}</b> · de {comUnidade(prog.fichas.total)}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-[11rem] flex-1">
          <div className="text-lg font-bold leading-tight">{linha.ref} · {linha.color}</div>
          <LinhaRazaoSocial ops={linha.ops} detalhe className="mt-0.5 text-sm font-semibold text-foreground" />
          <div className="text-xs text-muted-foreground">{rotuloPedidoOps(linha.ops)} · {setor}</div>
        </div>
        {prog.fichas.total > 0 && <FeitoFalta prog={prog.fichas} size="lg" titulo={acrescimo ? 'agora' : undefined} className="w-44 shrink-0" />}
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
          3 · Fichas cortadas{ppf ? ` · 1 ficha = ${comUnidade(ppf, 'pares')}` : ''}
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
            +10 fichas (1 talão)
          </Button>
          <div className="text-sm leading-tight">
            <div>faltam <b className="font-mono">{comUnidade(fichasFalta)}</b></div>
            <div className="text-[11px] text-muted-foreground">10 fichas ≈ 1 talão</div>
          </div>
        </div>
        {!resumo && (
          <Button type="button" className="mt-2 h-12 w-full text-base" disabled={!fichas || busy} onClick={prepararFichas}>
            Conferir {comUnidade(fichas)} ({comUnidade(fichas * ppf, 'pares')})
          </Button>
        )}
        {resumo && (
          <div className="mt-2 rounded-md border border-border bg-background p-2 text-sm" role="region" aria-label="Resumo das fichas">
            <div className="font-semibold">Vai lançar {comUnidade(fichas)} · {comUnidade(resumo.reduce((s, p) => s + somar(p.sizes), 0), 'pares')} em {setor}</div>
            <div className="mt-0.5 font-mono text-[13px]">
              DEPOIS de salvar: feito {comUnidade(prog.fichas.feito + fichas)} · falta {comUnidade(prog.fichas.falta - fichas)} · de {comUnidade(prog.fichas.total)}
            </div>
            <ul className="mt-1 space-y-0.5 text-[13px]">
              {resumo.map((p) => (
                <li key={p.talao.id}>
                  <span className="font-mono font-bold">{codigoTalao(p.op.op, p.talao.n)}</span>
                  {' · '}{comUnidade(somar(p.sizes), 'pares')} ({Object.entries(p.sizes).map(([k, v]) => `${k}: ${comUnidade(v, 'pares')}`).join(' · ')})
                </li>
              ))}
            </ul>
            <div className="mt-1 text-[12px] text-muted-foreground">
              Por número: {Object.entries(somaPorNumero(resumo)).sort((a, b) => Number(a[0]) - Number(b[0])).map(([k, v]) => `${k}: ${comUnidade(v, 'pares')}`).join(' · ')}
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
          As fichas entram nos talões deste pedido, da OP mais atrasada para a mais nova.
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
                      <span className="font-mono text-lg font-bold">{f - m}</span> {f - m === 1 ? 'par' : 'pares'}
                      {m > 0 && <div className="text-[11px] text-muted-foreground">de {comUnidade(f, 'pares')}</div>}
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
              <div className="text-sm text-muted-foreground">falta {comUnidade(linha.total - marcado, 'pares')}</div>
            </div>
          )}
          <div className="mt-2 flex flex-col gap-2 sm:flex-row">
            <Button type="button" className="h-12 shrink-0 text-base font-semibold sm:flex-1" disabled={!marcado || busy} onClick={() => lancar(qtd)}>
              {busy ? 'Lançando…' : `Lançar ${comUnidade(marcado, 'pares')}`}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-12 shrink-0 sm:flex-1"
              disabled={busy || linha.total === 0}
              onClick={() => {
                if (window.confirm(`Lançar tudo que falta de ${rotuloLancamento(linha)} em ${setor} (${linha.total} pares)?`)) {
                  void lancar({ ...linha.falta });
                }
              }}
            >
              Lançar tudo que falta ({comUnidade(linha.total, 'pares')})
            </Button>
          </div>
        </div>
      </details>
      {erro && <div role="alert" className="rounded-md bg-red-500/10 p-2 text-sm text-red-600">{erro}</div>}
    </div>
  );
}
