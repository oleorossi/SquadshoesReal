import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, CaretRight, Check } from '@phosphor-icons/react';
import { SearchInput } from '@/components/ui/search-input';
import { FeitoFalta } from '@/components/taloes/FeitoFalta';
import { LinhaRazaoSocial } from '@/components/taloes/LinhaRazaoSocial';
import { GradePedido } from '@/components/taloes/GradePedido';
import { useMinWidth } from '@/hooks/useMinWidth';
import { useOrderPointings } from '@/hooks/useOrderPointings';
import { diasAtraso } from '@/lib/gestaoLancamento';
import { gradeDaFichaOp, gradeRefCor, progressoOp, comUnidade } from '@/lib/gestaoProgresso';
import { chaveLancamento } from '@/lib/gestaoLancamento';
import { montarFluxo, opsParaFluxo, setorAtualDaOp, type PassoFluxo } from '@/lib/fluxoSetores';
import { sortSizes, type Grade, type TalaoOp } from '@/lib/taloes';

interface Props {
  ops: TalaoOp[];
  carregando?: boolean;
  acaoOp?: (op: TalaoOp) => React.ReactNode;
}

const quandoFmt = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const opCurta = (op: string) => op.replace(/^OP-\d{4}-/, '');
const gradeTexto = (g: Grade | null | undefined) =>
  g ? sortSizes(Object.keys(g).filter((k) => Number(g[k]) !== 0)).map((k) => `${k}: ${comUnidade(Number(g[k]), 'pares')}`).join(' · ') : '';

/**
 * Gestão › Fluxo: o passo a passo de uma OP (ou de um talão) de um setor ao outro — quanto cada setor
 * já fez (feito/falta, com o total), o que o setor anterior liberou, o saldo, e cada lançamento
 * (quando, quem, quantidade por número). Só leitura; os dados são os mesmos do Lançar e do Kanban.
 */
export function FluxoSetores({ ops, carregando, acaoOp }: Props) {
  const lado = useMinWidth(1024);
  const [busca, setBusca] = useState('');
  const [selId, setSelId] = useState<string | null>(null);
  const lista = useMemo(() => opsParaFluxo(ops, busca), [ops, busca]);
  const selecionada = lista.find((o) => o.order_id === selId) ?? (lado ? lista[0] ?? null : null);

  return (
    <section aria-label="Fluxo entre setores" className="flex flex-col gap-3" data-fluxo-setores="1">
      <div className={lado ? 'grid grid-cols-[minmax(19rem,24rem)_minmax(0,1fr)] items-start gap-4' : ''}>
        <div className={!lado && selecionada ? 'hidden' : 'flex flex-col gap-2'}>
          <SearchInput
            inputClassName="h-12 text-base md:h-12 lg:h-11 lg:text-sm"
            value={busca}
            onChange={setBusca}
            placeholder="Buscar OP, PV, ref, cor ou cliente"
            aria-label="Buscar OP"
            hideHint
          />
          {carregando && <div className="text-sm text-muted-foreground">Carregando…</div>}
          {!carregando && lista.length === 0 && (
            <div className="rounded-md border border-border bg-card p-4 text-sm text-muted-foreground">
              {busca.trim() ? `Nenhuma OP para “${busca.trim()}”.` : 'Nenhuma OP aberta com talões.'}
            </div>
          )}
          <div className={`flex flex-col gap-2 ${lado ? 'max-h-[calc(100dvh-16rem)] overflow-y-auto pr-1' : ''}`} data-lista-fluxo="1">
            {lista.map((op) => (
              <CartaoOp key={op.order_id} op={op} ativa={selecionada?.order_id === op.order_id} onEscolher={() => setSelId(op.order_id)} />
            ))}
          </div>
        </div>

        {selecionada && (
          <div className="min-w-0">
            {!lado && (
              <button type="button" onClick={() => setSelId(null)} className="mb-2 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium underline underline-offset-4">
                <ArrowLeft className="h-4 w-4" aria-hidden /> Voltar às OPs
              </button>
            )}
            <DetalheFluxo key={selecionada.order_id} op={selecionada} acao={acaoOp?.(selecionada)} />
          </div>
        )}
      </div>
    </section>
  );
}

