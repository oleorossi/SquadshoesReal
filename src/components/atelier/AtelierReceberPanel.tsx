/**
 * Aba Receber: jobs do Ateliê com saldo na rua, para lançar parcial ou confirmar o retorno.
 * Deep link: ?pedido=&ref=&cor=&item=&setor=&acao=receber abre o formulário do item.
 */
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle, Warehouse } from '@phosphor-icons/react';
import { AtelierReceiptDialog } from '@/components/atelier/AtelierReceiptDialog';
import { AtelierReceiptMeter } from '@/components/atelier/AtelierReceiptMeter';
import { Button } from '@/components/ui/button';
import { ATELIER_SECTOR_LABEL, type AtelierSector } from '@/lib/atelier';
import { atelierCanRecordReceipt, atelierReceiptRemaining } from '@/lib/atelierReceipt';
import { avisoAtelieHref, matchAtelierJobForAviso, normalizeSetor } from '@/lib/avisoHref';
import { cn } from '@/lib/utils';
import {
  useAtelierLots,
  type AtelierLotJob,
  type AtelierLotRow,
} from '@/hooks/useAtelier';

function norm(value: string | null | undefined): string {
  return String(value ?? '').trim().toLocaleLowerCase('pt-BR');
}

export function AtelierReceberPanel() {
  const { data: lots = [], isLoading, isError } = useAtelierLots();
  const [params] = useSearchParams();
  const [receipt, setReceipt] = useState<{ job: AtelierLotJob; intent: 'partial' | 'total' } | null>(null);
  const openedKey = useRef<string | null>(null);
  const highlightRef = useRef<HTMLLIElement | null>(null);

  const pedido = (params.get('pedido') ?? '').trim();
  const ref = (params.get('ref') ?? '').trim();
  const cor = (params.get('cor') ?? '').trim();
  const itemId = (params.get('item') ?? '').trim();
  const setor = normalizeSetor(params.get('setor'));
  const acao = (params.get('acao') ?? '').trim();
  const filtroAtivo = Boolean(pedido || ref || cor || itemId || setor);

  const rows = useMemo(() => {
    const list: { lot: AtelierLotRow; job: AtelierLotJob; remaining: number }[] = [];
    for (const lot of lots) {
      for (const job of lot.jobs ?? []) {
        if (!atelierCanRecordReceipt(job)) continue;
        list.push({
          lot,
          job,
          remaining: atelierReceiptRemaining(Number(job.pairs) || 0, Number(job.received_pairs) || 0),
        });
      }
    }
    return list.sort((a, b) => (a.job.order_number ?? '').localeCompare(b.job.order_number ?? '', 'pt-BR'));
  }, [lots]);

  const match = useMemo(
    () => matchAtelierJobForAviso(lots, { itemId, ref, cor, pedido, setor }, atelierCanRecordReceipt),
    [lots, itemId, ref, cor, pedido, setor],
  );

  const visiveis = useMemo(() => {
    if (!filtroAtivo) return rows;
    const filtered = rows.filter(({ lot, job }) => {
      if (itemId && job.sale_order_item_id === itemId) return true;
      if (pedido && String(job.order_number ?? '').trim() !== pedido) return false;
      if (ref && norm(lot.reference_code) !== norm(ref)) return false;
      if (cor && norm(lot.color) !== norm(cor)) return false;
      if (setor && normalizeSetor(job.sector) !== setor) return false;
      return Boolean(pedido || ref || cor || itemId || setor);
    });
    if (filtered.length > 0) return filtered;
    // Sem saldo na rua para o filtro: mantém a lista completa, com destaque se houver match.
    return rows;
  }, [rows, filtroAtivo, itemId, pedido, ref, cor, setor]);

  useEffect(() => {
    if (acao !== 'receber') return;
    if (!match || !atelierCanRecordReceipt(match.job)) return;
    if (openedKey.current === match.job.id) return;
    openedKey.current = match.job.id;
    setReceipt({ job: match.job, intent: 'partial' });
  }, [acao, match]);

  useEffect(() => {
    highlightRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [match?.job.id]);

  const corteHref = avisoAtelieHref({
    tab: 'corte',
    pedido: pedido || undefined,
    ref: ref || undefined,
    cor: cor || undefined,
    itemId: itemId || undefined,
    setor: setor || undefined,
    acao: 'enviar',
  });

  if (isLoading) return <p className="text-sm text-muted-foreground">Carregando os cabedais na rua…</p>;
  if (isError) return <p className="text-sm text-destructive">Não foi possível ler os recebimentos do Ateliê.</p>;

  const filtroSemRua = filtroAtivo && rows.every((row) => {
    if (itemId && row.job.sale_order_item_id === itemId) return false;
    if (ref && cor && norm(row.lot.reference_code) === norm(ref) && norm(row.lot.color) === norm(cor)) return false;
    if (pedido && !ref && !cor && !itemId && String(row.job.order_number ?? '').trim() === pedido) return false;
    return true;
  });

  if (rows.length === 0 || filtroSemRua) {
    return (
      <div className="space-y-3">
        {filtroAtivo ? (
          <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-foreground" role="status">
            {pedido || ref || cor
              ? `Nenhum cabedal ${[ref, cor].filter(Boolean).join(' · ') || ''} ${pedido ? `do ${pedido}` : ''} está na rua para receber.`
              : 'Nenhum cabedal deste item está na rua para receber.'}
            {' '}Se ainda não foi enviado, registre o envio na aba Corte e volte aqui para conferir a volta.
            {' '}
            <Link to={corteHref} className="font-medium underline underline-offset-2">
              Abrir no Corte
            </Link>
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">
            Nenhum cabedal do Ateliê está na rua aguardando conferência. Se o lote ainda está em Cortado, registre o envio na aba Corte (com ressalva, se o kit estiver pendente) e volte aqui.
          </p>
        )}
        {rows.length > 0 && !filtroSemRua ? null : rows.length > 0 ? (
          <ListaReceber
            rows={visiveis}
            highlightId={match?.job.id ?? null}
            highlightRef={highlightRef}
            onPartial={(job) => setReceipt({ job, intent: 'partial' })}
            onTotal={(job) => setReceipt({ job, intent: 'total' })}
          />
        ) : null}
        <AtelierReceiptDialog
          job={receipt?.job ?? null}
          intent={receipt?.intent}
          onClose={() => setReceipt(null)}
        />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        {filtroAtivo
          ? `Filtrado: ${[pedido, ref, cor, setor ? ATELIER_SECTOR_LABEL[setor as AtelierSector] : '']
            .filter(Boolean)
            .join(' · ')}. ${visiveis.length} ${visiveis.length === 1 ? 'job' : 'jobs'} para conferir.`
          : `${rows.length} ${rows.length === 1 ? 'job' : 'jobs'} com saldo a receber. Informe a quantidade parcial ou confirme o retorno total do cabedal.`}
      </p>
      <ListaReceber
        rows={visiveis}
        highlightId={match?.job.id ?? null}
        highlightRef={highlightRef}
        onPartial={(job) => setReceipt({ job, intent: 'partial' })}
        onTotal={(job) => setReceipt({ job, intent: 'total' })}
      />
      <AtelierReceiptDialog
        job={receipt?.job ?? null}
        intent={receipt?.intent}
        onClose={() => setReceipt(null)}
      />
    </div>
  );
}

function ListaReceber({
  rows,
  highlightId,
  highlightRef,
  onPartial,
  onTotal,
}: {
  rows: { lot: AtelierLotRow; job: AtelierLotJob; remaining: number }[];
  highlightId: string | null;
  highlightRef: RefObject<HTMLLIElement | null>;
  onPartial: (job: AtelierLotJob) => void;
  onTotal: (job: AtelierLotJob) => void;
}) {
  return (
    <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
      {rows.map(({ lot, job, remaining }) => {
        const sector = ATELIER_SECTOR_LABEL[job.sector as AtelierSector] ?? job.sector;
        const destaque = highlightId === job.id;
        return (
          <li
            key={job.id}
            ref={destaque ? highlightRef : undefined}
            className={cn(
              'space-y-2 rounded-lg border bg-card p-3',
              destaque ? 'border-primary ring-2 ring-primary/40' : 'border-border',
            )}
          >
            <p className="truncate text-sm font-semibold text-foreground">
              {job.order_number} · {lot.reference_code ?? '—'} {lot.color ?? ''}
            </p>
            <p className="text-xs text-muted-foreground">
              {sector}
              {job.atelier_service_number ? ` · OS ${job.atelier_service_number}` : ''}
              {job.contractor_name ? ` · ${job.contractor_name}` : ''}
            </p>
            <AtelierReceiptMeter
              received={Number(job.received_pairs) || 0}
              pairs={Number(job.pairs) || 0}
              label="recebidos"
            />
            <p className="text-xs text-foreground">Saldo a receber: {remaining} pares.</p>
            <div className="flex flex-wrap justify-end gap-1">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-11 min-h-11 px-3 text-xs sm:h-8 sm:min-h-8"
                onClick={() => onPartial(job)}
              >
                <Warehouse className="h-3 w-3" />
                Recebimento parcial
              </Button>
              <Button
                type="button"
                size="sm"
                className="h-11 min-h-11 px-3 text-xs sm:h-8 sm:min-h-8"
                onClick={() => onTotal(job)}
              >
                <CheckCircle className="h-3 w-3" />
                Confirmar retorno total
              </Button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
