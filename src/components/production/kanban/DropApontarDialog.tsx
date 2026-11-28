import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { NumberInput } from '@/components/ui/number-input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  APONTAR_DIALOG_BODY,
  APONTAR_DIALOG_FOOTER,
  APONTAR_DIALOG_HEADER,
  APONTAR_DIALOG_SHELL,
  APONTAR_DIALOG_WARNING,
} from '@/components/production/kanban/apontarDialogShell';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Info, UserCircle, ClockCounterClockwise } from '@phosphor-icons/react';
import { useApontarProducao, PointingWarning } from '@/hooks/useOrderStages';
import { useOrderPointings } from '@/hooks/useOrderPointings';
import { useSectorSettings } from '@/hooks/useProductionEngine';
import { SizePointingLaunch, type SizeLaunchState } from '@/components/production/SizePointingFields';
import { formatSizeBreakdown, negateSizeBreakdown, sectorPointingMode } from '@/lib/production/sizePointing';
import { sameStage } from '@/lib/production/stageFlow';
import { useCurrentProfile } from '@/hooks/useUserManagement';
import ConfirmPointingWarnings from '@/components/production/ConfirmPointingWarnings';
import {
  buildShortagePointingWarnings,
  buildShortageWarningsFromLines,
  useOrderSectorMaterialShortage,
  type SaleOrderMaterialShortageInfo,
} from '@/hooks/useSaleOrderMaterialShortages';
import { toast } from 'sonner';
import { ZoomableImage } from '@/components/ui/image-lightbox';
import { thumbUrl } from '@/lib/imageThumb';
import { norm, fmtDate, KanbanCardData } from './kanbanDerive';
import { buildPointingPlan, moveOptions, applyPointing } from './pointingPlan';
import { isStageSkipped } from '@/lib/production/stageFlow';
import { ATELIER_DOWNSTREAM_STAGES } from '@/lib/atelierReceipt';

/** Valor-sentinela do select de mover (shadcn Select não aceita value vazio). */
const MOVE_ATUAL = '__atual';

/** Nota do ledger quando o operador aponta ciente da falta de material do PV. */
const ORIGIN_CIENTE_FALTA = 'Via Kanban (ciente: PV com falta de material)';

/**
 * Diálogo de apontamento do drop (R5.4) e também o detalhe do card (click).
 * target=null → modo detalhe: aponta no setor da coluna atual sem mover regra,
 * e expõe o select "Mover para" — MESMA semântica do drop (pulo/estorno), pra
 * celular/iPad onde o HTML5 drag & drop não dispara com toque (e como
 * alternativa de teclado no desktop).
 * Pulo de setor / volta (R5.5): avisar + confirmar, tudo pela mesma RPC.
 */
