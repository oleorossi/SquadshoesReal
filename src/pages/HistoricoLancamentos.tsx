import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowCounterClockwise, CaretDown, CaretRight } from '@phosphor-icons/react';
import { EditorialPageHeader } from '@/components/layout/EditorialPageHeader';
import { Button } from '@/components/ui/button';
import { SearchInput } from '@/components/ui/search-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { supabase } from '@/integrations/supabase/client';
import { useAccessControl } from '@/hooks/useAccessControl';
import { SETORES_CORTE } from '@/lib/modoCorte';
import { canonicalStage } from '@/lib/taloes';
import {
  agruparLancamentos, codigoOpTalao, dataHoraBrt, hojeBrt, inicioDiaBrtIso, MOTIVO_SETOR_ENGANO, papelDoUsuario, rotuloOrigem, setoresDaMensagemCascata, somarDiasIso,
  type HistoricoResposta, type LancamentoAgrupado, type UsuarioOperador,
} from '@/lib/lancamentosHistorico';
import { Checkbox } from '@/components/ui/checkbox';
import { historicoPrevia, operadoresPrevia } from '@/lib/lancamentosHistoricoPrevia';

type Rpc = (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
const rpc = supabase.rpc as unknown as Rpc;

const curto = (s: string) => s.replace('Palmilha · ', '');
const SETORES_FILTRO = [...SETORES_CORTE, 'Costura Cabedal', 'Aviamento', 'Montagem', 'Colagem', 'Silk', 'Acabamento', 'Solagem', 'Expedição'];
const TODOS = '__todos__';
const campo = 'h-11 w-full rounded-md border border-input bg-background px-3 text-base lg:h-10 lg:text-sm';

/**
 * Histórico de lançamentos (quem lançou, quando, como) + Operadores de corte.
 * Só administrador — o banco também recusa (get_historico_lancamentos / estornar_lancamento_admin).
 */
export default function HistoricoLancamentos() {
  const [params, setParams] = useSearchParams();
  const previa = params.get('previa') === '1';
  const { isAdmin, loading } = useAccessControl();
  const aba = params.get('aba') === 'operadores' ? 'operadores' : 'historico';
  const setAba = (a: string) => {
    const n = new URLSearchParams(params);
    if (a === 'historico') n.delete('aba'); else n.set('aba', a);
    setParams(n, { replace: true });
  };

  const podeVer = isAdmin || previa;

  return (
    <div className="mx-auto max-w-[1400px] p-3 lg:p-5">
      <EditorialPageHeader
        sectionLabel="Produção · Gestão · Administrador"
        title="Histórico de lançamentos"
        description="Quem lançou, quando e como. Só o administrador vê esta tela."
      />
      <div className="mb-3">
        <Link to={previa ? '/producao/gestao?previa=1' : '/producao/gestao'} className="text-sm font-medium underline">◂ Voltar à Gestão</Link>
      </div>
      {previa && (
        <div className="mb-3 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-sm text-amber-600">
          Prévia com dados de exemplo — nada é gravado.
        </div>
      )}
      {!podeVer && !loading ? (
        <div role="alert" className="rounded-md border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-600">
          Só o administrador vê o histórico de lançamentos e os operadores de corte.
        </div>
      ) : (
        <>
          <div className="mb-3 grid grid-cols-2 gap-1 rounded-lg bg-muted p-1 sm:max-w-md" role="tablist" aria-label="Seções">
            {([['historico', 'Histórico'], ['operadores', 'Operadores de corte']] as const).map(([id, rot]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={aba === id}
                onClick={() => setAba(id)}
                className={`h-11 rounded-md text-sm font-semibold ${aba === id ? 'bg-primary text-primary-foreground shadow' : 'text-foreground'}`}
              >
                {rot}
              </button>
            ))}
          </div>
          {aba === 'historico' ? <AbaHistorico previa={previa} /> : <AbaOperadores previa={previa} />}
        </>
      )}
    </div>
  );
}

// ── Histórico ──────────────────────────────────────────────────────────────

function AbaHistorico({ previa }: { previa: boolean }) {
  const qc = useQueryClient();
  const hoje = hojeBrt();
  const [de, setDe] = useState(() => somarDiasIso(hoje, -6));
  const [ate, setAte] = useState(hoje);
  const [usuario, setUsuario] = useState('');
  const [setor, setSetor] = useState('');
  const [busca, setBusca] = useState('');
  const [buscaAplicada, setBuscaAplicada] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setBuscaAplicada(busca.trim()), 400);
    return () => clearTimeout(t);
  }, [busca]);
  const [abertos, setAbertos] = useState<string[]>([]);
  const [estornar, setEstornar] = useState<LancamentoAgrupado | null>(null);
  const [escolha, setEscolha] = useState<Record<string, string[]>>({});
  const [motivo, setMotivo] = useState('');
  const [cascata, setCascata] = useState<string[] | null>(null);
  const [pedidoId, setPedidoId] = useState<string | null>(null);
  const [estornadosPrevia, setEstornadosPrevia] = useState<string[]>([]);

  const q = useQuery({
    queryKey: ['historico-lancamentos', de, ate, usuario, setor, buscaAplicada, previa],
    staleTime: 15_000,
    queryFn: async (): Promise<HistoricoResposta> => {
      if (previa) return historicoPrevia();
      const { data, error } = await rpc('get_historico_lancamentos', {
        p_desde: inicioDiaBrtIso(de),
        p_ate: inicioDiaBrtIso(somarDiasIso(ate, 1)),
        p_user_id: usuario || null,
        p_setor: setor || null,
        p_busca: buscaAplicada || null,
        p_limite: 1000,
      });
      if (error) throw new Error(error.message);
      return data as HistoricoResposta;
    },
  });

  const grupos = useMemo(() => {
    let rows = q.data?.rows ?? [];
    if (previa) {
      // Na prévia os filtros rodam aqui (no banco eles vão no RPC).
      const ini = inicioDiaBrtIso(de); const fim = inicioDiaBrtIso(somarDiasIso(ate, 1));
      const b = buscaAplicada.toLowerCase();
      rows = rows.filter((r) => r.created_at >= ini && r.created_at < fim
        && (!usuario || r.user_id === usuario)
        && (!setor || canonicalStage(r.stage) === canonicalStage(setor))
        && (!b || [r.op, r.pv, r.ref, r.color, r.note].join(' ').toLowerCase().includes(b)));
      rows = rows.map((r) => (estornadosPrevia.includes(`${r.batch_key}|${canonicalStage(r.stage)}`)
        ? { ...r, reversed: true, reversed_by_name: 'Você (prévia)', reversed_at: new Date().toISOString() }
        : r));
    }
    return agruparLancamentos(rows);
  }, [q.data, previa, de, ate, usuario, setor, buscaAplicada, estornadosPrevia]);

  const estorno = useMutation({
    mutationFn: async (p: { g: LancamentoAgrupado; setores: string[]; motivo: string; cascata: boolean; requestId: string }) => {
      const pares = p.g.linhas
        .filter((l) => l.quantity > 0 && p.setores.some((s) => canonicalStage(s) === canonicalStage(l.stage)) && !l.reversed)
        .reduce((s, l) => s + l.quantity, 0);
      if (previa) {
        setEstornadosPrevia((x) => [...x, ...p.setores.map((s) => `${p.g.key}|${canonicalStage(s)}`)]);
        return { pares };
      }
      const { data, error } = await rpc('estornar_lancamento_setores', {
        p_batch_key: p.g.key,
        p_setores: p.setores,
        p_client_request_id: p.requestId,
        p_motivo: p.motivo,
        p_confirmar_cascata: p.cascata,
      });
      if (error) throw new Error(error.message);
      return data as { pares: number };
    },
    onSuccess: (r) => {
      toast.success(previa ? `Desfeito na prévia: ${r.pares} pares (nada gravado)` : `Desfeito: ${r.pares ?? 0} pares. O que falta voltou para a Gestão.`);
      qc.invalidateQueries({ queryKey: ['historico-lancamentos'] });
      qc.invalidateQueries({ queryKey: ['taloes-painel'] });
      setEstornar(null);
      setCascata(null);
      setMotivo('');
      setPedidoId(null);
    },
    onError: (e: Error) => {
      const seg = setoresDaMensagemCascata(e.message);
      if (seg) { setCascata(seg); return; }
      toast.error(e.message);
    },
  });

  const totPos = grupos.filter((g) => !g.estorno).reduce((s, g) => s + g.pares, 0);
  const totNeg = grupos.filter((g) => g.estorno).reduce((s, g) => s + g.pares, 0);

  return (
    <section aria-label="Histórico" className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-2 rounded-lg border border-border bg-card p-3 lg:grid-cols-6" data-filtros-historico>
        <label className="text-xs font-semibold text-muted-foreground">De
          <input type="date" aria-label="De" className={campo} value={de} max={ate} onChange={(e) => setDe(e.target.value || de)} />
        </label>
        <label className="text-xs font-semibold text-muted-foreground">Até
          <input type="date" aria-label="Até" className={campo} value={ate} min={de} onChange={(e) => setAte(e.target.value || ate)} />
        </label>
        <div className="text-xs font-semibold text-muted-foreground">Usuário
          <Select value={usuario || TODOS} onValueChange={(v) => setUsuario(v === TODOS ? '' : v)}>
            <SelectTrigger aria-label="Usuário" className="h-11 text-base lg:h-10 lg:text-sm"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={TODOS}>Todos</SelectItem>
              {(q.data?.users ?? []).map((u) => <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="text-xs font-semibold text-muted-foreground">Setor
          <Select value={setor || TODOS} onValueChange={(v) => setSetor(v === TODOS ? '' : v)}>
            <SelectTrigger aria-label="Setor" className="h-11 text-base lg:h-10 lg:text-sm"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={TODOS}>Todos</SelectItem>
              {SETORES_FILTRO.map((s) => <SelectItem key={s} value={s}>{curto(s)}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="col-span-2 text-xs font-semibold text-muted-foreground">Pedido (OP, PV, ref, cor ou cliente)
          <SearchInput
            aria-label="Pedido"
            inputClassName="h-11 text-base lg:h-10 lg:text-sm"
            value={busca}
            onChange={setBusca}
            placeholder="Ex.: PV-00250, 06226, I701"
            hideHint
          />
        </div>
      </div>

      <div className="text-sm text-muted-foreground" data-resumo-historico>
        {q.isLoading ? 'Carregando…' : `${grupos.length} lançamentos · ${totPos.toLocaleString('pt-BR')} pares lançados${totNeg ? ` · ${Math.abs(totNeg).toLocaleString('pt-BR')} estornados` : ''}`}
        {q.data && q.data.rows.length >= q.data.limit ? ` · mostrando os ${q.data.limit} mais recentes, aperte os filtros` : ''}
      </div>
      {q.error && <div role="alert" className="rounded-md bg-red-500/10 p-3 text-sm text-red-600">{(q.error as Error).message}</div>}

      <ul className="flex flex-col gap-2">
        {grupos.map((g) => {
          const aberto = abertos.includes(g.key);
          return (
            <li key={g.key} className={`rounded-lg border bg-card ${g.estorno ? 'border-red-500/40' : 'border-border'}`} data-lancamento={g.key}>
              <button
                type="button"
                className="flex w-full items-start gap-2 p-3 text-left"
                aria-expanded={aberto}
                onClick={() => setAbertos((a) => (aberto ? a.filter((x) => x !== g.key) : [...a, g.key]))}
              >
                {aberto ? <CaretDown className="mt-1 h-4 w-4 shrink-0" aria-hidden /> : <CaretRight className="mt-1 h-4 w-4 shrink-0" aria-hidden />}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-mono text-sm font-bold">{dataHoraBrt(g.created_at)}</span>
                    <span className="font-semibold">{g.user_name}</span>
                    <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-semibold">{g.papel}</span>
                    <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${g.estorno ? 'bg-red-500/10 text-red-600' : 'bg-primary/10 text-primary'}`}>{rotuloOrigem(g.origin)}</span>
                    {g.reversed && <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-semibold text-amber-600">Estornado</span>}
                    {!g.reversed && g.setoresEstornados.length > 0 && <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-semibold text-amber-600">Estorno parcial</span>}
                  </div>
                  <div className="mt-0.5 text-sm">{g.refs.join(' + ') || '—'} · {g.setores.map(curto).join(' + ')}</div>
                  <div className="truncate text-xs text-muted-foreground">{g.ops.map((o) => codigoOpTalao(o, null)).join(', ')} · {g.pvs.join(', ')}</div>
                </div>
                <div className={`shrink-0 text-right font-mono text-lg font-bold ${g.estorno ? 'text-red-600' : ''}`}>
                  {g.pares === 0 && g.fechados > 0
                    ? <span className="text-sm font-semibold text-muted-foreground" title="Talão fechado: os pares já estavam no setor, nada somou">fechou {g.fechados.toLocaleString('pt-BR')} p</span>
                    : <>{g.pares > 0 ? '+' : ''}{g.pares.toLocaleString('pt-BR')} p</>}
                </div>
              </button>
              {aberto && (
                <div className="border-t border-border p-3 pt-2">
                  <div className="mb-2 flex flex-col gap-1" role="group" aria-label={`Setores de ${g.user_name}`}>
                    {[...new Map(g.linhas.filter((l) => l.quantity > 0).map((l) => [canonicalStage(l.stage), l])).values()].map((l) => {
                      const marcado = (escolha[g.key] ?? []).some((s) => canonicalStage(s) === canonicalStage(l.stage));
                      const abertoSetor = g.linhas.some((x) => canonicalStage(x.stage) === canonicalStage(l.stage) && x.quantity > 0 && !x.reversed && !!x.lot_id);
                      const ja = g.linhas.find((x) => canonicalStage(x.stage) === canonicalStage(l.stage) && x.reversed);
                      return (
                        <label key={l.stage} className={`flex min-h-11 items-center gap-2 text-sm ${!abertoSetor ? 'text-muted-foreground line-through' : ''}`}>
                          <Checkbox
                            checked={marcado}
                            disabled={!g.estornavel || !abertoSetor}
                            onCheckedChange={() => setEscolha((m) => {
                              const atual = m[g.key] ?? [];
                              const tem = atual.some((s) => canonicalStage(s) === canonicalStage(l.stage));
                              return { ...m, [g.key]: tem ? atual.filter((s) => canonicalStage(s) !== canonicalStage(l.stage)) : [...atual, l.stage] };
                            })}
                            aria-label={`Desfazer ${curto(l.stage)}`}
                            className="h-11 w-11 shrink-0"
                          />
                          <span>{curto(l.stage)}</span>
                          {ja && (
                            <span className="text-xs font-semibold text-amber-600">
                              estornado por {ja.reversed_by_name || 'alguém'} em {ja.reversed_at ? dataHoraBrt(ja.reversed_at) : '—'}
                            </span>
                          )}
                        </label>
                      );
                    })}
                  </div>
                  <table className="w-full text-left text-sm">
                    <thead><tr className="text-[11px] uppercase text-muted-foreground"><th className="py-1">Talão</th><th>Setor</th><th>Números</th><th className="text-right">Pares</th></tr></thead>
                    <tbody>
                      {g.linhas.map((l) => (
                        <tr key={l.id} className={`border-t border-border align-top ${l.reversed ? 'text-muted-foreground line-through' : ''}`}>
                          <td className="py-1.5 font-mono font-bold">{l.lot_id ? codigoOpTalao(l.op, l.lot_n) : `${codigoOpTalao(l.op, null)} (OP)`}</td>
                          <td>{curto(l.stage)}</td>
                          <td className="font-mono text-xs">{l.sizes && Object.keys(l.sizes).length ? Object.entries(l.sizes).map(([k, v]) => `${k}:${v}`).join(' ') : '—'}</td>
                          <td className="text-right font-mono">{l.quantity}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {g.linhas[0]?.note && <div className="mt-1 text-xs text-muted-foreground">Obs.: {g.linhas[0].note}</div>}
                  <div className="mt-2 flex justify-end">
                    {g.estornavel ? (
                      <Button
                        type="button"
                        variant="outline"
                        className="h-11"
                        disabled={!(escolha[g.key] ?? []).length}
                        onClick={() => { setMotivo(''); setCascata(null); setEstornar(g); }}
                        data-estornar={g.key}
                      >
                        <ArrowCounterClockwise className="mr-1 h-4 w-4" aria-hidden /> Desfazer
                      </Button>
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        {g.estorno ? 'Estorno: não se estorna.' : g.reversed ? 'Já estornado.' : 'Lançado direto na OP: estorne pela tela da OP.'}
                      </span>
                    )}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <AlertDialog open={!!estornar} onOpenChange={(o) => { if (!o) { setEstornar(null); setCascata(null); } }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Desfazer os setores marcados?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm">
                {estornar && (
                  <>
                    <p>Volta: <b>{(escolha[estornar.key] ?? []).map(curto).join(', ')}</b> de {estornar.refs.join(' + ')}, lançados por <b>{estornar.user_name}</b> em {dataHoraBrt(estornar.created_at)}.</p>
                    <p>Os pares voltam a aparecer como faltando na Gestão. O estorno fica no histórico com o seu nome.</p>
                    {cascata && (
                      <p className="rounded-md bg-amber-500/10 p-2 text-amber-600">
                        Estes setores seguintes já lançaram mais do que o saldo novo e também serão desfeitos: <b>{cascata.map(curto).join(', ')}</b>.
                      </p>
                    )}
                    <label className="block">Motivo
                      <textarea
                        aria-label="Motivo do estorno"
                        className="mt-1 min-h-20 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                        value={motivo}
                        onChange={(e) => setMotivo(e.target.value)}
                      />
                    </label>
                    <Button type="button" variant="outline" className="h-11" onClick={() => setMotivo(MOTIVO_SETOR_ENGANO)}>
                      setor marcado por engano
                    </Button>
                  </>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={estorno.isPending}>Voltar</AlertDialogCancel>
            <AlertDialogAction
              disabled={estorno.isPending || !motivo.trim() || !estornar || !(escolha[estornar.key] ?? []).length}
              onClick={(e) => {
                e.preventDefault();
                if (!estornar) return;
                const id = pedidoId ?? crypto.randomUUID();
                setPedidoId(id);
                const setores = [...(escolha[estornar.key] ?? []), ...(cascata ?? [])];
                estorno.mutate({ g: estornar, setores, motivo: motivo.trim(), cascata: !!cascata, requestId: id });
              }}
            >
              {estorno.isPending ? 'Desfazendo…' : cascata ? 'Desfazer estes setores também' : 'Desfazer'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

// ── Operadores de corte ────────────────────────────────────────────────────

function AbaOperadores({ previa }: { previa: boolean }) {
  const qc = useQueryClient();
  const [simulado, setSimulado] = useState<UsuarioOperador[] | null>(null);
  const q = useQuery({
    queryKey: ['operadores-corte', previa],
    queryFn: async (): Promise<UsuarioOperador[]> => {
      if (previa) return operadoresPrevia();
      const { data, error } = await rpc('get_operadores_corte');
      if (error) throw new Error(error.message);
      return (data ?? []) as UsuarioOperador[];
    },
  });
  const lista = simulado ?? q.data ?? [];

  const salvar = useMutation({
    mutationFn: async (v: { user_id: string; sectors: string[]; active: boolean }) => {
      if (previa) {
        setSimulado(lista.map((u) => (u.user_id === v.user_id ? { ...u, sectors: v.sectors, active: v.active } : u)));
        return;
      }
      const { error } = await rpc('definir_operador_corte', { p_user_id: v.user_id, p_setores: v.sectors, p_ativo: v.active });
      if (error) throw new Error(error.message);
    },
    onSuccess: (_r, v) => {
      toast.success(previa ? 'Salvo na prévia (nada gravado)' : v.active ? 'Operador de corte salvo. Vale no próximo login dele (ou ao recarregar).' : 'Perfil de operador desligado.');
      qc.invalidateQueries({ queryKey: ['operadores-corte'] });
      qc.invalidateQueries({ queryKey: ['operador_corte_scope'] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <section aria-label="Operadores de corte" className="flex flex-col gap-3">
      <div className="rounded-lg border border-border bg-card p-3 text-sm">
        <p>O <b>Operador de corte</b> entra direto no Modo corte, só com os setores marcados: vê o que falta cortar, lança e desfaz só o último lançamento dele. Não vê preços, vendas, financeiro, estoque nem outras telas.</p>
        <p className="mt-1 text-muted-foreground">Para um operador novo, crie o usuário em <Link to="/settings" className="underline">Configurações › Usuários</Link> e depois marque aqui.</p>
      </div>
      {q.error && <div role="alert" className="rounded-md bg-red-500/10 p-3 text-sm text-red-600">{(q.error as Error).message}</div>}
      {q.isLoading && <div className="text-sm text-muted-foreground">Carregando…</div>}
      <ul className="grid grid-cols-1 gap-2 lg:grid-cols-2">
        {lista.map((u) => <CartaoOperador key={u.user_id} u={u} busy={salvar.isPending} onSalvar={(v) => salvar.mutate({ user_id: u.user_id, ...v })} />)}
      </ul>
    </section>
  );
}

function CartaoOperador({ u, busy, onSalvar }: { u: UsuarioOperador; busy: boolean; onSalvar: (v: { sectors: string[]; active: boolean }) => void }) {
  const inicial = u.sectors?.length ? u.sectors : [];
  const [ativo, setAtivo] = useState(u.active);
  const [setores, setSetores] = useState<string[]>(inicial);
  const mudou = ativo !== u.active || setores.slice().sort().join('|') !== inicial.slice().sort().join('|');
  const toggle = (s: string) => setSetores((x) => (x.some((y) => canonicalStage(y) === canonicalStage(s)) ? x.filter((y) => canonicalStage(y) !== canonicalStage(s)) : [...x, s]));
  return (
    <li className="rounded-lg border border-border bg-card p-3" data-usuario={u.email ?? u.user_id}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-semibold">{u.name}</div>
          <div className="truncate text-xs text-muted-foreground">{u.email}{u.approved ? '' : ' · pendente de aprovação'}</div>
          <div className="mt-0.5 text-xs">Papel hoje: <b>{u.active && u.sectors?.length && !u.is_admin ? 'Operador de corte' : papelDoUsuario(u.roles)}</b></div>
        </div>
        <label className={`flex shrink-0 items-center gap-2 text-sm font-semibold ${u.is_admin ? 'opacity-50' : ''}`}>
          <input
            type="checkbox"
            aria-label={`Operador de corte: ${u.name}`}
            className="h-6 w-6"
            checked={ativo}
            disabled={u.is_admin || busy}
            onChange={(e) => setAtivo(e.target.checked)}
          />
          Operador de corte
        </label>
      </div>
      {u.is_admin ? (
        <div className="mt-2 text-xs text-muted-foreground">Administrador vê tudo e não pode virar operador.</div>
      ) : (
        <>
          <div className={`mt-2 grid grid-cols-2 gap-2 ${ativo ? '' : 'opacity-50'}`} role="group" aria-label={`Setores de ${u.name}`}>
            {SETORES_CORTE.map((s) => {
              const on = setores.some((y) => canonicalStage(y) === canonicalStage(s));
              return (
                <button
                  key={s}
                  type="button"
                  aria-pressed={on}
                  disabled={!ativo || busy}
                  onClick={() => toggle(s)}
                  className={`min-h-11 rounded-md border-2 px-2 text-left text-sm font-semibold ${on ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background'}`}
                >
                  {on ? '✓ ' : ''}{curto(s)}
                </button>
              );
            })}
          </div>
          {u.roles.length > 0 && ativo && (
            <div className="mt-2 text-xs text-amber-600">Enquanto for operador, os papéis atuais ({u.roles.join(', ')}) ficam sem efeito nas telas.</div>
          )}
          <div className="mt-2 flex justify-end">
            <Button
              type="button"
              className="h-11"
              disabled={!mudou || busy || (ativo && setores.length === 0)}
              onClick={() => onSalvar({ sectors: setores, active: ativo })}
            >
              Salvar
            </Button>
          </div>
        </>
      )}
    </li>
  );
}
