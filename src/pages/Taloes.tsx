import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { EditorialPageHeader } from '@/components/layout/EditorialPageHeader';
import { TaloesView } from '@/components/taloes/TaloesView';
import { RemessaOsTaloes } from '@/components/taloes/RemessaOsTaloes';
import { CasamentoMontagem } from '@/components/taloes/CasamentoMontagem';
import { ImpressaoOsPrint } from '@/components/taloes/FichaOsTaloesPrintWork';
import { useTaloesPainel } from '@/hooks/useTaloes';
import { useTaloesTirasCorte } from '@/hooks/useCorteTiras';
import { useEnviarOsTaloes, useOsTaloesPainel, useReceberTalaoOs } from '@/hooks/useTaloesOs';
import { useContractors } from '@/hooks/useContractors';
import { completarComponentes } from '@/lib/taloesComponentes';
import {
  aplicarEnvioLocal, aplicarRetornoLocal,
  previaCompleta, PREVIA_AVISO, PREVIA_AVISO_OS,
} from '@/lib/taloesPrevia';
import { codigoTalao, type TalaoOp } from '@/lib/taloes';
import { abrirJanelaImpressao, urlImpressao, type SelecaoImpressao } from '@/lib/taloesImpressao';
import { urlFichaAcompanhamento } from '@/lib/fichaAcompanhamento';
import { RelatorioEncarregadoDialog } from '@/components/taloes/RelatorioEncarregadoDialog';
import { Button } from '@/components/ui/button';
import { ClipboardText } from '@phosphor-icons/react';
import type { OsTaloes } from '@/lib/taloesOs';
import { EtiquetasCartoesTaloes } from '@/components/taloes/EtiquetasCartoesTaloes';

