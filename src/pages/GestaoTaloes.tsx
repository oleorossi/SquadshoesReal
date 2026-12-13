import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { EditorialPageHeader } from '@/components/layout/EditorialPageHeader';
import { ModoCorte } from '@/components/taloes/ModoCorte';
import { ModoOperadorPainel } from '@/components/taloes/ModoOperadorPainel';
import { AlternadorDinamica } from '@/components/taloes/AlternadorDinamica';
import { dinamicasDoPapel, type DinamicaModoOperador } from '@/lib/modoOperador';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useKnifeFacasDefault } from '@/hooks/useKnifeFacasDefault';
import { buscarFichasModoCorte } from '@/lib/modoCorteFichas';
import { estornarLocal, lembrarSetores, type FacasDaRef, type PlanoSetor, type RegistroLancamento } from '@/lib/modoCorte';
import { codigoTalao } from '@/lib/taloes';
import type { FacaBoundary, KnifeBucket } from '@/lib/knifeFacas';
import { GerenciamentoTaloes } from '@/components/taloes/GerenciamentoTaloes';
import { TALOES_QUERY_KEY, MEU_ULTIMO_QUERY_KEY, apontarTalaoLote, useApontarTalao, useMeuUltimoLancamento, useTaloesPainel, type LoteItem, type LoteResult } from '@/hooks/useTaloes';
import type { OrigemLancamento } from '@/lib/lancamentosHistorico';
import { useTaloesTirasCorte } from '@/hooks/useCorteTiras';
import { useOsTaloesPainel } from '@/hooks/useTaloesOs';
import { useAccessControl } from '@/hooks/useAccessControl';
import { useAuth } from '@/hooks/useAuth';
import { LancamentosDaOp } from '@/components/taloes/LancamentosDaOp';
import { Button } from '@/components/ui/button';
import { completarComponentes, podeVerGerenciamentoTaloes } from '@/lib/taloesComponentes';
import { montarRelatorioSemanal } from '@/lib/taloesRelatorio';
import { weekStartISO } from '@/lib/purchaseProjectionWeekly';
import { useMinWidth } from '@/hooks/useMinWidth';
import { useTaloesRelatorio } from '@/hooks/useTaloesRelatorio';
import { aplicarLancamentoLocal, fecharLancamentoLocal, previaCompleta, PREVIA_AVISO } from '@/lib/taloesPrevia';
import type { TalaoOp } from '@/lib/taloes';
import type { OsTaloes } from '@/lib/taloesOs';
import { CircleNotch as Loader2 } from '@phosphor-icons/react';
import { resumirAvisosLote, textoAvisos, type ResumoAvisos, type ResultadoLoteAvisos } from '@/lib/lancamentoAvisos';
import { GestaoUxPrevia } from '@/components/taloes/ux/GestaoUxPrevia';
import { opcaoUxFromParam, papelUxFromParam, ROTULO_OPCAO } from '@/lib/gestaoUxPrevia';
import type { PapelModoOperador } from '@/lib/modoOperador';
import { SETOR_CORTE_EXEMPLO } from '@/lib/modoOperadorExemplo';

// Apontar por setor (ex-Chão de Fábrica / Apontamento): uma aba por setor, com OPs e quantidade.
// Fica num chunk à parte: quem só lança produção (e o Operador de corte) não baixa as 9 telas de setor.
const ApontarPorSetor = lazy(() => import('./Setores'));
// Quadro (ex-Central de Produção / Kanban, modo gestão): colunas por setor, Fila, panorama de Setores,
// mover/apontar/lote. Chunk próprio pelo mesmo motivo (e porque é o maior do ERP).
const QuadroProducao = lazy(() => import('./ProducaoKanbanGestao'));
const FluxoSetores = lazy(() => import('@/components/taloes/FluxoSetores').then((m) => ({ default: m.FluxoSetores })));

type AbaGestao = 'lancar' | 'fluxo' | 'quadro' | 'setores';

