import { useMemo, useState } from 'react';
import { codigoTalao, pedidoCliente, type TalaoOp } from '@/lib/taloes';
import { DestaqueCodigos } from '@/components/taloes/DestaqueCodigos';
import { casamentoTalao, resumoCasamento, type OsTaloes, type StatusComponente } from '@/lib/taloesOs';

interface Props {
  ops: TalaoOp[];
  osList: OsTaloes[];
  aviso?: string | null;
}

const FILTROS = [
  { id: 'todos', label: 'Todos' },
  { id: 'completos', label: 'Completos' },
  { id: 'aguardando', label: 'Aguardando componente' },
] as const;

/** Casamento na Montagem: palmilha + solado + cabedal do MESMO talão (mesmo QR). */
export function CasamentoMontagem({ ops, osList, aviso }: Props) {
  const [filtro, setFiltro] = useState<(typeof FILTROS)[number]['id']>('todos');
  const resumo = useMemo(() => resumoCasamento(ops, osList), [ops, osList]);
  const lista = resumo.itens.filter((c) => {
    if (filtro === 'completos') return c.completo;
    if (filtro === 'aguardando') return !c.completo;
    return true;
  }).slice().sort((a, b) => {
    const rank = (c: typeof a) => (c.cabedal === 'na_rua' ? 0 : c.completo ? 1 : 2);
    return rank(a) - rank(b) || a.op.op.localeCompare(b.op.op) || a.talao.n - b.talao.n;
  });

  return (
    <div className="flex flex-col gap-3">
      {aviso && <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-600">{aviso}</div>}
      <p className="text-sm text-muted-foreground">
        Palmilha e solado já entram em talão de 10 fichas. O cabedal do prestador volta no mesmo código/QR para casar os três na Montagem, talão a talão.
      </p>
      <div className="grid grid-cols-3 gap-2">
        <Kpi label="Talões" valor={resumo.total} />
        <Kpi label="Completos" valor={resumo.completos} ok />
        <Kpi label="Aguardando" valor={resumo.aguardando} />
      </div>
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filtro do casamento">
        {FILTROS.map((f) => (
          <button
            key={f.id}
            type="button"
            role="tab"
            aria-selected={filtro === f.id}
            onClick={() => setFiltro(f.id)}
            className={`min-h-11 rounded-md border px-3 text-sm ${filtro === f.id ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background'}`}
          >
            {f.label}
          </button>
        ))}
      </div>
      <ul className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
        {lista.map((c) => (
          <li key={c.talao.id} className={`rounded-lg border p-3 ${c.completo ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-border bg-card'}`}>
            <div className="flex items-start justify-between gap-2">
              <DestaqueCodigos size="sm" items={[
                { label: 'Ped. cliente', value: pedidoCliente(c.op) },
                { label: 'Nosso pedido', value: c.op.pv },
                { label: 'OP', value: c.op.op },
                { label: 'Talão', value: codigoTalao(c.op.op, c.talao.n) },
              ]} />
              <span className={`shrink-0 text-xs font-semibold ${c.completo ? 'text-emerald-600' : 'text-amber-600'}`}>
                {c.completo ? 'Talão completo' : 'Aguardando componente'}
              </span>
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              {c.op.ref} {c.op.color} · {c.talao.quantity} p
            </div>
            <div className="mt-2 grid grid-cols-3 gap-1.5">
              <Peca nome="Palmilha" status={c.palmilha} />
              <Peca nome="Solado" status={c.solado} />
              <Peca nome="Cabedal" status={c.cabedal} extra={c.cabedal === 'na_rua' ? `${c.prestador ?? ''} ${c.os ?? ''}`.trim() : c.cabedalModo === 'prestador' ? 'prestador' : 'interno'} />
            </div>
            {!c.completo && (
              <ul className="mt-2 space-y-0.5 text-[11px] text-amber-600">
                {c.aguardando.map((a) => <li key={a.componente}>{a.detalhe}</li>)}
              </ul>
            )}
            {c.completo && <p className="mt-2 text-[11px] text-emerald-600">Pronto para montar (bloco de 10 fichas = 1 talão).</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Kpi({ label, valor, ok }: { label: string; valor: number; ok?: boolean }) {
  return (
    <div className={`rounded-md border p-2 ${ok ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-border bg-card'}`}>
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={`font-mono text-2xl font-bold ${ok ? 'text-emerald-600' : ''}`}>{valor}</div>
    </div>
  );
}

function Peca({ nome, status, extra }: { nome: string; status: StatusComponente; extra?: string }) {
  const cls = status === 'pronto'
    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600'
    : status === 'na_rua'
      ? 'border-amber-500/40 bg-amber-500/10 text-amber-600'
      : 'border-border bg-muted/40 text-muted-foreground';
  const label = status === 'pronto' ? 'pronto' : status === 'na_rua' ? 'na rua' : 'falta';
  return (
    <div className={`rounded-md border p-1.5 text-center ${cls}`}>
      <div className="text-[10px] font-semibold uppercase tracking-wide">{nome}</div>
      <div className="text-xs font-bold">{label}</div>
      {extra && <div className="truncate text-[10px]">{extra}</div>}
    </div>
  );
}
