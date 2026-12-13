import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckSquare, Printer, Scissors, X } from '@phosphor-icons/react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { SearchInput } from '@/components/ui/search-input';
import { BotaoFiltrosTaloes, FiltrosAtivosChips, FiltrosTaloesShell } from '@/components/taloes/FiltrosTaloesPanel';
import {
  canonicalStage,
  codigoTalao,
  faltaTotal,
  fotosFaltando,
  parseCodigoTalao,
  resumoPorSetor,
  setorAtual,
  type Talao,
  type TalaoOp,
} from '@/lib/taloes';
import { DestaqueCodigos } from '@/components/taloes/DestaqueCodigos';
import { MiniaturaOp } from '@/components/taloes/MiniaturaOp';
import { FASE_PRODUCAO_LABEL, faseProducao, type FaseProducao } from '@/lib/sectors';
import { itensDestaque } from '@/components/taloes/itensDestaque';
import { StatusPill } from '@/components/ui/status-pill';
import { statusOp } from '@/lib/statusOp';
import { compactarSelecao, type SelecaoImpressao } from '@/lib/taloesImpressao';
import { useFiltrosTaloesUrl } from '@/hooks/useFiltrosTaloesUrl';
import {
  aplicarFiltros,
  aplicarSugestaoNoTermo,
  buscarOps,
  contarFiltrosAtivos,
  filtrosVazios,
  lotesDaBusca,
  opcoesFiltros,
  paresDoFiltroTamanho,
  rotuloCampoBusca,
  type FiltrosTaloes,
} from '@/lib/taloesBusca';
import { alvoDeImpressao, fichasDaSelecao, indiceTaloes, resumoSelecao, termoEfetivoBusca } from '@/lib/taloesSelecao';
import { PreviaImpressaoDialog } from '@/components/taloes/PreviaImpressaoDialog';
import type { FormatoA4, OrdemImpressao } from '@/lib/taloesResumo';

export interface TaloesViewProps {
  ops: TalaoOp[];
  onImprimirTalao?: (op: TalaoOp, talaoN: number) => void;
  onImprimirOp?: (op: TalaoOp) => void;
  onImprimirPedido?: (pv: string) => void;
  /** Ficha de acompanhamento do pedido (A4 paisagem do encarregado). */
  onFichaAcompanhamento?: (pv: string, modo?: 'imprimir' | 'pdf') => void;
  onImprimirCorte?: () => void;
  /** Imprime os talões marcados (checkbox) ou um conjunto (pedido/OP/talões). */
  onImprimirSelecao?: (sel: SelecaoImpressao) => void;
  /** Abre a prévia da impressão do que está listado assim que a lista carrega (link "Fichas dos talões" do pedido). */
  abrirPreviaAoCarregar?: boolean;
  aviso?: string | null;
  atualizado?: string | null;
}

const TODOS = '__todos__';

/**
 * Gestão + lançamento numa tela só (todos os setores).
 * Celular: vertical, empilhado. iPad paisagem e computador (lg): colunas lado a lado.
 */
/** Quantas OPs aparecem de início; o resto entra ao rolar (a seleção vale para todas). */
const OPS_POR_LOTE = 20;

/** Computador com mouse/teclado: foca a busca sozinho. No iPhone/iPad não (abriria o teclado). */
function ehDesktopComTeclado(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(min-width: 1024px) and (pointer: fine)').matches;
}

