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
 * Gestão: lançar produção por setor → ref/cor → número (relatório semanal recolhido).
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
  const [lancando, setLancando] = useState(false);
  const [relAberto, setRelAberto] = useState(params.get('rel') === '1');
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
        description="Lance a produção de cada setor por ref, cor e número. A tela mostra só o que falta."
      />
      {error && !previa && (
        <div role="alert" className="mb-3 rounded-md bg-red-500/10 p-3 text-sm text-red-600">
          Não foi possível carregar os talões: {(error as Error).message}
        </div>
      )}
      {isLoading && !previa && <div className="mb-3 text-sm text-muted-foreground">Carregando…</div>}

      <div id="lancar-producao" className="mb-6 scroll-mt-3">
        <GestaoLancamento
          ops={opsTodas}
          setorInicial={setorLancar}
          onSetor={setSetorLancarUrl}
          busy={!previa && (apontar.isPending || lancando)}
          aviso={previa ? PREVIA_AVISO : null}
          onLancar={async (setor, linha, partes) => {
            const total = partes.reduce((s, p) => s + Object.values(p.sizes).reduce((a, b) => a + b, 0), 0);
            if (previa) {
              setSimOps((curr) => partes.reduce((acc, p) => aplicarLancamentoLocal(acc, p.talao.id, setor, p.sizes), curr));
              toast.success(`Lançado na prévia: ${total} pares de ${linha.ref} · ${linha.color} (nada gravado)`);
              return;
            }
            setLancando(true);
            let feitos = 0;
            try {
              for (const p of partes) {
                const r = await apontar.mutateAsync({ lotId: p.talao.id, stageName: setor, sizes: p.sizes });
                if (r?.needs_confirmation) {
                  const msg = (r.warnings ?? []).map((w) => w.message).join('\n');
                  if (!window.confirm(`${msg}\n\nLançar mesmo assim?`)) break;
                  await apontar.mutateAsync({
                    lotId: p.talao.id, stageName: setor, sizes: p.sizes,
                    confirmedWarnings: (r.warnings ?? []).map((w) => w.code),
                  });
                }
                feitos += Object.values(p.sizes).reduce((a, b) => a + b, 0);
              }
            } finally {
              setLancando(false);
            }
            if (feitos > 0) toast.success(`Lançado: ${feitos} pares de ${linha.ref} · ${linha.color} em ${setor}`);
            if (feitos < total) throw new Error(`Lançados ${feitos} de ${total} pares. Confira o saldo antes de lançar de novo.`);
          }}
        />
      </div>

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
          setSetorLancarUrl(setor);
          document.getElementById('lancar-producao')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }}
      />
          </div>
        )}
      </details>
    </div>
  );
}
