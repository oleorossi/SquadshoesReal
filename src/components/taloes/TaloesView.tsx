import { useMemo, useState } from 'react';
import { Printer, Scissors, X } from '@phosphor-icons/react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { SearchInput } from '@/components/ui/search-input';
import { LancamentoTalao } from '@/components/taloes/LancamentoTalao';
import {
  canonicalStage, codigoTalao, faltaTotal, fotosFaltando, parseCodigoTalao, resumoPorSetor, setorAtual,
  type Grade, type Talao, type TalaoOp,
} from '@/lib/taloes';
import { DestaqueCodigos } from '@/components/taloes/DestaqueCodigos';
import { FASE_PRODUCAO_LABEL, faseProducao, type FaseProducao } from '@/lib/sectors';
import { itensDestaque } from '@/components/taloes/itensDestaque';
import { compactarSelecao, ehCodigoTalao, filtrarOpsPorBusca, type SelecaoImpressao } from '@/lib/taloesImpressao';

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
  const [setor, setSetor] = useState<string>(TODOS);
  const [sel, setSel] = useState<{ opId: string; lotId: string } | null>(null);
  const [stage, setStage] = useState<string>('');
  const [busca, setBusca] = useState('');
  const [erroBusca, setErroBusca] = useState<string | null>(null);
  /** Talões marcados para imprimir (códigos 06199-T02). */
  const [marcados, setMarcados] = useState<Set<string>>(() => new Set());

  // Busca parcial: "250" mostra só o PV-00250 (e o pedido do cliente que contém 250).
  // Código de talão (06203-T01 / QR) não filtra — abre o talão no Enter/Abrir.
  const filtrando = busca.trim() !== '' && !ehCodigoTalao(busca);
  const ops = useMemo(() => (filtrando ? filtrarOpsPorBusca(opsTodas, busca) : opsTodas), [filtrando, opsTodas, busca]);

  const resumo = useMemo(() => resumoPorSetor(ops), [ops]);
  const semFoto = useMemo(() => fotosFaltando(ops), [ops]);
  const totalTaloes = ops.reduce((s, o) => s + o.lots.length, 0);
  const totalPares = ops.reduce((s, o) => s + o.quantity, 0);

  const selOp = sel ? opsTodas.find((o) => o.order_id === sel.opId) ?? null : null;
  const selTalao = selOp && sel ? selOp.lots.find((l) => l.id === sel.lotId) ?? null : null;

  const abrir = (op: TalaoOp, t: Talao) => {
    setSel({ opId: op.order_id, lotId: t.id });
    setStage(setor !== TODOS ? setor : setorAtual(op, t) ?? op.stages[0]?.name ?? 'Palmilha · Fibra');
  };

  const bipar = () => {
    const p = parseCodigoTalao(busca);
    if (!p || !ehCodigoTalao(busca)) {
      setErroBusca(ops.length ? null : `Nenhum pedido, OP ou talão com "${busca}".`);
      return;
    }
    const op = opsTodas.find((o) => o.op.endsWith(p.opSuffix));
    const t = op?.lots.find((l) => l.n === p.n);
    if (!op || !t) { setErroBusca(`Talão ${busca} não encontrado nas OPs abertas.`); return; }
    setErroBusca(null); setBusca(''); abrir(op, t);
  };

  const opsVisiveis = setor === TODOS
    ? ops
    : ops.filter((o) => o.lots.some((l) => canonicalStage(setorAtual(o, l)) === canonicalStage(setor)));

  const lotesVisiveis = (o: TalaoOp) => o.lots.filter((l) => setor === TODOS || canonicalStage(setorAtual(o, l)) === canonicalStage(setor));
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
            placeholder="Buscar pedido (250), ped. cliente, OP, ref… ou bipar talão"
            aria-label="Buscar pedido, OP ou referência, ou bipar código do talão"
            hideHint
          />
          <Button className="h-12 lg:h-10" onClick={bipar}>Abrir</Button>
        </div>
        <div className="flex flex-wrap gap-2">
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
                  Todos os listados ({codigosVisiveis.length} talões){filtrando ? ` · "${busca.trim()}"` : ''}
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
          {atualizado && <span className="self-center font-mono text-[11px] text-muted-foreground">{atualizado}</span>}
        </div>
      </div>
      {(filtrando || marcadosLista.length > 0) && (
        <div
          className="sticky top-0 z-20 flex flex-wrap items-center gap-2 rounded-lg border-2 border-primary bg-card p-2 shadow-sm"
          aria-label="Seleção para impressão"
        >
          <div className="min-w-0 flex-1 text-sm">
            {marcadosLista.length > 0
              ? <><b>{marcadosLista.length} talões marcados</b> · {marcadosLista.reduce((s, x) => s + x.q, 0).toLocaleString('pt-BR')} pares · {marcadosLista.length} folha(s) A4</>
              : <>Busca <b>“{busca.trim()}”</b>: {opsVisiveis.length} OP(s) · {codigosVisiveis.length} talões. Marque o que vai imprimir.</>}
          </div>
          {codigosVisiveis.length > 0 && estado(codigosVisiveis) !== true && (
            <Button variant="outline" className="h-11 lg:h-9" onClick={() => alternar(codigosVisiveis, true)}>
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

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(420px,40%)]">
        {/* Painel de lançamento: no celular sobe para o topo quando há talão aberto */}
        <div className={`${selTalao ? 'order-first' : 'hidden'} lg:order-last lg:block`}>
          <div className="lg:sticky lg:top-3">
            {selOp && selTalao ? (
              <>
                <button type="button" onClick={() => setSel(null)} className="mb-2 text-sm text-muted-foreground underline lg:hidden">← Voltar à lista</button>
                <LancamentoTalao
                  op={selOp}
                  talao={selTalao}
                  stage={stage}
                  onStageChange={setStage}
                  busy={busy}
                  bloqueio={bloqueio}
                  onImprimir={onImprimirTalao ? () => onImprimirTalao(selOp, selTalao.n) : undefined}
                  onLancar={(sizes) => onLancar(selOp, selTalao, stage, sizes)}
                />
              </>
            ) : (
              <div className="hidden rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground lg:block">
                Toque num talão (ou bipe o QR) para lançar. O contador mostra o que falta por número, no talão e na OP.
              </div>
            )}
          </div>
        </div>

        <div className={`flex flex-col gap-3 ${selTalao ? 'hidden lg:flex' : ''}`}>
          <section aria-label="Setores" className="rounded-lg border border-border bg-card p-3">
            <div className="mb-2 flex items-baseline justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wide">Todos os setores</h2>
              <span className="text-xs text-muted-foreground">{totalTaloes} talões · {totalPares.toLocaleString('pt-BR')} pares</span>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
              <SetorTile nome="Todos" taloes={totalTaloes} pares={null} on={setor === TODOS} onClick={() => setSetor(TODOS)} />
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
                        on={canonicalStage(setor) === canonicalStage(r.setor)} onClick={() => setSetor(r.setor)} />
                    ))}
                  </div>
                </div>
              );
            })}
          </section>

          <section aria-label="Talões por OP" className="flex flex-col gap-2">
            {filtrando && opsVisiveis.length === 0 && (
              <div className="rounded-md border border-border bg-card p-4 text-sm text-muted-foreground">
                Nenhuma OP aberta com talões para “{busca.trim()}”. Busque pelo nº do pedido (ex.: 250), pedido do cliente, OP ou referência.
              </div>
            )}
            {opsVisiveis.map((op) => (
              <article key={op.order_id} className="rounded-lg border border-border bg-card p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="flex min-w-0 items-start gap-2">
                    <Checkbox
                      className="mt-1 h-6 w-6"
                      checked={estado(lotesVisiveis(op).map((l) => codigoTalao(op.op, l.n)))}
                      onCheckedChange={(v) => alternar(lotesVisiveis(op).map((l) => codigoTalao(op.op, l.n)), v === true)}
                      aria-label={`Marcar todos os talões da ${op.op} para imprimir`}
                      data-marcar-op={op.op}
                    />
                  <div className="min-w-0">
                    <DestaqueCodigos size="sm" items={itensDestaque(op)} />
                    <div className="mt-1 text-sm text-muted-foreground">
                      {op.client ? `${op.client} · ` : ''}{op.quantity} p
                      {onImprimirSelecao && (
                        <button
                          type="button"
                          className="ml-2 underline"
                          onClick={() => alternar(opsTodas.filter((o) => o.pv === op.pv).flatMap((o) => o.lots.map((l) => codigoTalao(o.op, l.n))), true)}
                        >
                          marcar pedido {op.pv} inteiro
                        </button>
                      )}
                    </div>
                  </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {op.wait_reason && <span className="rounded bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-600">{op.wait_reason}</span>}
                    {onImprimirOp && (
                      <Button variant="ghost" size="sm" className="h-9" onClick={() => onImprimirOp(op)} aria-label={`Imprimir fichas dos talões da ${op.op}`}>
                        <Printer className="h-4 w-4" aria-hidden />
                      </Button>
                    )}
                  </div>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                  {lotesVisiveis(op)
                    .map((l) => {
                      const s = setorAtual(op, l);
                      const f = s ? faltaTotal(l, s) : 0;
                      const ativo = sel?.lotId === l.id;
                      const parcial = s && f < l.quantity;
                      const cod = codigoTalao(op.op, l.n);
                      return (
                        <div key={l.id} className="relative">
                        <button type="button" onClick={() => abrir(op, l)}
                          data-codigo={cod}
                          className={`min-h-14 w-full rounded-md border px-2 py-1.5 pr-9 text-left ${marcados.has(cod) ? 'border-primary bg-primary/10' : ativo ? 'border-primary ring-2 ring-primary/40' : 'border-border'} ${parcial && !marcados.has(cod) ? 'bg-emerald-500/10' : !marcados.has(cod) ? 'bg-background' : ''}`}>
                          <div className="inline-block rounded border-2 border-foreground bg-destructive px-1.5 py-0.5 font-mono text-sm font-extrabold leading-none text-destructive-foreground">{codigoTalao(op.op, l.n)}</div>
                          <div className="text-[11px] text-muted-foreground">{s ?? 'concluído'}</div>
                          <div className="text-[11px]">{s ? `falta ${f}/${l.quantity}` : `${l.quantity} p`}</div>
                        </button>
                        <Checkbox
                          className="absolute right-2 top-2 h-6 w-6 bg-background"
                          checked={marcados.has(cod)}
                          onCheckedChange={(v) => alternar([cod], v === true)}
                          aria-label={`Marcar talão ${cod} para imprimir`}
                          data-marcar-talao={cod}
                        />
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
