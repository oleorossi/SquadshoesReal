import { useEffect, useMemo, useState } from 'react';
import { CheckCircle, Printer, Truck } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { SearchInput } from '@/components/ui/search-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { codigoTalao, opTemSufixo, parseCodigoTalao } from '@/lib/taloes';
import { DestaqueCodigos } from '@/components/taloes/DestaqueCodigos';
import { itensDestaque } from '@/components/taloes/itensDestaque';
import { totaisOs, type OsTaloes, type ItemOsTalao } from '@/lib/taloesOs';
import type { Talao, TalaoOp } from '@/lib/taloes';

export interface PrestadorOpcao { id: string; name: string; }

export interface RemessaOsTaloesProps {
  ops: TalaoOp[];
  osList: OsTaloes[];
  prestadores: PrestadorOpcao[];
  onEnviar: (prestador: PrestadorOpcao, lotIds: string[], prazoVolta: string | null) => void;
  onReceber: (lotId: string) => void;
  onImprimirOs?: (os: OsTaloes) => void;
  aviso?: string | null;
  /** Deep link: OP e número do talão para posicionar a remessa/retorno. */
  focoOp?: string | null;
  focoTalao?: string | null;
  acao?: string | null;
}

/** Remessa/retorno: uma OS com os talões escolhidos. Mesmo fluxo no celular, iPad e computador. */
export function RemessaOsTaloes({ ops, osList, prestadores, onEnviar, onReceber, onImprimirOs, aviso, focoOp, focoTalao, acao: _acao }: RemessaOsTaloesProps) {
  const [prestadorId, setPrestadorId] = useState(prestadores[0]?.id ?? '');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [osFoco, setOsFoco] = useState<string | null>(osList[0]?.id ?? null);
  const [busca, setBusca] = useState('');
  const [focoAplicado, setFocoAplicado] = useState(false);

  useEffect(() => {
    if (focoAplicado) return;
    const op = (focoOp ?? '').trim();
    const n = Number(focoTalao);
    if (!op && !Number.isFinite(n)) return;
    const hit = osList
      .flatMap((o) => o.itens.map((i) => ({ os: o, item: i })))
      .find(({ item }) => {
        const opOk = !op || item.op === op || item.op.endsWith(op) || codigoTalao(item.op, item.n).startsWith(op);
        const nOk = !focoTalao || item.n === n;
        return opOk && nOk;
      });
    if (hit) {
      setOsFoco(hit.os.id);
      setBusca(codigoTalao(hit.item.op, hit.item.n));
      setFocoAplicado(true);
      return;
    }
    if (op) {
      const aEnviarHit = ops.flatMap((o) => o.lots.map((lot) => ({ op: o, talao: lot })))
        .find(({ op: o, talao }) => o.op === op || o.op.endsWith(op) || (Number.isFinite(n) && talao.n === n && o.op === op));
      if (aEnviarHit) {
        setSel(new Set([aEnviarHit.talao.id]));
        setFocoAplicado(true);
      }
    }
  }, [focoOp, focoTalao, focoAplicado, ops, osList]);

  const jaNaRua = useMemo(() => {

    const s = new Set<string>();
    for (const os of osList) for (const i of os.itens) if (i.status !== 'a_enviar') s.add(i.lotId);
    return s;
  }, [osList]);

  const aEnviar = useMemo(() => {
    const rows: { op: TalaoOp; talao: Talao }[] = [];
    for (const op of ops) {
      for (const t of op.lots) {
        if (t.cabedal?.modo !== 'prestador') continue;
        if (t.cabedal.status !== 'aguardando') continue;
        if (jaNaRua.has(t.id)) continue;
        rows.push({ op, talao: t });
      }
    }
    return rows;
  }, [ops, jaNaRua]);

  const toggle = (id: string) => setSel((cur) => {
    const n = new Set(cur);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });

  const paresSel = aEnviar.filter((r) => sel.has(r.talao.id)).reduce((s, r) => s + r.talao.quantity, 0);
  const osAtiva = osList.find((o) => o.id === osFoco) ?? osList[0] ?? null;

  const biparRetorno = () => {
    const p = parseCodigoTalao(busca);
    if (!p) return;
    const hit = osList.flatMap((o) => o.itens).find((i) => opTemSufixo(i.op, p.opSuffix) && i.n === p.n && i.status === 'enviado');
    if (hit) onReceber(hit.lotId);
    setBusca('');
  };

  return (
    <div className="flex flex-col gap-3">
      {aviso && <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-600">{aviso}</div>}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <section aria-label="Montar remessa" className="rounded-lg border border-border bg-card p-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide">Nova OS de remessa</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Escolha os talões inteiros desta remessa. Sai uma Ordem de Serviço única (OS-xxxxx) com todos eles.
          </p>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <div className="flex-1">
              <div className="text-xs text-muted-foreground">Prestador</div>
              <Select value={prestadorId} onValueChange={setPrestadorId}>
                <SelectTrigger className="mt-1 h-12 lg:h-10" aria-label="Prestador da OS">
                  <SelectValue placeholder="Escolher prestador" />
                </SelectTrigger>
                <SelectContent>
                  {prestadores.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="self-end text-sm">
              <span className="font-mono font-bold">{sel.size}</span> talões · {paresSel.toLocaleString('pt-BR')} pares
            </div>
          </div>
          <ul className="mt-3 max-h-80 space-y-1 overflow-auto">
            {aEnviar.length === 0 && <li className="text-sm text-muted-foreground">Nenhum talão de cabedal aguardando envio.</li>}
            {aEnviar.map(({ op, talao }) => (
              <li key={talao.id}>
                <label className="flex min-h-12 cursor-pointer items-center gap-2 rounded-md border border-border bg-background px-2 py-1.5">
                  <input type="checkbox" checked={sel.has(talao.id)} onChange={() => toggle(talao.id)} aria-label={`Incluir ${codigoTalao(op.op, talao.n)} na OS`} />
                  <div className="min-w-0 flex-1">
                    <DestaqueCodigos size="sm" items={itensDestaque(op, codigoTalao(op.op, talao.n))} />
                    <div className="mt-0.5 truncate text-[11px] text-muted-foreground">{talao.quantity} p</div>
                  </div>
                </label>
              </li>
            ))}
          </ul>
          <Button
            className="mt-3 h-14 w-full text-base lg:h-11"
            disabled={!prestadorId || sel.size === 0}
            onClick={() => {
              const p = prestadores.find((x) => x.id === prestadorId);
              if (!p) return;
              onEnviar(p, [...sel], null);
              setSel(new Set());
            }}
          >
            <Truck className="mr-1 h-4 w-4" aria-hidden />
            Criar OS e enviar {sel.size} talões
          </Button>
        </section>

        <section aria-label="Conferência de retorno" className="rounded-lg border border-border bg-card p-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide">Retorno por OS</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Confira talão a talão contra a OS: enviado, voltou, falta. O cabedal volta no mesmo QR.
          </p>
          <div className="mt-3 flex gap-2">
            <SearchInput
              className="flex-1"
              inputClassName="h-12 text-base lg:h-10 lg:text-sm"
              value={busca}
              onChange={setBusca}
              onKeyDown={(e) => { if (e.key === 'Enter') biparRetorno(); }}
              placeholder="Bipar o QR do talão que voltou"
              aria-label="Bipar o QR do talão que voltou"
              hideHint
            />
            <Button className="h-12 lg:h-10" onClick={biparRetorno}>Conferir</Button>
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {osList.map((os) => {
              const t = totaisOs(os);
              const on = osAtiva?.id === os.id;
              return (
                <button
                  key={os.id}
                  type="button"
                  onClick={() => setOsFoco(os.id)}
                  className={`min-h-14 rounded-md border px-3 py-1.5 text-left ${on ? 'border-primary bg-primary/5' : 'border-border bg-background'}`}
                >
                  <div className="font-mono text-sm font-bold">{os.os}</div>
                  <div className="text-[11px] text-muted-foreground">{os.prestador}</div>
                  <div className="text-[11px]">falta {t.falta}/{t.enviados}</div>
                </button>
              );
            })}
          </div>
          {osAtiva && <PainelOs os={osAtiva} onReceber={onReceber} onImprimir={onImprimirOs} />}
        </section>
      </div>
    </div>
  );
}

function PainelOs({ os, onReceber, onImprimir }: { os: OsTaloes; onReceber: (id: string) => void; onImprimir?: (os: OsTaloes) => void }) {
  const t = totaisOs(os);
  return (
    <div className="mt-3 rounded-md border border-border p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="font-mono text-2xl font-bold">{os.os}</div>
          <div className="text-sm text-muted-foreground">{os.prestador} · enviada {os.enviadaEm ?? '—'} · volta {os.prazoVolta ?? '—'}</div>
        </div>
        {onImprimir && (
          <Button variant="outline" size="sm" className="h-10" onClick={() => onImprimir(os)}>
            <Printer className="mr-1 h-4 w-4" aria-hidden /> Ficha da OS
          </Button>
        )}
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2 text-center">
        <Contador label="Enviados" valor={t.enviados} detalhe={`${t.paresEnviados} p`} />
        <Contador label="Voltaram" valor={t.voltaram} detalhe={`${t.paresVoltaram} p`} />
        <Contador label="Falta" valor={t.falta} detalhe={`${t.paresFalta} p`} destaque />
      </div>
      <ul className="mt-3 space-y-1.5">
        {os.itens.map((i) => (
          <li key={i.lotId} className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-2 py-2">
            <div className="min-w-0">
              <DestaqueCodigos size="sm" items={itensDestaque(i, codigoTalao(i.op, i.n))} />
              <div className="mt-0.5 truncate text-[11px] text-muted-foreground">{i.quantity} p</div>
            </div>
            {i.status === 'retornado' ? (
              <span className="shrink-0 text-xs font-semibold text-emerald-600">voltou</span>
            ) : (
              <Button type="button" size="sm" className="h-11 shrink-0 lg:h-9" onClick={() => onReceber(i.lotId)}>
                <CheckCircle className="mr-1 h-4 w-4" aria-hidden /> Conferir volta
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Contador({ label, valor, detalhe, destaque }: { label: string; valor: number; detalhe?: string; destaque?: boolean }) {
  return (
    <div className={`rounded-md border p-2 ${destaque ? 'border-primary bg-primary/5' : 'border-border bg-background'}`}>
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="font-mono text-2xl font-bold leading-tight">{valor}</div>
      {detalhe && <div className="text-[10px] text-muted-foreground">{detalhe}</div>}
    </div>
  );
}
