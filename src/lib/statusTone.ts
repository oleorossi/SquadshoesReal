/**
 * Cor só para STATUS. Seis tons, os mesmos em toda a tela:
 *   ok    pronto / concluído / liberado
 *   info  em andamento
 *   wait  esperando terceiro (prestador, material, solado)
 *   warn  precisa de atenção
 *   late  atrasado / cancelado / com problema
 *   mute  ainda não começou / rascunho
 * Identificadores (PV, OP, ref, cor, talão) NÃO usam estes tons: ficam neutros.
 */
export type StatusTone = 'ok' | 'info' | 'wait' | 'warn' | 'late' | 'mute';

// Classes escritas por extenso: o Tailwind só gera o que aparece literal no código.
export const TONE_CLASS: Record<StatusTone, string> = {
  ok: 'border-[hsl(var(--success-soft-foreground))]/25 bg-[hsl(var(--success-soft))] text-[hsl(var(--success-soft-foreground))]',
  info: 'border-[hsl(var(--info-soft-foreground))]/25 bg-[hsl(var(--info-soft))] text-[hsl(var(--info-soft-foreground))]',
  wait: 'border-[hsl(var(--wait-soft-foreground))]/25 bg-[hsl(var(--wait-soft))] text-[hsl(var(--wait-soft-foreground))]',
  warn: 'border-[hsl(var(--warning-soft-foreground))]/25 bg-[hsl(var(--warning-soft))] text-[hsl(var(--warning-soft-foreground))]',
  late: 'border-[hsl(var(--destructive-soft-foreground))]/25 bg-[hsl(var(--destructive-soft))] text-[hsl(var(--destructive-soft-foreground))]',
  mute: 'border-border bg-muted text-muted-foreground',
};

export const TONE_DOT: Record<StatusTone, string> = {
  ok: 'bg-[hsl(var(--success))]',
  info: 'bg-[hsl(var(--info))]',
  wait: 'bg-[hsl(var(--wait))]',
  warn: 'bg-[hsl(var(--warning))]',
  late: 'bg-[hsl(var(--destructive))]',
  mute: 'bg-muted-foreground',
};

export const TONE_BAND: Record<StatusTone, string> = {
  ok: 'bg-[hsl(var(--success-soft))]/40',
  info: 'bg-[hsl(var(--info-soft))]/40',
  wait: 'bg-[hsl(var(--wait-soft))]/40',
  warn: 'bg-[hsl(var(--warning-soft))]/40',
  late: 'bg-[hsl(var(--destructive-soft))]/40',
  mute: 'bg-muted/40',
};

/** Status do pedido de venda → tom. */
export const TOM_STATUS_PV: Record<string, StatusTone> = {
  Rascunho: 'mute',
  Pendente: 'warn',
  Aprovado: 'ok',
  'Aguardando Cabedal': 'wait',
  'Em Produção': 'info',
  Faturado: 'ok',
  Expedido: 'ok',
  Concluído: 'ok',
  'Finalizado s/ NF': 'warn',
  Cancelado: 'late',
};

/** Motivo de espera da OP (motor) → rótulo curto + tom. */
export const ESPERA_OP: Record<string, { label: string; tone: StatusTone }> = {
  aguardando_prestador: { label: 'No prestador', tone: 'wait' },
  aguardando_material: { label: 'Falta material', tone: 'warn' },
  aguardando_solado: { label: 'Falta solado', tone: 'warn' },
};

/** Estado do cabedal no ateliê (job/lote) → rótulo + tom. */
export const TOM_CABEDAL: Record<string, StatusTone> = {
  aguardando: 'mute',
  na_rua: 'wait',
  parcial: 'warn',
  atrasado: 'late',
  recebido: 'ok',
  pronto: 'ok',
};

export function tomDoStatusPv(status: string | null | undefined): StatusTone {
  return (status && TOM_STATUS_PV[status]) || 'mute';
}
