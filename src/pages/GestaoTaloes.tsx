import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { EditorialPageHeader } from '@/components/layout/EditorialPageHeader';
import { GestaoLancamento } from '@/components/taloes/GestaoLancamento';
import { GerenciamentoTaloes } from '@/components/taloes/GerenciamentoTaloes';
import { useApontarTalao, useTaloesPainel } from '@/hooks/useTaloes';
import { useTaloesTirasCorte } from '@/hooks/useCorteTiras';
import { useOsTaloesPainel } from '@/hooks/useTaloesOs';
import { useAccessControl } from '@/hooks/useAccessControl';
import { completarComponentes, podeVerGerenciamentoTaloes } from '@/lib/taloesComponentes';
import { montarRelatorioSemanal } from '@/lib/taloesRelatorio';
import { weekStartISO } from '@/lib/purchaseProjectionWeekly';
import { useTaloesRelatorio } from '@/hooks/useTaloesRelatorio';
import { aplicarLancamentoLocal, previaCompleta, PREVIA_AVISO } from '@/lib/taloesPrevia';
import type { TalaoOp } from '@/lib/taloes';
import type { OsTaloes } from '@/lib/taloesOs';

/**
 * Gestão: lançamentos no sistema (como operador) + relatório semanal.
 * Rota própria (/producao/gestao), separada da parte física dos talões.
 */
export default function GestaoTaloes() {
  const [params, setParams] = useSearchParams();
  const previa = params.get('previa') === '1';
  const { isAdmin, roles } = useAccessControl();
  const podeGerenciar = podeVerGerenciamentoTaloes(roles, isAdmin);
  const setorUrl = params.get('setor') ?? '';

  const { data, isLoading, error } = useTaloesPainel(!previa);
  const { data: osRemoto = [] } = useOsTaloesPainel(!previa);
  const apontar = useApontarTalao();

  const seed = useMemo(() => (previa ? previaCompleta() : { ops: [] as TalaoOp[], osList: [] as OsTaloes[] }), [previa]);
  const [simOps, setSimOps] = useState<TalaoOp[]>(() => seed.ops);

  const opsBase = useMemo(() => {
    if (previa) return simOps;
    return completarComponentes(data ?? [], osRemoto);
  }, [previa, simOps, data, osRemoto]);
  const opsTodas = useTaloesTirasCorte(opsBase, !previa);

  const [weekStart, setWeekStart] = useState(() => weekStartISO(new Date()));
  const [setorRel, setSetorRel] = useState('__todos__');
  const [setorLancar, setSetorLancar] = useState(setorUrl);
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
  const remoto = useTaloesRelatorio(weekStart, opsTodas, filtroSetor, !previa && (podeGerenciar || previa));
  const relatorio = relatorioPrevia ?? remoto.data ?? null;

  if (!podeGerenciar && !previa) {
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
        sectionLabel="Produção · Gestão"
        title="Gestão"
        description="Lançamentos no próprio sistema, número a número, e o relatório semanal para o dono e o encarregado. A parte física (imprimir, bipar o QR, tickets) fica em Talões."
      />
      {error && !previa && (
        <div role="alert" className="mb-3 rounded-md bg-red-500/10 p-3 text-sm text-red-600">
          Não foi possível carregar os talões: {(error as Error).message}
        </div>
      )}
      {isLoading && !previa && <div className="mb-3 text-sm text-muted-foreground">Carregando…</div>}

      <div id="lancar-como-operador" className="mb-8">
        <GestaoLancamento
          ops={opsTodas}
          setorInicial={setorLancar}
          onSetor={setSetorLancarUrl}
          busy={!previa && apontar.isPending}
          aviso={previa ? PREVIA_AVISO : null}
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
      </div>

      <GerenciamentoTaloes
        ops={opsTodas}
        rel={relatorio}
        loading={remoto.isLoading}
        erro={remoto.error ? (remoto.error as Error).message : null}
        weekStart={weekStart}
        onWeekStart={setWeekStart}
        setor={setorRel}
        onSetor={setSetorRel}
        onLancarSetor={setSetorLancarUrl}
      />
    </div>
  );
}