function CartaoOp({ op, ativa, onEscolher }: { op: TalaoOp; ativa: boolean; onEscolher: () => void }) {
  const atual = setorAtualDaOp(op);
  const prog = atual ? progressoOp(op, atual) : null;
  const atraso = diasAtraso(op.deadline);
  return (
    <button
      type="button"
      onClick={onEscolher}
      aria-pressed={ativa}
      data-op-fluxo={op.op}
      className={`flex min-h-[4.5rem] w-full items-center gap-2 rounded-lg border p-3 text-left ${ativa ? 'border-2 border-foreground bg-muted' : 'border-border bg-card'}`}
    >
      <div className="min-w-0 flex-1">
        <div className="font-mono text-sm font-bold leading-tight">{opCurta(op.op)} · {op.pv}</div>
        <div className="truncate text-sm font-semibold">{op.ref} · {op.color}</div>
        <LinhaRazaoSocial ops={[op]} />
        <div className="truncate text-xs text-muted-foreground">
          {atual ? `agora em ${atual}` : 'todos os setores concluídos'}{atraso > 0 ? ` · atrasada ${atraso} d` : ''}
        </div>
      </div>
      {prog && prog.fichas.total > 0 && <FeitoFalta prog={prog.fichas} size="sm" semLegenda className="w-36 shrink-0" />}
      <CaretRight className="h-4 w-4 shrink-0 lg:hidden" aria-hidden />
    </button>
  );
}

function DetalheFluxo({ op, acao }: { op: TalaoOp; acao?: React.ReactNode }) {
  const [talaoId, setTalaoId] = useState<string | null>(null);
  const { data: pointings = [], isLoading } = useOrderPointings(op.order_id);
  useEffect(() => { setTalaoId(null); }, [op.order_id]);
  const passos = useMemo(() => montarFluxo(op, pointings, talaoId), [op, pointings, talaoId]);
  const atual = passos.find((p) => p.estado === 'andamento') ?? passos[passos.length - 1];
  const opRecorte = useMemo(() => ({ ...op, lots: talaoId ? op.lots.filter((l) => l.id === talaoId) : op.lots }), [op, talaoId]);
  const celulas = atual ? gradeRefCor([opRecorte], atual.setor, chaveLancamento(opRecorte)) : [];
  const atraso = diasAtraso(op.deadline);
  const lotes = op.lots.filter((l) => l.status !== 'cancelled');
  return (
    <div className="flex flex-col gap-3" data-fluxo-detalhe={op.op}>
      <header className="rounded-lg border border-border bg-card p-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="font-mono text-xl font-bold leading-tight">{opCurta(op.op)} <span className="text-muted-foreground">· {op.pv}</span></div>
            <div className="text-base font-semibold">{op.ref} · {op.color}</div>
            {acao ? <div className="mt-2">{acao}</div> : null}
            <div className="text-xs text-muted-foreground">
              {[op.client, op.pedido_cliente ? `pedido ${op.pedido_cliente}` : null, op.deadline ? `prazo ${op.deadline.split('-').reverse().join('/')}` : null].filter(Boolean).join(' · ')}
              {atraso > 0 ? ` · atrasada ${atraso} d` : ''}
            </div>
          </div>
          {atual && atual.fichas.total > 0 && (
            <div className="w-44">
              <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{atual.setor}</div>
              <FeitoFalta prog={atual.fichas} size="lg" className="w-44" />
            </div>
          )}
        </div>
        {lotes.length > 1 && (
          <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Recorte do fluxo">
            <button type="button" aria-pressed={talaoId === null} onClick={() => setTalaoId(null)} data-recorte="op"
              className={`min-h-11 rounded-md border px-3 text-sm font-semibold ${talaoId === null ? 'border-foreground bg-foreground text-background' : 'border-border bg-background'}`}>
              OP inteira
            </button>
            {lotes.map((l) => (
              <button key={l.id} type="button" aria-pressed={talaoId === l.id} onClick={() => setTalaoId(l.id)} data-recorte={`t${l.n}`}
                className={`min-h-11 min-w-11 rounded-md border px-3 font-mono text-sm font-semibold ${talaoId === l.id ? 'border-foreground bg-foreground text-background' : 'border-border bg-background'}`}>
                T{l.n}
              </button>
            ))}
          </div>
        )}
      </header>

      {celulas.length > 0 && <GradePedido celulas={celulas} fichas={atual?.fichas} ficha={gradeDaFichaOp(op)} titulo={`Grade em ${atual?.setor} · feito/total por número${talaoId ? ' · talão' : ''}`} />}

      <ol className="flex flex-col gap-0" aria-label="Passo a passo entre setores" data-passos-fluxo="1">
        {passos.map((p, i) => <Passo key={p.setor} passo={p} ultimo={i === passos.length - 1} carregandoLanc={isLoading} />)}
      </ol>
    </div>
  );
}