export function DropApontarDialog({
  card, target, flowOrder, levelOf, apontar, onClose, photoUrl, onApontado, readOnly = false,
  allowParallelSkip = false, materialShortage, atelierReceivedCap = null, atelierBlocksColumn = false,
}: {
  card: KanbanCardData;
  target: string | null;
  flowOrder: Map<string, number>;
  /** Níveis do motor — sem eles, irmão paralelo é lido como setor pulado. */
  levelOf?: Map<string, number>;
  apontar: ReturnType<typeof useApontarProducao>;
  onClose: () => void;
  /** Foto da referência já resolvida pela página (`useReferenceThumbs`). */
  photoUrl?: string | null;
  /** Apontou com sucesso — a página usa pra dar o halo de pouso no card. */
  onApontado?: (orderId: string) => void;
  /** Consulta progresso/histórico sem expor ações de apontamento. */
  readOnly?: boolean;
  /** Admin no Modo Gestão: irmão paralelo aberto vira pulo confirmável. */
  allowParallelSkip?: boolean;
  /**
   * Falta de material do PV desta OP — FALLBACK de quando a RPC por setor não
   * responde (ver `shortageWarnings`). Aviso do CLIENTE: não entra nos
   * `confirmedWarnings` do servidor.
   */
  materialShortage?: SaleOrderMaterialShortageInfo;
  /** Saldo conferido do Ateliê. null = sem teto. */
  atelierReceivedCap?: number | null;
  /** Setor da coluna está no prestador (Ateliê) — bloqueia o apontamento. */
  atelierBlocksColumn?: boolean;
}) {
  const { q, stages, column } = card;
  const { data: profile } = useCurrentProfile();
  const { data: pointings = [], isLoading: pointingsLoading } = useOrderPointings(q.order_id);
  const referencePhoto = thumbUrl(photoUrl || q.reference_photo_url, 112);
  const planOptions = { allowParallelSkip, atelierReceivedCap, atelierBlocksColumn };

  // Modo detalhe (target=null): o usuário pode escolher um destino no select —
  // vale como se tivesse arrastado o card até lá.
  const [moveTarget, setMoveTarget] = useState<string>('');
  const effTarget = target ?? (moveTarget || null);

  const plan = buildPointingPlan(card, effTarget, flowOrder, levelOf, planOptions);
  const { pointedStage, isBackward, skipped, remaining, stageRemaining } = plan;

  const { fwdOptions, backOption } = moveOptions(card, flowOrder, levelOf, planOptions);
  const showMove = !readOnly && target === null && (fwdOptions.length > 0 || backOption !== null);

  const [qty, setQty] = useState<number>(() => (isBackward ? 0 : Math.max(0, remaining)));
  const [sizeLaunch, setSizeLaunch] = useState<SizeLaunchState>({ mode: 'off', quantity: 0, breakdown: null });
  const { data: sectorSettings = [] } = useSectorSettings();
  const pointBySize = !!pointedStage && sectorPointingMode(sectorSettings, pointedStage.stage_name, sameStage) != null;
  const sizeKey = `${pointedStage?.id ?? ''}:${isBackward}`;
  const [seenSizeKey, setSeenSizeKey] = useState(sizeKey);
  if (seenSizeKey !== sizeKey) {
    setSeenSizeKey(sizeKey);
    setSizeLaunch({ mode: 'off', quantity: 0, breakdown: null });
  }
  const usingGrid = pointBySize && sizeLaunch.mode === 'grid';
  const effectiveQty = usingGrid ? sizeLaunch.quantity : qty;
  const sizePending = pointBySize && sizeLaunch.mode !== 'grid' && sizeLaunch.mode !== 'fallback' && sizeLaunch.mode !== 'total';
  const [pendingWarnings, setPendingWarnings] = useState<PointingWarning[] | null>(null);
  // Aceite explícito do pulo de setor (decisão do dono 06/08/2026).
  const [skipOk, setSkipOk] = useState(false);
  // Falta de material: pergunta UMA vez por apontamento, ANTES dos avisos do
  // servidor (que seguem pelo `pendingWarnings`, sem mudança).
  //
  // ⚠ O setor da pergunta é o que vai ser APONTADO — `plan.pointedStage`, que
  // no avanço é a COLUNA ONDE O CARD ESTÁ (`pointingPlan.ts:190`:
  // `card.columnStage`), não o destino do arrasto: arrastar de Corte Cabedal
  // para Costura lança o produzido NO Corte Cabedal, e é ele quem consumiu o
  // material. Não troque por `effTarget` "pra pegar o destino" — isso perguntaria
  // pelo material de um setor que ainda não começou e calaria o do que começou.
  // A RPC devolve só o que ESTE setor consome (+ as linhas de setor
  // indeterminado), então apontar Acabamento ou Expedição deixa de perguntar por
  // napa (pedido do dono, 11/10/2026). Estorno não consome material → nem busca.
  const { lines: sectorShortageLines, unavailable: sectorShortageUnavailable } =
    useOrderSectorMaterialShortage(
      q.order_id,
      pointedStage?.stage_name ?? effTarget,
      !readOnly && !isBackward,
    );
  // ⚠ Carregando = SEM aviso (lista vazia): isto é aviso, não bloqueio, e o
  // operador não espera roundtrip pra apontar. Na prática o diálogo abre bem
  // antes do clique em "Apontar", então a resposta quase sempre já chegou.
  //
  // ⚠ FALHA é diferente de carregando: se a RPC por setor não existe no banco
  // (deploy do front na frente da migration, que aqui é aplicada à mão) ou dá
  // erro, volta-se ao aviso por PV — pergunta em todo setor, como antes. Sem
  // isso o Kanban inteiro pararia de perguntar sobre falta de material, sem
  // nada na tela dizendo isso.
  const shortageWarnings = useMemo(
    () => (sectorShortageUnavailable
      ? buildShortagePointingWarnings(materialShortage)
      : buildShortageWarningsFromLines(sectorShortageLines)),
    [sectorShortageUnavailable, materialShortage, sectorShortageLines],
  );
  const [shortagePromptOpen, setShortagePromptOpen] = useState(false);
  const [shortageAck, setShortageAck] = useState(false);

  // Entrega incompleta = o setor recebe menos do que o total da OP. É o que
  // faz o card nascer ÂMBAR no destino, mostrando "84/120" (R5.3).
  const willBePartial = !isBackward && !!pointedStage
    && effectiveQty > 0
    && pointedStage.quantity_processed + effectiveQty < pointedStage.quantity_total;

  // Acima do saldo: o servidor aceita (com confirmação) mas os dois lados
  // DIVERGEM — o estágio é clampado no total da OP e o ledger grava o valor
  // digitado. Sem dizer isso aqui, o operador confirma um aviso genérico e
  // fica com 300/300 na tela e 350 no histórico de produção.
  // Na grade o teto é por número e o excesso nem chega a ser enviado.
  const excess = !isBackward && !!pointedStage && !usingGrid
    ? Math.max(0, pointedStage.quantity_processed + effectiveQty - pointedStage.quantity_total)
    : 0;

  const handleMoveChange = (v: string) => {
    const t = v === MOVE_ATUAL ? '' : v;
    setMoveTarget(t);
    // Recalcula pelo mesmo plano do submit. Usar o saldo bruto da coluna aqui
    // ignorava o limite realmente recebido do setor anterior e pré-preenchia
    // mais pares do que estavam disponíveis.
    const nextPlan = buildPointingPlan(card, t || null, flowOrder, levelOf, planOptions);
    setQty(nextPlan.isBackward ? 0 : Math.max(0, nextPlan.remaining));
    setSizeLaunch({ mode: 'off', quantity: 0, breakdown: null });
    // O aceite de pulo vale pro conjunto de setores do destino ANTERIOR: trocar
    // o destino tem que exigir novo aceite, senão confirmar o pulo de 1 setor
    // autoriza silenciosamente o de 5.
    setSkipOk(false);
    // Trocar o destino troca o SETOR da pergunta de material: o OK dado para o
    // setor anterior não vale para o novo.
    setShortageAck(false);
  };

  if (!pointedStage) {
    return (
      <Dialog open onOpenChange={v => { if (!v) onClose(); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{q.order_number}</DialogTitle>
            <DialogDescription>Esta OP não possui um setor disponível para apontamento.</DialogDescription>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {plan.unavailableReason ?? 'Nenhum setor pendente pra apontar nesta OP.'}
          </p>
        </DialogContent>
      </Dialog>
    );
  }

  const doApontar = async (confirmed?: string[], shortageConfirmed: boolean = shortageAck) => {
    if (readOnly || sizePending) return;
    if (effectiveQty === 0) { onClose(); return; }
    const breakdownNow = usingGrid ? sizeLaunch.breakdown : null;
    try {
      const res = await applyPointing({
        card, plan, target: effTarget, qty: effectiveQty, apontar,
        sizeBreakdown: breakdownNow,
        confirmedWarnings: confirmed, skipAcknowledged: skipOk,
        // O OK da falta não é aviso do servidor: fica na nota do lançamento.
        origin: shortageConfirmed && !isBackward ? ORIGIN_CIENTE_FALTA : undefined,
      });
      if (res.status === 'needs_confirmation') {
        setPendingWarnings(res.warnings);
        return;
      }
      if (res.status === 'blocked') {
        toast.error(res.reason);
        return;
      }
      if (res.status === 'ok') {
        const gravado = res.quantity;
        const desfazerGrade = breakdownNow;
        const canUndo = !isBackward && skipped.length === 0;
        toast.success(
          isBackward
            ? `Estornado ${Math.abs(gravado)} pares de ${pointedStage.stage_name}.`
            : `${pointedStage.stage_name}: +${gravado} pares (${Math.min(pointedStage.quantity_processed + gravado, pointedStage.quantity_total)}/${pointedStage.quantity_total}).`,
          canUndo ? {
            // DESFAZER: apontamento errado no chão de fábrica era caro de
            // corrigir — tinha que reencontrar a OP, entender o estorno e
            // redigitar. O lançamento inverso já existe (quantidade negativa na
            // mesma RPC); aqui é só reusá-lo com o valor certo.
            duration: 10_000,
            action: {
              label: 'Desfazer',
              onClick: async () => {
                try {
                  await apontar.mutateAsync({
                    orderId: q.order_id,
                    stageName: pointedStage.stage_name,
                    quantity: -gravado,
                    sizeBreakdown: desfazerGrade ? negateSizeBreakdown(desfazerGrade) : undefined,
                    note: `Desfeito pelo operador (lançamento de ${gravado > 0 ? '+' : ''}${gravado} pares)`,
                  });
                  toast.success(`Desfeito: ${pointedStage.stage_name} voltou ${Math.abs(gravado)} pares.`);
                } catch {
                  /* toast de erro já sai pela mutation */
                }
              },
            },
          } : undefined,
        );
        onApontado?.(q.order_id);
      }
      onClose();
    } catch {
      // toast de erro já emitido pela mutation (estorno em setor concluído é
      // permitido desde a auditoria 2026-07-13 — reabre o estágio)
    }
  };

  // Estorno não consome material — só o avanço pergunta.
  const requestApontar = () => {
    if (!readOnly && !isBackward && effectiveQty > 0 && shortageWarnings.length > 0 && !shortageAck) {
      setShortagePromptOpen(true);
      return;
    }
    doApontar();
  };

  return (
    <>
      <Dialog open onOpenChange={v => { if (!v) onClose(); }}>
        <DialogContent className={APONTAR_DIALOG_SHELL}>
          <DialogHeader className={APONTAR_DIALOG_HEADER}>
            <DialogTitle className="text-base pr-6">
              {readOnly
                ? `Detalhes da produção — ${q.order_number}`
                : <>{isBackward ? 'Estornar produção' : `Apontar ${norm(pointedStage.stage_name)}`} — {q.order_number}</>}
            </DialogTitle>
            <DialogDescription>
              {readOnly
                ? 'Consulte a identificação, o progresso por setor e o histórico da OP.'
                : 'Confira o setor e a quantidade antes de registrar o lançamento.'}
            </DialogDescription>
          </DialogHeader>
          <div className={`${APONTAR_DIALOG_BODY} space-y-3`}>
            {/* Identidade da referência: a foto GRANDE é o que confirma, num
                relance, que a OP arrastada é mesmo a que se quer apontar —
                antes só havia uma linha de texto. */}
            <div className="flex min-w-0 flex-wrap items-start gap-3.5 rounded-lg border border-border bg-muted/40 p-3">
              {referencePhoto ? (
                <ZoomableImage
                  src={referencePhoto}
                  lightboxSrc={photoUrl || q.reference_photo_url || referencePhoto}
                  alt={q.reference_name || 'Referência'}
                  fit="contain"
                  loading="lazy"
                  buttonClassName="h-24 w-24 shrink-0 rounded-md border border-border bg-muted sm:h-28 sm:w-28"
                  className="rounded-md object-contain"
                />
              ) : (
                <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-[10px] text-muted-foreground sm:h-28 sm:w-28">
                  sem foto
                </div>
              )}
              <dl className="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] content-start gap-x-3 gap-y-0.5 text-xs sm:grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)] lg:grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)]">
                <dt className="text-[10px] uppercase tracking-wider text-muted-foreground">Referência</dt>
                <dd className="truncate font-semibold text-primary">
                  {q.reference_name || '—'}{q.color ? <span className="font-normal text-muted-foreground"> · {q.color}</span> : null}
                </dd>
                <dt className="text-[10px] uppercase tracking-wider text-muted-foreground">Pedido</dt>
                <dd className="truncate font-mono">{q.sale_order_number || '—'}</dd>
                <dt className="text-[10px] uppercase tracking-wider text-muted-foreground">Cliente</dt>
                <dd className="truncate">{q.client_name || '—'}</dd>
                <dt className="text-[10px] uppercase tracking-wider text-muted-foreground">Total</dt>
                <dd className="font-mono">{q.quantity.toLocaleString('pt-BR')} pares</dd>
                <dt className="text-[10px] uppercase tracking-wider text-muted-foreground">Entrega</dt>
                <dd className="font-mono">
                  {fmtDate(q.due_date)}
                  {q.late_days > 0 && <span className="text-red-600"> · +{q.late_days}d</span>}
                </dd>
              </dl>
            </div>

            {effTarget && !isBackward && plan.available && (
              <p className="min-w-0 whitespace-normal break-words font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                De <strong className="text-foreground">{norm(column)}</strong>{' '}
                <span className="text-primary">→</span>{' '}
                para <strong className="text-foreground">{norm(effTarget)}</strong>
              </p>
            )}

            {/* Mover sem drag (touch/teclado): mesma semântica do drop */}
            {showMove && (
              <div>
                <Label className="text-xs">Mover OP para</Label>
                <Select value={moveTarget || MOVE_ATUAL} onValueChange={handleMoveChange}>
                  <SelectTrigger className="h-11 md:h-9 mt-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={MOVE_ATUAL}>Setor atual — {column}</SelectItem>
                    {fwdOptions.map((s, i) => (
                      <SelectItem key={s} value={s}>
                        {s}{i > 0 ? ' — pula setor' : ''}
                      </SelectItem>
                    ))}
                    {backOption && (
                      <SelectItem value={backOption}>
                        ← {backOption} — voltar (estorno)
                      </SelectItem>
                    )}
                  </SelectContent>
                </Select>
                <p className="text-[10px] text-muted-foreground mt-1">
                  No celular/tablet o arrasto não existe — mover por aqui tem o mesmo efeito do drag.
                </p>
              </div>
            )}

            {!readOnly && !plan.available && (
              <div
                role="alert"
                className="rounded-md border border-red-500/50 bg-red-500/10 p-2.5 text-xs text-red-700 dark:text-red-300"
              >
                <strong>Movimento indisponível.</strong>{' '}
                {plan.unavailableReason ?? 'Atualize o quadro e tente novamente.'}
              </div>
            )}

            {!readOnly && skipped.length > 0 && (
              <div className={APONTAR_DIALOG_WARNING}>
                <strong>Pulando setor{skipped.length > 1 ? 'es' : ''}:</strong> {skipped.join(', ')}.
                Eles serão marcados como concluídos <strong>sem produção apontada</strong> — fica registrado
                no histórico com o seu usuário.
                {willBePartial && (
                  <p className="mt-1.5">
                    Os {effectiveQty} pares apontados chegam em{' '}
                    <strong>{norm(effTarget || pointedStage.stage_name)}</strong> como <strong>PARCIAL</strong>.
                    Os <strong>{stageRemaining - effectiveQty} restantes</strong> ficam pendentes em{' '}
                    <strong>{norm(pointedStage.stage_name)}</strong> para apontar depois.
                  </p>
                )}
                {/* Aceite explícito: antes o código auto-confirmava os avisos do
                    servidor por baixo do pano. Fechar setor sem produção é
                    decisão de fábrica (decisão do dono 06/08/2026). */}
                <label className="mt-2 flex items-start gap-2 font-medium cursor-pointer">
                  <Checkbox
                    checked={skipOk}
                    onCheckedChange={v => setSkipOk(v === true)}
                    className="mt-0.5 shrink-0"
                  />
                  <span className="min-w-0 whitespace-normal break-words">
                    Confirmo que {skipped.length > 1 ? 'esses setores não vão' : 'esse setor não vai'} produzir
                    {' '}est{skipped.length > 1 ? 'es' : 'e'} lote.
                  </span>
                </label>
              </div>
            )}
            {!readOnly && isBackward && (
              <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-700 dark:text-amber-300">
                <strong>Voltando no fluxo:</strong> os pares informados serão estornados de{' '}
                <strong>{pointedStage.stage_name}</strong> (lançamento negativo no ledger).
              </div>
            )}

            {!readOnly && (
              <SizePointingLaunch
                key={sizeKey}
                orderId={q.order_id}
                stageName={pointedStage.stage_name}
                quantityTotal={pointedStage.quantity_total}
                quantityProcessed={pointedStage.quantity_processed}
                launchablePairs={isBackward ? pointedStage.quantity_processed : remaining}
                backward={isBackward}
                onState={setSizeLaunch}
              />
            )}

            {!readOnly && (!pointBySize || sizeLaunch.mode === 'fallback' || sizeLaunch.mode === 'total') && <div>
              <Label htmlFor="kanban-pointing-quantity" className="text-xs">
                {isBackward ? 'Pares a estornar' : 'Quantidade executada (pares)'}
              </Label>
              <div className="flex items-center gap-2 mt-1">
                <NumberInput
                  id="kanban-pointing-quantity"
                  autoFocus
                  min={0}
                  decimals={0}
                  value={qty}
                  onChange={n => setQty(Math.max(0, Math.round(n)))}
                  className="font-mono w-28 h-11 md:h-9"
                />
                <span className="text-xs text-muted-foreground">
                  {isBackward
                    ? `de ${pointedStage.quantity_processed} apontados`
                    : `saldo do setor: ${remaining} de ${pointedStage.quantity_total}`}
                </span>
              </div>
              {!isBackward
                && atelierReceivedCap != null
                && (ATELIER_DOWNSTREAM_STAGES as readonly string[]).includes(norm(pointedStage.stage_name)) && (
                <p className="mt-1 text-[11px] text-muted-foreground">
                  O Ateliê devolveu {atelierReceivedCap} pares. Este setor para nesse número.
                </p>
              )}
              {excess > 0 && (
                <p className="mt-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] leading-snug text-amber-700 dark:text-amber-300">
                  <strong>{excess} {excess === 1 ? 'par acima' : 'pares acima'} do total da OP.</strong>{' '}
                  O setor vai fechar em {pointedStage.quantity_total}/{pointedStage.quantity_total},
                  mas o histórico de produção registra os {pointedStage.quantity_processed + effectiveQty} digitados —
                  os dois números deixam de bater. Se produziu a mais de verdade, ajuste a quantidade da OP;
                  se foi engano, corrija aqui.
                </p>
              )}
            </div>}

            {/* Prévia da consequência: mostra COMO o card vai ficar antes do
                clique. Apontou menos que o total do setor → o bloco fica âmbar
                aqui mesmo, igualzinho ao card que vai nascer no destino. */}
            {!readOnly && !isBackward && plan.available && (
              <div
                className={`flex items-center gap-3 rounded-lg border p-2.5 transition-colors ${
                  willBePartial
                    ? 'border-amber-500/50 bg-amber-500/10'
                    : 'border-border bg-muted/30'
                }`}
              >
                <span className="font-mono text-xl font-bold leading-none">
                  <span className={willBePartial ? 'text-amber-600 dark:text-amber-400' : ''}>
                    {Math.min(pointedStage.quantity_processed + effectiveQty, pointedStage.quantity_total)}
                  </span>
                  <span className="font-normal opacity-60">/{pointedStage.quantity_total}</span>
                </span>
                <span className="text-[11px] leading-snug text-muted-foreground">
                  {effectiveQty <= 0
                    ? 'Nada será apontado com 0 pares.'
                    : willBePartial
                      ? <>Chega em <strong className="text-amber-600 dark:text-amber-400">{norm(effTarget || pointedStage.stage_name)}</strong> marcada como <strong className="text-amber-600 dark:text-amber-400">PARCIAL</strong> — faltam {pointedStage.quantity_total - pointedStage.quantity_processed - effectiveQty} pares pra fechar.</>
                      : <>Entrega completa. O card chega em <strong className="text-foreground">{norm(effTarget || pointedStage.stage_name)}</strong> sem marcação.</>}
                </span>
              </div>
            )}

            {/* Autoria: quem responde pelo lançamento é o usuário logado — não
                se escolhe operário aqui (decisão do dono 2026-07-26). */}
            {!readOnly && <p className="text-[11px] text-muted-foreground flex items-center gap-1.5">
              <UserCircle className="h-4 w-4 shrink-0" />
              Lançamento registrado como{' '}
              <strong className="text-foreground">{profile?.full_name || profile?.email || 'usuário logado'}</strong>
            </p>}

          </div>
          <div className={`${APONTAR_DIALOG_FOOTER} justify-between`}>
            {/* Progresso por setor (transparência do card único) + trilha real */}
            <div className="flex flex-wrap items-center gap-1">
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="ghost" size="sm" className="h-8 text-xs gap-1 px-2">
                    <Info className="h-3 w-3" /> Progresso por setor
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-64 text-xs space-y-1">
                  {stages.map(s => {
                    // Setor pulado fica concluído com 0 — não confundir com entrega total
                    // (auditoria kanban 2026-08-06 / mig 20270101008200).
                    const skipped = isStageSkipped(s);
                    return (
                      <div key={s.id} className="flex justify-between font-mono">
                        <span className={
                          skipped
                            ? 'text-amber-600 dark:text-amber-400'
                            : s.status === 'concluido'
                              ? 'text-muted-foreground line-through'
                              : ''
                        }>
                          {norm(s.stage_name)}
                          {skipped ? ' · pulado' : ''}
                        </span>
                        <span>{s.quantity_processed}/{s.quantity_total}</span>
                      </div>
                    );
                  })}
                </PopoverContent>
              </Popover>

              {/* RASTREABILIDADE: quem lançou, quando e quanto. Primeira leitura
                  de `production_pointings` no sistema — antes o ledger era só
                  escrito e o histórico da OP era invisível. */}
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="ghost" size="sm" className="h-8 text-xs gap-1 px-2">
                    <ClockCounterClockwise className="h-3 w-3" /> Histórico
                    {pointings.length > 0 && (
                      <span className="font-mono opacity-60">({pointings.length})</span>
                    )}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-80 max-h-72 overflow-y-auto text-xs">
                  {pointingsLoading ? (
                    <p className="text-muted-foreground">Carregando…</p>
                  ) : pointings.length === 0 ? (
                    <p className="leading-snug text-muted-foreground">
                      Sem lançamentos registrados nesta OP.
                      {' '}Produção fechada pelas telas de setor <strong>antes de 29/07/2026</strong> não
                      entrou no histórico — o caminho antigo não gravava autoria.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {pointings.map(p => (
                        <li key={p.id} className="border-b border-border/60 pb-1.5 last:border-0 last:pb-0">
                          <div className="flex items-baseline justify-between gap-2 font-mono">
                            <span className="font-semibold">{norm(p.stage_name)}</span>
                            <span className={p.quantity < 0 ? 'text-amber-600 dark:text-amber-400' : ''}>
                              {p.quantity > 0 ? '+' : ''}{p.quantity} pares
                            </span>
                          </div>
                          <div className="text-[10px] text-muted-foreground">
                            {new Date(p.created_at).toLocaleString('pt-BR')}
                            {p.author_name ? ` · ${p.author_name}` : ''}
                          </div>
                          {p.size_breakdown && formatSizeBreakdown(p.size_breakdown) && (
                            <p className="font-mono text-[10px] text-muted-foreground">
                              {formatSizeBreakdown(p.size_breakdown)}
                            </p>
                          )}
                          {p.note && <p className="text-[10px] italic text-muted-foreground">{p.note}</p>}
                          {p.confirmed_warnings?.length ? (
                            <p className="text-[10px] text-amber-600 dark:text-amber-400">
                              avisos aceitos: {p.confirmed_warnings.join(', ')}
                            </p>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </PopoverContent>
              </Popover>
            </div>


            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" className="h-11 md:h-10" onClick={onClose}>
                {readOnly ? 'Fechar' : 'Cancelar'}
              </Button>
              {!readOnly && (
                <Button
                  className="h-11 md:h-10"
                  data-dialog-primary="true"
                  onClick={requestApontar}
                  disabled={!plan.available || apontar.isPending || effectiveQty === 0 || sizePending || (skipped.length > 0 && !skipOk)}
                >
                  {isBackward ? 'Estornar' : 'Apontar'}
                </Button>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Falta de material do PV — pergunta antes, uma vez por apontamento */}
      {!readOnly && shortageWarnings.length > 0 && (
        <ConfirmPointingWarnings
          open={shortagePromptOpen}
          warnings={shortageWarnings}
          contextLabel={`${pointedStage.stage_name} — ${q.order_number}, +${effectiveQty} pares · ${
            sectorShortageUnavailable
              ? `${q.sale_order_number || 'PV'} com falta de material`
              : 'material em falta para este setor'
          }`}
          onConfirm={() => {
            setShortagePromptOpen(false);
            setShortageAck(true);
            doApontar(undefined, true);
          }}
          onCancel={() => setShortagePromptOpen(false)}
          confirming={apontar.isPending}
        />
      )}

      {/* R6.3: avisos do servidor — confirmar grava com autoria */}
      {!readOnly && (
        <ConfirmPointingWarnings
          open={!!pendingWarnings}
          warnings={pendingWarnings || []}
          contextLabel={`${pointedStage.stage_name} — ${q.order_number}, ${isBackward ? '-' : '+'}${effectiveQty} pares`}
          onConfirm={() => {
            const codes = (pendingWarnings || []).map(w => w.code);
            setPendingWarnings(null);
            doApontar(codes);
          }}
          onCancel={() => setPendingWarnings(null)}
          confirming={apontar.isPending}
        />
      )}
    </>
  );
}
