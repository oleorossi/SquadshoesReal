import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { SearchInput } from '@/components/ui/search-input';
import { LancamentoTalaoOverlay } from '@/components/taloes/LancamentoTalaoOverlay';
import { DestaqueCodigos } from '@/components/taloes/DestaqueCodigos';
import { itensDestaque } from '@/components/taloes/itensDestaque';
import {
  FLUXO_SETORES,
  canonicalStage,
  codigoTalao,
  filtrarPendentesBusca,
  resumoPorSetor,
  setorLancaPorNumeracao,
  taloesPendentesDoSetor,
  type Grade,
  type Talao,
  type TalaoOp,
} from '@/lib/taloes';

export interface GestaoLancamentoProps {
  ops: TalaoOp[];
  onLancar: (op: TalaoOp, talao: Talao, stage: string, sizes: Grade) => Promise<void> | void;
  busy?: boolean;
  bloqueio?: string | null;
  aviso?: string | null;
  setorInicial?: string | null;
  onSetor?: (setor: string) => void;
}

/**
 * Lançamento manual "como operador": escolhe o setor, vê o que falta e lança.
 * Mora na rota /producao/gestao (não na tela física dos talões).
 */
export function GestaoLancamento({
  ops, onLancar, busy, bloqueio, aviso, setorInicial, onSetor,
}: GestaoLancamentoProps) {
  const [setor, setSetor] = useState<string>(setorInicial ?? '');
  const [busca, setBusca] = useState('');
  const [sel, setSel] = useState<{ opId: string; lotId: string } | null>(null);
  useEffect(() => {
    if (setorInicial) setSetor(setorInicial);
  }, [setorInicial]);

  const resumo = useMemo(() => resumoPorSetor(ops), [ops]);
  const presentes = useMemo(() => {
    const nomes = new Set(ops.flatMap((o) => o.stages.map((s) => canonicalStage(s.name))));
    const doResumo = new Set(resumo.map((r) => canonicalStage(r.setor)));
    return FLUXO_SETORES.filter((s) => nomes.has(canonicalStage(s)) || doResumo.has(canonicalStage(s)));
  }, [ops, resumo]);
  const porNumeracao = presentes.filter((s) => setorLancaPorNumeracao(s));
  const porTotal = presentes.filter((s) => !setorLancaPorNumeracao(s));

  const pendentes = useMemo(
    () => (setor ? filtrarPendentesBusca(taloesPendentesDoSetor(ops, setor), busca) : []),
    [ops, setor, busca],
  );
  const grupos = useMemo(() => {
    const map = new Map<string, typeof pendentes>();
    for (const item of pendentes) {
      const arr = map.get(item.op.order_id) ?? [];
      arr.push(item);
      map.set(item.op.order_id, arr);
    }
    return [...map.values()];
  }, [pendentes]);

  const selItem = sel
    ? pendentes.find((p) => p.op.order_id === sel.opId && p.talao.id === sel.lotId) ?? null
    : null;
  // Se o talão saiu da lista (zerou a falta), ainda mostramos o overlay com a OP completa.
  const selOp = selItem?.op ?? (sel ? ops.find((o) => o.order_id === sel.opId) ?? null : null);
  const selTalao = selItem?.talao ?? (selOp && sel ? selOp.lots.find((l) => l.id === sel.lotId) ?? null : null);

  const escolher = (nome: string) => {
    setSetor(nome);
    setSel(null);
    onSetor?.(nome);
    setTimeout(() => document.getElementById('pendentes-setor')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };

  return (
    <section aria-label="Lançar como operador" className="flex flex-col gap-3" data-gestao-lancamento="1">
      <div>
        <h2 className="text-lg font-semibold">Lançar como operador</h2>
        <p className="text-sm text-muted-foreground">
          Escolha o setor, veja os talões pendentes e lance no sistema. O que falta atualiza na hora.
          A parte física (imprimir, bipar o QR) fica em{' '}
          <Link to="/producao/taloes" className="underline">Talões</Link>.
        </p>
      </div>
      {aviso && <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-600">{aviso}</div>}

      <div className="rounded-lg border border-border bg-card p-3">
        <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Por numeração</h3>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          {porNumeracao.map((nome) => {
            const r = resumo.find((x) => canonicalStage(x.setor) === canonicalStage(nome));
            const on = canonicalStage(setor) === canonicalStage(nome);
            return (
              <button
                key={nome}
                type="button"
                aria-pressed={on}
                data-setor-lancar={nome}
                onClick={() => escolher(nome)}
                className={`min-h-16 rounded-md border p-2 text-left ${on ? 'border-primary bg-primary/5' : 'border-border bg-background'}`}
              >
                <div className="truncate text-[11px] font-semibold uppercase tracking-wide">{nome}</div>
                <div className="font-mono text-xl font-bold leading-tight">{r?.taloes ?? 0} <span className="text-xs font-normal text-muted-foreground">talões</span></div>
                {r && <div className="text-[11px] text-muted-foreground">{r.pares.toLocaleString('pt-BR')} p faltam</div>}
              </button>
            );
          })}
        </div>
        {porTotal.length > 0 && (
          <>
            <h3 className="mb-2 mt-3 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">A partir da Costura · só o total</h3>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
              {porTotal.map((nome) => {
                const r = resumo.find((x) => canonicalStage(x.setor) === canonicalStage(nome));
                const on = canonicalStage(setor) === canonicalStage(nome);
                return (
                  <button
                    key={nome}
                    type="button"
                    aria-pressed={on}
                    data-setor-lancar={nome}
                    onClick={() => escolher(nome)}
                    className={`min-h-16 rounded-md border p-2 text-left ${on ? 'border-primary bg-primary/5' : 'border-border bg-background'}`}
                  >
                    <div className="truncate text-[11px] font-semibold uppercase tracking-wide">{nome}</div>
                    <div className="font-mono text-xl font-bold leading-tight">{r?.taloes ?? 0} <span className="text-xs font-normal text-muted-foreground">talões</span></div>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>

      {!setor && (
        <div className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          Escolha um setor para ver os talões pendentes e lançar.
        </div>
      )}

      {setor && (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(420px,40%)]">
          <div id="pendentes-setor" className="flex scroll-mt-3 flex-col gap-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <SearchInput
                className="flex-1"
                inputClassName="h-12 text-base lg:h-10 lg:text-sm"
                value={busca}
                onChange={setBusca}
                placeholder="Buscar pedido, OP, ref, cor ou talão"
                aria-label="Buscar talões pendentes deste setor"
                hideHint
              />
              <div className="text-xs text-muted-foreground">
                {pendentes.length} talão(ões) em {setor}
              </div>
            </div>

            {pendentes.length === 0 && (
              <div className="rounded-md border border-border bg-card p-4 text-sm text-muted-foreground">
                {busca.trim()
                  ? `Nenhum talão pendente em ${setor} para “${busca.trim()}”.`
                  : `Nenhum talão pendente em ${setor} no momento.`}
              </div>
            )}

            {grupos.map((itens) => {
              const op = itens[0].op;
              return (
                <article key={op.order_id} className="rounded-lg border border-border bg-card p-3">
                  <DestaqueCodigos size="sm" items={itensDestaque(op)} />
                  <div className="mt-1 text-sm text-muted-foreground">
                    {op.client ? `${op.client} · ` : ''}{op.quantity} p
                  </div>
                  <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {itens.map(({ talao, falta }) => {
                      const ativo = sel?.lotId === talao.id;
                      return (
                        <div key={talao.id} className="flex items-stretch gap-1.5">
                          <button
                            type="button"
                            data-codigo={codigoTalao(op.op, talao.n)}
                            onClick={() => setSel({ opId: op.order_id, lotId: talao.id })}
                            className={`min-h-14 min-w-0 flex-1 rounded-md border px-2 py-1.5 text-left ${ativo ? 'border-primary ring-2 ring-primary/40' : 'border-border bg-background'}`}
                          >
                            <div className="inline-block rounded border-2 border-foreground bg-destructive px-1.5 py-0.5 font-mono text-sm font-extrabold leading-none text-destructive-foreground">
                              {codigoTalao(op.op, talao.n)}
                            </div>
                            <div className="text-[11px]">{setor} · falta {falta}/{talao.quantity}</div>
                          </button>
                          <Button
                            type="button"
                            className="h-auto min-h-14 px-3"
                            data-lancar-talao={codigoTalao(op.op, talao.n)}
                            onClick={() => setSel({ opId: op.order_id, lotId: talao.id })}
                          >
                            Lançar
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                </article>
              );
            })}
          </div>

          <div className={`${selOp && selTalao ? '' : 'hidden lg:block'}`}>
            <div className="lg:sticky lg:top-3">
              {selOp && selTalao ? (
                <LancamentoTalaoOverlay
                  op={selOp}
                  talao={selTalao}
                  stage={setor || selItem?.setor || ''}
                  travarSetor
                  busy={busy}
                  bloqueio={bloqueio}
                  onClose={() => setSel(null)}
                  onStageChange={() => { /* setor travado na Gestão */ }}
                  onLancar={(sizes) => onLancar(selOp, selTalao, setor || selItem?.setor || '', sizes)}
                />
              ) : (
                <div className="hidden rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground lg:block">
                  Toque em Lançar (ou no talão) para informar o que foi feito, número a número.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