export function TaloesView({
  ops: opsTodas,
  onImprimirTalao,
  onImprimirOp,
  onImprimirPedido,
  onFichaAcompanhamento,
  onImprimirCorte,
  onImprimirSelecao,
  abrirPreviaAoCarregar,
  aviso,
  atualizado,
}: TaloesViewProps) {
  const [sel, setSel] = useState<{ opId: string; lotId: string } | null>(null);
  const [erroBusca, setErroBusca] = useState<string | null>(null);
  const [marcados, setMarcados] = useState<Set<string>>(() => new Set());
  const [sheetFiltros, setSheetFiltros] = useState(false);
  const [painelFiltros, setPainelFiltros] = useState(false);
  const [setoresAbertos, setSetoresAbertos] = useState(false);
  /** Prévia antes de abrir a janela de impressão (formato, ordem e o que entra). */
  const [previaAberta, setPreviaAberta] = useState(false);
  /** Códigos que a prévia mostra (vêm de quem abriu: marcados, listados, este talão/OP/pedido). */
  const [previaCodigos, setPreviaCodigos] = useState<string[]>([]);
  const [limite, setLimite] = useState(OPS_POR_LOTE);
  const { busca, filtros, setEstado, limpar } = useFiltrosTaloesUrl();
  const [autoFoco] = useState(ehDesktopComTeclado);
  /** Talões = parte física: o checkbox de impressão fica sempre visível. Lançar produção é na Gestão. */
  const modoImpressao = true;

  // O campo digita num estado local (resposta instantânea) e a URL acompanha 250 ms depois.
  const [texto, setTexto] = useState(busca);
  const escritoNaUrl = useRef(busca);
  const filtrosRef = useRef(filtros);
  filtrosRef.current = filtros;
  const setEstadoRef = useRef(setEstado);
  setEstadoRef.current = setEstado;
  useEffect(() => {
    if (busca !== escritoNaUrl.current) {
      escritoNaUrl.current = busca;
      setTexto(busca);
    }
  }, [busca]);
  useEffect(() => {
    if (texto === escritoNaUrl.current) return undefined;
    const t = setTimeout(() => {
      escritoNaUrl.current = texto;
      setEstadoRef.current(texto, filtrosRef.current, true);
    }, 250);
    return () => clearTimeout(t);
  }, [texto]);
  const gravarTextoJa = (q: string, f: FiltrosTaloes, replace = false) => {
    escritoNaUrl.current = q;
    setTexto(q);
    setEstado(q, f, replace);
  };
  const setFiltros = (f: FiltrosTaloes) => gravarTextoJa(texto, f);

  // Filtra com o texto adiado: a digitação nunca espera a lista redesenhar.
  const textoAdiado = useDeferredValue(texto);
  const termoBusca = termoEfetivoBusca(textoAdiado);
  const buscaAtiva = !!termoBusca;
  const resultadoBusca = useMemo(
    () => (buscaAtiva ? buscarOps(opsTodas, termoBusca) : { ops: opsTodas, modo: 'livre' as const, sugestoes: [] }),
    [opsTodas, termoBusca, buscaAtiva],
  );
  const filtrandoBusca = resultadoBusca.modo !== 'livre';
  const nFiltros = contarFiltrosAtivos(filtros);
  const filtrando = filtrandoBusca || nFiltros > 0;

  const filtradas = useMemo(
    () =>
      aplicarFiltros(resultadoBusca.ops, filtros)
        .map((x) => ({
          op: x.op,
          lots: buscaAtiva ? lotesDaBusca(x.op, x.lots, termoBusca) : x.lots,
        }))
        .filter((x) => x.lots.length > 0),
    [resultadoBusca.ops, filtros, buscaAtiva, termoBusca],
  );
  const ops = useMemo(() => filtradas.map((x) => x.op), [filtradas]);
  const lotsPorOp = useMemo(() => new Map(filtradas.map((x) => [x.op.order_id, x.lots])), [filtradas]);

  const opsParaContagemSetor = useMemo(
    () =>
      aplicarFiltros(resultadoBusca.ops, { ...filtros, setores: [] }).flatMap((x) => (x.lots.length ? [{ ...x.op, lots: x.lots }] : [])),
    [resultadoBusca.ops, filtros],
  );
  const resumo = useMemo(() => resumoPorSetor(opsParaContagemSetor), [opsParaContagemSetor]);
  const semFoto = useMemo(() => fotosFaltando(ops), [ops]);
  const totalTaloes = filtradas.reduce((s, x) => s + x.lots.length, 0);
  const totalPares = filtradas.reduce(
    (s, x) => s + x.lots.reduce((a, l) => a + (filtros.tamanhos.length ? paresDoFiltroTamanho(l, filtros.tamanhos) : l.quantity), 0),
    0,
  );

  // As contagens facetadas só pesam quando o painel de filtros está aberto.
  const filtrosAbertos = painelFiltros || sheetFiltros;
  const opcoes = useMemo(
    () => opcoesFiltros(filtrosAbertos ? resultadoBusca.ops : [], filtros),
    [filtrosAbertos, resultadoBusca.ops, filtros],
  );

  const indice = useMemo(() => indiceTaloes(opsTodas), [opsTodas]);
  const selOp = sel ? (opsTodas.find((o) => o.order_id === sel.opId) ?? null) : null;
  const selTalao = selOp && sel ? (selOp.lots.find((l) => l.id === sel.lotId) ?? null) : null;

  const alternar = useCallback(
    (codigos: string[], on: boolean) =>
      setMarcados((curr) => {
        const n = new Set(curr);
        codigos.forEach((c) => (on ? n.add(c) : n.delete(c)));
        return n;
      }),
    [],
  );

  const abrir = useCallback((op: TalaoOp, t: Talao) => {
    setSel({ opId: op.order_id, lotId: t.id });
    const cod = codigoTalao(op.op, t.n);
    setMarcados((curr) => {
      const n = new Set(curr);
      if (n.has(cod)) n.delete(cod);
      else n.add(cod);
      return n;
    });
  }, []);

  const ehBipe = /^(SQ:TALAO:\S+:T\d{1,3}|\d{3,6}-T\d{1,3})$/i.test(texto.trim());
  /** Código COMPLETO de um talão que existe: o Enter marca e limpa o campo (para bipar o próximo). */
  const talaoBipado = useMemo(() => {
    if (!ehBipe) return null;
    const p = parseCodigoTalao(termoBusca);
    if (!p) return null;
    return (
      opsTodas
        .flatMap((o) => o.lots.map((l) => ({ o, l })))
        .find(({ o, l }) => o.op.endsWith(p.opSuffix.padStart(5, '0')) && l.n === p.n) ?? null
    );
  }, [ehBipe, termoBusca, opsTodas]);

  const bipar = () => {
    if (!talaoBipado) return false;
    const cod = codigoTalao(talaoBipado.o.op, talaoBipado.l.n);
    setErroBusca(null);
    gravarTextoJa('', filtros, true);
    setSel({ opId: talaoBipado.o.order_id, lotId: talaoBipado.l.id });
    alternar([cod], true);
    setTimeout(() => document.querySelector(`[data-codigo="${cod}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
    return true;
  };

  const lotesVisiveis = (o: TalaoOp) => lotsPorOp.get(o.order_id) ?? [];
  const opsVisiveis = ops;
  const codigosVisiveis = useMemo(
    () => opsVisiveis.flatMap((o) => (lotsPorOp.get(o.order_id) ?? []).map((l) => codigoTalao(o.op, l.n))),
    [opsVisiveis, lotsPorOp],
  );
  const todosVisiveisMarcados = codigosVisiveis.length > 0 && codigosVisiveis.every((c) => marcados.has(c));
  const resumoMarcados = useMemo(() => resumoSelecao(marcados, indice), [marcados, indice]);
  const fichasMarcados = useMemo(() => fichasDaSelecao(marcados, indice), [marcados, indice]);
  const alvo = useMemo(() => alvoDeImpressao(marcados, codigosVisiveis, filtrando), [marcados, codigosVisiveis, filtrando]);
  const alvoResumo = useMemo(() => resumoSelecao(alvo, indice), [alvo, indice]);
  const fichasAlvo = useMemo(() => fichasDaSelecao(alvo, indice), [alvo, indice]);

  /** Gerar abre a prévia; de lá sai a impressão (Enter no campo → prévia → Enter imprime). */
  const abrirPrevia = (codigos: string[]) => {
    if (!onImprimirSelecao || !codigos.length) return;
    setPreviaCodigos(codigos);
    setPreviaAberta(true);
  };
  const gerar = () => abrirPrevia(alvo);
  const confirmarImpressao = (codigos: string[], formato: FormatoA4, ordem: OrdemImpressao) => {
    if (!onImprimirSelecao || !codigos.length) return;
    setPreviaAberta(false);
    onImprimirSelecao({ ...compactarSelecao(opsTodas, new Set(codigos)), formato, ordem });
  };
  /** Tirar da prévia = tira do papel e, se estava marcado, desmarca. */
  const tirarDaImpressao = (codigos: string[]) => {
    const tirar = new Set(codigos);
    const restam = previaCodigos.filter((c) => !tirar.has(c));
    setPreviaCodigos(restam);
    if (marcados.size) {
      const base = new Set(marcados);
      codigos.forEach((c) => base.delete(c));
      setMarcados(base);
    }
    if (!restam.length) setPreviaAberta(false);
  };
  // Link do pedido (?imprimir=pedido): a prévia abre sozinha quando a lista chega.
  const previaAutoFeita = useRef(false);
  useEffect(() => {
    if (!abrirPreviaAoCarregar || previaAutoFeita.current || !codigosVisiveis.length) return;
    previaAutoFeita.current = true;
    abrirPrevia(codigosVisiveis);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abrirPreviaAoCarregar, codigosVisiveis]);
  const aoTeclar = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      if (texto) {
        e.preventDefault();
        gravarTextoJa('', filtros, true);
      }
      return;
    }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (bipar()) return;
    if (ehBipe && !talaoBipado) {
      setErroBusca(`Talão ${texto.trim()} não encontrado nas OPs abertas.`);
      return;
    }
    gerar();
  };
  const marcarResultados = () => alternar(codigosVisiveis, !todosVisiveisMarcados);
  const imprimirMarcados = () => abrirPrevia([...marcados]);

  // Cada cartão de OP só redesenha quando as suas próprias marcações mudam.
  const marcadosPorOp = useMemo(() => {
    const m = new Map<string, string>();
    for (const o of opsVisiveis) {
      const cods = (lotsPorOp.get(o.order_id) ?? []).map((l) => codigoTalao(o.op, l.n)).filter((c) => marcados.has(c));
      m.set(o.order_id, cods.join(','));
    }
    return m;
  }, [opsVisiveis, lotsPorOp, marcados]);
  const opsVisiveisRef = useRef(opsVisiveis);
  opsVisiveisRef.current = opsVisiveis;
  const lotsRef = useRef(lotsPorOp);
  lotsRef.current = lotsPorOp;
  const marcarPedido = useCallback(
    (pv: string) => {
      const cods = opsVisiveisRef.current
        .filter((o) => o.pv === pv)
        .flatMap((o) => (lotsRef.current.get(o.order_id) ?? []).map((l) => codigoTalao(o.op, l.n)));
      alternar(cods, true);
    },
    [alternar],
  );

  // Lista em lotes: volta ao início a cada nova busca/filtro; um sentinela traz o próximo lote.
  useEffect(() => {
    setLimite(OPS_POR_LOTE);
  }, [resultadoBusca.ops, filtros]);
  const sentinela = useRef<HTMLDivElement | null>(null);
  const opsMostradas = opsVisiveis.slice(0, limite);
  const faltam = opsVisiveis.length - opsMostradas.length;
  useEffect(() => {
    const el = sentinela.current;
    if (!el || faltam <= 0 || typeof IntersectionObserver === 'undefined') return undefined;
    const io = new IntersectionObserver(
      (es) => {
        if (es.some((e) => e.isIntersecting)) setLimite((l) => l + OPS_POR_LOTE);
      },
      { rootMargin: '600px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [faltam, limite]);

  const setorAtivo = filtros.setores.length === 1 ? filtros.setores[0] : filtros.setores.length ? null : TODOS;
  const setSetorTile = (nome: string) => {
    if (nome === TODOS) setFiltros({ ...filtros, setores: [] });
    else {
      const on = filtros.setores.some((s) => canonicalStage(s) === canonicalStage(nome));
      setFiltros({
        ...filtros,
        setores: on ? filtros.setores.filter((s) => canonicalStage(s) !== canonicalStage(nome)) : [...filtros.setores, nome],
      });
    }
  };

  const aceitarSugestao = (sugestao: string) => {
    setErroBusca(null);
    gravarTextoJa(aplicarSugestaoNoTermo(texto, sugestao), filtros, true);
  };

  const limparTudo = () => {
    setErroBusca(null);
    escritoNaUrl.current = '';
    setTexto('');
    limpar();
  };

  const abrirFiltros = () => {
    if (typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches) {
      setPainelFiltros((v) => !v);
    } else {
      setSheetFiltros(true);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <PreviaImpressaoDialog
        open={previaAberta}
        onOpenChange={setPreviaAberta}
        ops={opsTodas}
        codigos={previaCodigos}
        onRemover={tirarDaImpressao}
        onConfirmar={confirmarImpressao}
      />
      <div
        className="sticky top-0 z-20 rounded-lg border-2 border-primary bg-card p-2 shadow-sm"
        role="search"
        aria-label="Buscar e selecionar talões para imprimir"
        data-barra-selecao
      >
        <div className="flex items-center gap-2">
          <SearchInput
            className="min-w-0 flex-1"
            inputClassName="h-12 text-base lg:h-10 lg:text-sm"
            value={texto}
            onChange={(v) => {
              setTexto(v);
              setErroBusca(null);
            }}
            onKeyDown={aoTeclar}
            autoFocus={autoFoco}
            enterKeyHint="go"
            placeholder="OP (6199), pedido, cliente, ref, cor ou talão (06199-T01)"
            aria-label="Buscar por número da OP, pedido, pedido do cliente, cliente, referência, cor ou código do talão"
            resultCount={filtrandoBusca ? opsVisiveis.length : undefined}
            totalCount={filtrandoBusca ? opsTodas.length : undefined}
            hideHint
          />
          <Button
            className="h-12 shrink-0 gap-1.5 px-3 lg:h-10"
            onClick={gerar}
            disabled={!onImprimirSelecao || !alvo.length}
            data-acao="gerar-taloes"
          >
            <Printer className="h-4 w-4" aria-hidden />
            <span className="whitespace-nowrap">
              Gerar{alvo.length ? ` ${alvo.length}` : ''} {alvo.length === 1 ? 'talão' : 'talões'}
            </span>
            <kbd className="ml-1 hidden rounded border border-primary-foreground/40 px-1 font-mono text-[10px] lg:inline" aria-hidden>
              Enter
            </kbd>
          </Button>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm" data-resumo-selecao>
          <div className="min-w-0 basis-full sm:flex-1 sm:basis-0" aria-live="polite">
            {resumoMarcados.taloes > 0 ? (
              <>
                <b>
                  {resumoMarcados.taloes} {resumoMarcados.taloes === 1 ? 'talão selecionado' : 'talões selecionados'}
                </b>
                {' · '}
                {fichasMarcados} {fichasMarcados === 1 ? 'ficha' : 'fichas'}
                {' · '}
                {resumoMarcados.folhas} {resumoMarcados.folhas === 1 ? 'página' : 'páginas'}
                {' · '}
                {resumoMarcados.pares.toLocaleString('pt-BR')} pares
              </>
            ) : filtrando && alvo.length > 0 ? (
              <>
                <b>
                  {opsVisiveis.length} {opsVisiveis.length === 1 ? 'OP' : 'OPs'} · {codigosVisiveis.length} talões
                </b>{' '}
                nos resultados
                {' · '}
                {fichasAlvo} fichas · {alvoResumo.folhas} {alvoResumo.folhas === 1 ? 'página' : 'páginas'} · {alvoResumo.pares.toLocaleString('pt-BR')} pares
              </>
            ) : (
              <span className="text-muted-foreground">
                Nenhum talão selecionado. Busque e toque nos talões, ou selecione todos os resultados.
              </span>
            )}
          </div>
          <div className="flex w-full items-center gap-1.5 sm:w-auto">
            {codigosVisiveis.length > 0 && (
              <Button variant="outline" className="h-11 flex-1 gap-1 sm:flex-none lg:h-9" onClick={marcarResultados} data-marcar-listados>
                <CheckSquare className="h-4 w-4" aria-hidden />
                {todosVisiveisMarcados ? `Desmarcar os ${codigosVisiveis.length}` : `Selecionar os ${codigosVisiveis.length}`}
                <span className="hidden sm:inline">{filtrando ? ' resultados' : ' listados'}</span>
              </Button>
            )}
            {resumoMarcados.taloes > 0 && (
              <Button variant="ghost" className="h-11 gap-1 lg:h-9" onClick={() => setMarcados(new Set())} data-limpar-selecao>
                <X className="h-4 w-4" aria-hidden /> Limpar
                <span className="hidden sm:inline"> seleção</span>
              </Button>
            )}
          </div>
        </div>
        <p className="mt-1 hidden text-[11px] text-muted-foreground lg:block">
          Enter gera {resumoMarcados.taloes > 0 ? 'os selecionados' : 'os resultados da busca'} · código completo de talão (06199-T01) ou QR
          bipado marca o talão · Esc limpa a busca · “/” volta ao campo
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <BotaoFiltrosTaloes n={nFiltros} aberto={painelFiltros || sheetFiltros} onClick={abrirFiltros} />
        {(onImprimirTalao || onImprimirOp || onImprimirPedido || onImprimirSelecao) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className="h-11 lg:h-9" aria-label="Imprimir talões">
                <Printer className="h-4 w-4 sm:mr-1" aria-hidden />
                <span className="hidden sm:inline">Imprimir talões</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-64">
              <DropdownMenuItem disabled={!resumoMarcados.taloes || !onImprimirSelecao} onSelect={imprimirMarcados}>
                Selecionados
                {resumoMarcados.taloes ? ` (${resumoMarcados.taloes} talões)` : ' — marque os talões na lista'}
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!codigosVisiveis.length || !onImprimirSelecao}
                onSelect={() => abrirPrevia(codigosVisiveis)}
              >
                Todos os listados ({codigosVisiveis.length} talões)
                {filtrando ? ' · com filtro' : ''}
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!selOp || !selTalao || !onImprimirTalao}
                onSelect={() => {
                  if (!selOp || !selTalao) return;
                  if (onImprimirSelecao) abrirPrevia([codigoTalao(selOp.op, selTalao.n)]);
                  else onImprimirTalao?.(selOp, selTalao.n);
                }}
              >
                Este talão
                {selOp && selTalao
                  ? ` (${selOp.op.replace(/^OP-\d{4}-/, '')}-T${String(selTalao.n).padStart(2, '0')})`
                  : ' — abra um talão'}
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!selOp || !onImprimirOp}
                onSelect={() => {
                  if (!selOp) return;
                  if (onImprimirSelecao) abrirPrevia(selOp.lots.map((l) => codigoTalao(selOp.op, l.n)));
                  else onImprimirOp?.(selOp);
                }}
              >
                Esta OP{selOp ? ` (${selOp.op})` : ' — abra um talão'}
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!selOp || !onImprimirPedido}
                onSelect={() => {
                  if (!selOp) return;
                  if (onImprimirSelecao) abrirPrevia(opsTodas.filter((o) => o.pv === selOp.pv).flatMap((o) => o.lots.map((l) => codigoTalao(o.op, l.n))));
                  else onImprimirPedido?.(selOp.pv);
                }}
              >
                Este pedido{selOp ? ` (${selOp.pv})` : ' — abra um talão'}
              </DropdownMenuItem>
              {onFichaAcompanhamento && (
                <DropdownMenuItem
                  disabled={!selOp}
                  onSelect={() => {
                    if (selOp) onFichaAcompanhamento(selOp.pv);
                  }}
                >
                  Ficha de acompanhamento do pedido
                  {selOp ? ` (${selOp.pv})` : ' — abra um talão'}
                </DropdownMenuItem>
              )}
              {onFichaAcompanhamento && (
                <DropdownMenuItem
                  disabled={!selOp}
                  onSelect={() => {
                    if (selOp) onFichaAcompanhamento(selOp.pv, 'pdf');
                  }}
                >
                  Baixar PDF da ficha de acompanhamento
                  {selOp ? ` (${selOp.pv})` : ' — abra um talão'}
                </DropdownMenuItem>
              )}
              {onImprimirCorte && (
                <DropdownMenuItem className="lg:hidden" onSelect={onImprimirCorte}>
                  Ficha de corte da semana
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {onImprimirCorte && (
          <Button variant="outline" className="hidden h-11 lg:inline-flex lg:h-9" onClick={onImprimirCorte}>
            <Scissors className="mr-1 h-4 w-4" aria-hidden /> Ficha de corte da semana
          </Button>
        )}
        {atualizado && <span className="self-center font-mono text-[11px] text-muted-foreground">{atualizado}</span>}
      </div>

      <FiltrosAtivosChips filtros={filtros} onChange={setFiltros} onLimpar={limparTudo} />
      <FiltrosTaloesShell
        sheetAberto={sheetFiltros}
        onSheetAberto={setSheetFiltros}
        painelAberto={painelFiltros}
        filtros={filtros}
        opcoes={opcoes}
        onChange={setFiltros}
        onLimpar={limparTudo}
      />

      {resultadoBusca.sugestoes.length > 0 && (
        <div role="status" data-sugestao-busca className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          {resultadoBusca.modo === 'fuzzy' ? (
            <>
              Nenhum resultado exato para <b>“{texto.trim()}”</b>. Mostrando o que mais se parece.
            </>
          ) : (
            <>
              Nenhuma OP aberta com <b>“{texto.trim()}”</b>.
            </>
          )}{' '}
          {resultadoBusca.sugestoes.map((s, i) => (
            <span key={`${s.campo}:${s.texto}`}>
              {i === 0 ? 'Você quis dizer ' : ' ou '}
              <button
                type="button"
                className="font-semibold underline"
                data-sugestao-texto={s.texto}
                onClick={() => aceitarSugestao(s.texto)}
              >
                {s.texto}
              </button>
              <span className="text-muted-foreground"> ({rotuloCampoBusca(s.campo)})</span>
              {i === resultadoBusca.sugestoes.length - 1 ? '?' : ''}
            </span>
          ))}
        </div>
      )}

      {erroBusca && (
        <div role="alert" className="rounded-md bg-red-500/10 p-2 text-sm text-red-600">
          {erroBusca}
        </div>
      )}
      {aviso && <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-600">{aviso}</div>}
      {semFoto.length > 0 && (
        <details role="status" className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-600" data-aviso-fotos>
          <summary className="flex min-h-9 cursor-pointer list-none items-center gap-1">
            {semFoto.some((f) => f.motivo === 'sem_foto')
              ? `Falta foto da sandália em ${semFoto.length} ${semFoto.length === 1 ? 'ref/cor' : 'refs/cores'}`
              : `${semFoto.length} ${semFoto.length === 1 ? 'cor sem foto específica' : 'cores sem foto específica'} (a ficha usa a foto da ref)`}
            <span className="ml-auto text-xs underline">ver</span>
          </summary>
          <div className="pb-1">{semFoto.map((f) => `${f.ref} ${f.color}`).join(' · ')}</div>
        </details>
      )}

      <p className="hidden text-xs text-muted-foreground lg:block">
        Toque no talão (ou bipe o QR) para marcar e imprimir. Para lançar produção, use{' '}
        <Link to="/producao/gestao" className="font-medium text-foreground underline">
          Gestão
        </Link>
        .
      </p>

      <div className="grid grid-cols-1 gap-3">
        <div className="flex flex-col gap-3">
          <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5 xl:hidden" aria-label="Setores">
            <SetorChip nome="Todos" taloes={opsParaContagemSetor.reduce((s, o) => s + o.lots.length, 0)} on={setorAtivo === TODOS} onClick={() => setSetorTile(TODOS)} />
            {resumo.map((r) => (
              <SetorChip
                key={r.setor}
                nome={r.setor}
                taloes={r.taloes}
                on={filtros.setores.some((s) => canonicalStage(s) === canonicalStage(r.setor))}
                onClick={() => setSetorTile(r.setor)}
              />
            ))}
          </div>
          <details
            aria-label="Setores"
            className="hidden rounded-lg border border-border bg-card p-3 xl:block"
            open={setoresAbertos}
            onToggle={(e) => setSetoresAbertos((e.currentTarget as HTMLDetailsElement).open)}
          >
            <summary className="flex min-h-9 cursor-pointer list-none items-center justify-between gap-2">
              <h2 className="text-sm font-semibold uppercase tracking-wide">Filtrar por setor</h2>
              <span className="text-xs text-muted-foreground">
                {totalTaloes} talões · {totalPares.toLocaleString('pt-BR')} pares
              </span>
            </summary>
            <div className="mt-2">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
                <SetorTile
                  nome="Todos"
                  taloes={opsParaContagemSetor.reduce((s, o) => s + o.lots.length, 0)}
                  pares={null}
                  on={setorAtivo === TODOS}
                  onClick={() => setSetorTile(TODOS)}
                />
              </div>
              {(['preparacao', 'costura', 'montagem', 'finalizacao', 'expedicao'] as FaseProducao[]).map((fase) => {
                const rows = resumo.filter((r) => faseProducao(r.setor) === fase);
                if (!rows.length) return null;
                return (
                  <div key={fase} className="mt-3">
                    <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      {FASE_PRODUCAO_LABEL[fase]}
                      {fase === 'preparacao' ? ' · corte (palmilha, cabedal e tiras)' : ''}
                    </h3>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
                      {rows.map((r) => (
                        <SetorTile
                          key={r.setor}
                          nome={r.setor}
                          taloes={r.taloes}
                          pares={r.pares}
                          andamento={r.emAndamento}
                          on={filtros.setores.some((s) => canonicalStage(s) === canonicalStage(r.setor))}
                          onClick={() => setSetorTile(r.setor)}
                        />
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </details>

          <section aria-label="Talões por OP" className="flex flex-col gap-2">
            {filtrando && opsVisiveis.length === 0 && (
              <div className="rounded-md border border-border bg-card p-4 text-sm text-muted-foreground">
                Nenhuma OP aberta com talões para {filtrandoBusca ? `“${texto.trim()}”` : 'esses filtros'}.
                {!nFiltros
                  ? ' Busque pela cor (mesmo com typo), nº do pedido, tamanho, OP ou referência, ou abra os filtros.'
                  : ' Tente limpar um dos filtros.'}
              </div>
            )}
            {opsMostradas.map((op) => (
              <CartaoOp
                key={op.order_id}
                op={op}
                lots={lotesVisiveis(op)}
                marcadosKey={marcadosPorOp.get(op.order_id) ?? ''}
                ativoLotId={sel?.opId === op.order_id ? sel.lotId : null}
                tamanhos={filtros.tamanhos}
                modoImpressao={modoImpressao}
                podeMarcarPedido={!!onImprimirSelecao}
                alternar={alternar}
                abrir={abrir}
                marcarPedido={marcarPedido}
              />
            ))}
            {faltam > 0 && (
              <div ref={sentinela} className="flex flex-col items-center gap-1 py-2">
                <Button variant="outline" className="h-11" onClick={() => setLimite((l) => l + OPS_POR_LOTE)} data-mostrar-mais>
                  Mostrar mais {Math.min(faltam, OPS_POR_LOTE)} OPs
                </Button>
                <span className="text-xs text-muted-foreground">
                  {opsMostradas.length} de {opsVisiveis.length} OPs na tela · a seleção vale para todas
                </span>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

interface CartaoOpProps {
  op: TalaoOp;
  lots: Talao[];
  /** códigos marcados DESTA OP, separados por vírgula (muda só quando o cartão precisa redesenhar) */
  marcadosKey: string;
  ativoLotId: string | null;
  tamanhos: string[];
  modoImpressao: boolean;
  podeMarcarPedido: boolean;
  alternar: (codigos: string[], on: boolean) => void;
  abrir: (op: TalaoOp, t: Talao) => void;
  marcarPedido: (pv: string) => void;
}

const CartaoOp = memo(function CartaoOp({
  op,
  lots,
  marcadosKey,
  ativoLotId,
  tamanhos,
  modoImpressao,
  podeMarcarPedido,
  alternar,
  abrir,
  marcarPedido,
}: CartaoOpProps) {
  const marcados = new Set(marcadosKey ? marcadosKey.split(',') : []);
  const codigos = lots.map((l) => codigoTalao(op.op, l.n));
  const k = codigos.filter((c) => marcados.has(c)).length;
  const estadoOp: boolean | 'indeterminate' = k === 0 ? false : k === codigos.length ? true : 'indeterminate';
  return (
    <article className="rounded-lg border border-border bg-card p-3" data-cartao-op={op.op}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-start gap-2">
          {modoImpressao && (
            <div
              className="relative z-10 mt-1 shrink-0 p-1"
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <Checkbox
                className="h-6 w-6"
                checked={estadoOp}
                onCheckedChange={(v) => alternar(codigos, v === true)}
                aria-label={`Marcar todos os talões da ${op.op} para imprimir`}
                data-marcar-op={op.op}
              />
            </div>
          )}
          <MiniaturaOp op={op} />
          <div className="min-w-0 flex-1">
            <div className="sm:hidden">
              <div className="font-mono text-lg font-extrabold leading-none">{op.op.replace(/^OP-\d{4}-/, '')}</div>
              <div className="mt-0.5 text-base font-semibold leading-tight">{op.ref} {op.color}</div>
            </div>
            <div className="hidden sm:block">
              <DestaqueCodigos size="sm" items={itensDestaque(op)} />
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
              <span>
                {op.client ? `${op.client} · ` : ''}
                {op.pv} · {op.quantity} p
              </span>
              {modoImpressao && podeMarcarPedido && (
                <button
                  type="button"
                  className="inline-flex min-h-9 items-center rounded-md border border-border bg-background px-2 text-sm font-medium text-foreground"
                  onClick={() => marcarPedido(op.pv)}
                >
                  Marcar pedido {op.pv}
                </button>
              )}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap justify-end gap-1.5" data-status-op={op.op}>
          {statusOp(op).map((st) => (
            <StatusPill key={st.label} tone={st.tone}>
              {st.label}
            </StatusPill>
          ))}
        </div>
      </div>
      <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {lots.map((l) => {
          const s = setorAtual(op, l);
          const f = s ? faltaTotal(l, s) : 0;
          const cod = codigoTalao(op.op, l.n);
          const ativo = ativoLotId === l.id;
          const marcado = modoImpressao && marcados.has(cod);
          const parcial = !!s && f < l.quantity;
          const paresTam = tamanhos.length ? paresDoFiltroTamanho(l, tamanhos) : null;
          return (
            <div key={l.id} className="relative flex items-stretch gap-1">
              <button
                type="button"
                onClick={() => abrir(op, l)}
                data-codigo={cod}
                className={`min-h-14 min-w-0 flex-1 rounded-md border px-2 py-1.5 text-left ${marcado ? 'border-primary bg-primary/10' : ativo ? 'border-primary ring-2 ring-primary/40' : 'border-border'} ${parcial && !marcado ? 'bg-emerald-500/10' : !marcado ? 'bg-background' : ''}`}
              >
                <div className="inline-block rounded border-2 border-foreground bg-card px-1.5 py-0.5 font-mono text-base font-extrabold leading-none text-foreground">
                  {cod}
                </div>
                <div className="text-[11px] text-muted-foreground">{s ?? 'concluído'}</div>
                <div className="text-[11px]">
                  {paresTam != null ? `nº ${tamanhos.join(', ')}: ${paresTam} p` : s ? `falta ${f}/${l.quantity}` : `${l.quantity} p`}
                </div>
              </button>
              {modoImpressao ? (
                <label
                  className="flex min-h-14 w-11 shrink-0 cursor-pointer items-center justify-center rounded-md border border-border bg-background sm:w-14"
                  onClick={(e) => e.stopPropagation()}
                >
                  <Checkbox
                    className="h-6 w-6 bg-background"
                    checked={marcados.has(cod)}
                    onCheckedChange={(v) => alternar([cod], v === true)}
                    aria-label={`Marcar talão ${cod} para imprimir`}
                    data-marcar-talao={cod}
                  />
                </label>
              ) : null}
            </div>
          );
        })}
      </div>
    </article>
  );
});

function SetorChip({
  nome,
  taloes,
  on,
  onClick,
}: {
  nome: string;
  taloes: number;
  on: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm font-medium ${on ? 'border-foreground bg-foreground text-background' : 'border-border bg-background'}`}
    >
      {nome}
      <span className={`font-mono text-xs ${on ? 'opacity-80' : 'text-muted-foreground'}`}>{taloes}</span>
    </button>
  );
}

function SetorTile({
  nome,
  taloes,
  pares,
  andamento,
  on,
  onClick,
}: {
  nome: string;
  taloes: number;
  pares: number | null;
  andamento?: number;
  on: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={`min-h-16 rounded-md border p-2 text-left ${on ? 'border-foreground bg-muted' : 'border-border bg-background'} ${taloes === 0 && pares !== null ? 'opacity-60' : ''}`}
    >
      <div className="truncate text-[11px] font-semibold uppercase tracking-wide">{nome}</div>
      <div className="font-mono text-xl font-bold leading-tight">
        {taloes} <span className="text-xs font-normal text-muted-foreground">talões</span>
      </div>
      {pares !== null && (
        <div className="text-[11px] text-muted-foreground">
          {pares.toLocaleString('pt-BR')} p{andamento ? ` · ${andamento} em andamento` : ''}
        </div>
      )}
    </button>
  );
}