type Aba = 'chao' | 'os' | 'montagem' | 'cartoes';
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
  const orderIdsParam = params.get('orderIds') || '';
  const orderIdsFiltro = useMemo(
    () => orderIdsParam.split(',').map((s) => s.trim()).filter(Boolean),
    [orderIdsParam],
  );
  const navigate = useNavigate();
  const abaRaw = (params.get('aba') as Aba | 'gerenciamento') || 'chao';
  const focoOp = params.get('op');
  const focoTalao = params.get('talao');
  const acaoUrl = params.get('acao');
  const aba: Aba = abaRaw === 'gerenciamento' ? 'chao' : abaRaw;
  const setAba = (next: Aba) => {
    const n = new URLSearchParams(params);
    n.set('aba', next);
    setParams(n, { replace: true });
  };

  // A Gestão virou rota própria (/producao/gestao). Links antigos da aba seguem funcionando.
  useEffect(() => {
    if (abaRaw !== 'gerenciamento') return;
    const n = new URLSearchParams(params);
    n.delete('aba');
    const qs = n.toString();
    navigate(`/producao/gestao${qs ? `?${qs}` : ''}`, { replace: true });
  }, [abaRaw, navigate, params]);

  const { data, isLoading, error, dataUpdatedAt } = useTaloesPainel(!previa);
  const { data: osRemoto = [] } = useOsTaloesPainel(!previa);
  const { data: contractors = [] } = useContractors();
  const enviarOs = useEnviarOsTaloes();
  const receberOs = useReceberTalaoOs();
  const [osImp, setOsImp] = useState<OsTaloes | null>(null);
  const [autoPrintFeito, setAutoPrintFeito] = useState(false);
  const [relatorioAberto, setRelatorioAberto] = useState(false);

  const seed = useMemo(() => (previa ? previaCompleta() : { ops: [] as TalaoOp[], osList: [] as OsTaloes[] }), [previa]);
  const [simOps, setSimOps] = useState<TalaoOp[]>(() => seed.ops);
  const [simOs, setSimOs] = useState<OsTaloes[]>(() => seed.osList);

  const opsBase = useMemo(() => {
    if (previa) return simOps;
    return completarComponentes(data ?? [], osRemoto);
  }, [previa, simOps, data, osRemoto]);
  const opsTodas = useTaloesTirasCorte(opsBase, !previa);

  const osList = previa ? simOs : osRemoto;
  const ops = useMemo(() => {
    let list = opsTodas;
    if (pvFiltro) list = list.filter((o) => o.pv === pvFiltro);
    if (orderIdsFiltro.length) list = list.filter((o) => orderIdsFiltro.includes(o.order_id));
    return list;
  }, [opsTodas, pvFiltro, orderIdsFiltro]);
  const prestadores = previa
    ? PRESTADORES_PREVIA
    : contractors.filter((c) => c.active).map((c) => ({ id: c.id, name: c.name || c.trade_name || 'Prestador' }));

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

  // Link "Fichas dos talões" do pedido (?imprimir=pedido): abre a prévia da impressão do pedido
  // (a prévia aparece sempre, mesmo com 1 talão) assim que a lista carrega.
  const previaDoPedido = !previa && params.get('imprimir') === 'pedido' && !!pvFiltro;
  useEffect(() => {
    if (autoPrintFeito || !previaDoPedido) return;
    setAutoPrintFeito(true);
    const n = new URLSearchParams(params);
    n.delete('imprimir');
    setParams(n, { replace: true });
  }, [autoPrintFeito, previaDoPedido, params, setParams]);
  const abrirPreviaAoCarregar = previaDoPedido || autoPrintFeito;

  if (osImp) return <ImpressaoOsPrint os={osImp} onVoltar={() => setOsImp(null)} />;

  const abas: { id: Aba; label: string }[] = [
    { id: 'chao', label: 'Talões e QR' },
    { id: 'os', label: 'Remessa · OS' },
    { id: 'montagem', label: 'Montagem' },
    { id: 'cartoes', label: 'Etiquetas e cartões' },
  ];

  return (
    <div className="mx-auto max-w-[1600px] p-3 lg:p-5">
      <EditorialPageHeader
        sectionLabel="Produção · Talões"
        title="Talões"
        description="Parte física e fixa: imprimir talões, bipar o QR e acompanhar a remessa. Lançar e apontar a produção fica em Gestão."
      />
      <div className="mb-3 flex items-center gap-1.5">
      <div className="-mx-3 flex min-w-0 flex-1 gap-1.5 overflow-x-auto px-3 sm:mx-0 sm:flex-wrap sm:px-0" role="tablist" aria-label="Visões de talões">
        {abas.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={aba === id}
            onClick={() => setAba(id)}
            className={`min-h-11 shrink-0 whitespace-nowrap rounded-md border px-3 text-sm font-medium ${aba === id ? 'border-foreground bg-foreground text-background' : 'border-border bg-background'}`}
          >
            {label}
          </button>
        ))}
      </div>
        {!previa && (
          <Button
            type="button"
            variant="outline"
            className="min-h-11 shrink-0 gap-1.5 px-3 sm:ml-auto"
            onClick={() => setRelatorioAberto(true)}
            data-acao="relatorio-encarregado"
            aria-label="Relatório do encarregado"
          >
            <ClipboardText className="h-4 w-4" aria-hidden />
            <span className="hidden sm:inline">Relatório do encarregado</span>
          </Button>
        )}
      </div>
      <RelatorioEncarregadoDialog open={relatorioAberto} onOpenChange={setRelatorioAberto} ops={opsTodas} />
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
                : orderIdsFiltro.length
                  ? 'Nenhuma das OPs do link tem talões no momento. As fichas de operador foram substituídas pelos talões.'
                  : 'Nenhuma OP aberta com talões no momento.'}
            </div>
          )}
          {isLoading && !previa && <div className="text-sm text-muted-foreground">Carregando talões…</div>}
          {ops.length > 0 && (
            <TaloesView
              ops={ops}
              aviso={previa ? PREVIA_AVISO : (pvFiltro ? `Mostrando só o pedido ${pvFiltro}.` : null)}
              atualizado={previa ? 'prévia · dados de 29/11/2026' : (dataUpdatedAt ? `atualizado ${new Date(dataUpdatedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : null)}
              onImprimirTalao={(op, talaoN) => setImp({ tipo: 'talao', op, talaoN })}
              onImprimirOp={(op) => setImp({ tipo: 'op', op })}
              onImprimirPedido={(pv) => setImp({ tipo: 'pedido', pv })}
              onFichaAcompanhamento={previa ? undefined : (pv, modo) => abrirJanelaImpressao(urlFichaAcompanhamento(pv, modo === 'pdf' ? { baixar: '1' } : {}))}
              onImprimirCorte={() => setImp({ tipo: 'corte' })}
              onImprimirSelecao={(sel) => setImp({ tipo: 'selecao', sel })}
              onMarcacaoFichas={(sel) => {
                const extra: Record<string, string> = { tipo: 'marcacao', ...(previa ? { previa: '1' } : {}) };
                abrirJanelaImpressao(urlImpressao(sel, extra));
              }}
              abrirPreviaAoCarregar={abrirPreviaAoCarregar}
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
      {aba === 'cartoes' && (
        <EtiquetasCartoesTaloes
          ops={ops}
          previa={previa}
          aviso={previa ? PREVIA_AVISO : (pvFiltro ? `Mostrando só o pedido ${pvFiltro}.` : null)}
        />
      )}
    </div>
  );
}
