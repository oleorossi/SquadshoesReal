/** Ordem fixa dos blocos de identificação (omite talão se não houver). */
export function itensDestaque(op: {
  pv: string;
  op: string;
  pedido_cliente?: string | null;
  ref?: string | null;
  color?: string | null;
}, talao?: string | null): { label: string; value: string | null | undefined }[] {
  const pedido = (op.pedido_cliente ?? '').trim();
  return [
    { label: 'Ped. cliente', value: pedido || null },
    { label: 'Nosso pedido', value: op.pv },
    { label: 'OP', value: op.op },
    ...(talao ? [{ label: 'Talão', value: talao }] : []),
    { label: 'Referência', value: op.ref },
    { label: 'Cor', value: op.color },
  ];
}
