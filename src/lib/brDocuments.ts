/**
 * Máscaras brasileiras para documentos e endereço (ficha de expedição,
 * etiquetas). Devolve o original quando o valor não fecha a máscara, para
 * não inventar pontuação em cadastro incompleto.
 */
import { formatCnpj } from '@/lib/companySender';

export { formatCnpj };

export function formatCep(raw?: string | null): string {
  const d = (raw || '').replace(/\D/g, '');
  if (d.length !== 8) return (raw || '').trim();
  return `${d.slice(0, 5)}-${d.slice(5)}`;
}

/** Telefone BR: (11) 98765-4321 ou (21) 3660-2190. Aceita +55. */
export function formatPhone(raw?: string | null): string {
  let d = (raw || '').replace(/\D/g, '');
  if (d.startsWith('55') && (d.length === 12 || d.length === 13)) d = d.slice(2);
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return (raw || '').trim();
}

/**
 * Inscrição estadual não tem máscara nacional única. Se já vem pontuada,
 * mantém. Se é só dígitos (8–14), agrupa de 3 em 3 da direita pra esquerda.
 */
export function formatIe(raw?: string | null): string {
  const value = (raw || '').trim();
  if (!value) return '';
  if (/\D/.test(value)) return value;
  if (value.length < 8 || value.length > 14) return value;
  const parts: string[] = [];
  let rest = value;
  while (rest.length > 3) {
    parts.unshift(rest.slice(-3));
    rest = rest.slice(0, -3);
  }
  if (rest) parts.unshift(rest);
  return parts.join('.');
}

export function formatAddressLine(input: {
  endereco?: string | null;
  numero?: string | null;
  complemento?: string | null;
  bairro?: string | null;
  cidade?: string | null;
  estado?: string | null;
  cep?: string | null;
}): { linha1: string; linha2: string } {
  const rua = [input.endereco, input.numero].filter((p) => (p || '').trim()).join(', ');
  const comComplemento = [rua, (input.complemento || '').trim()].filter(Boolean).join(' — ');
  const cidadeUf = [input.cidade, input.estado].filter((p) => (p || '').trim()).join('/');
  const cep = input.cep ? `CEP ${formatCep(input.cep)}` : '';
  const linha2 = [input.bairro, cidadeUf, cep].filter((p) => (p || '').trim()).join(' · ');
  return { linha1: comComplemento, linha2 };
}

/** PVs únicos, estáveis, pra cabeçalho e QR da ficha de expedição. */
export function uniquePvNumbers(...values: Array<string | null | undefined | string[]>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (v: string) => {
    const n = v.trim();
    if (!n || seen.has(n)) return;
    seen.add(n);
    out.push(n);
  };
  for (const v of values) {
    if (Array.isArray(v)) v.forEach(push);
    else if (v) push(v);
  }
  return out;
}

export function qrValueForPvs(pvs: string[]): string | undefined {
  if (pvs.length === 0) return undefined;
  return pvs.join('\n');
}
