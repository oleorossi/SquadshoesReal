import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { EditorialPageHeader } from '@/components/layout/EditorialPageHeader';
import { TaloesView } from '@/components/taloes/TaloesView';
import { RemessaOsTaloes } from '@/components/taloes/RemessaOsTaloes';
import { CasamentoMontagem } from '@/components/taloes/CasamentoMontagem';
import { ImpressaoOsPrint } from '@/components/taloes/FichaOsTaloesPrintWork';
import { GerenciamentoTaloes } from '@/components/taloes/GerenciamentoTaloes';
import { useApontarTalao, useTaloesPainel } from '@/hooks/useTaloes';
import { useTaloesTirasCorte } from '@/hooks/useCorteTiras';
import { useEnviarOsTaloes, useOsTaloesPainel, useReceberTalaoOs } from '@/hooks/useTaloesOs';
import { useContractors } from '@/hooks/useContractors';
import { useAccessControl } from '@/hooks/useAccessControl';
import { completarComponentes, podeVerGerenciamentoTaloes } from '@/lib/taloesComponentes';
import { montarRelatorioSemanal } from '@/lib/taloesRelatorio';
import { weekStartISO } from '@/lib/purchaseProjectionWeekly';
import { useTaloesRelatorio } from '@/hooks/useTaloesRelatorio';
import {
  aplicarEnvioLocal, aplicarLancamentoLocal, aplicarRetornoLocal,
  previaCompleta, PREVIA_AVISO, PREVIA_AVISO_OS,
} from '@/lib/taloesPrevia';
import { codigoTalao, type TalaoOp } from '@/lib/taloes';
import { abrirJanelaImpressao, urlImpressao, type SelecaoImpressao } from '@/lib/taloesImpressao';
import type { OsTaloes } from '@/lib/taloesOs';

type Aba = 'chao' | 'os' | 'montagem' | 'gerenciamento';
/**
 * Talões, OP, pedido e ficha de corte abrem a JANELA DEDICADA de impressão
 * (/producao/taloes/imprimir) — 1 talão = 1 folha A4, sem a UI do app.
 * Só a OS do prestador ainda imprime aqui, num painel isolado da UI.
 */
type Impressao =
  | { tipo: 'talao'; op: TalaoOp; talaoN: number }
  | { tipo: 'op'; op: TalaoOp }
  | { tipo: 'pedido'; pv: string }
  | { tipo: 'selecao'; sel: SelecaoImpressao }
  | { tipo: 'corte' }
  | { tipo: 'os'; os: OsTaloes };

const PRESTADORES_PREVIA = [
  { id: 'previa-patricia', name: 'PATRÍCIA' },
  { id: 'previa-marco', name: 'MARCO' },
  { id: 'previa-claudio', name: 'Claudio' },
  { id: 'previa-silvio', name: 'Silvio' },
  { id: 'previa-seunego', name: 'Seu nego' },
];

