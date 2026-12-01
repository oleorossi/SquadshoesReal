/**
 * Confirmação explícita do Expedir. O checklist de NF/etiqueta/romaneio é
 * só conferência: não trava o botão. Sem a palavra EXPEDIR, nada é gravado.
 * Testes e a prévia (?previa=1) não disparam o comando.
 */

export const EXPEDIR_CONFIRM_WORD = 'EXPEDIR';

export function isExpedirConfirmWord(value: string): boolean {
  return value.trim().toUpperCase() === EXPEDIR_CONFIRM_WORD;
}

export function expedirBlockedReason(opts: {
  previa: boolean;
  confirmWord: string;
  orderCount: number;
}): string | null {
  if (opts.previa) return 'Prévia: a expedição não é disparada.';
  if (opts.orderCount <= 0) return 'Localize ao menos 1 pedido.';
  if (!isExpedirConfirmWord(opts.confirmWord)) {
    return `Digite ${EXPEDIR_CONFIRM_WORD} para confirmar.`;
  }
  return null;
}
