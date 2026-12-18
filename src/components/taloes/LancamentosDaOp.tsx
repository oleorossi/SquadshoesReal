import { useMemo, useState } from 'react';
import { ArrowCounterClockwise, PencilSimple } from '@phosphor-icons/react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { SearchInput } from '@/components/ui/search-input';
import {
  Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle,
} from '@/components/ui/drawer';
import {
  Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle,
} from '@/components/ui/sheet';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useMinWidth } from '@/hooks/useMinWidth';
import { matchesAllTerms } from '@/lib/search';
import {
  useCorrigirFichasSetor, useEstornarLancamentoSetores, useLancamentosDaOp,
  type LancamentoDaOp,
} from '@/hooks/useTaloes';
import { paresPorFicha } from '@/lib/gestaoLancamento';
import {
  MOTIVO_SETOR_ENGANO, dataHoraBrt, fichasLiquidasDoSetor, ordenarLancamentos, planejarEstornoSetores, podeEstornarLinha,
  previaCorrecaoFichas, rotuloOrigem, setoresDaMensagemCascata, type MovimentoSetor,
} from '@/lib/lancamentosHistorico';
import { codigoTalao, type TalaoOp } from '@/lib/taloes';

const curto = (s: string) => s.replace('Palmilha · ', '');

export interface LancamentosDaOpProps {
  op: TalaoOp | null;
  aberto: boolean;
  onFechar: () => void;
  /** Dono estorna qualquer lançamento. Encarregado, só o próprio nas últimas 24 horas. */
  admin?: boolean;
  userId?: string | null;
  /** Prévia ou teste: não chama o banco. */
  linhas?: LancamentoDaOp[] | null;
  bloqueio?: string | null;
  /** Prévia: o desfazer só muda a tela, não grava. */
  simular?: boolean;
}

function fichasDaLinha(pares: number, op: TalaoOp | null): number | null {
  if (!op) return null;
  const um = paresPorFicha(op);
  if (!um) return null;
  return Math.round(pares / um);
}

function paraPlano(linhas: LancamentoDaOp[], op: TalaoOp | null): MovimentoSetor[] {
  return linhas.map((l) => ({
    id: l.id,
    batch: l.batch_key,
    setor: l.stage,
    lotId: l.taloes?.[0]?.lot_id ?? l.id,
    pares: l.quantity,
    fichas: fichasDaLinha(l.quantity, op) ?? 0,
    reversed: l.reversed,
    soladoPendente: l.solado_pendente ?? 0,
    soladoBaixado: 0,
  }));
}

