/**
 * Cadastro do prestador (E1): tipo PF/MEI/CNPJ, documento, PIX e prazo padrão.
 * Regras puras — usadas no formulário e no recibo do fechamento.
 */

export type ContractorPersonType = 'pf' | 'mei' | 'pj';

export const PERSON_TYPE_OPTIONS: { value: ContractorPersonType; label: string; hint: string }[] = [
  { value: 'pf', label: 'Pessoa física', hint: 'CPF · recebe por recibo, sem nota' },
  { value: 'mei', label: 'MEI', hint: 'CNPJ do MEI' },
  { value: 'pj', label: 'Empresa (CNPJ)', hint: 'CNPJ' },
];

export const PERSON_TYPE_LABEL: Record<ContractorPersonType, string> = {
  pf: 'Pessoa física',
  mei: 'MEI',
  pj: 'Empresa (CNPJ)',
};

/** Prazo padrão de produção aceito no cadastro (mesmo limite do banco). */
export const LEAD_DAYS_MIN = 1;
export const LEAD_DAYS_MAX = 120;

export const onlyDigits = (s: string | null | undefined) => String(s ?? '').replace(/\D/g, '');

export function isValidCpf(value: string | null | undefined): boolean {
  const d = onlyDigits(value);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const calc = (len: number) => {
    let sum = 0;
    for (let i = 0; i < len; i++) sum += Number(d[i]) * (len + 1 - i);
    const r = (sum * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return calc(9) === Number(d[9]) && calc(10) === Number(d[10]);
}

export function isValidCnpj(value: string | null | undefined): boolean {
  const d = onlyDigits(value);
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false;
  const calc = (len: number) => {
    const weights = len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = weights.reduce((acc, w, i) => acc + Number(d[i]) * w, 0);
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return calc(12) === Number(d[12]) && calc(13) === Number(d[13]);
}

export function formatDocument(value: string | null | undefined): string {
  const d = onlyDigits(value);
  if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
  return String(value ?? '');
}

/** Rótulo do campo de documento conforme o tipo. */
export function documentLabel(type: ContractorPersonType | null | undefined): string {
  if (type === 'pf') return 'CPF';
  if (type === 'mei' || type === 'pj') return 'CNPJ';
  return 'CPF/CNPJ';
}

export interface ContractorProfileInput {
  name?: string | null;
  person_type?: ContractorPersonType | null;
  cnpj_cpf?: string | null;
  pix_key?: string | null;
  default_lead_days?: number | null;
  payment_days?: number | null;
  loss_material_cost_per_pair?: number | null;
}

export type ContractorProfileErrors = Partial<Record<
  'name' | 'cnpj_cpf' | 'pix_key' | 'default_lead_days' | 'payment_days' | 'loss_material_cost_per_pair',
  string
>>;

/**
 * Valida o cadastro. Documento vazio é permitido (cadastros antigos não têm);
 * preenchido, tem de bater com o tipo e ter dígitos verificadores válidos.
 */
export function validateContractorProfile(c: ContractorProfileInput): ContractorProfileErrors {
  const e: ContractorProfileErrors = {};
  if (!String(c.name ?? '').trim()) e.name = 'Informe o nome.';

  const doc = onlyDigits(c.cnpj_cpf);
  if (doc) {
    if (c.person_type === 'pf') {
      if (!isValidCpf(doc)) e.cnpj_cpf = 'CPF inválido.';
    } else if (c.person_type === 'mei' || c.person_type === 'pj') {
      if (!isValidCnpj(doc)) e.cnpj_cpf = 'CNPJ inválido.';
    } else if (!isValidCpf(doc) && !isValidCnpj(doc)) {
      e.cnpj_cpf = 'CPF ou CNPJ inválido.';
    }
  }

  const pix = String(c.pix_key ?? '').trim();
  if (pix.length > 140) e.pix_key = 'Chave PIX longa demais.';

  const lead = c.default_lead_days;
  if (lead != null && (!Number.isInteger(lead) || lead < LEAD_DAYS_MIN || lead > LEAD_DAYS_MAX)) {
    e.default_lead_days = `Use de ${LEAD_DAYS_MIN} a ${LEAD_DAYS_MAX} dias.`;
  }
  if (c.payment_days != null && (!Number.isFinite(c.payment_days) || c.payment_days < 0)) {
    e.payment_days = 'Prazo de pagamento não pode ser negativo.';
  }
  if (c.loss_material_cost_per_pair != null && c.loss_material_cost_per_pair < 0) {
    e.loss_material_cost_per_pair = 'Material por par não pode ser negativo.';
  }
  return e;
}

/** Texto do rodapé do recibo conforme o tipo do prestador. */
export function receiptFooterFor(type: ContractorPersonType | null | undefined): string {
  if (type === 'mei' || type === 'pj') {
    return 'Prestador com CNPJ · recibo de conferência do fechamento · assine e digitalize para anexar ao pagamento';
  }
  return 'Prestador pessoa física · sem nota fiscal · assine e digitalize para anexar ao pagamento';
}
