interface Props {
  value: number;
  max: number;
  onValue: (v: number) => void;
  'aria-label': string;
  className?: string;
  disabled?: boolean;
}

/**
 * Quantidade inteira com teclado numérico nativo no iPhone/iPad.
 * Evita folha/backdrop (position:fixed quebrava dentro de .page-enter).
 * pattern=[0-9]* pede o teclado de dígitos do iOS, não o com pontuação.
 */
export function CampoQuantidade({ value, max, onValue, className, disabled, 'aria-label': ariaLabel }: Props) {
  return (
    <input
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      autoComplete="off"
      autoCorrect="off"
      spellCheck={false}
      enterKeyHint="done"
      aria-label={ariaLabel}
      disabled={disabled || max <= 0}
      value={String(value)}
      placeholder="0"
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => {
        const n = Number(e.target.value.replace(/\D/g, '') || '0');
        onValue(Number.isFinite(n) ? Math.min(Math.max(0, n), Math.max(0, max)) : 0);
      }}
      data-campo-qtd="1"
      className={className}
    />
  );
}
