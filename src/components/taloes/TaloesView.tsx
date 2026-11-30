import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Printer, Scissors, X } from '@phosphor-icons/react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { SearchInput } from '@/components/ui/search-input';
import { LancamentoTalaoOverlay } from '@/components/taloes/LancamentoTalaoOverlay';
import {
  BotaoFiltrosTaloes, FiltrosAtivosChips, FiltrosTaloesShell,
} from '@/components/taloes/FiltrosTaloesPanel';
import {
  canonicalStage, codigoTalao, faltaTotal, fotosFaltando, parseCodigoTalao, resumoPorSetor, setorAtual,
  type Grade, type Talao, type TalaoOp,
} from '@/lib/taloes';
import { DestaqueCodigos } from '@/components/taloes/DestaqueCodigos';
import { FASE_PRODUCAO_LABEL, faseProducao, type FaseProducao } from '@/lib/sectors';
import { itensDestaque } from '@/components/taloes/itensDestaque';
import { compactarSelecao, ehCodigoTalao, type SelecaoImpressao } from '@/lib/taloesImpressao';
import { useFiltrosTaloesUrl } from '@/hooks/useFiltrosTaloesUrl';
import {
  aplicarFiltros, aplicarSugestaoNoTermo, buscarOps, contarFiltrosAtivos, filtrosVazios,
  opcoesFiltros, paresDoFiltroTamanho, rotuloCampoBusca,
} from '@/lib/taloesBusca';

export interface TaloesViewProps {
  ops: TalaoOp[];
  onLancar: (op: TalaoOp, talao: Talao, stage: string, sizes: Grade) => Promise<void> | void;
  onImprimirTalao?: (op: TalaoOp, talaoN: number) => void;
  onImprimirOp?: (op: TalaoOp) => void;
  onImprimirPedido?: (pv: string) => void;
  onImprimirCorte?: () => void;
  /** Imprime os talões marcados (checkbox) ou um conjunto (pedido/OP/talões). */
  onImprimirSelecao?: (sel: SelecaoImpressao) => void;
  busy?: boolean;
  bloqueio?: string | null;
  aviso?: string | null;
  atualizado?: string | null;
}

const TODOS = '__todos__';

/**
 * Gestão + lançamento numa tela só (todos os setores).
 * Celular: vertical, empilhado. iPad paisagem e computador (lg): colunas lado a lado.
 */
