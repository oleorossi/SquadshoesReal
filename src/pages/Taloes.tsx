import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { EditorialPageHeader } from '@/components/layout/EditorialPageHeader';
import { Button } from '@/components/ui/button';
import { TaloesView } from '@/components/taloes/TaloesView';
import { FichaCorteSemanaPrint, FichasTalaoPrint } from '@/components/taloes/FichasTalaoPrintWork';
import { RemessaOsTaloes } from '@/components/taloes/RemessaOsTaloes';
import { CasamentoMontagem } from '@/components/taloes/CasamentoMontagem';
import { FichaOsTaloesPrint } from '@/components/taloes/FichaOsTaloesPrintWork';
import { useApontarTalao, useTaloesPainel } from '@/hooks/useTaloes';
import {
  aplicarEnvioLocal, aplicarLancamentoLocal, aplicarRetornoLocal,
  opsPrevia, previaCompleta, PREVIA_AVISO, PREVIA_AVISO_OS,
} from '@/lib/taloesPrevia';
import type { TalaoOp } from '@/lib/taloes';
import type { OsTaloes } from '@/lib/taloesOs';

type Aba = 'chao' | 'os' | 'montagem';
type Impressao =
  | { tipo: 'op'; op: TalaoOp }
  | { tipo: 'corte' }
  | { tipo: 'os'; os: OsTaloes }
  | null;

const PRESTADORES_PREVIA = ['PATRÍCIA', 'MARCO', 'Claudio', 'Silvio', 'Seu nego'];

export default function Taloes() {
  const [params, setParams] = useSearchParams();
  const previa = params.get('previa') === '1';
  const aba = (params.get('aba') as Aba) || 'chao';
  const setAba = (next: Aba) => {
    const n = new URLSearchParams(params);
    n.set('aba', next);
    setParams(n, { replace: true });
  };
  const { data, isLoading, error, dataUpdatedAt } = useTaloesPainel(!previa);
  const apontar = useApontarTalao();
  const [imp, setImp] = useState<Impressao>(null);
  const seed = useMemo(() => (previa ? previaCompleta() : { ops: [] as TalaoOp[], osList: [] as OsTaloes[] }), [previa]);
  const [simOps, setSimOps] = useState<TalaoOp[]>(() => seed.ops);
  const [simOs, setSimOs] = useState<OsTaloes[]>(() => seed.osList);
  const ops = useMemo(() => (previa ? simOps : (data ?? [])), [previa, simOps, data]);
  const osList = previa ? simOs : [];

  if (imp) {
    return (
      <div className="p-3">
        <div className="mb-3 flex gap-2 print:hidden">
          <Button onClick={() => window.print()}>Imprimir</Button>
          <Button variant="outline" onClick={() => setImp(null)}>Voltar</Button>
        </div>
        {imp.tipo === 'op' && <FichasTalaoPrint op={imp.op} />}
        {imp.tipo === 'corte' && <FichaCorteSemanaPrint ops={ops} titulo="Corte · talões abertos" />}
        {imp.tipo === 'os' && <FichaOsTaloesPrint os={imp.os} />}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1600px] p-3 lg:p-5">
      <EditorialPageHeader
        sectionLabel="Produção · Chão de fábrica"
        title="Talões"
        description="Lançamento, remessa ao prestador (uma OS com os talões escolhidos) e casamento na Montagem — o mesmo fluxo no celular, iPad e computador."
      />
      <div className="mb-3 flex flex-wrap gap-1.5" role="tablist" aria-label="Visões de talões">
        {([
          ['chao', 'Chão de fábrica'],
          ['os', 'Remessa · OS'],
          ['montagem', 'Montagem'],
        ] as const).map(([id, label]) => (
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
              Nenhuma OP aberta com talões. Os talões são gerados automaticamente só para as OPs novas (acima de 120 pares). As OPs que já estavam abertas continuam no fluxo atual.
            </div>
          )}
          {isLoading && !previa && <div className="text-sm text-muted-foreground">Carregando talões…</div>}
          {ops.length > 0 && (
            <TaloesView
              ops={ops}
              busy={!previa && apontar.isPending}
              aviso={previa ? PREVIA_AVISO : null}
              atualizado={previa ? 'prévia · dados de 29/11/2026' : (dataUpdatedAt ? `atualizado ${new Date(dataUpdatedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : null)}
              onImprimirOp={(op) => setImp({ tipo: 'op', op })}
              onImprimirCorte={() => setImp({ tipo: 'corte' })}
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
        previa ? (
          <RemessaOsTaloes
            ops={ops}
            osList={osList}
            prestadores={PRESTADORES_PREVIA}
            aviso={PREVIA_AVISO_OS}
            onImprimirOs={(os) => setImp({ tipo: 'os', os })}
            onEnviar={(prestador, lotIds) => {
              const r = aplicarEnvioLocal(simOs, simOps, prestador, lotIds);
              setSimOs(r.osList);
              setSimOps(r.ops);
              toast.success(`OS criada na prévia (${r.osList[0]?.os}) · nada gravado`);
            }}
            onReceber={(lotId) => {
              const r = aplicarRetornoLocal(simOs, simOps, lotId);
              setSimOs(r.osList);
              setSimOps(r.ops);
              toast.success('Volta conferida na prévia (nada gravado)');
            }}
          />
        ) : (
          <div className="rounded-md border border-border bg-card p-4 text-sm text-muted-foreground">
            A remessa por OS de talões entra para as OPs novas, depois da aprovação. Os lotes já existentes do Ateliê (LOTE-00004 e os demais) continuam no fluxo atual, sem alteração.
          </div>
        )
      )}
      {aba === 'montagem' && (
        previa ? (
          <CasamentoMontagem ops={ops} osList={osList} aviso={PREVIA_AVISO} />
        ) : (
          <div className="rounded-md border border-border bg-card p-4 text-sm text-muted-foreground">
            O casamento palmilha + solado + cabedal na Montagem aparece quando houver talões de OPs novas.
          </div>
        )
      )}
    </div>
  );
}