const ROTULO_ESTADO = { concluido: 'concluído', andamento: 'em andamento', aguardando: 'aguardando' } as const;

function Passo({ passo, ultimo, carregandoLanc }: { passo: PassoFluxo; ultimo: boolean; carregandoLanc: boolean }) {
  const feitoComNumero = gradeTexto(passo.porNumero);
  const cor = passo.estado === 'concluido' ? 'bg-emerald-500 text-white' : passo.estado === 'andamento' ? 'bg-foreground text-background' : 'bg-muted text-muted-foreground';
  return (
    <li className="flex gap-3" data-passo={passo.setor} data-estado={passo.estado}>
      <div className="flex flex-col items-center">
        <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold ${cor}`} aria-hidden>
          {passo.estado === 'concluido' ? <Check className="h-5 w-5" weight="bold" /> : passo.ordem}
        </div>
        {!ultimo && <div className="my-1 w-0.5 flex-1 bg-border" />}
      </div>
      <div className={`min-w-0 flex-1 ${ultimo ? '' : 'pb-4'}`}>
        <div className={`rounded-lg border bg-card p-3 ${passo.estado === 'andamento' ? 'border-foreground' : 'border-border'}`}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-base font-bold leading-tight">{passo.setor}</div>
              <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{ROTULO_ESTADO[passo.estado]}</div>
            </div>
            {passo.fichas.total > 0
              ? <FeitoFalta prog={passo.fichas} size="md" className="w-40 shrink-0" />
              : <FeitoFalta prog={passo.pares} unidade="p" size="md" className="w-40 shrink-0" />}
          </div>
          {passo.recebido !== null && passo.setorAnterior && (
            <div className="mt-2 text-sm" data-recebido>
              <span className="text-muted-foreground">Recebeu de {passo.setorAnterior}:</span> <b className="font-mono">{comUnidade(passo.recebido, 'pares')}</b>
              {passo.saldo !== null && <> · <span className="text-muted-foreground">saldo aqui:</span> <b className="font-mono">{comUnidade(passo.saldo, 'pares')}</b></>}
            </div>
          )}
          {passo.feitoDaEtapa && (
            <div className="mt-1 text-xs text-muted-foreground" data-feito-etapa>Feito registrado pelo setor no total da OP (sem detalhe por talão/número).</div>
          )}
          {feitoComNumero && (
            <div className="mt-1 break-words font-mono text-xs text-muted-foreground" data-por-numero>feito por número: {feitoComNumero}</div>
          )}
          <details className="mt-2" open={passo.estado === 'andamento'}>
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 text-sm font-semibold underline-offset-4 hover:underline">
              {carregandoLanc ? 'Lançamentos…' : `${passo.lancamentos.length} ${passo.lancamentos.length === 1 ? 'lançamento' : 'lançamentos'}`}
            </summary>
            {passo.lancamentos.length === 0 && !carregandoLanc && (
              <div className="pb-2 text-xs text-muted-foreground">Sem lançamento registrado (OP antiga ou setor fechado pela tela do setor).</div>
            )}
            <ul className="flex flex-col divide-y divide-border">
              {passo.lancamentos.map((l) => (
                <li key={l.id} className="py-1.5 text-sm" data-lancamento>
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-mono text-xs text-muted-foreground">{quandoFmt(l.quando)}</span>
                    <span className="font-semibold">{l.quem ?? '—'}</span>
                    <span className={`font-mono font-bold ${l.estorno ? 'text-destructive' : ''}`}>{l.pares < 0 ? '−' : '+'}{comUnidade(Math.abs(l.pares), 'pares')}</span>
                    {l.talaoN !== null && <span className="font-mono text-xs text-muted-foreground">T{l.talaoN}</span>}
                  </div>
                  {l.porNumero && gradeTexto(l.porNumero) && <div className="break-words font-mono text-xs text-muted-foreground">por número: {gradeTexto(l.porNumero)}</div>}
                  {l.nota && !/^Talão \d+$/.test(l.nota.trim()) && <div className="text-xs text-muted-foreground">{l.nota}</div>}
                </li>
              ))}
            </ul>
          </details>
        </div>
      </div>
    </li>
  );
}
