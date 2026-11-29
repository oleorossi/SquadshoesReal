import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { EditorialPageHeader } from '@/components/layout/EditorialPageHeader';
import { Button } from '@/components/ui/button';
import { TaloesView } from '@/components/taloes/TaloesView';
import { FichaCorteSemanaPrint, FichasTalaoPrint } from '@/components/taloes/FichasTalaoPrintWork';
import { useApontarTalao, useTaloesPainel } from '@/hooks/useTaloes';
import { aplicarLancamentoLocal, opsPrevia, PREVIA_AVISO } from '@/lib/taloesPrevia';
import type { TalaoOp } from '@/lib/taloes';

type Impressao = { tipo: 'op'; op: TalaoOp } | { tipo: 'corte' } | null;

export default function Taloes() {
  const [params] = useSearchParams();
  const previa = params.get('previa') === '1';
  const { data, isLoading, error, dataUpdatedAt } = useTaloesPainel(!previa);
  const apontar = useApontarTalao();
  const [imp, setImp] = useState<Impressao>(null);
  const [simOps, setSimOps] = useState<TalaoOp[]>(() => (previa ? opsPrevia() : []));
  const ops = useMemo(() => (previa ? simOps : (data ?? [])), [previa, simOps, data]);

  if (imp) {
    return (
      <div className="p-3">
        <div className="mb-3 flex gap-2 print:hidden">
          <Button onClick={() => window.print()}>Imprimir</Button>
          <Button variant="outline" onClick={() => setImp(null)}>Voltar</Button>
        </div>
        {imp.tipo === 'op' ? <FichasTalaoPrint op={imp.op} /> : <FichaCorteSemanaPrint ops={ops} titulo="Corte · talões abertos" />}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1600px] p-3 lg:p-5">
      <EditorialPageHeader
        sectionLabel="Produção · Chão de fábrica"
        title="Talões"
        description="Gestão de todos os setores e lançamento por talão — o mesmo fluxo no celular, iPad e computador."
      />
      {error && !previa && (
        <div role="alert" className="mb-3 rounded-md bg-red-500/10 p-3 text-sm text-red-600">
          Não foi possível carregar os talões: {(error as Error).message}
        </div>
      )}
      {!previa && !isLoading && !error && ops.length === 0 && (
        <div className="rounded-md border border-border bg-card p-4 text-sm text-muted-foreground">
          Nenhuma OP aberta com talões. Os talões são gerados automaticamente só para as OPs novas (acima de 120 pares). As OPs que já estavam abertas continuam no fluxo atual.
        </div>
      )}
      {isLoading && !previa && (
        <div className="text-sm text-muted-foreground">Carregando talões…</div>
      )}
      {ops.length > 0 && (
        <TaloesView
          ops={ops}
          busy={!previa && apontar.isPending}
          aviso={previa ? PREVIA_AVISO : null}
          atualizado={
            previa
              ? 'prévia · dados de 29/11/2026'
              : (dataUpdatedAt
                ? `atualizado ${new Date(dataUpdatedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
                : null)
          }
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
                lotId: talao.id,
                stageName: stage,
                sizes,
                confirmedWarnings: (r.warnings ?? []).map((w) => w.code),
              });
            }
            toast.success('Lançado');
          }}
        />
      )}
    </div>
  );
}
