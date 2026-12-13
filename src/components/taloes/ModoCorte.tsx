import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowCounterClockwise, CaretRight, X } from '@phosphor-icons/react';
import { useMinWidth } from '@/hooks/useMinWidth';
import { useKeyboardInset } from '@/hooks/useKeyboardInset';
import { Button } from '@/components/ui/button';
import { SearchInput } from '@/components/ui/search-input';
import { CampoQuantidade } from '@/components/taloes/CampoQuantidade';
import { FeitoFalta } from '@/components/taloes/FeitoFalta';
import { LinhaRazaoSocial } from '@/components/taloes/LinhaRazaoSocial';
import { GradePedido } from '@/components/taloes/GradePedido';
import { SeletorSetoresCompacto, type ItemSetorCompacto } from '@/components/taloes/SeletorSetoresCompacto';
import { feitoSemNumero, gradeDaFichaRefCor, gradeRefCor, progressoRefCor, progressoSetor, comUnidade, textoFeitoFalta } from '@/lib/gestaoProgresso';
import { matchesAllTerms } from '@/lib/search';
import { canonicalStage, codigoTalao, setoresPermitemNumeroANumero, type Grade, type TalaoOp } from '@/lib/taloes';
import {
  chaveDoUltimoLancamento, diasAtraso, distribuirFichas, fichasFaltando, numerosDaLinha, paresPorFicha, rotuloLancamento, rotuloPedidoOps, saldoPorRefCor, setoresDaGestao, somaPorNumero,
} from '@/lib/gestaoLancamento';
import {
  distribuirFaca, ehCosturaCabedal, ehSetorCorte, facasComuns, lembrarSetores, planejarLote, rotuloQuantidadeLancamento, setorPorFaca, setoresLembrados,
  type FacasDaRef, type ModoEntrada, type PlanoSetor, type RegistroLancamento,
} from '@/lib/modoCorte';
import { ROTEIRO_ORDEM } from '@/lib/taloesComponentes';
import type { FacaBoundary, KnifeBucket } from '@/lib/knifeFacas';
import type { OrigemLancamento } from '@/lib/lancamentosHistorico';
import type { ResumoAvisos } from '@/lib/lancamentoAvisos';

export interface ModoCorteProps {
  ops: TalaoOp[];
  /** Navalhas da ficha, por ref e por setor (Cabedal herda o padrão; Tiras só com cadastro próprio). */
  facasPorRef?: Record<string, FacasDaRef | undefined>;
  facaPadrao?: FacaBoundary[] | null;
  onLancarLote: (planos: PlanoSetor[], refLabel: string, origem: OrigemLancamento, opcoes?: { limitarAoSaldo?: boolean; fecharJaLancado?: boolean }) => Promise<void> | void;
  ultimo?: RegistroLancamento | null;
  onDesfazer?: () => Promise<void> | void;
  busy?: boolean;
  aviso?: string | null;
  onOutrosSetores?: (setor?: string) => void;
  /** Operador de corte: só estes setores aparecem (o banco também trava). */
  setoresPermitidos?: readonly string[] | null;
  /** Setor vindo da URL ou do relatório: entra na seleção. */
  setorInicial?: string;
  /** O que o banco não lançou (ou limitou) no último "Confirmar e lançar". */
  avisosLancamento?: ResumoAvisos | null;
  onFecharAvisos?: () => void;
  /** Botão por OP do cartão aberto (histórico / corrigir). */
  acaoOp?: (op: TalaoOp) => React.ReactNode;
}

const somar = (g: Grade) => Object.values(g).reduce((s, v) => s + (v > 0 ? v : 0), 0);
const curto = (s: string) => s.replace('Palmilha · ', '');

/** Prefere fichas quando a ref tem grade de ficha; senão mostra pares (evita "0 fichas" enganoso). */
function rotuloProgresso(ops: TalaoOp[], setor: string, key: string): string {
  const pr = progressoRefCor(ops, setor, key);
  const un = pr.fichas.total > 0 ? 'fichas' as const : 'pares' as const;
  const p = pr[un];
  return `${textoFeitoFalta(p, un)} · de ${comUnidade(p.total, un)}`;
}


