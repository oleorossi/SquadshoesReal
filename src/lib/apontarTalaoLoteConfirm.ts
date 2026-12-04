export interface LoteAviso {
  code: string;
  message: string;
}

export interface LoteConfirmResult {
  success?: boolean;
  needs_confirmation?: boolean;
  warnings?: LoteAviso[];
}

/**
 * Confirma avisos do lote até gravar ou o usuário recusar.
 *
 * apontar_talao_lote devolve needs_confirmation sem gravar. Um lote de fichas
 * pode atravessar duas OPs da mesma ref+cor com códigos diferentes; a 2ª
 * chamada ainda pode pedir confirmação. Tratar qualquer JSON truthy como
 * sucesso fazia a Gestão mostrar "Lançado" com production_pointings vazio.
 */
export async function confirmarLoteComAvisos<T extends LoteConfirmResult>(
  launch: (confirmedWarnings: string[] | null) => Promise<T | null>,
  confirm: (message: string) => boolean,
): Promise<T | null> {
  const confirmed: string[] = [];
  let r = await launch(null);
  while (r?.needs_confirmation) {
    const warnings = r.warnings ?? [];
    const novos = warnings
      .map((w) => w.code)
      .filter((code): code is string => !!code && !confirmed.includes(code));
    if (novos.length === 0) {
      throw new Error('O lançamento pediu confirmação de novo e nada foi gravado.');
    }
    const msg = warnings.map((w) => w.message).filter(Boolean).join('\n');
    if (!confirm(`${msg}\n\nLançar mesmo assim?`)) {
      throw new Error('Lançamento cancelado. Nada foi gravado.');
    }
    confirmed.push(...novos);
    r = await launch([...confirmed]);
  }
  return r;
}
