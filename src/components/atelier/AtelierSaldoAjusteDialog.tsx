/**
 * Ajustar o saldo de um envio: 4 ações com motivo obrigatório, quantidade por
 * tamanho (P/M/G da ficha) e o que cada uma mexe antes de confirmar.
 */
import { useEffect, useMemo, useState } from 'react';
import { ArrowsLeftRight, ArrowUUpLeft, ArrowBendUpLeft, CircleNotch as Loader2, LockSimple, Prohibit, PencilSimpleLine } from '@phosphor-icons/react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { NumberInput } from '@/components/ui/number-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useAjustarSaldoPrestador, useAjustePrevia } from '@/hooks/useAtelierSaldoPrestador';
import { type AtelierTamanhoRanges, bucketsFor } from '@/hooks/useAtelierTamanho';
import {
  AJUSTES,
  AJUSTE_ORDEM,
  efeitosDoAjuste,
  montarAjusteRpc,
  osEncerrada,
  osTravadaMensagem,
  paresEmAberto,
  resumoDaPrevia,
  saldoPorNumeracao,
  SERVICO_LABEL,
  servicoDoSetor,
  validarAjuste,
  type AjusteKind,
  type SaldoParte,
} from '@/lib/atelierSaldoPrestador';
import {
  gradeToTamanho,
  tamanhoFaixa,
  tamanhoToGrade,
  tamanhoTotal,
  TAMANHO_TOTAL,
  type TamanhoGrade,
} from '@/lib/atelierTamanho';
import { printAtelierShipment } from '@/lib/printAtelierShipment';
import { cn } from '@/lib/utils';

const ICONES: Record<AjusteKind, typeof Prohibit> = {
  receber_parcial: ArrowUUpLeft,
  transferir: ArrowsLeftRight,
  reduzir_envio: PencilSimpleLine,
  cancelar_saldo: Prohibit,
  estornar_devolucao: ArrowBendUpLeft,
};

const MOTIVOS: Record<AjusteKind, string[]> = {
  receber_parcial: ['Prestador devolveu parte', 'Conferido na bancada'],
  transferir: ['Prestador sem capacidade', 'Atraso do prestador', 'Prazo do pedido'],
  reduzir_envio: ['Erro de lançamento', 'Digitei pares a mais', 'Envio feito na cor errada'],
  cancelar_saldo: ['Perda no corte', 'Refugo do prestador', 'Pares não existem mais'],
  estornar_devolucao: ['Lancei a quantidade errada', 'Devolução lançada no prestador errado'],
};

export interface DestinoOpcao {
  id: string;
  name: string;
}

type DialogProps = {
  parte: SaldoParte | null;
  ranges: AtelierTamanhoRanges | undefined;
  destinos: DestinoOpcao[];
  /** admin ou gerência. */
  podeRestrito: boolean;
  inicial?: AjusteKind;
  onClose: () => void;
};

export function AtelierSaldoAjusteDialog(props: DialogProps) {
  if (!props.parte) return null;
  return <AjusteCorpo {...props} parte={props.parte} />;
}