/** Lançar: qualquer combinação de setores de uma vez, fichas ou número a número (navalha só quando todos os marcados compartilham o mapeamento). */
export function ModoCorte({ ops, facasPorRef, facaPadrao, onLancarLote, ultimo, onDesfazer, busy, aviso, setoresPermitidos, setorInicial, avisosLancamento, onFecharAvisos, acaoOp }: ModoCorteProps) {
  const noRoteiro = useMemo(() => new Set(setoresDaGestao(ops).map(canonicalStage)), [ops]);
  const lista: string[] = useMemo(() => {
    const vistos = new Set<string>();
    const ordem: string[] = [];
    for (const s of [...ROTEIRO_ORDEM, ...setoresDaGestao(ops)]) {
      const k = canonicalStage(s);
      if (vistos.has(k)) continue;
      vistos.add(k);
      ordem.push(s);
    }
    if (!setoresPermitidos) return ordem;
    const ok = new Set(setoresPermitidos.map(canonicalStage));
    return ordem.filter((s) => ok.has(canonicalStage(s)));
  }, [ops, setoresPermitidos]);
  const disponiveis = lista.filter((s) => noRoteiro.has(canonicalStage(s)));
  const [escolha, setEscolha] = useState<string[] | null>(() => {
    const lemb = setoresLembrados();
    return lemb.length ? lemb : null;
  });
  // Até o operador mexer, começa no último lembrado (ou no primeiro setor com OP).
  const marcados = (escolha ?? disponiveis.slice(0, 1))
    .filter((s) => disponiveis.some((d) => canonicalStage(d) === canonicalStage(s)));
  const base = marcados[0] ?? '';
  const soPermitidos = !!setoresPermitidos?.length;

  const itensSetores: ItemSetorCompacto[] = useMemo(() => lista.map((s) => {
    const ok = noRoteiro.has(canonicalStage(s));
    const on = marcados.some((m) => canonicalStage(m) === canonicalStage(s));
    const prog = ok ? progressoSetor(ops, s).fichas : null;
    const falta = ok ? saldoPorRefCor(ops, s).reduce((a, r) => a + r.total, 0) : 0;
    return {
      nome: s,
      selecionado: on,
      desabilitado: !ok,
      motivoDesabilitado: ok ? undefined : 'fora do roteiro',
      porFaca: !!(ok && setorPorFaca(s)),
      progressoFichas: prog && prog.total > 0 ? prog : null,
      faltaPares: prog && prog.total > 0 ? undefined : falta,
    };
  }), [lista, marcados, noRoteiro, ops]);

  const escolherSetor = (s: string) => { alternarSetor(s); };

  const [busca, setBusca] = useState('');
  const [aberta, setAberta] = useState<string | null>(null);
  const [modo, setModo] = useState<ModoEntrada>('fichas');
  const [vistaFaixa, setVistaFaixa] = useState(false);
  const [fichas, setFichas] = useState(0);
  const [porNumero, setPorNumero] = useState<Grade>({});
  const [porFaca, setPorFaca] = useState<Record<string, number>>({});
  const [resumo, setResumo] = useState<PlanoSetor[] | null>(null);
  /** Motivo do banco/rede quando o lançamento não gravou: fica na tela até a pessoa agir. */
  const [erroLancar, setErroLancar] = useState<string | null>(null);
  const isIpadOuDesktop = useMinWidth(768);
  const tecladoInset = useKeyboardInset();
  const ultimoChave = ultimo?.batchId ?? (ultimo ? `${ultimo.quando}|${ultimo.refLabel}` : '');
  const [mostraConfirmacao, setMostraConfirmacao] = useState(!!ultimo);
  const ultimoChaveRef = useRef<string | null>(null);
  useEffect(() => {
    if (!ultimoChave) {
      setMostraConfirmacao(false);
      return;
    }
    ultimoChaveRef.current = ultimoChave;
    setMostraConfirmacao(true);
    const t = window.setTimeout(() => setMostraConfirmacao(false), 8_000);
    return () => clearTimeout(t);
  }, [ultimoChave]);

  const limpar = () => { setFichas(0); setPorNumero({}); setPorFaca({}); setResumo(null); };

  const alternarSetor = (s: string) => {
    const curr = marcados;
    const on = curr.some((x) => canonicalStage(x) === canonicalStage(s));
    const next = on ? curr.filter((x) => canonicalStage(x) !== canonicalStage(s)) : [...curr, s];
    const ord: string[] = lista.filter((x) => next.some((n) => canonicalStage(n) === canonicalStage(x)));
    lembrarSetores(ord);
    setEscolha(ord);
    setResumo(null);
  };

  useEffect(() => {
    if (!setorInicial) return;
    if (!disponiveis.some((d) => canonicalStage(d) === canonicalStage(setorInicial))) return;
    const ja = (escolha ?? []).some((s) => canonicalStage(s) === canonicalStage(setorInicial));
    if (ja && (escolha ?? []).length === 1) return;
    const ord = lista.filter((s) => canonicalStage(s) === canonicalStage(setorInicial));
    lembrarSetores(ord);
    setEscolha(ord);
    setResumo(null);
    // Só reage quando o setor da URL/relatório muda.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setorInicial]);

  const linhas = useMemo(() => (base ? saldoPorRefCor(ops, base) : []), [ops, base]);
  const filtradas = useMemo(() => {
    if (!busca.trim()) return linhas;
    return linhas.filter((r) => matchesAllTerms(
      [r.ref, r.color, ...r.ops.flatMap((o) => [o.op, o.pv, o.pedido_cliente ?? '', o.client ?? ''])],
      busca,
    ));
  }, [linhas, busca]);
  const linha = aberta ? linhas.find((l) => l.key === aberta) ?? null : null;
  const exibeUltimo = !!ultimo && mostraConfirmacao && !linha;
  useEffect(() => { limpar(); }, [aberta]);
  // Ref/cor concluída (ou fora do setor marcado) depois de um lançamento: fecha o painel,
  // senão no celular a lista fica escondida e o painel vazio (tela "travada").
  useEffect(() => { if (aberta && !linha) setAberta(null); }, [aberta, linha]);
  const mostrandoPainel = !!linha;

  const numeros = linha ? numerosDaLinha(linha) : [];
  const todosFaca = marcados.length > 0 && marcados.every(setorPorFaca);
  const facas = linha && todosFaca
    ? facasComuns(marcados, numeros, facasPorRef?.[linha.ref], facaPadrao)
    : null;
  const soCostura = marcados.length > 0 && marcados.every(ehCosturaCabedal);
  const rotuloFacas = facas
    ? (soCostura ? `Por faixa (${facas.map((f) => f.label).join('/')})` : `Por navalha (${facas.map((f) => f.label).join('/')})`)
    : 'Número a número';
  // Preparação e Costura Cabedal: fichas, número a número e faixa/navalha. Setores de total (Aviamento, Montagem…) só fichas.
  const permiteNumeroANumero = setoresPermitemNumeroANumero(marcados);
  const modoEfetivo: ModoEntrada = permiteNumeroANumero ? modo : 'fichas';
  // Costura Cabedal com faixas: três abas. Corte fica como estava (Fichas | Por navalha, ou Número a número se não houver navalha).
  const ofereceFaixa = soCostura && !!facas;
  const usaFaixas = !!facas && (!soCostura || vistaFaixa);
  const rotuloQtd = rotuloQuantidadeLancamento(marcados);
  const rotuloFaixa = soCostura ? 'Faixa' : 'Faca';
  const abasLancamento: { id: 'fichas' | 'numeros' | 'faixas'; rot: string }[] = ofereceFaixa
    ? [
        { id: 'fichas', rot: 'Fichas' },
        { id: 'numeros', rot: 'Número a número' },
        { id: 'faixas', rot: rotuloFacas },
      ]
    : [
        { id: 'fichas', rot: 'Fichas' },
        { id: 'numeros', rot: rotuloFacas },
      ];
  const abaAtiva = modoEfetivo === 'fichas' ? 'fichas' : usaFaixas && ofereceFaixa ? 'faixas' : 'numeros';
  const avisoSemNavalha = (() => {
    if (!linha || !todosFaca || facas || soCostura) return null;
    const temTiras = marcados.some((s) => canonicalStage(s) === canonicalStage('Corte de Tiras'));
    const temCabedal = marcados.some((s) => canonicalStage(s) === canonicalStage('Corte Cabedal'));
    if (temTiras && temCabedal) {
      return 'Cabedal e Tiras têm navalhas diferentes (ou Tiras ainda sem cadastro). Lance número a número, ou marque um setor de cada vez. As navalhas de Tiras se cadastram na ficha técnica, separadas do Cabedal.';
    }
    if (temTiras) {
      return 'Esta ref não tem navalha de Corte de Tiras cadastrada na ficha técnica. Lance número a número, ou cadastre 1 ou 2 tamanhos (P/G ou único) na ficha.';
    }
    return 'Esta ref não tem faca de Corte Cabedal cadastrada: lance número a número.';
  })();
  const ppf = linha?.ops[0] ? paresPorFicha(linha.ops[0]) : 0;
  const fichasFalta = linha ? fichasFaltando(linha) : 0;

  const qtdNumeros: Grade = useMemo(() => {
    if (!linha) return {};
    if (!usaFaixas) return porNumero;
    const out: Grade = {};
    for (const f of facas) Object.assign(out, distribuirFaca(linha.falta, f.sizes, porFaca[f.label] ?? 0));
    return out;
  }, [linha, facas, usaFaixas, porNumero, porFaca]);

  // Grade já com o que vai entrar no setor-base (fichas digitadas ou números/navalhas marcados).
  const acrescimoGrade: Grade | null = useMemo(() => {
    if (!linha) return null;
    if (modoEfetivo === 'fichas') {
      if (!fichas) return null;
      try { return somaPorNumero(distribuirFichas(linha.itens, fichas)); } catch { return null; }
    }
    return somar(qtdNumeros) ? qtdNumeros : null;
  }, [linha, modoEfetivo, fichas, qtdNumeros]);
  const paresPorSetor = modoEfetivo === 'fichas' ? fichas * ppf : somar(qtdNumeros);
  const preparar = () => {
    if (!linha) return;
    setErroLancar(null);
    setResumo(planejarLote({ ops, refKey: linha.key, setores: marcados, modo: modoEfetivo, fichas, porNumero: qtdNumeros, paresPorFicha: ppf }));
  };
  /** Linha do talão no resumo; quando o setor fecha talões, mostra o que lança e o que só fecha. */
  const linhaTalao = (p: PlanoSetor, x: PlanoSetor['partes'][number]) => {
    const cod = <span className="font-mono font-bold">{codigoTalao(x.op.op, x.talao.n)}</span>;
    if (!p.limitado) {
      return <>{cod} · {comUnidade(somar(x.sizes), 'pares')} ({Object.entries(x.sizes).map(([k, v]) => `${k}: ${comUnidade(v, 'pares')}`).join(' · ')})</>;
    }
    const lanca = somar(p.limitado.partesLanca.find((y) => y.talao.id === x.talao.id)?.sizes ?? {});
    const fecha = somar(p.limitado.partesFecha.find((y) => y.talao.id === x.talao.id)?.sizes ?? {});
    return <>{cod} · {lanca > 0 ? `lança ${comUnidade(lanca, 'pares')}` : 'não soma no setor'}{fecha > 0 ? ` · fecha ${comUnidade(fecha, 'pares')}` : ''}</>;
  };
  const confirmar = async () => {
    if (!resumo || !linha || resumo.some((p) => p.erro)) return;
    const efetivos = resumo.filter((p) => !p.pulado && p.pares > 0);
    if (!efetivos.length) return;
    const origem: OrigemLancamento = modoEfetivo === 'fichas' ? 'fichas' : usaFaixas ? 'navalha' : 'numero';
    setErroLancar(null);
    try {
      // Sempre limita ao saldo: o banco lança o que cabe em cada talão/setor, pula com aviso o que não
      // cabe (talão já cheio, setor travado pela sequência) e não derruba os outros setores do lote.
      await onLancarLote(efetivos, rotuloLancamento(linha), origem, { limitarAoSaldo: true, fecharJaLancado: true });
    } catch (e) {
      // O banco recusou (ou a rede caiu): nada foi gravado. Mostra o motivo aqui, sem sair do resumo.
      setErroLancar(`Não lançou. ${(e as Error)?.message || 'Erro ao gravar.'}`);
      return;
    }
    limpar();
  };

  const faltaFaca = (f: KnifeBucket) => (linha ? f.sizes.reduce((s, k) => s + (linha.falta[k] ?? 0), 0) : 0);
  const rotuloFichas = marcados.some(ehSetorCorte) ? 'Fichas cortadas' : 'Fichas';

  const listaRefs = (
    <div className="flex flex-col gap-2">
      <SearchInput
        inputClassName="h-12 text-base md:h-12 lg:h-11"
        value={busca}
        onChange={setBusca}
        placeholder="Buscar ref, cor, OP, pedido ou cliente"
        aria-label="Buscar ref, cor, OP, pedido ou cliente"
        hideHint
      />
      {filtradas.length === 0 && (
        <div className="rounded-md border border-border bg-card p-3 text-sm text-muted-foreground">
          {base ? `Nada pendente em ${curto(base)}.` : 'Marque um setor.'}
        </div>
      )}
      {filtradas.map((l) => {
        const atraso = diasAtraso(l.prazo);
        const on = l.key === aberta;
        const pedido = rotuloPedidoOps(l.ops);
        return (
          <button
            key={l.key}
            type="button"
            data-refcor={l.key}
            aria-pressed={on}
            onClick={() => setAberta(on ? null : l.key)}
            className={`flex min-h-16 w-full items-center gap-2 rounded-lg border p-3 text-left ${on ? 'border-2 border-foreground bg-muted' : 'border-border bg-card'}`}
          >
            <div className="min-w-0 flex-1">
              <div className="font-bold leading-tight">{l.ref} · {l.color}</div>
              <LinhaRazaoSocial ops={l.ops} className="text-sm font-semibold text-foreground" />
              <div className="truncate text-xs text-muted-foreground" title={pedido}>{pedido}</div>
            </div>
            <div className="w-36 shrink-0">
              <FeitoFalta prog={progressoRefCor(ops, base, l.key).fichas} />
              {atraso > 0 && <div className="mt-0.5 text-[11px] font-semibold text-destructive">atrasado {atraso} d</div>}
            </div>
            <CaretRight className="h-4 w-4 shrink-0 lg:hidden" aria-hidden />
          </button>
        );
      })}
    </div>
  );

  const painel = linha && (
    <section aria-label="Lançar ref/cor" className="flex flex-col gap-3 rounded-lg border-2 border-primary bg-card p-3" data-painel-ref={linha.key}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-[11rem] flex-1">
          <div className="text-lg font-bold leading-tight">{linha.ref} · {linha.color}</div>
          <LinhaRazaoSocial ops={linha.ops} detalhe className="mt-0.5 text-sm font-semibold text-foreground" />
          <div className="text-xs text-muted-foreground">
            {rotuloPedidoOps(linha.ops)} · faltam {comUnidade(linha.total, 'pares')} em {curto(base)}
          </div>
          {acaoOp && (
            <div className="mt-2 flex flex-wrap gap-2">
              {linha.ops.map((op) => <span key={op.order_id}>{acaoOp(op)}</span>)}
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-start gap-2">
          <FeitoFalta prog={progressoRefCor(ops, base, linha.key).fichas} size="lg" titulo={acrescimoGrade ? 'agora' : undefined} className="w-44" />
          <Button type="button" variant="ghost" className="h-11 px-2 text-sm lg:hidden" onClick={() => setAberta(null)}>Fechar</Button>
        </div>
      </div>
      {marcados.length > 1 && (
        isIpadOuDesktop ? (
          <div className="flex flex-wrap gap-1.5 text-xs" data-feito-por-setor>
            {marcados.map((m) => (
              <span key={m} className="rounded-md border border-border px-2 py-1">{curto(m)}: {rotuloProgresso(ops, m, linha.key)}</span>
            ))}
          </div>
        ) : (
          <details className="text-xs" data-feito-por-setor>
            <summary className="cursor-pointer select-none py-1 font-semibold">Ver por setor</summary>
            <ul className="mt-1 space-y-0.5 text-muted-foreground">
              {marcados.map((m) => (
                <li key={m}>{curto(m)}: {rotuloProgresso(ops, m, linha.key)}</li>
              ))}
            </ul>
          </details>
        )
      )}
      {isIpadOuDesktop ? (
        <GradePedido
          celulas={gradeRefCor(ops, base, linha.key)}
          fichas={progressoRefCor(ops, base, linha.key).fichas}
          acrescimo={acrescimoGrade}
          semNumero={feitoSemNumero(ops, base, linha.key)}
          ficha={gradeDaFichaRefCor(ops, linha.key)}
        />
      ) : (
        <details className="text-sm">
          <summary className="cursor-pointer select-none py-2 font-semibold">Ver grade do pedido</summary>
          <div className="mt-2">
            <GradePedido
              celulas={gradeRefCor(ops, base, linha.key)}
              fichas={progressoRefCor(ops, base, linha.key).fichas}
              acrescimo={acrescimoGrade}
              semNumero={feitoSemNumero(ops, base, linha.key)}
              ficha={gradeDaFichaRefCor(ops, linha.key)}
            />
          </div>
        </details>
      )}

      {permiteNumeroANumero && (
      <div className={`grid gap-1 rounded-lg bg-muted p-1 ${ofereceFaixa ? 'grid-cols-3' : 'grid-cols-2'}`} role="tablist" aria-label="Como lançar">
        {abasLancamento.map(({ id, rot }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={abaAtiva === id}
            onClick={() => {
              setModo(id === 'fichas' ? 'fichas' : 'numeros');
              setVistaFaixa(id === 'faixas');
              setResumo(null);
            }}
            className={`min-h-12 rounded-md px-1 text-center text-sm font-semibold leading-tight sm:text-base ${abaAtiva === id ? 'bg-foreground text-background shadow' : 'text-foreground'}`}
          >
            {rot}
          </button>
        ))}
      </div>
      )}

      {modoEfetivo === 'fichas' && (
        <div className="flex flex-col items-center gap-1 py-1" data-modo-fichas>
          <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{rotuloFichas} · 1 ficha = {comUnidade(ppf, 'pares')}</div>
          <CampoQuantidade
            aria-label={rotuloFichas}
            unidade="fichas"
            value={fichas}
            max={fichasFalta}
            onValue={(v) => { setFichas(v); setResumo(null); }}
            className="h-20 w-40 rounded-xl border-2 border-primary bg-background text-center font-mono text-5xl font-bold outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <div className="text-sm font-semibold">{fichas === 1 ? 'ficha' : 'fichas'}</div>
          <div className="text-sm text-muted-foreground">= {comUnidade(fichas * ppf, 'pares')} · faltam {comUnidade(fichasFalta)} · 10 fichas ≈ 1 talão</div>
          <div className="mt-1 flex flex-wrap justify-center gap-2">
            <Button type="button" variant="outline" className="h-11 px-3 text-sm" disabled={fichasFalta === 0 || fichas >= fichasFalta}
              onClick={() => { setFichas((v) => Math.min(fichasFalta, v + 10)); setResumo(null); }}>
              +10 (1 talão)
            </Button>
            <Button type="button" variant="outline" className="h-11 px-3 text-sm" disabled={fichasFalta === 0 || fichas === fichasFalta}
              onClick={() => { setFichas(fichasFalta); setResumo(null); }}>
              Tudo
            </Button>
          </div>
        </div>
      )}

      {modoEfetivo === 'numeros' && usaFaixas && (
        <div data-modo-faca>
          <p className="mb-1 text-[11px] text-muted-foreground">Quantidades em pares.</p>
          <table className="w-full text-center text-sm">
            <thead><tr className="text-[11px] uppercase text-muted-foreground"><th className="py-1 text-left">{rotuloFaixa}</th><th>Falta</th><th>{rotuloQtd}</th><th>Fica</th></tr></thead>
            <tbody>
              {facas.map((f) => {
                const falta = faltaFaca(f);
                const c = porFaca[f.label] ?? 0;
                return (
                  <tr key={f.label} className="border-t border-border" data-faca={f.label}>
                    <td className="py-2 text-left"><div className="text-xl font-bold">{f.label}</div><div className="text-[11px] text-muted-foreground">{f.sizes.join(', ')}</div></td>
                    <td className="font-mono text-lg font-bold">{falta}</td>
                    <td>
                      <CampoQuantidade
                        aria-label={`${rotuloFaixa} ${f.label} · pares`}
                        unidade="pares"
                        value={c}
                        max={falta}
                        onValue={(v) => { setPorFaca((m) => ({ ...m, [f.label]: v })); setResumo(null); }}
                        className="inline-block h-12 w-20 rounded-md border-2 border-primary/50 bg-background text-center font-mono text-lg font-bold outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      />
                    </td>
                    <td className="font-mono">{falta - c}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <details className="mt-2 text-xs text-muted-foreground">
            <summary className="cursor-pointer py-1">Grade para conferência (por número)</summary>
            <div className="mt-1 flex flex-wrap gap-1">
              {numeros.map((k) => <span key={k} className="rounded border border-border px-1.5 py-0.5 font-mono">{k}: {comUnidade(linha.falta[k] ?? 0, 'pares')}{qtdNumeros[k] ? ` −${qtdNumeros[k]}` : ''}</span>)}
            </div>
          </details>
        </div>
      )}

      {modoEfetivo === 'numeros' && !usaFaixas && (
        <div>
        <p className="mb-1 text-[11px] text-muted-foreground">Quantidades em pares.</p>
        <table className="w-full text-center text-sm" data-modo-numeros>
          <thead><tr className="text-[11px] uppercase text-muted-foreground"><th className="py-1 text-left">Nº</th><th>Falta</th><th>{rotuloQtd}</th><th>Fica</th><th></th></tr></thead>
          <tbody>
            {numeros.map((k) => {
              const falta = linha.falta[k] ?? 0;
              const c = porNumero[k] ?? 0;
              return (
                <tr key={k} className={`border-t border-border ${falta ? '' : 'opacity-50'}`} data-numero={k}>
                  <td className="py-1.5 text-left text-xl font-bold">{k}</td>
                  <td className="font-mono text-lg font-bold">{falta}</td>
                  <td>
                    <CampoQuantidade
                      aria-label={`Nº ${k} · pares`}
                      unidade="pares"
                      value={c}
                      max={falta}
                      disabled={!falta}
                      onValue={(v) => { setPorNumero((m) => ({ ...m, [k]: v })); setResumo(null); }}
                      className="inline-block h-11 w-20 rounded-md border-2 border-primary/50 bg-background text-center font-mono text-lg font-bold outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                  </td>
                  <td className="font-mono">{falta - c}</td>
                  <td>
                    <Button type="button" variant="ghost" className="h-10 px-2 text-xs" disabled={!falta || c === falta}
                      onClick={() => { setPorNumero((m) => ({ ...m, [k]: falta })); setResumo(null); }}>Tudo</Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </div>
      )}
      {modoEfetivo === 'numeros' && avisoSemNavalha && (
        <div className="text-xs text-amber-600">{avisoSemNavalha}</div>
      )}

      {resumo && (
        <div role="region" aria-label="Resumo antes de gravar" className="rounded-md border border-border bg-background p-2 text-sm">
          <div className="font-semibold">Confira antes de gravar</div>
          {resumo.map((p) => (
            <div key={p.setor} className="mt-1.5 border-t border-border pt-1.5" data-resumo-setor={p.setor} data-resumo-pulado={p.pulado ? '1' : undefined}>
              <div className="font-semibold">{p.setor}{p.pulado ? '' : p.limitado ? (p.limitado.lanca > 0 ? ` · ${comUnidade(p.limitado.lanca, 'pares')}` : ' · só fecha talões') : ` · ${comUnidade(p.pares, 'pares')}`}</div>
              {p.erro
                ? <div className="text-red-600">{p.erro}</div>
                : p.pulado
                  ? <div className="text-muted-foreground">{p.aviso ?? 'Fora do roteiro neste pedido — não entra neste lançamento.'}</div>
                  : <>
                  {p.limitado && (
                    <div role="note" data-resumo-limitado className="mb-1 rounded border border-amber-500/50 bg-amber-500/10 px-2 py-1 text-[13px] font-medium text-amber-700 dark:text-amber-400">
                      {p.aviso}
                    </div>
                  )}
                  {isIpadOuDesktop ? (
                  <ul className="text-[13px]">
                    {p.partes.map((x) => (
                      <li key={x.talao.id}>{linhaTalao(p, x)}</li>
                    ))}
                  </ul>
                ) : (
                  <details className="text-[13px]" data-resumo-taloes>
                    <summary className="cursor-pointer select-none py-1 text-muted-foreground">Ver talões ({p.partes.length})</summary>
                    <ul className="mt-1">
                      {p.partes.map((x) => (
                        <li key={x.talao.id}>{linhaTalao(p, x)}</li>
                      ))}
                    </ul>
                  </details>
                )}
                  </>}
            </div>
          ))}
          {erroLancar && (
            <div role="alert" data-erro-lancar className="mt-2 rounded-md border border-red-500/50 bg-red-500/10 p-2 text-[13px] font-medium text-red-600">
              {erroLancar} Nada foi gravado.
            </div>
          )}
          <div className="mt-2 grid grid-cols-2 gap-2">
            <Button type="button" variant="outline" className="h-12" onClick={() => { setErroLancar(null); setResumo(null); }} disabled={busy}>Voltar</Button>
            <Button type="button" className="h-12 font-semibold" onClick={confirmar} disabled={busy || resumo.some((p) => p.erro) || !resumo.some((p) => !p.pulado && p.pares > 0)}>
              {busy ? 'Lançando…' : 'Confirmar e lançar'}
            </Button>
          </div>
        </div>
      )}
    </section>
  );

  return (
    <section aria-label="Modo corte" className="flex flex-col gap-3 pb-[calc(9rem+env(safe-area-inset-bottom,0px))] lg:pb-4" data-modo-corte="1">
      {aviso && <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-sm text-amber-600">{aviso}</div>}
      {avisosLancamento && (
        <div
          role="status"
          aria-live="polite"
          data-avisos-lancamento={avisosLancamento.tom}
          className={`rounded-lg border-2 p-3 ${avisosLancamento.tom === 'nada' ? 'border-red-500/50 bg-red-500/10' : 'border-amber-500/60 bg-amber-500/10'}`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className={`text-[11px] font-semibold uppercase tracking-wide ${avisosLancamento.tom === 'nada' ? 'text-red-600' : 'text-amber-700 dark:text-amber-400'}`}>
                {avisosLancamento.tom === 'nada' ? 'Não gravou' : 'Gravado com avisos'}
              </div>
              <div className="text-base font-semibold leading-tight">{avisosLancamento.titulo}</div>
            </div>
            {onFecharAvisos && (
              <Button type="button" variant="ghost" className="h-11 w-11 shrink-0 p-0" aria-label="Fechar avisos do lançamento" onClick={onFecharAvisos}>
                <X className="h-4 w-4" aria-hidden />
              </Button>
            )}
          </div>
          <ul className="mt-2 space-y-1.5 text-sm leading-snug">
            {avisosLancamento.linhas.map((l) => (
              <li key={`${l.setor}|${l.status}`} data-aviso-status={l.status} className="flex gap-2">
                <span aria-hidden className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${l.status === 'pulado' || l.status === 'sem_saldo' ? 'bg-red-500' : 'bg-amber-500'}`} />
                <span className="min-w-0"><b>{curto(l.setor)}</b>: {l.texto}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          {soPermitidos ? 'Setores de corte · marque um ou vários' : 'Setores · marque um ou vários'}
        </div>
      </div>
      <SeletorSetoresCompacto
        itens={itensSetores}
        selecao="multi"
        aria-label={soPermitidos ? 'Setores de corte' : 'Setores'}
        onEscolher={escolherSetor}
        dataAttrs={(nome) => ehSetorCorte(nome) ? { 'data-setor-corte': nome } : { 'data-setor': nome }}
      />

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(300px,380px)_minmax(0,1fr)] lg:items-start">
        <div className={mostrandoPainel ? 'hidden lg:block' : ''}>{listaRefs}</div>
        <div className={mostrandoPainel ? '' : 'hidden lg:block'}>
          {painel ?? (
            <div className="hidden rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground lg:block">
              Escolha uma ref/cor à esquerda.
            </div>
          )}
        </div>
      </div>

      {((linha && !resumo) || exibeUltimo) && (
        <div
          className={`fixed inset-x-0 z-30 border-t border-border bg-background/95 p-2 backdrop-blur md:bottom-0 lg:sticky lg:bottom-0 lg:rounded-lg lg:border ${tecladoInset > 0 ? '' : 'bottom-[calc(4rem+env(safe-area-inset-bottom,0px))]'} ${tecladoInset > 0 ? 'pb-2' : 'pb-[max(0.5rem,env(safe-area-inset-bottom,0px))] md:pb-2'}`}
          style={tecladoInset > 0 ? { bottom: tecladoInset } : undefined}
          data-rodape-corte
        >
          {exibeUltimo && ultimo && (
            <div className="mb-1.5 flex items-start justify-between gap-2 text-xs">
              <span className="min-w-0 flex-1" data-ultimo-lancamento>
                <span className="block">Lançado: <b>{ultimo.refLabel}</b> · {comUnidade(ultimo.itens.reduce((s, i) => s + somar(i.sizes), 0), 'pares')} · {ultimo.quando}</span>
                {(() => {
                  const key = chaveDoUltimoLancamento(ops, ultimo);
                  const setoresUlt = [...new Set(ultimo.itens.map((i) => i.setor))];
                  if (!key || setoresUlt.length === 0) return null;
                  return (
                    <details className="mt-0.5" data-ultimo-por-setor>
                      <summary className="cursor-pointer select-none text-muted-foreground">Ver por setor</summary>
                      <ul className="mt-1 space-y-0.5 text-muted-foreground">
                        {setoresUlt.map((st) => (
                          <li key={st}>{curto(st)}: {rotuloProgresso(ops, st, key)}</li>
                        ))}
                      </ul>
                    </details>
                  );
                })()}
              </span>
              <div className="flex shrink-0 items-center gap-1">
                {onDesfazer && (
                  <Button type="button" variant="outline" className="h-9 shrink-0 px-3" disabled={busy} onClick={() => { void onDesfazer(); }}>
                    <ArrowCounterClockwise className="mr-1 h-4 w-4" aria-hidden /> Desfazer
                  </Button>
                )}
                <Button type="button" variant="ghost" className="h-9 w-9 shrink-0 p-0" aria-label="Fechar confirmação" onClick={() => setMostraConfirmacao(false)}>
                  <X className="h-4 w-4" aria-hidden />
                </Button>
              </div>
            </div>
          )}
          {linha && !resumo && (
            <Button type="button" className="h-14 w-full text-base font-semibold" disabled={!paresPorSetor || busy || !marcados.length} onClick={preparar}>
              Lançar {comUnidade(paresPorSetor, 'pares')} · {marcados.length} {marcados.length === 1 ? 'setor' : 'setores'}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