export function TaloesView({ ops: opsTodas, onLancar, onImprimirTalao, onImprimirOp, onImprimirPedido, onImprimirCorte, onImprimirSelecao, busy, bloqueio, aviso, atualizado }: TaloesViewProps) {
  const [sel, setSel] = useState<{ opId: string; lotId: string } | null>(null);
  const [stage, setStage] = useState<string>('');
  const [erroBusca, setErroBusca] = useState<string | null>(null);
  const [marcados, setMarcados] = useState<Set<string>>(() => new Set());
  const [sheetFiltros, setSheetFiltros] = useState(false);
  const [painelFiltros, setPainelFiltros] = useState(false);
  const { busca, filtros, setBusca, setFiltros, setEstado, limpar } = useFiltrosTaloesUrl();
  /** Checkboxes só aparecem neste modo, para o toque no talão abrir o lançamento. */
  const [modoImpressao, setModoImpressao] = useState(false);

  // Código de talão (06203-T01 / QR) não filtra — abre o talão no Enter/Abrir.
  const ehBipe = ehCodigoTalao(busca);
  const resultadoBusca = useMemo(
    () => (busca.trim() && !ehBipe ? buscarOps(opsTodas, busca) : { ops: opsTodas, modo: 'livre' as const, sugestoes: [] }),
    [opsTodas, busca, ehBipe],
  );
  const filtrandoBusca = resultadoBusca.modo !== 'livre';
  const nFiltros = contarFiltrosAtivos(filtros);
  const filtrando = filtrandoBusca || nFiltros > 0;

  const filtradas = useMemo(
    () => aplicarFiltros(resultadoBusca.ops, filtros),
    [resultadoBusca.ops, filtros],
  );
  const ops = useMemo(() => filtradas.map((x) => x.op), [filtradas]);
  const lotsPorOp = useMemo(() => new Map(filtradas.map((x) => [x.op.order_id, x.lots])), [filtradas]);

  const opsParaContagemSetor = useMemo(
    () => aplicarFiltros(resultadoBusca.ops, { ...filtros, setores: [] }).flatMap((x) => x.lots.length ? [{ ...x.op, lots: x.lots }] : []),
    [resultadoBusca.ops, filtros],
  );
  const resumo = useMemo(() => resumoPorSetor(opsParaContagemSetor), [opsParaContagemSetor]);
  const semFoto = useMemo(() => fotosFaltando(ops), [ops]);
  const totalTaloes = filtradas.reduce((s, x) => s + x.lots.length, 0);
  const totalPares = filtradas.reduce((s, x) => s + x.lots.reduce((a, l) => a + (filtros.tamanhos.length ? paresDoFiltroTamanho(l, filtros.tamanhos) : l.quantity), 0), 0);

  const opcoes = useMemo(() => opcoesFiltros(resultadoBusca.ops, filtros), [resultadoBusca.ops, filtros]);

  const selOp = sel ? opsTodas.find((o) => o.order_id === sel.opId) ?? null : null;
  const selTalao = selOp && sel ? selOp.lots.find((l) => l.id === sel.lotId) ?? null : null;

  const abrir = (op: TalaoOp, t: Talao) => {
    setSel({ opId: op.order_id, lotId: t.id });
    const atual = setorAtual(op, t);
    setStage(filtros.setores[0] && (!atual || filtros.setores.some((s) => canonicalStage(s) === canonicalStage(atual)))
      ? filtros.setores[0]
      : atual ?? op.stages[0]?.name ?? 'Palmilha · Fibra');
  };

  const bipar = () => {
    const p = parseCodigoTalao(busca);
    if (!p || !ehBipe) {
      setErroBusca(filtradas.length || !busca.trim() ? null : `Nenhum pedido, OP ou talão com "${busca}".`);
      return;
    }
    const op = opsTodas.find((o) => o.op.endsWith(p.opSuffix));
    const t = op?.lots.find((l) => l.n === p.n);
    if (!op || !t) { setErroBusca(`Talão ${busca} não encontrado nas OPs abertas.`); return; }
    setErroBusca(null); setBusca(''); abrir(op, t);
  };

  const lotesVisiveis = (o: TalaoOp) => lotsPorOp.get(o.order_id) ?? [];
  const opsVisiveis = ops;
  const codigosVisiveis = opsVisiveis.flatMap((o) => lotesVisiveis(o).map((l) => codigoTalao(o.op, l.n)));
  const alternar = (codigos: string[], on: boolean) => setMarcados((curr) => {
    const n = new Set(curr);
    codigos.forEach((c) => (on ? n.add(c) : n.delete(c)));
    return n;
  });
  const estado = (codigos: string[]): boolean | 'indeterminate' => {
    const k = codigos.filter((c) => marcados.has(c)).length;
    return k === 0 ? false : k === codigos.length ? true : 'indeterminate';
  };
  const marcadosLista = opsTodas.flatMap((o) => o.lots.map((l) => ({ c: codigoTalao(o.op, l.n), q: l.quantity }))).filter((x) => marcados.has(x.c));
  const imprimirMarcados = () => onImprimirSelecao?.(compactarSelecao(opsTodas, marcados));

  const setorAtivo = filtros.setores.length === 1 ? filtros.setores[0] : (filtros.setores.length ? null : TODOS);
  const setSetorTile = (nome: string) => {
    if (nome === TODOS) setFiltros({ ...filtros, setores: [] });
    else {
      const on = filtros.setores.some((s) => canonicalStage(s) === canonicalStage(nome));
      setFiltros({
        ...filtros,
        setores: on
          ? filtros.setores.filter((s) => canonicalStage(s) !== canonicalStage(nome))
          : [...filtros.setores, nome],
      });
    }
  };

  const aceitarSugestao = (texto: string) => {
    setErroBusca(null);
    setEstado(aplicarSugestaoNoTermo(busca, texto), filtros, true);
  };

  const limparTudo = () => {
    setErroBusca(null);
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
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-2">
          <SearchInput
            className="flex-1 lg:w-80"
            inputClassName="h-12 text-base lg:h-10 lg:text-sm"
            value={busca}
            onChange={(v) => { setBusca(v); setErroBusca(null); }}
            onKeyDown={(e) => { if (e.key === 'Enter') bipar(); }}
            placeholder="Buscar cor, pedido, tamanho, OP, ref… ou bipar talão"
            aria-label="Buscar cor, pedido, tamanho, OP ou referência, ou bipar código do talão"
            resultCount={filtrandoBusca ? opsVisiveis.length : undefined}
            totalCount={filtrandoBusca ? opsTodas.length : undefined}
            hideHint
          />
          <Button className="h-12 lg:h-10" onClick={bipar}>Abrir</Button>
        </div>
        <div className="flex flex-wrap gap-2">
          <BotaoFiltrosTaloes n={nFiltros} aberto={painelFiltros || sheetFiltros} onClick={abrirFiltros} />
          {(onImprimirTalao || onImprimirOp || onImprimirPedido || onImprimirSelecao) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className="h-11 lg:h-9">
                  <Printer className="mr-1 h-4 w-4" aria-hidden /> Imprimir talões
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-64">
                <DropdownMenuItem
                  disabled={!marcadosLista.length || !onImprimirSelecao}
                  onSelect={imprimirMarcados}
                >
                  Selecionados{marcadosLista.length ? ` (${marcadosLista.length} talões)` : ' — marque os talões na lista'}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!codigosVisiveis.length || !onImprimirSelecao}
                  onSelect={() => onImprimirSelecao?.({ taloes: codigosVisiveis })}
                >
                  Todos os listados ({codigosVisiveis.length} talões){filtrando ? ' · com filtro' : ''}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!selOp || !selTalao || !onImprimirTalao}
                  onSelect={() => { if (selOp && selTalao && onImprimirTalao) onImprimirTalao(selOp, selTalao.n); }}
                >
                  Este talão{selOp && selTalao ? ` (${selOp.op.replace(/^OP-\d{4}-/, '')}-T${String(selTalao.n).padStart(2,'0')})` : ' — abra um talão'}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!selOp || !onImprimirOp}
                  onSelect={() => { if (selOp && onImprimirOp) onImprimirOp(selOp); }}
                >
                  Esta OP{selOp ? ` (${selOp.op})` : ' — abra um talão'}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!selOp || !onImprimirPedido}
                  onSelect={() => { if (selOp && onImprimirPedido) onImprimirPedido(selOp.pv); }}
                >
                  Este pedido{selOp ? ` (${selOp.pv})` : ' — abra um talão'}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {onImprimirCorte && (
            <Button variant="outline" className="h-11 lg:h-9" onClick={onImprimirCorte}>
              <Scissors className="mr-1 h-4 w-4" aria-hidden /> Ficha de corte da semana
            </Button>
          )}
          <Button
            variant={modoImpressao ? 'default' : 'outline'}
            className="h-11 lg:h-9"
            aria-pressed={modoImpressao}
            onClick={() => setModoImpressao((v) => !v)}
          >
            {modoImpressao ? 'Saindo da seleção' : 'Selecionar para imprimir'}
          </Button>
          {atualizado && <span className="self-center font-mono text-[11px] text-muted-foreground">{atualizado}</span>}
        </div>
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
        <div
          role="status"
          data-sugestao-busca
          className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm"
        >
          {resultadoBusca.modo === 'fuzzy'
            ? <>Nenhum resultado exato para <b>“{busca.trim()}”</b>. Mostrando o que mais se parece.</>
            : <>Nenhuma OP aberta com <b>“{busca.trim()}”</b>.</>}
          {' '}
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

      {(filtrando || marcadosLista.length > 0) && (
        <div
          className="sticky top-0 z-20 flex flex-wrap items-center gap-2 rounded-lg border-2 border-primary bg-card p-2 shadow-sm"
          aria-label="Seleção para impressão"
        >
          <div className="min-w-0 flex-1 text-sm">
            {marcadosLista.length > 0
              ? <><b>{marcadosLista.length} talões marcados</b> · {marcadosLista.reduce((s, x) => s + x.q, 0).toLocaleString('pt-BR')} pares · {marcadosLista.length} folha(s) A4</>
              : (
                <>
                  {filtrandoBusca ? <>Busca <b>“{busca.trim()}”</b>{resultadoBusca.modo === 'fuzzy' ? ' (aproximada)' : ''}: </> : <>Filtros: </>}
                  {opsVisiveis.length} OP(s) · {codigosVisiveis.length} talões
                  {filtros.tamanhos.length > 0 && (
                    <> · nº {filtros.tamanhos.join(', ')}: {totalPares.toLocaleString('pt-BR')} pares</>
                  )}
                  . Marque o que vai imprimir.
                </>
              )}
          </div>
          {codigosVisiveis.length > 0 && estado(codigosVisiveis) !== true && (
            <Button variant="outline" className="h-11 lg:h-9" onClick={() => alternar(codigosVisiveis, true)} data-marcar-listados>
              Marcar os {codigosVisiveis.length} listados
            </Button>
          )}
          {marcadosLista.length > 0 && (
            <>
              <Button className="h-11 lg:h-9" onClick={imprimirMarcados} disabled={!onImprimirSelecao}>
                <Printer className="mr-1 h-4 w-4" aria-hidden /> Imprimir {marcadosLista.length} talões
              </Button>
              <Button variant="ghost" className="h-11 lg:h-9" onClick={() => setMarcados(new Set())}>
                <X className="mr-1 h-4 w-4" aria-hidden /> Limpar
              </Button>
            </>
          )}
        </div>
      )}
      {erroBusca && <div role="alert" className="rounded-md bg-red-500/10 p-2 text-sm text-red-600">{erroBusca}</div>}
      {aviso && <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-600">{aviso}</div>}
      {semFoto.length > 0 && (
        <div role="status" className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-600">
          {semFoto.some((f) => f.motivo === 'sem_foto')
            ? 'Falta foto da sandália em: '
            : 'Cor sem foto específica (a ficha usa a foto da ref): '}
          {semFoto.map((f) => `${f.ref} ${f.color}`).join(' · ')}
        </div>
      )}

      <div className="rounded-md border border-border bg-card p-3 text-sm text-muted-foreground">
        Toque no talão ou em <b>Lançar</b> para apontar o que falta. A seleção para impressão fica no checkbox (modo “Selecionar para imprimir”).
        Para lançar como operador no sistema, abra{' '}
        <Link to="/producao/gestao" className="font-medium text-foreground underline">Gestão</Link> na barra de baixo.
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(420px,40%)]">
        <div className={`${selOp && selTalao ? '' : 'hidden lg:block'} lg:order-last`}>
          <div className="lg:sticky lg:top-3">
            {selOp && selTalao ? (
              <LancamentoTalaoOverlay
                op={selOp}
                talao={selTalao}
                stage={stage}
                onStageChange={setStage}
                busy={busy}
                bloqueio={bloqueio}
                onClose={() => setSel(null)}
                onImprimir={onImprimirTalao ? () => onImprimirTalao(selOp, selTalao.n) : undefined}
                onLancar={(sizes) => onLancar(selOp, selTalao, stage, sizes)}
              />
            ) : (
              <div className="hidden rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground lg:block">
                Toque num talão (ou bipe o QR) para lançar. O contador mostra o que falta por número, no talão e na OP.
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-3">
          <section aria-label="Setores" className="rounded-lg border border-border bg-card p-3">
            <div className="mb-2 flex items-baseline justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wide">Todos os setores</h2>
              <span className="text-xs text-muted-foreground">{totalTaloes} talões · {totalPares.toLocaleString('pt-BR')} pares</span>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
              <SetorTile nome="Todos" taloes={opsParaContagemSetor.reduce((s, o) => s + o.lots.length, 0)} pares={null} on={setorAtivo === TODOS} onClick={() => setSetorTile(TODOS)} />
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
                      <SetorTile key={r.setor} nome={r.setor} taloes={r.taloes} pares={r.pares} andamento={r.emAndamento}
                        on={filtros.setores.some((s) => canonicalStage(s) === canonicalStage(r.setor))} onClick={() => setSetorTile(r.setor)} />
                    ))}
                  </div>
                </div>
              );
            })}
          </section>

          <section aria-label="Talões por OP" className="flex flex-col gap-2">
            {filtrando && opsVisiveis.length === 0 && (
              <div className="rounded-md border border-border bg-card p-4 text-sm text-muted-foreground">
                Nenhuma OP aberta com talões para {filtrandoBusca ? `“${busca.trim()}”` : 'esses filtros'}.
                {!nFiltros ? ' Busque pela cor (mesmo com typo), nº do pedido, tamanho, OP ou referência, ou abra os filtros.' : ' Tente limpar um dos filtros.'}
              </div>
            )}
            {opsVisiveis.map((op) => (
              <article key={op.order_id} className="rounded-lg border border-border bg-card p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="flex min-w-0 items-start gap-2">
                    {modoImpressao && (
                    <div
                      className="relative z-10 mt-1 shrink-0 p-1"
                      onClick={(e) => e.stopPropagation()}
                      onPointerDown={(e) => e.stopPropagation()}
                    >
                    <Checkbox
                      className="h-6 w-6"
                      checked={estado(lotesVisiveis(op).map((l) => codigoTalao(op.op, l.n)))}
                      onCheckedChange={(v) => alternar(lotesVisiveis(op).map((l) => codigoTalao(op.op, l.n)), v === true)}
                      aria-label={`Marcar todos os talões da ${op.op} para imprimir`}
                      data-marcar-op={op.op}
                    />
                    </div>
                    )}
                  <div className="min-w-0">
                    <DestaqueCodigos size="sm" items={itensDestaque(op)} />
                    <div className="mt-1 text-sm text-muted-foreground">
                      {op.client ? `${op.client} · ` : ''}{op.quantity} p
                      {modoImpressao && onImprimirSelecao && (
                        <button
                          type="button"
                          className="ml-2 underline"
                          onClick={() => alternar(
                            opsVisiveis.filter((o) => o.pv === op.pv).flatMap((o) => lotesVisiveis(o).map((l) => codigoTalao(o.op, l.n))),
                            true,
                          )}
                        >
                          marcar pedido {op.pv} inteiro
                        </button>
                      )}
                    </div>
                  </div>
                  </div>
                </div>
                <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {lotesVisiveis(op)
                    .map((l) => {
                      const s = setorAtual(op, l);
                      const f = s ? faltaTotal(l, s) : 0;
                      const cod = codigoTalao(op.op, l.n);
                      const ativo = sel?.lotId === l.id;
                      const parcial = !!s && f < l.quantity;
                      const paresTam = filtros.tamanhos.length ? paresDoFiltroTamanho(l, filtros.tamanhos) : null;
                      return (
                        <div key={l.id} className="relative flex items-stretch gap-1">
                        <button type="button" onClick={() => abrir(op, l)}
                          data-codigo={cod}
                          className={`min-h-14 min-w-0 flex-1 rounded-md border px-2 py-1.5 text-left ${modoImpressao && marcados.has(cod) ? 'border-primary bg-primary/10' : ativo ? 'border-primary ring-2 ring-primary/40' : 'border-border'} ${parcial && !(modoImpressao && marcados.has(cod)) ? 'bg-emerald-500/10' : !(modoImpressao && marcados.has(cod)) ? 'bg-background' : ''}`}>
                          <div className="inline-block rounded border-2 border-foreground bg-destructive px-1.5 py-0.5 font-mono text-sm font-extrabold leading-none text-destructive-foreground">{codigoTalao(op.op, l.n)}</div>
                          <div className="text-[11px] text-muted-foreground">{s ?? 'concluído'}</div>
                          <div className="text-[11px]">
                            {paresTam != null
                              ? `nº ${filtros.tamanhos.join(', ')}: ${paresTam} p`
                              : (s ? `falta ${f}/${l.quantity}` : `${l.quantity} p`)}
                          </div>
                        </button>
                        {modoImpressao ? (
                        <label
                          className="flex min-h-14 w-14 shrink-0 cursor-pointer items-center justify-center rounded-md border border-border bg-background"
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
                        ) : (
                        <Button
                          type="button"
                          variant="secondary"
                          className="h-auto min-h-14 px-2 text-xs"
                          data-lancar-talao={cod}
                          onClick={() => abrir(op, l)}
                        >
                          Lançar
                        </Button>
                        )}
                        </div>
                      );
                    })}
                </div>
              </article>
            ))}
          </section>
        </div>
      </div>
    </div>
  );
}

function SetorTile({ nome, taloes, pares, andamento, on, onClick }: {
  nome: string; taloes: number; pares: number | null; andamento?: number; on: boolean; onClick: () => void;
}) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on}
      className={`min-h-16 rounded-md border p-2 text-left ${on ? 'border-primary bg-primary/5' : 'border-border bg-background'} ${taloes === 0 && pares !== null ? 'opacity-60' : ''}`}>
      <div className="truncate text-[11px] font-semibold uppercase tracking-wide">{nome}</div>
      <div className="font-mono text-xl font-bold leading-tight">{taloes} <span className="text-xs font-normal text-muted-foreground">talões</span></div>
      {pares !== null && <div className="text-[11px] text-muted-foreground">{pares.toLocaleString('pt-BR')} p{andamento ? ` · ${andamento} em andamento` : ''}</div>}
    </button>
  );
}