export default function Taloes() {
  const [params, setParams] = useSearchParams();
  const previa = params.get('previa') === '1';
  const pvFiltro = params.get('pv');
  const { isAdmin, roles } = useAccessControl();
  const podeGerenciar = podeVerGerenciamentoTaloes(roles, isAdmin);
  const abaRaw = (params.get('aba') as Aba) || 'chao';
  const focoOp = params.get('op');
  const focoTalao = params.get('talao');
  const acaoUrl = params.get('acao');
  const aba: Aba = abaRaw === 'gerenciamento' && !podeGerenciar && !previa ? 'chao' : abaRaw;
  const setAba = (next: Aba) => {
    const n = new URLSearchParams(params);
    n.set('aba', next);
    setParams(n, { replace: true });
  };

  const { data, isLoading, error, dataUpdatedAt } = useTaloesPainel(!previa);
  const { data: osRemoto = [] } = useOsTaloesPainel(!previa);
  const { data: contractors = [] } = useContractors();
  const apontar = useApontarTalao();
  const enviarOs = useEnviarOsTaloes();
  const receberOs = useReceberTalaoOs();
  const [osImp, setOsImp] = useState<OsTaloes | null>(null);
  const [autoPrintFeito, setAutoPrintFeito] = useState(false);

  const seed = useMemo(() => (previa ? previaCompleta() : { ops: [] as TalaoOp[], osList: [] as OsTaloes[] }), [previa]);
  const [simOps, setSimOps] = useState<TalaoOp[]>(() => seed.ops);
  const [simOs, setSimOs] = useState<OsTaloes[]>(() => seed.osList);

  const opsBase = useMemo(() => {
    if (previa) return simOps;
    return completarComponentes(data ?? [], osRemoto);
  }, [previa, simOps, data, osRemoto]);
  const opsTodas = useTaloesTirasCorte(opsBase, !previa);

  const osList = previa ? simOs : osRemoto;
  const ops = useMemo(
    () => (pvFiltro ? opsTodas.filter((o) => o.pv === pvFiltro) : opsTodas),
    [opsTodas, pvFiltro],
  );
  const prestadores = previa
    ? PRESTADORES_PREVIA
    : contractors.filter((c) => c.active).map((c) => ({ id: c.id, name: c.name || c.trade_name || 'Prestador' }));

  const [weekStart, setWeekStart] = useState(() => weekStartISO(new Date()));
  const [setorRel, setSetorRel] = useState('__todos__');
  const filtroSetor = setorRel === '__todos__' ? null : setorRel;
  const relatorioPrevia = useMemo(() => {
    if (!previa) return null;
    const capacidades = opsTodas.flatMap((o) => o.stages.map((s) => ({ setor: s.name, meta_dia: 600 })));
    return montarRelatorioSemanal({ weekStart, ops: opsTodas, pointings: [], capacidades, setorFiltro: filtroSetor });
  }, [previa, opsTodas, weekStart, filtroSetor]);
  const remoto = useTaloesRelatorio(weekStart, opsTodas, filtroSetor, !previa && (podeGerenciar || aba === 'gerenciamento'));
  const relatorio = relatorioPrevia ?? remoto.data ?? null;

  /** Abre a janela de impressão (só lê; nada é gravado ao imprimir). */
  const setImp = (imp: Impressao) => {
    if (imp.tipo === 'os') { setOsImp(imp.os); return; }
    const extra: Record<string, string> = previa ? { previa: '1' } : {};
    const sel: SelecaoImpressao =
      imp.tipo === 'talao' ? { taloes: [codigoTalao(imp.op.op, imp.talaoN)] }
      : imp.tipo === 'op' ? { ops: [imp.op.op] }
      : imp.tipo === 'pedido' ? { pvs: [imp.pv] }
      : imp.tipo === 'selecao' ? imp.sel
      : {};
    if (imp.tipo === 'corte') {
      extra.tipo = 'corte';
      if (pvFiltro) sel.pvs = [pvFiltro];
    }
    abrirJanelaImpressao(urlImpressao(sel, extra));
  };

  // Link "Fichas dos talões" do pedido (?pv=…&imprimir=pedido): vai direto para a impressão do pedido.
  useEffect(() => {
    if (autoPrintFeito || previa) return;
    if (params.get('imprimir') !== 'pedido' || !pvFiltro) return;
    setAutoPrintFeito(true);
    const n = new URLSearchParams(params);
    n.delete('imprimir');
    setParams(n, { replace: true });
    window.location.assign(urlImpressao({ pvs: [pvFiltro] }));
  }, [autoPrintFeito, previa, params, pvFiltro, setParams]);

  if (osImp) return <ImpressaoOsPrint os={osImp} onVoltar={() => setOsImp(null)} />;

  const abas: { id: Aba; label: string }[] = [
    { id: 'chao', label: 'Chão de fábrica' },
    { id: 'os', label: 'Remessa · OS' },
    { id: 'montagem', label: 'Montagem' },
    ...(podeGerenciar || previa ? [{ id: 'gerenciamento' as const, label: 'Gerenciamento' }] : []),
  ];

  return (
    <div className="mx-auto max-w-[1600px] p-3 lg:p-5">
      <EditorialPageHeader
        sectionLabel="Produção · Chão de fábrica"
        title="Talões"
        description="Lançamento, remessa ao prestador (uma OS com os talões escolhidos), casamento na Montagem e relatório semanal para o dono e o encarregado — o mesmo fluxo no celular, iPad e computador."
      />
      <div className="mb-3 flex flex-wrap gap-1.5" role="tablist" aria-label="Visões de talões">
        {abas.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={aba === id}
            onClick={() => setAba(id)}
            className={`min-h-11 rounded-md border px-3 text-sm font-medium ${aba === id ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background'}`}
          >
            {label}
          </button>
        ))}
      </div>
      {error && !previa && (
        <div role="alert" className="mb-3 rounded-md bg-red-500/10 p-3 text-sm text-red-600">
          Não foi possível carregar os talões: {(error as Error).message}
        </div>
      )}
      {aba === 'chao' && (
        <>
          {!previa && !isLoading && !error && ops.length === 0 && (
            <div className="rounded-md border border-border bg-card p-4 text-sm text-muted-foreground">
              {pvFiltro
                ? `Nenhuma OP deste pedido (${pvFiltro}) com talões no momento.`
                : 'Nenhuma OP aberta com talões no momento.'}
            </div>
          )}
          {isLoading && !previa && <div className="text-sm text-muted-foreground">Carregando talões…</div>}
          {ops.length > 0 && (
            <TaloesView
              ops={ops}
              busy={!previa && apontar.isPending}
              aviso={previa ? PREVIA_AVISO : (pvFiltro ? `Mostrando só o pedido ${pvFiltro}.` : null)}
              atualizado={previa ? 'prévia · dados de 29/11/2026' : (dataUpdatedAt ? `atualizado ${new Date(dataUpdatedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : null)}
              onImprimirTalao={(op, talaoN) => setImp({ tipo: 'talao', op, talaoN })}
              onImprimirOp={(op) => setImp({ tipo: 'op', op })}
              onImprimirPedido={(pv) => setImp({ tipo: 'pedido', pv })}
              onImprimirCorte={() => setImp({ tipo: 'corte' })}
              onImprimirSelecao={(sel) => setImp({ tipo: 'selecao', sel })}
              onLancar={async (op, talao, stage, sizes) => {
                if (previa) {
                  setSimOps((curr) => aplicarLancamentoLocal(curr, talao.id, stage, sizes));
                  toast.success('Lançado na prévia (nada gravado)');
                  return;
                }
                const r = await apontar.mutateAsync({ lotId: talao.id, stageName: stage, sizes });
                if (r?.needs_confirmation) {
                  const msg = (r.warnings ?? []).map((w) => w.message).join('\n');
                  if (!window.confirm(`${msg}\n\nLançar mesmo assim?`)) return;
                  await apontar.mutateAsync({
                    lotId: talao.id, stageName: stage, sizes,
                    confirmedWarnings: (r.warnings ?? []).map((w) => w.code),
                  });
                }
                toast.success('Lançado');
              }}
            />
          )}
        </>
      )}
      {aba === 'os' && (
        <RemessaOsTaloes
          ops={ops}
          osList={osList}
          prestadores={prestadores}
          focoOp={focoOp}
          focoTalao={focoTalao}
          acao={acaoUrl}
          aviso={previa ? PREVIA_AVISO_OS : (prestadores.length === 0 ? 'Cadastre um prestador ativo para emitir a OS.' : null)}
          onImprimirOs={(os) => setImp({ tipo: 'os', os })}
          onEnviar={(prestador, lotIds) => {
            if (previa) {
              const r = aplicarEnvioLocal(simOs, simOps, prestador.name, lotIds);
              setSimOs(r.osList);
              setSimOps(r.ops);
              toast.success(`OS criada na prévia (${r.osList[0]?.os}) · nada gravado`);
              return;
            }
            void enviarOs.mutateAsync({ contractorId: prestador.id, lotIds });
          }}
          onReceber={(lotId) => {
            if (previa) {
              const r = aplicarRetornoLocal(simOs, simOps, lotId);
              setSimOs(r.osList);
              setSimOps(r.ops);
              toast.success('Volta conferida na prévia (nada gravado)');
              return;
            }
            void receberOs.mutateAsync(lotId);
          }}
        />
      )}
      {aba === 'montagem' && (
        <CasamentoMontagem ops={ops} osList={osList} aviso={previa ? PREVIA_AVISO : null} />
      )}
      {aba === 'gerenciamento' && (podeGerenciar || previa) && (
        <GerenciamentoTaloes
          ops={opsTodas}
          rel={relatorio}
          loading={remoto.isLoading}
          erro={remoto.error ? (remoto.error as Error).message : null}
          weekStart={weekStart}
          onWeekStart={setWeekStart}
          setor={setorRel}
          onSetor={setSetorRel}
        />
      )}
    </div>
  );
}