function AjusteCorpo({
  parte,
  ranges,
  destinos,
  podeRestrito,
  inicial,
  onClose,
}: DialogProps & { parte: SaldoParte }) {
  const ajustar = useAjustarSaldoPrestador();
  const [kind, setKind] = useState<AjusteKind>('receber_parcial');
  const [typed, setTyped] = useState<TamanhoGrade>({});
  const [defect, setDefect] = useState(0);
  const [reason, setReason] = useState('');
  const [target, setTarget] = useState('');
  const [receiptId, setReceiptId] = useState('');
  const [targetPrice, setTargetPrice] = useState(0);
  const [debitPerPair, setDebitPerPair] = useState(0);
  const [tentou, setTentou] = useState(false);

  useEffect(() => {
    setKind(inicial ?? 'receber_parcial');
    setTyped({});
    setDefect(0);
    setReason('');
    setTarget('');
    setReceiptId('');
    setTargetPrice(0);
    setDebitPerPair(0);
    setTentou(false);
  }, [parte?.partId, inicial]);

  const view = useMemo(() => {
    const saldo = saldoPorNumeracao(parte);
    const buckets = bucketsFor(ranges, parte.sheetId, Object.keys(parte.grade));
    return { saldo, buckets, porTamanho: gradeToTamanho(saldo.grade, buckets) };
  }, [parte, ranges]);

  const info = AJUSTES[kind];
  const bloqueado = info.restrito && !podeRestrito;
  const pairs = tamanhoTotal(typed);
  const estorno = kind === 'estornar_devolucao';
  const recibo = parte.recibos.find((r) => r.id === receiptId);
  const entrada = { kind, pairs: estorno && recibo ? recibo.pairs + recibo.defect + recibo.loss : pairs, defect, reason, targetContractorId: target || null, receiptId: receiptId || null, targetPrice: targetPrice || null, debitPerPair: debitPerPair || null };
  const erro = validarAjuste(parte, entrada);
  const destinoNome = destinos.find((d) => d.id === target)?.name ?? null;
  const efeitos = efeitosDoAjuste(parte, entrada, destinoNome);
  const grade = tamanhoToGrade(typed, view.saldo.grade, view.buckets);
  const previaPronta = estorno ? !!recibo : pairs > 0 && (!info.pedeDestino || !!target);
  const previa = useAjustePrevia(previaPronta ? montarAjusteRpc(parte, { ...entrada, reason: 'prévia' }, estorno ? {} : grade) : null);
  const resumo = previa.data ? resumoDaPrevia(previa.data, parte.contractorName) : [];
  const travada = osEncerrada(parte.osStatus) || previa.data?.travada === true;
  const destPrev = previa.data?.destino ?? null;
  const pedePreco = kind === 'transferir' && !!destPrev && (destPrev.precisaPreco || destPrev.priceSource === 'manual');
  const faltaPreco = kind === 'transferir' && !!destPrev?.precisaPreco;
  const perdaPrev = previa.data?.perda ?? null;
  const pedeDebito = kind === 'cancelar_saldo' && !!perdaPrev && (perdaPrev.precisaValor || perdaPrev.source === 'manual');
  const faltaDebito = kind === 'cancelar_saldo' && !!perdaPrev?.precisaValor;
  const aberto = paresEmAberto(parte);

  const confirmar = async () => {
    setTentou(true);
    if (erro || bloqueado) return;
    if (previa.data && !previa.data.ok) return;
    if (faltaPreco || faltaDebito) return;
    try {
      const res = await ajustar.mutateAsync(montarAjusteRpc(parte, entrada, estorno ? {} : grade));
      const reimprimir = (kind === 'reduzir_envio' || kind === 'transferir') && parte.serviceOrderId;
      const rev = res?.os_revision ?? (parte.osRevision + 1);
      toast.success(`${info.curto}: ${entrada.pairs} pares na ${parte.orderNumber ?? 'OS'}.`, reimprimir ? {
        description: `A OS foi revisada (Rev. ${rev}). Reimprima para o prestador.`,
        duration: 15_000,
        action: {
          label: 'Reimprimir OS',
          onClick: () => {
            void printAtelierShipment(parte.serviceOrderId as string, {
              partId: kind === 'reduzir_envio' ? parte.partId : undefined,
              revision: { number: rev, text: `quantidade ajustada: ${info.curto.toLowerCase()} (${entrada.pairs} pares)` },
            }).catch(() => toast.error('Não foi possível abrir a impressão da OS'));
          },
        },
      } : undefined);
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível ajustar.');
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !ajustar.isPending) onClose(); }}>
      <DialogContent className="flex max-h-[calc(100dvh-1.5rem)] w-[calc(100vw-1.5rem)] max-w-lg flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="space-y-1 border-b border-border px-4 py-3 pr-12 text-left">
          <DialogTitle className="text-base leading-tight">
            Ajustar saldo · {parte.orderNumber ?? 'OS'}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {parte.contractorName} · {SERVICO_LABEL[servicoDoSetor(parte.sector)]} · {parte.referenceCode ?? 'sem ref.'}
            {parte.color ? ` · ${parte.color}` : ''} · {aberto} pares em aberto
          </DialogDescription>
        </DialogHeader>
        {travada && (
          <p role="alert" className="mx-4 flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">
            <LockSimple className="mt-0.5 h-4 w-4 shrink-0" />
            {osTravadaMensagem(parte)}
          </p>
        )}

        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-3">
          <div role="radiogroup" aria-label="Tipo de ajuste" className="grid grid-cols-2 gap-2">
            {AJUSTE_ORDEM.map((k) => {
              const Icon = ICONES[k];
              const selected = k === kind;
              const travado = AJUSTES[k].restrito && !podeRestrito;
              return (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => { setKind(k); setTentou(false); }}
                  className={cn(
                    'flex min-h-[3.25rem] items-center gap-2 rounded-md border px-3 py-2 text-left text-sm font-medium transition-colors',
                    k === 'estornar_devolucao' && 'col-span-2',
                    selected ? 'border-primary bg-primary/10 text-foreground' : 'border-border bg-card text-muted-foreground',
                    travado && 'opacity-60',
                  )}
                >
                  <Icon className="h-5 w-5 shrink-0" weight={selected ? 'fill' : 'regular'} />
                  <span className="leading-tight">
                    {AJUSTES[k].curto}
                    {AJUSTES[k].restrito && <span className="block text-[10px] font-normal text-muted-foreground">admin / gerência</span>}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="space-y-1">
            <p className="text-sm font-semibold text-foreground">{info.titulo}</p>
            <p className="text-xs text-muted-foreground">{info.descricao}</p>
            {bloqueado && (
              <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                Só admin ou gerência faz este ajuste.
              </p>
            )}
          </div>

          {estorno && (
            <fieldset className="space-y-2" disabled={bloqueado}>
              <legend className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Qual devolução</legend>
              {parte.recibos.length === 0 && <p className="text-xs text-muted-foreground">Este envio ainda não tem devolução lançada.</p>}
              <div role="radiogroup" aria-label="Devolução a desfazer" className="space-y-2">
                {parte.recibos.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    role="radio"
                    aria-checked={receiptId === r.id}
                    onClick={() => setReceiptId(r.id)}
                    className={cn(
                      'flex min-h-[3.25rem] w-full items-center justify-between gap-3 rounded-md border px-3 py-2 text-left text-sm',
                      receiptId === r.id ? 'border-primary bg-primary/10' : 'border-border bg-card',
                    )}
                  >
                    <span>
                      <span className="block font-medium text-foreground">
                        {new Date(r.createdAt).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} · {r.pairs} pares bons
                        {r.defect ? ` · ${r.defect} defeito` : ''}{r.loss ? ` · ${r.loss} perda` : ''}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {r.finMode === 'cancela_titulo' ? `Título em aberto de R$ ${r.finAmount.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
                          : r.finMode === 'debito_proximo_fechamento' ? `Título já pago ou fechado${r.finSettlement ? ` (${r.finSettlement})` : ''}`
                            : r.finMode === 'bloqueia_fechamento' ? `No fechamento ${r.finSettlement ?? ''} ainda não pago`
                              : 'Sem título'}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </fieldset>
          )}
          <fieldset className={cn('space-y-2', estorno && 'hidden')} disabled={bloqueado}>
            <legend className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Quantos pares{view.saldo.estimado ? ' (saldo por tamanho estimado)' : ''}
            </legend>
            <div className="grid grid-cols-3 gap-2">
              {view.buckets.map((bucket) => {
                const cap = view.porTamanho[bucket.label] || 0;
                if (cap <= 0) return null;
                return (
                  <label key={bucket.label} className="space-y-1 text-center">
                    <span className="block font-mono text-sm font-semibold text-foreground">{bucket.label}</span>
                    {bucket.label !== TAMANHO_TOTAL && (
                      <span className="block text-[10px] text-muted-foreground">{tamanhoFaixa(bucket)}</span>
                    )}
                    <NumberInput
                      value={typed[bucket.label] ?? ''}
                      onChange={(v) => setTyped((cur) => ({ ...cur, [bucket.label]: Math.max(0, Math.trunc(v) || 0) }))}
                      min={0}
                      max={cap}
                      decimals={0}
                      inputMode="numeric"
                      aria-label={`Pares ${bucket.label}`}
                      className="h-11 text-center font-mono text-base"
                    />
                    <span className="block text-[10px] text-muted-foreground">em aberto {cap}</span>
                  </label>
                );
              })}
            </div>
            {kind === 'receber_parcial' && (
              <label className="flex items-center justify-between gap-3 pt-1 text-sm">
                <span className="text-foreground">Vieram com defeito (além dos bons)</span>
                <NumberInput
                  value={defect || ''}
                  onChange={(v) => setDefect(Math.max(0, Math.trunc(v) || 0))}
                  min={0}
                  decimals={0}
                  inputMode="numeric"
                  aria-label="Pares com defeito"
                  className="h-11 w-24 text-center font-mono"
                />
              </label>
            )}
            {info.pedeDestino && (
              <div className="space-y-1 pt-1 text-sm">
                <span className="text-foreground">Passar para</span>
                <Select value={target} onValueChange={setTarget}>
                  <SelectTrigger aria-label="Prestador de destino" className="h-11 w-full text-base">
                    <SelectValue placeholder="Escolha o prestador…" />
                  </SelectTrigger>
                  <SelectContent>
                    {destinos.filter((d) => d.id !== parte.contractorId).map((d) => (
                      <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {pedePreco && (
                  <label className="mt-2 block space-y-1 rounded-md border border-amber-500/40 bg-amber-500/10 p-2">
                    <span className="block text-sm font-medium text-foreground">
                      R$/par para {destPrev?.contractorName ?? 'o destino'} (sem tarifa cadastrada)
                    </span>
                    <NumberInput
                      value={targetPrice || ''}
                      onChange={(v) => setTargetPrice(Math.max(0, Number(v) || 0))}
                      min={0}
                      decimals={2}
                      inputMode="decimal"
                      aria-label="R$ por par do destino"
                      className="h-11 font-mono text-base"
                    />
                    <span className="block text-[11px] text-muted-foreground">Grava na OS de destino com origem manual. Não usa o R$/par da origem.</span>
                  </label>
                )}
              </div>
            )}
            {pedeDebito && (
              <label className="block space-y-1 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-sm">
                <span className="block font-medium text-foreground">Débito por par perdido (custo do kit)</span>
                <NumberInput
                  value={debitPerPair || ''}
                  onChange={(v) => setDebitPerPair(Math.max(0, Number(v) || 0))}
                  min={0}
                  decimals={2}
                  inputMode="decimal"
                  aria-label="Débito por par perdido"
                  className="h-11 font-mono text-base"
                />
                <span className="block text-[11px] text-muted-foreground">Sem custo do kit cadastrado nas regras do Fechamento deste prestador. O valor digitado fica gravado no ajuste (origem manual).</span>
              </label>
            )}
          </fieldset>

          <div className="space-y-2">
            <label htmlFor="saldo-motivo" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Motivo (obrigatório)
            </label>
            <div className="flex flex-wrap gap-1.5">
              {MOTIVOS[kind].map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setReason(m)}
                  className={cn(
                    'min-h-9 rounded-full border px-3 text-xs',
                    reason === m ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground',
                  )}
                >
                  {m}
                </button>
              ))}
            </div>
            <Textarea
              id="saldo-motivo"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={2}
              placeholder="Conte o que aconteceu"
              className="text-base"
            />
          </div>

          <section aria-label="Resumo antes e depois" className="space-y-3 rounded-md border border-primary/30 bg-primary/5 p-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">O que vai mudar · antes → depois</p>
            {!previaPronta ? (
              <p className="text-xs text-muted-foreground">Informe a quantidade para ver o antes e o depois da OS, do financeiro e do saldo.</p>
            ) : previa.isLoading && !previa.data ? (
              <p className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Calculando…</p>
            ) : previa.error ? (
              <p role="alert" className="text-xs text-destructive">Não foi possível calcular a prévia.</p>
            ) : previa.data && !previa.data.ok ? (
              <p role="alert" className="text-xs font-medium text-destructive">{previa.data.erro}</p>
            ) : (
              resumo.map((g) => (
                <div key={g.titulo} className="space-y-1">
                  <p className="text-xs font-semibold text-foreground">{g.titulo}</p>
                  <dl className="divide-y divide-border/50 rounded border border-border/60 bg-background">
                    {g.linhas.map((l) => (
                      <div key={l.label} className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1 px-2 py-1.5 text-xs">
                        <dt className="text-muted-foreground">{l.label}</dt>
                        <dd className="text-right font-mono text-muted-foreground">{l.antes}</dd>
                        <dd className="text-muted-foreground" aria-hidden>→</dd>
                        <dd className={cn('text-right font-mono font-semibold', l.alerta ? 'text-amber-700 dark:text-amber-400' : l.mudou ? 'text-foreground' : 'text-muted-foreground')}>{l.depois}</dd>
                      </div>
                    ))}
                  </dl>
                  {g.nota && <p className="text-[11px] leading-snug text-muted-foreground">{g.nota}</p>}
                </div>
              ))
            )}
            <p className="text-[11px] text-muted-foreground">Tudo é gravado de uma vez: OS, financeiro, saldo e histórico. Se algo falhar, nada muda.</p>
          </section>

          <section aria-label="O que muda" className="space-y-2 rounded-md border border-border bg-muted/30 p-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Em palavras</p>
            <ul className="space-y-2">
              {efeitos.map((linha) => (
                <li key={linha.area} className="text-xs leading-snug">
                  <span className={cn('font-semibold', linha.alerta ? 'text-amber-700 dark:text-amber-400' : 'text-foreground')}>
                    {linha.area}:
                  </span>{' '}
                  <span className="text-muted-foreground">{linha.texto}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <div className="border-t border-border bg-background px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
          {tentou && erro && <p role="alert" className="mb-2 text-xs font-medium text-destructive">{erro.mensagem}</p>}
          <div className="flex gap-2">
            <Button type="button" variant="outline" className="h-11 flex-1" disabled={ajustar.isPending} onClick={onClose}>
              Voltar
            </Button>
            <Button
              type="button"
              className="h-11 flex-[2] gap-2"
              variant={kind === 'cancelar_saldo' ? 'destructive' : 'default'}
              disabled={ajustar.isPending || bloqueado || travada || faltaPreco || faltaDebito || (previa.data?.ok === false)}
              onClick={() => void confirmar()}
            >
              {ajustar.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              {entrada.pairs > 0 ? `${info.botao} · ${entrada.pairs} pares` : info.botao}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