/** Lista dos lançamentos: do mais novo ao mais antigo, com estorno por setor. */
export function ListaLancamentosDaOp({
  op, linhas, bloqueio,   admin = false, userId = null, onMudou, simular = false,
}: {
  op: TalaoOp | null;
  linhas: LancamentoDaOp[];
  bloqueio?: string | null;
  admin?: boolean;
  userId?: string | null;
  onMudou?: () => void;
  simular?: boolean;
}) {
  const [busca, setBusca] = useState('');
  const [marcados, setMarcados] = useState<string[]>([]);
  const [motivo, setMotivo] = useState('');
  const [confirmar, setConfirmar] = useState(false);
  const [cascata, setCascata] = useState<string[] | null>(null);
  const [pedidoId, setPedidoId] = useState<string | null>(null);
  const [corrigir, setCorrigir] = useState<LancamentoDaOp | null>(null);
  const [simulados, setSimulados] = useState<Record<string, string>>({});
  const [fichasNovas, setFichasNovas] = useState('');
  const estornar = useEstornarLancamentoSetores();
  const corrigirMut = useCorrigirFichasSetor();

  const efetivas = useMemo(() => linhas.map((l) => (
    simulados[l.id] ? { ...l, reversed: true, reversed_by_name: 'Você (prévia)', reversed_at: simulados[l.id] } : l
  )), [linhas, simulados]);

  const visiveis = useMemo(() => {
    const ord = ordenarLancamentos(efetivas);
    if (!busca.trim()) return ord;
    return ord.filter((l) => matchesAllTerms(
      [l.stage, l.user_name, l.note, ...(l.taloes ?? []).map((t) => String(t.n))],
      busca,
    ));
  }, [efetivas, busca]);

  const selecionadas = efetivas.filter((l) => marcados.includes(l.id));
  const plano = planejarEstornoSetores(paraPlano(efetivas, op), marcados);
  const quem = { admin, userId };

  const toggle = (id: string) => setMarcados((xs) => (xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id]));

  const executar = async (comCascata: boolean) => {
    if (simular) {
      const agora = new Date().toISOString();
      setSimulados((m) => {
        const n = { ...m };
        for (const l of selecionadas) n[l.id] = agora;
        return n;
      });
      toast.success(`Desfeito na prévia: ${plano.pares.toLocaleString('pt-BR')} pares (nada gravado).`);
      setConfirmar(false);
      setMarcados([]);
      setMotivo('');
      return;
    }
    const id = pedidoId ?? crypto.randomUUID();
    setPedidoId(id);
    const porLote = new Map<string, string[]>();
    for (const l of selecionadas) {
      const arr = porLote.get(l.batch_key) ?? [];
      arr.push(l.stage);
      porLote.set(l.batch_key, arr);
    }
    try {
      for (const [batchKey, setores] of porLote) {
        await estornar.mutateAsync({
          batchKey, setores: [...new Set(setores)], motivo: motivo.trim(), cascata: comCascata, requestId: id,
        });
      }
      toast.success(`Desfeito: ${plano.pares.toLocaleString('pt-BR')} pares em ${plano.estornados.map(curto).join(', ')}.`);
      setConfirmar(false);
      setCascata(null);
      setMarcados([]);
      setMotivo('');
      setPedidoId(null);
      onMudou?.();
    } catch (e) {
      const msg = (e as Error).message;
      const seg = setoresDaMensagemCascata(msg);
      if (seg && !comCascata) {
        setCascata(seg);
        return;
      }
      toast.error(msg);
    }
  };

  const fichasSetor = corrigir && op
    ? fichasLiquidasDoSetor(efetivas, corrigir.stage, paresPorFicha(op))
    : 0;
  const previaFichas = corrigir
    ? previaCorrecaoFichas(fichasSetor, Number(fichasNovas), op ? paresPorFicha(op) : 0)
    : null;

  const salvarCorrecao = async () => {
    if (!corrigir || !op || !previaFichas || previaFichas.erro || cascata) return;
    const id = crypto.randomUUID();
    try {
      const r = await corrigirMut.mutateAsync({
        orderId: op.order_id, setor: corrigir.stage, fichas: previaFichas.depois, motivo: motivo.trim() || MOTIVO_SETOR_ENGANO,
        requestId: id,
      });
      toast.success(`Setor corrigido: ${r.antes ?? previaFichas.antes} → ${r.depois ?? previaFichas.depois} fichas.`);
      setCorrigir(null);
      setFichasNovas('');
      setCascata(null);
      onMudou?.();
    } catch (e) {
      const msg = (e as Error).message;
      const seg = setoresDaMensagemCascata(msg);
      if (seg) { setCascata(seg); return; }
      toast.error(msg);
    }
  };

  return (
    <div className="flex flex-col gap-3" data-lista-lancamentos-op="1">
      {bloqueio && (
        <div role="alert" className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-600">
          {bloqueio}. Não dá para desfazer nem corrigir.
        </div>
      )}
      <SearchInput
        value={busca}
        onChange={setBusca}
        placeholder="Buscar setor, talão ou quem lançou"
        aria-label="Buscar lançamento"
        hideHint
        inputClassName="h-11 md:h-11 lg:h-11"
      />
      {visiveis.length === 0 && (
        <div className="rounded-md border border-border bg-muted/30 p-4 text-sm text-muted-foreground">
          {busca.trim() ? `Nenhum lançamento para “${busca.trim()}”.` : 'Esta OP ainda não tem lançamento por talão.'}
        </div>
      )}
      <ul className="flex flex-col gap-2">
        {visiveis.map((l) => {
          const pode = !bloqueio && podeEstornarLinha(
            { user_id: l.user_id, created_at: l.created_at, reversed: l.reversed, quantity: l.quantity },
            quem,
          );
          const fichas = fichasDaLinha(l.quantity, op);
          const taloes = [...(l.taloes ?? [])]
            .sort((a, b) => (a.n ?? 9999) - (b.n ?? 9999))
            .map((t) => (op ? codigoTalao(op.op, t.n ?? 0) : `T${String(t.n ?? 0).padStart(2, '0')}`))
            .join(', ');
          return (
            <li
              key={l.id}
              data-lancamento-setor={l.stage}
              className={`rounded-lg border bg-card p-3 ${l.reversed ? 'border-border opacity-80' : 'border-border'}`}
            >
              <label className={`flex min-h-11 items-center gap-3 ${pode ? 'cursor-pointer' : 'cursor-default'} ${l.reversed ? 'line-through decoration-muted-foreground' : ''}`}>
                <Checkbox
                  checked={marcados.includes(l.id)}
                  disabled={!pode}
                  onCheckedChange={() => toggle(l.id)}
                  aria-label={`Desfazer ${curto(l.stage)}`}
                  className="h-11 w-11 shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-mono text-sm font-bold">{dataHoraBrt(l.created_at)}</span>
                    <span className="font-semibold">{l.user_name || 'Usuário removido'}</span>
                    <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-semibold">{rotuloOrigem(l.origin)}</span>
                  </div>
                  <div className="mt-0.5 text-base font-bold">{curto(l.stage)}</div>
                  <div className="text-sm text-muted-foreground">
                    {taloes || 'talão'} · {fichas != null ? `${fichas.toLocaleString('pt-BR')} fichas · ` : ''}
                    {l.quantity.toLocaleString('pt-BR')} pares
                  </div>
                </div>
              </label>
              {l.reversed && (
                <div className="mt-1 pl-9 text-sm font-semibold text-amber-600">
                  estornado por {l.reversed_by_name || 'alguém'} em {l.reversed_at ? dataHoraBrt(l.reversed_at) : '—'}
                </div>
              )}
              {pode && (
                <div className="mt-2 flex justify-end">
                  <Button type="button" variant="ghost" className="h-11" onClick={() => {
                    const total = op ? fichasLiquidasDoSetor(efetivas, l.stage, paresPorFicha(op)) : (fichas ?? 0);
                    setCorrigir(l);
                    setMotivo('');
                    setFichasNovas(String(total));
                    setCascata(null);
                  }}>
                    <PencilSimple className="mr-1 h-4 w-4" aria-hidden /> Corrigir para N fichas
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <div className="sticky bottom-0 border-t border-border bg-background pt-3">
        <Button type="button" className="h-11 w-full" disabled={!selecionadas.length || !!bloqueio || estornar.isPending} onClick={() => { setMotivo(''); setConfirmar(true); }}>
          <ArrowCounterClockwise className="mr-1 h-4 w-4" aria-hidden />
          Desfazer {selecionadas.length ? `(${selecionadas.length})` : ''}
        </Button>
      </div>

      <AlertDialog open={confirmar} onOpenChange={(o) => { if (!o) { setConfirmar(false); setCascata(null); } }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Desfazer estes setores?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground">
                <p>Volta: <b className="text-foreground">{plano.estornados.map(curto).join(', ') || '—'}</b>
                  {plano.fichas ? ` · ${plano.fichas.toLocaleString('pt-BR')} fichas` : ''} · {plano.pares.toLocaleString('pt-BR')} pares.
                </p>
                {plano.setorDoTalao && <p>Os talões voltam para <b className="text-foreground">{curto(plano.setorDoTalao)}</b>.</p>}
                {(plano.soladoPendenteCancelado > 0 || plano.soladoCreditado > 0) && (
                  <p>Solado: {plano.soladoPendenteCancelado > 0 ? `${plano.soladoPendenteCancelado.toLocaleString('pt-BR')} pares em fatia pendente são cancelados` : ''}
                    {plano.soladoCreditado > 0 ? ` e ${plano.soladoCreditado.toLocaleString('pt-BR')} pares voltam ao estoque` : ''}.</p>
                )}
                {cascata && (
                  <p className="rounded-md bg-amber-500/10 p-2 text-amber-600">
                    Estes setores seguintes já lançaram mais do que o saldo novo e também serão desfeitos: <b>{cascata.map(curto).join(', ')}</b>.
                  </p>
                )}
                <label className="block text-foreground">Motivo
                  <textarea
                    aria-label="Motivo do estorno"
                    className="mt-1 min-h-20 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    value={motivo}
                    onChange={(e) => setMotivo(e.target.value)}
                  />
                </label>
                <Button type="button" variant="outline" className="h-11" onClick={() => setMotivo(MOTIVO_SETOR_ENGANO)}>
                  setor marcado por engano
                </Button>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Voltar</AlertDialogCancel>
            <AlertDialogAction
              disabled={!motivo.trim() || estornar.isPending}
              onClick={(e) => { e.preventDefault(); void executar(!!cascata); }}
            >
              {cascata ? 'Desfazer estes setores também' : 'Desfazer'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!corrigir} onOpenChange={(o) => { if (!o) setCorrigir(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Corrigir {corrigir ? curto(corrigir.stage) : ''} para N fichas</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground">
                <p>O número é o total do setor nesta OP, somando todos os lançamentos. A diferença sai como estorno, com o seu nome. O estágio não é reescrito na mão.</p>
                {previaFichas && !previaFichas.erro && (
                  <p>Antes: <b className="text-foreground">{previaFichas.antes} fichas</b>. Depois: <b className="text-foreground">{previaFichas.depois} fichas</b>
                    {previaFichas.pares ? ` (−${previaFichas.pares.toLocaleString('pt-BR')} pares)` : ''}.</p>
                )}
                {previaFichas?.erro && <p className="text-amber-600">{previaFichas.erro}</p>}
                {cascata && corrigir && (
                  <p className="rounded-md bg-amber-500/10 p-2 text-amber-600">
                    Setores seguintes já lançaram mais do que o saldo novo: <b>{cascata.map(curto).join(', ')}</b>.
                    Desfaça esses setores primeiro. A correção não desfaz Montagem/Solagem sozinha.
                  </p>
                )}
                <label className="block text-foreground">Fichas
                  <input
                    aria-label="Fichas depois da correção"
                    inputMode="numeric"
                    className="mt-1 h-11 w-full rounded-md border border-input bg-background px-3 font-mono text-lg"
                    value={fichasNovas}
                    onChange={(e) => setFichasNovas(e.target.value.replace(/\D/g, ''))}
                  />
                </label>
                <label className="block text-foreground">Motivo
                  <textarea
                    aria-label="Motivo da correção"
                    className="mt-1 min-h-16 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    value={motivo}
                    onChange={(e) => setMotivo(e.target.value)}
                  />
                </label>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Voltar</AlertDialogCancel>
            <AlertDialogAction
              disabled={!motivo.trim() || !!previaFichas?.erro || !!cascata || corrigirMut.isPending}
              onClick={(e) => { e.preventDefault(); void salvarCorrecao(); }}
            >
              Corrigir
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/**
 * Histórico / Corrigir de uma OP.
 * iPhone: folha de baixo. iPad: painel lateral. Desktop: painel à direita.
 */
export function LancamentosDaOp({ op, aberto, onFechar, admin, userId, linhas, bloqueio, simular }: LancamentosDaOpProps) {
  const ipadOuMais = useMinWidth(768);
  const desktop = useMinWidth(1024);
  const remoto = useLancamentosDaOp(op?.order_id ?? null, aberto && linhas == null);
  const rows = linhas ?? remoto.data?.rows ?? [];
  const trava = bloqueio ?? remoto.data?.bloqueio ?? null;
  const titulo = op ? `${op.op.replace(/^OP-\d{4}-/, '')} · ${op.ref ?? ''} ${op.color ?? ''}`.trim() : 'Lançamentos';

  const corpo = (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
      {remoto.isLoading && linhas == null && <div className="text-sm text-muted-foreground">Carregando lançamentos…</div>}
      {remoto.error && <div role="alert" className="rounded-md bg-red-500/10 p-3 text-sm text-red-600">{(remoto.error as Error).message}</div>}
      <ListaLancamentosDaOp op={op} linhas={rows} bloqueio={trava} admin={admin} userId={userId} simular={simular} />
    </div>
  );

  if (!ipadOuMais) {
    return (
      <Drawer open={aberto} onOpenChange={(o) => { if (!o) onFechar(); }}>
        <DrawerContent className="max-h-[92dvh] px-4 pb-4" data-painel-lancamentos="folha">
          <DrawerHeader className="px-0 text-left">
            <DrawerTitle>Histórico / Corrigir</DrawerTitle>
            <DrawerDescription>{titulo}</DrawerDescription>
          </DrawerHeader>
          {corpo}
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Sheet open={aberto} onOpenChange={(o) => { if (!o) onFechar(); }}>
      <SheetContent
        side="right"
        className={desktop ? 'w-full sm:max-w-xl' : 'w-full sm:max-w-md'}
        data-painel-lancamentos={desktop ? 'direita' : 'lateral'}
      >
        <SheetHeader>
          <SheetTitle>Histórico / Corrigir</SheetTitle>
          <SheetDescription>{titulo}</SheetDescription>
        </SheetHeader>
        {corpo}
      </SheetContent>
    </Sheet>
  );
}