/**
 * Gestão: o único menu de lançamento de produção.
 *  - "Lançar produção": um ou vários setores → ref/cor → fichas ou número (relatório semanal recolhido).
 *    Operador de corte só vê os setores permitidos.
 *  - "Quadro": o quadro de OPs por setor da antiga Central de Produção (Chão · Fila · Setores), agora aqui
 *    (?aba=quadro). /producao/kanban e /producao/kanban/gestao redirecionam pra cá.
 *  - "Apontar por setor": as telas por setor do antigo Chão de Fábrica/Apontamento (OPs e quantidade),
 *    agora dentro da Gestão (?aba=setores). /producao/apontamento redireciona pra cá.
 * Rota própria (/producao/gestao), separada da parte física dos talões.
 */
export default function GestaoTaloes() {
  const [params, setParams] = useSearchParams();
  const previa = params.get('previa') === '1';
  const { isAdmin, roles, operadorCorte, canAccessRoute, permsLoading } = useAccessControl();
  const { user } = useAuth();
  const [opHist, setOpHist] = useState<TalaoOp | null>(null);
  // Prévia: ?previa=1&operador=Palmilha · Fibra,Palmilha · Forração simula o Operador de corte.
  const operadorPrevia = previa ? (params.get('operador') ?? '').split(',').map((x) => x.trim()).filter(Boolean) : [];
  const setoresOperador: string[] | null = operadorPrevia.length ? operadorPrevia : (previa ? null : operadorCorte);
  const ehOperador = !!setoresOperador?.length;
  // Operador real (escopo no banco) vê Talão e Lançar. Admin alterna com o lançamento do setor.
  // A prévia ?previa=1 continua no lançamento atual, sem o modo novo.
  const modoOperador = !previa && (ehOperador || isAdmin);
  const [dinamicaEscolhida, setDinamicaEscolhida] = useState<DinamicaModoOperador | null>(null);
  const dinamicaModo: DinamicaModoOperador = dinamicaEscolhida ?? (ehOperador ? 'corte' : 'setor');
  const podeGerenciar = !ehOperador && podeVerGerenciamentoTaloes(roles, isAdmin);
  const botaoHistorico = (op: TalaoOp) => (
    <Button type="button" variant="outline" className="h-11" data-historico-op={op.order_id} onClick={() => setOpHist(op)}>
      Histórico / Corrigir
    </Button>
  );
  const verHistorico = !ehOperador && (isAdmin || (previa && params.get('admin') === '1'));
  const setorUrl = params.get('setor') ?? '';

  // Abas da Gestão. Cada uma segue a permissão que a tela tinha antes da unificação:
  // lançar = dono/encarregado; por setor = quem tinha o Apontamento (módulo produção ou o grant dele).
  const podeLancar = !ehOperador && (previa || (podeGerenciar && canAccessRoute('/producao/gestao')));
  const podeSetores = !ehOperador && (previa || canAccessRoute('/producao/apontamento'));
  const podeQuadro = !ehOperador && (previa || canAccessRoute('/producao/kanban'));
  // Fluxo (passo a passo entre setores): só leitura, mesmos dados do Lançar → mesma permissão da Gestão.
  const podeFluxo = !ehOperador && (previa || canAccessRoute('/producao/gestao?aba=fluxo'));
  const abaParam = params.get('aba');
  const abaPedida: AbaGestao = abaParam === 'setores' ? 'setores' : abaParam === 'quadro' ? 'quadro' : abaParam === 'fluxo' ? 'fluxo' : 'lancar';
  const aba: AbaGestao | null = ehOperador
    ? 'lancar'
    : abaPedida === 'setores' && podeSetores ? 'setores'
    : abaPedida === 'quadro' && podeQuadro ? 'quadro'
    : abaPedida === 'fluxo' && podeFluxo ? 'fluxo'
    : podeLancar ? 'lancar'
    : podeSetores ? 'setores'
    : podeQuadro ? 'quadro'
    : podeFluxo ? 'fluxo' : null;
  const abasVisiveis = ([
    ['lancar', 'Lançar', 'Lançar produção', podeLancar],
    ['fluxo', 'Fluxo', 'Fluxo entre setores', podeFluxo],
    ['quadro', 'Quadro', 'Quadro por setor', podeQuadro],
    ['setores', 'Por setor', 'Apontar por setor', podeSetores],
  ] as const).filter((a) => a[3]);
  const carregaLancar = aba === 'lancar' || aba === 'fluxo';
  const setAba = (next: AbaGestao) => {
    const n = new URLSearchParams(params);
    n.delete('sub'); n.delete('tab'); n.delete('q');
    if (next === 'lancar') n.delete('aba'); else n.set('aba', next);
    setParams(n, { replace: true });
  };

  const { data, isLoading, error } = useTaloesPainel(!previa && carregaLancar);
  const { data: osRemoto = [] } = useOsTaloesPainel(!previa && carregaLancar);
  const apontar = useApontarTalao();
  const qc = useQueryClient();
  // Toque duplo: um lançamento por vez; e o mesmo lote (mesmo batchId) é reaproveitado se a tentativa anterior falhou/expirou.
  const emCurso = useRef(false);
  const lotePendente = useRef<{ assinatura: string; batchId: string } | null>(null);

  const seed = useMemo(() => (previa ? previaCompleta() : { ops: [] as TalaoOp[], osList: [] as OsTaloes[] }), [previa]);
  const [simOps, setSimOps] = useState<TalaoOp[]>(() => seed.ops);

  const opsBase = useMemo(() => {
    if (previa) return simOps;
    return completarComponentes(data ?? [], osRemoto);
  }, [previa, simOps, data, osRemoto]);
  const opsTodas = useTaloesTirasCorte(opsBase, !previa && carregaLancar);

  const [weekStart, setWeekStart] = useState(() => weekStartISO(new Date()));
  const [setorRel, setSetorRel] = useState('__todos__');
  const [setorLancar, setSetorLancar] = useState(setorUrl);
  const isIpadOuDesktop = useMinWidth(768);
  const [lancando, setLancando] = useState(false);
  const [relAberto, setRelAberto] = useState(params.get('rel') === '1');
  const [ultimo, setUltimo] = useState<RegistroLancamento | null>(null);
  /** O que o banco limitou/pulou no último lançamento: fica na tela até fechar ou lançar de novo. */
  const [avisosLote, setAvisosLote] = useState<ResumoAvisos | null>(null);
  // Último lançamento salvo no banco: o Desfazer continua depois de recarregar a tela.
  const { data: ultimoBanco } = useMeuUltimoLancamento(!previa && carregaLancar);
  const [desfeitos, setDesfeitos] = useState<string[]>([]);
  const ultimoRemoto: RegistroLancamento | null = useMemo(() => {
    if (!ultimoBanco?.batch_id || desfeitos.includes(ultimoBanco.batch_id) || !ultimoBanco.itens?.length) return null;
    const refs = [...new Set(ultimoBanco.itens.map((i) => [i.ref, i.color].filter(Boolean).join(' · ')))];
    return {
      batchId: ultimoBanco.batch_id,
      quando: new Date(ultimoBanco.created_at).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }),
      refLabel: refs.join(' + '),
      itens: ultimoBanco.itens.map((i) => ({ lotId: i.lot_id, codigo: codigoTalao(i.op, i.n), setor: i.setor, sizes: i.sizes })),
    };
  }, [ultimoBanco, desfeitos]);
  const ultimoEfetivo = ultimo ?? ultimoRemoto;

  // Navalhas por setor: Cabedal usa knife_size_ranges (null = padrão global);
  // Tiras usa corte_tiras_knife_ranges (null = por número; não herda o Cabedal).
  const { data: facaPadraoRemoto } = useKnifeFacasDefault();
  const facaPadrao: FacaBoundary[] | null = previa
    ? [{ label: 'P', upTo: '35' }, { label: 'M', upTo: '37' }, { label: 'G', upTo: null }]
    : (facaPadraoRemoto ?? null);
  const refs = useMemo(() => [...new Set(opsTodas.map((o) => o.ref).filter(Boolean) as string[])].sort(), [opsTodas]);
  const { data: facasPorRef } = useQuery({
    queryKey: ['gestao-facas-ref', refs],
    enabled: !previa && refs.length > 0,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const q = supabase as unknown as { from: (t: string) => { select: (c: string) => { in: (c: string, v: string[]) => PromiseLike<{ data: Record<string, unknown>[] | null; error: { message: string } | null }> } } };
      const full = await q.from('technical_sheets').select('name, knife_size_ranges, corte_tiras_knife_ranges').in('name', refs);
      const missing = !!full.error && /corte_tiras_knife_ranges|does not exist|schema cache/i.test(full.error.message);
      let rows = !full.error
        ? (full.data ?? [])
        : missing
          ? ((await q.from('technical_sheets').select('name, knife_size_ranges').in('name', refs)).data ?? [])
          : (() => { throw new Error(full.error!.message); })();
      // Operador de corte não lê technical_sheets: facas vêm pela RPC sem preço.
      if (rows.length === 0) rows = (await buscarFichasModoCorte(refs))?.fichas ?? [];
      const out: Record<string, FacasDaRef> = {};
      for (const r of rows) {
        const name = String(r.name ?? '');
        out[name] = {
          cabedal: Array.isArray(r.knife_size_ranges) ? r.knife_size_ranges as KnifeBucket[] : null,
          tiras: Array.isArray(r.corte_tiras_knife_ranges) ? r.corte_tiras_knife_ranges as KnifeBucket[] : null,
        };
      }
      return out;
    },
  });


  /**
   * Grava os itens numa transação só (apontar_talao_lote). Se o banco ainda não tem a RPC, cai no lançamento um a um.
   * Devolve quantos itens entraram (todos ou nenhum no caminho em lote).
   */
  const gravarLote = async (itens: LoteItem[], origem: OrigemLancamento, batchId: string, rotulo: string, opcoes: { limitarAoSaldo?: boolean; fecharJaLancado?: boolean } = {}): Promise<{ feitos: number; res: LoteResult | null }> => {
    const aviso = toast.loading(`Gravando ${itens.length} lançamentos de ${rotulo}…`);
    const lento = setTimeout(() => {
      toast.loading('Ainda gravando. Não toque de novo: o sistema está atualizando a agenda de produção.', { id: aviso });
    }, 12_000);
    try {
      let r = await apontarTalaoLote({ batchId, origem, itens, ...opcoes });
      if (r?.needs_confirmation) {
        const msg = (r.warnings ?? []).map((w) => w.message).join('\n');
        if (!window.confirm(`${msg}\n\nLançar mesmo assim?`)) throw new Error('Lançamento cancelado. Nada foi gravado.');
        r = await apontarTalaoLote({ batchId, origem, itens, ...opcoes, confirmedWarnings: (r.warnings ?? []).map((w) => w.code) });
      }
      if (r) {
        qc.invalidateQueries({ queryKey: TALOES_QUERY_KEY });
        qc.invalidateQueries({ queryKey: ['order_stages'] });
        qc.invalidateQueries({ queryKey: MEU_ULTIMO_QUERY_KEY });
        qc.invalidateQueries({ queryKey: ['historico-lancamentos'] });
        return { feitos: itens.length, res: r };
      }
      // RPC ausente (front antes da migration): modo antigo, um a um.
      let feitos = 0;
      for (const it of itens) {
        let rr = await apontar.mutateAsync({ lotId: it.lotId, stageName: it.stageName, sizes: it.sizes, batchId, origem });
        if (rr?.needs_confirmation) {
          const msg = (rr.warnings ?? []).map((w) => w.message).join('\n');
          if (!window.confirm(`${msg}\n\nLançar mesmo assim?`)) throw new Error('Lançamento interrompido. O que já entrou pode ser desfeito.');
          rr = await apontar.mutateAsync({ lotId: it.lotId, stageName: it.stageName, sizes: it.sizes, batchId, origem, confirmedWarnings: (rr.warnings ?? []).map((w) => w.code) });
        }
        feitos += 1;
      }
      return { feitos, res: null };
    } finally {
      clearTimeout(lento);
      toast.dismiss(aviso);
    }
  };
  const batchParaItens = (itens: LoteItem[]) => {
    const assinatura = JSON.stringify(itens.map((i) => [i.lotId, i.stageName, i.sizes]));
    if (lotePendente.current?.assinatura !== assinatura) lotePendente.current = { assinatura, batchId: crypto.randomUUID() };
    return lotePendente.current.batchId;
  };
  const hora = () => new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const lancarLote = async (planos: PlanoSetor[], refLabel: string, origem: OrigemLancamento = 'numero', opcoes?: { limitarAoSaldo?: boolean; fecharJaLancado?: boolean }) => {
    const itens: RegistroLancamento['itens'] = [];
    const batchId = crypto.randomUUID();
    setAvisosLote(null);
    if (previa) {
      setSimOps((curr) => planos.reduce((acc, pl) => {
        const lanca = pl.limitado ? pl.limitado.partesLanca : pl.partes;
        const comLanc = lanca.reduce((a, p) => aplicarLancamentoLocal(a, p.talao.id, pl.setor, p.sizes), acc);
        return (pl.limitado?.partesFecha ?? []).reduce((a, p) => fecharLancamentoLocal(a, p.talao.id, pl.setor, p.sizes), comLanc);
      }, curr));
      for (const pl of planos) for (const p of pl.limitado ? pl.limitado.partesLanca : pl.partes) itens.push({ lotId: p.talao.id, codigo: codigoTalao(p.op.op, p.talao.n), setor: pl.setor, sizes: p.sizes });
      setUltimo({ batchId, quando: hora(), refLabel, itens });
      // Prévia: o mesmo resumo de avisos que o banco devolve (limitado/fechado por setor).
      const simulado: ResultadoLoteAvisos = { pares_lancados: 0, pares_fechados: 0, results: [] };
      for (const pl of planos) {
        for (const pt of pl.partes) {
          const pedido = Object.values(pt.sizes).reduce((a, b) => a + b, 0);
          const lanc = pl.limitado ? Object.values(pl.limitado.partesLanca.find((x) => x.talao.id === pt.talao.id)?.sizes ?? {}).reduce((a, b) => a + b, 0) : pedido;
          const fech = pl.limitado ? Object.values(pl.limitado.partesFecha.find((x) => x.talao.id === pt.talao.id)?.sizes ?? {}).reduce((a, b) => a + b, 0) : 0;
          simulado.pares_lancados! += lanc;
          simulado.pares_fechados! += fech;
          simulado.results!.push({ stage_name: pl.setor, pedido, lancado: lanc, fechado: fech,
            status: lanc >= pedido ? 'lancado' : lanc > 0 ? 'limitado' : fech > 0 ? 'fechado' : 'sem_saldo' });
        }
      }
      const avPrevia = resumirAvisosLote(simulado);
      setAvisosLote(avPrevia);
      if (avPrevia) toast.warning(`Prévia (nada gravado): ${textoAvisos(avPrevia)}`, { duration: 12_000 });
      else toast.success(`Lançado na prévia: ${refLabel} em ${planos.length} setor(es) (nada gravado)`);
      return;
    }
    if (emCurso.current) return;
    emCurso.current = true;
    setLancando(true);
    const itensLote: LoteItem[] = planos.flatMap((pl) => pl.partes.map((p) => ({ lotId: p.talao.id, stageName: pl.setor, sizes: p.sizes })));
    const batchLote = batchParaItens(itensLote);
    try {
      const { res } = await gravarLote(itensLote, origem, batchLote, refLabel, { limitarAoSaldo: !!opcoes?.limitarAoSaldo, fecharJaLancado: !!opcoes?.fecharJaLancado });
      lotePendente.current = null;
      // O banco devolve o que entrou em cada item (pode ter limitado ao saldo na hora): o Desfazer usa isso.
      const gravado = res?.results;
      let i = 0;
      for (const pl of planos) {
        for (const p of pl.partes) {
          const sizes = gravado?.[i]?.sizes ?? p.sizes;
          i += 1;
          if (Object.values(sizes).reduce((a, b) => a + b, 0) <= 0) continue;
          itens.push({ lotId: p.talao.id, codigo: codigoTalao(p.op.op, p.talao.n), setor: pl.setor, sizes });
        }
      }
      // O banco diz, item a item, o que entrou, o que só fechou e o que pulou (sem travar os outros setores).
      const avisos = resumirAvisosLote(res);
      setAvisosLote(avisos);
      const setoresGravados = [...new Set(itens.map((x) => x.setor))];
      if (avisos?.tom === 'nada') {
        toast.error(`${refLabel}: ${textoAvisos(avisos)}`, { duration: 15_000 });
      } else if (avisos) {
        toast.warning(`Lançado: ${refLabel}${setoresGravados.length ? ` em ${setoresGravados.join(' + ')}` : ''}. ${textoAvisos(avisos)}`, { duration: 15_000 });
      } else {
        toast.success(`Lançado: ${refLabel} em ${planos.map((p) => p.setor).join(' + ')}.`);
      }
    } catch (e) {
      // Sem isto o toque em "Confirmar e lançar" falhava em silêncio (o erro só sumia no console).
      toast.error(`Não lançou: ${(e as Error)?.message || 'erro ao gravar'}. Nada foi gravado.`, { duration: 15_000 });
      throw e;
    } finally {
      emCurso.current = false;
      setLancando(false);
      if (itens.length) setUltimo({ batchId: batchLote, quando: hora(), refLabel, itens });
    }
  };
  const desfazer = async () => {
    const ultimo = ultimoEfetivo;
    if (!ultimo) return;
    if (!window.confirm(`Desfazer o último lançamento (${ultimo.refLabel})?`)) return;
    if (previa) {
      setSimOps((curr) => ultimo.itens.reduce((acc, i) => estornarLocal(acc, i.lotId, i.setor, i.sizes), curr));
      if (ultimo.batchId) setDesfeitos((d) => [...d, ultimo.batchId!]);
      setUltimo(null);
      toast.success('Desfeito na prévia (nada gravado)');
      return;
    }
    setLancando(true);
    try {
      const loteDesfazer = crypto.randomUUID();
      for (const i of [...ultimo.itens].reverse()) {
        const neg = Object.fromEntries(Object.entries(i.sizes).map(([k, v]) => [k, -v]));
        await apontar.mutateAsync({
          lotId: i.lotId, stageName: i.setor, sizes: neg,
          ...(ultimo.batchId ? { batchId: loteDesfazer, origem: 'desfazer' as const, reversesBatchId: ultimo.batchId } : {}),
        });
      }
      if (ultimo.batchId) setDesfeitos((d) => [...d, ultimo.batchId!]);
      setUltimo(null);
      toast.success('Último lançamento desfeito');
    } finally {
      setLancando(false);
    }
  };
  const filtroSetor = setorRel === '__todos__' ? null : setorRel;

  useEffect(() => {
    if (setorUrl && setorUrl !== setorLancar) setSetorLancar(setorUrl);
  }, [setorUrl, setorLancar]);

  const setSetorLancarUrl = (setor: string) => {
    setSetorLancar(setor);
    const n = new URLSearchParams(params);
    if (setor) n.set('setor', setor);
    else n.delete('setor');
    setParams(n, { replace: true });
  };

  const relatorioPrevia = useMemo(() => {
    if (!previa) return null;
    const capacidades = opsTodas.flatMap((o) => o.stages.map((s) => ({ setor: s.name, meta_dia: 600 })));
    return montarRelatorioSemanal({ weekStart, ops: opsTodas, pointings: [], capacidades, setorFiltro: filtroSetor });
  }, [previa, opsTodas, weekStart, filtroSetor]);
  const remoto = useTaloesRelatorio(weekStart, opsTodas, filtroSetor, !previa && podeGerenciar && relAberto);
  const relatorio = relatorioPrevia ?? remoto.data ?? null;

  const uxOpcao = opcaoUxFromParam(params.get('previa'));
  if (uxOpcao) {
    const papelUx = papelUxFromParam(params.get('papel')) ?? (ehOperador ? 'operador' : isAdmin ? 'admin' : 'encarregado');
    const setoresUx = papelUx === 'operador' ? (setoresOperador?.length ? setoresOperador : [SETOR_CORTE_EXEMPLO]) : undefined;
    return (
      <div className="mx-auto max-w-[1600px] p-3 lg:p-5">
        <GestaoUxPrevia
          opcao={uxOpcao}
          papel={papelUx}
          mostrarSeletor={import.meta.env.DEV && params.get('limpo') !== '1'}
          setores={setoresUx}
        />
      </div>
    );
  }

  if (permsLoading && !previa) {
    return (
      <div className="mx-auto max-w-[1600px] p-3 lg:p-5" role="status" aria-label="Carregando permissões">
        <EditorialPageHeader sectionLabel="Produção · Gestão" title="Gestão" description="Lançar e apontar a produção." />
        <div className="flex items-center justify-center py-16"><Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /></div>
      </div>
    );
  }

  if (aba === null && !previa) {
    return (
      <div className="mx-auto max-w-[1600px] p-3 lg:p-5">
        <EditorialPageHeader sectionLabel="Produção · Gestão" title="Gestão" description="Lançamentos no sistema e relatório semanal dos setores." />
        <div role="alert" className="rounded-md border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-600">
          Esta tela é para o dono e o encarregado. A parte física dos talões (imprimir, bipar o QR) está em{' '}
          <Link to="/producao/taloes" className="underline">Talões</Link>.
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1600px] p-3 lg:p-5">
      <EditorialPageHeader
        sectionLabel={ehOperador ? 'Operador de corte' : 'Produção · Gestão'}
        title={ehOperador ? 'Modo corte' : 'Gestão'}
        description={ehOperador
          ? `Seus setores: ${setoresOperador!.map((s) => s.replace('Palmilha · ', '')).join(', ')}. Lance o que cortou; a tela mostra só o que falta.`
          : (aba === 'setores'
            ? 'Aponte a quantidade produzida em cada setor, direto nas OPs. Tudo cai no mesmo motor do Quadro e do Planejamento.'
            : aba === 'quadro'
              ? 'O chão por setor: mova a OP, aponte, veja a fila e a carga de cada setor.'
              : aba === 'fluxo'
                ? 'O passo a passo de cada OP, de um setor ao outro: feito, falta, o que foi liberado e quem lançou.'
                : 'Lance o que foi feito. A tela mostra o feito e o que falta, com o total.')}
      />
      {import.meta.env.DEV && (
        <nav aria-label="Prévia de UX" data-seletor-ux="dev" className="mb-3 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">Prévia</span>
          {(['a', 'b', 'c'] as const).map((id) => {
            const papelDev: PapelModoOperador = ehOperador ? 'operador' : isAdmin ? 'admin' : 'encarregado';
            return (
              <Link key={id} to={`/producao/gestao?previa=ux-${id}&papel=${papelDev}`} className="font-semibold underline underline-offset-4">
                {ROTULO_OPCAO[id].curto}
              </Link>
            );
          })}
        </nav>
      )}
      {(verHistorico || abasVisiveis.length > 1) && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          {abasVisiveis.length > 1 && (
            <div
              className={`grid w-full gap-1 rounded-lg border border-border bg-muted/40 p-1 sm:w-auto ${abasVisiveis.length === 4 ? 'grid-cols-4 sm:min-w-[40rem]' : abasVisiveis.length === 3 ? 'grid-cols-3 sm:min-w-[32rem]' : 'grid-cols-2 sm:min-w-[22rem]'}`}
              role="tablist"
              aria-label="Áreas da Gestão"
            >
              {abasVisiveis.map(([id, curto, longo]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={aba === id}
                  aria-label={longo}
                  title={longo}
                  data-aba-gestao={id}
                  onClick={() => setAba(id)}
                  className={`min-h-11 rounded-md px-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-3 ${aba === id ? 'bg-foreground text-background shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
                >
                  <span className="sm:hidden">{curto}</span>
                  <span className="hidden sm:inline">{longo}</span>
                </button>
              ))}
            </div>
          )}
          {/* Histórico é análise (admin): no iPhone fica escondido; iPad e computador mantêm. */}
          {verHistorico && (
            <Link
              to={previa ? '/producao/gestao/historico?previa=1' : '/producao/gestao/historico'}
              className="hidden min-h-11 items-center text-sm font-medium text-muted-foreground underline underline-offset-4 hover:text-foreground md:ml-auto md:inline-flex"
              data-link-historico
            >
              Histórico de lançamentos · Operadores
            </Link>
          )}
        </div>
      )}
      {aba === 'quadro' && (
        <Suspense fallback={<div className="flex items-center justify-center py-16"><Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /></div>}>
          <QuadroProducao embedded />
        </Suspense>
      )}
      {aba === 'setores' && (
        <Suspense fallback={<div className="flex items-center justify-center py-16"><Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /></div>}>
          <ApontarPorSetor embedded />
        </Suspense>
      )}
      {aba === 'fluxo' && (
        <Suspense fallback={<div className="flex items-center justify-center py-16"><Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /></div>}>
          <FluxoSetores ops={opsTodas} carregando={isLoading && !previa} acaoOp={podeGerenciar ? botaoHistorico : undefined} />
        </Suspense>
      )}
      {aba === 'lancar' && (
        <>
      {error && !previa && (
        <div role="alert" className="mb-3 rounded-md bg-red-500/10 p-3 text-sm text-red-600">
          Não foi possível carregar os talões: {(error as Error).message}
        </div>
      )}
      {isLoading && !previa && <div className="mb-3 text-sm text-muted-foreground">Carregando…</div>}

      <div id="lancar-producao" className="mb-6 scroll-mt-3">
        {modoOperador && (
          <AlternadorDinamica
            papel={ehOperador ? 'operador' : 'admin'}
            dinamicas={dinamicasDoPapel(ehOperador ? 'operador' : 'admin')}
            atual={dinamicaModo}
            onEscolher={setDinamicaEscolhida}
          />
        )}
        {modoOperador && dinamicaModo !== 'setor' ? (
          <ModoOperadorPainel
            papel={ehOperador ? 'operador' : 'admin'}
            dinamicaControlada={dinamicaModo}
            ops={opsTodas}
            setores={ehOperador ? setoresOperador : undefined}
            busy={!previa && (apontar.isPending || lancando)}
          />
        ) : (
        <ModoCorte
          ops={opsTodas}
          facasPorRef={facasPorRef}
          facaPadrao={facaPadrao}
          busy={!previa && (apontar.isPending || lancando)}
          aviso={previa ? PREVIA_AVISO : null}
          onLancarLote={lancarLote}
          ultimo={ultimoEfetivo}
          onDesfazer={desfazer}
          avisosLancamento={avisosLote}
          onFecharAvisos={() => setAvisosLote(null)}
          setoresPermitidos={setoresOperador}
          setorInicial={setorLancar}
          acaoOp={podeGerenciar ? botaoHistorico : undefined}
        />
        )}
      </div>

      {!ehOperador && isIpadOuDesktop && (
      <details className="rounded-lg border border-border bg-card p-3" open={relAberto} onToggle={(e) => setRelAberto((e.target as HTMLDetailsElement).open)}>
        <summary className="min-h-11 cursor-pointer select-none py-2 text-base font-semibold">Relatório semanal (por setor e por OP)</summary>
        {relAberto && (
          <div className="mt-3">
      <GerenciamentoTaloes
        ops={opsTodas}
        rel={relatorio}
        loading={remoto.isLoading}
        erro={remoto.error ? (remoto.error as Error).message : null}
        weekStart={weekStart}
        onWeekStart={setWeekStart}
        setor={setorRel}
        onSetor={setSetorRel}
        onLancarSetor={(setor) => {
          lembrarSetores([setor]);
          setSetorLancarUrl(setor);
          document.getElementById('lancar-producao')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }}
      />
          </div>
        )}
      </details>
      )}
        </>
      )}
      {podeGerenciar && (
        <LancamentosDaOp
          op={opHist}
          aberto={!!opHist}
          onFechar={() => setOpHist(null)}
          admin={isAdmin || (previa && params.get('admin') === '1')}
          userId={user?.id ?? null}
          simular={previa}
          linhas={previa && opHist ? opHist.stages.slice(0, 6).map((s, i) => ({
            id: `${opHist.order_id}-${i}`,
            batch_key: `previa-${opHist.order_id}`,
            stage: s.name,
            created_at: new Date(Date.now() - i * 3600_000).toISOString(),
            user_id: user?.id ?? 'previa',
            user_name: 'Você (prévia)',
            origin: 'fichas',
            quantity: Math.max(1, Math.round((opHist.quantity || 120) / Math.max(opHist.lots.length, 1))),
            note: null,
            taloes: opHist.lots.slice(0, 3).map((l) => ({ lot_id: l.id, n: l.n, pares: l.quantity })),
            reversed: false,
            reversed_at: null,
            reversed_by_name: null,
          })) : undefined}
        />
      )}
    </div>
  );
}
