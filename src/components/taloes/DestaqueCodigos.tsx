/**
 * Destaque do que o chão lê: ped. cliente, nosso PV, OP, talão, referência e cor.
 * Chip NEUTRO (papel + tinta, borda forte): identificador não é status, então não
 * usa o vermelho da marca, que fica reservado para atraso/problema.
 * A impressão tem o seu próprio componente (DestaqueCodigosPrintWork).
 */
export interface DestaqueItem {
  label: string;
  value: string | null | undefined;
}

export function DestaqueCodigos({
  items,
  size = 'md',
  className = '',
}: {
  items: DestaqueItem[];
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const visible = items.filter((i) => (i.value ?? '').trim());
  if (!visible.length) return null;
  const pad = size === 'lg' ? 'px-3 py-2' : size === 'sm' ? 'px-1.5 py-1' : 'px-2 py-1.5';
  const lab = size === 'sm' ? 'text-[8px]' : 'text-[9px]';
  const val = size === 'lg' ? 'text-2xl lg:text-3xl' : size === 'sm' ? 'text-sm' : 'text-lg lg:text-xl';
  return (
    <div className={`flex flex-wrap gap-1.5 ${className}`} data-destaque-codigos>
      {visible.map((i) => (
        <div
          key={i.label}
          data-destaque={i.label}
          className={`min-w-0 rounded-md border-2 border-foreground bg-card ${pad} text-foreground`}
        >
          <div className={`${lab} font-bold uppercase tracking-wider leading-none text-muted-foreground`}>{i.label}</div>
          <div className={`mt-0.5 font-mono ${val} font-extrabold leading-none`}>{i.value}</div>
        </div>
      ))}
    </div>
  );
}
