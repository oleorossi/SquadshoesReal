import { useEffect, useId, useState } from 'react';

interface Props {
  value: number;
  max: number;
  onValue: (v: number) => void;
  'aria-label': string;
  className?: string;
  disabled?: boolean;
  /** Unidade do aviso de limite ("fichas", "pares"). */
  unidade?: string;
}

/**
 * Quantidade inteira com teclado numérico nativo no iPhone/iPad.
 * Evita folha/backdrop (position:fixed quebrava dentro de .page-enter).
 * pattern=[0-9]* pede o teclado de dígitos do iOS, não o com pontuação.
 *
 * Passou do que falta: o campo fica no máximo E mostra o aviso logo abaixo
 * (antes trocava o número em silêncio e a pessoa achava que lançou o que digitou).
 */
export function CampoQuantidade({ value, max, onValue, className, disabled, unidade, 'aria-label': ariaLabel }: Props) {
  const [digitado, setDigitado] = useState<number | null>(null);
  const idAviso = useId();
  const teto = Math.max(0, max);
  // O número foi trocado por fora (limpar, outro lançamento) ou o saldo cresceu: o aviso sai.
  useEffect(() => {
    if (value !== teto) setDigitado(null);
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps -- só quando o valor muda
  useEffect(() => {
    setDigitado((d) => (d !== null && d <= teto ? null : d));
  }, [teto]);
  const u = unidade ? ` ${unidade}` : '';
  return (
    <span className="inline-flex max-w-full flex-col items-center">
      <input
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="done"
        aria-label={ariaLabel}
        aria-describedby={digitado !== null ? idAviso : undefined}
        disabled={disabled || max <= 0}
        value={String(value)}
        placeholder="0"
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => {
          const n = Number(e.target.value.replace(/\D/g, '') || '0');
          const ok = Number.isFinite(n) ? Math.max(0, n) : 0;
          setDigitado(ok > teto ? ok : null);
          onValue(Math.min(ok, teto));
        }}
        data-campo-qtd="1"
        className={className}
      />
      {digitado !== null && (
        <span
          id={idAviso}
          role="status"
          aria-live="polite"
          data-aviso-limite
          className="mt-1 max-w-[16rem] rounded-md border border-amber-500/50 bg-amber-500/10 px-2 py-1 text-center text-[13px] font-medium leading-snug text-amber-700 dark:text-amber-400"
        >
          Você digitou {digitado.toLocaleString('pt-BR')}{u}, mas só falta {teto.toLocaleString('pt-BR')}{u}. Ficou {teto.toLocaleString('pt-BR')}.
        </span>
      )}
    </span>
  );
}
