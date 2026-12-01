import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

const read = (p: string) => readFileSync(resolve(__dirname, '..', '..', p), 'utf8');
const MIG = read('supabase/migrations/20270101072100_cadastro_prestador.sql');
const FORM = read('src/components/contractors/ContractorFormDialog.tsx');
const RECIBO = read('src/lib/printContractorSettlementReceipt.ts');

describe('E1 · cadastro do prestador (contrato)', () => {
  it('tipo e PIX entram vazios — nenhum dado real preenchido', () => {
    expect(MIG).toMatch(/ADD COLUMN IF NOT EXISTS person_type text,/);
    expect(MIG).toMatch(/pix_key text NOT NULL DEFAULT ''/);
    expect(MIG).not.toMatch(/UPDATE public\.contractors/i);
    expect(MIG).toMatch(/person_type IS NULL OR person_type IN \('pf', 'mei', 'pj'\)/);
  });

  it('prazo padrão limitado a 1..120 no banco', () => {
    expect(MIG).toMatch(/default_lead_days IS NULL OR default_lead_days BETWEEN 1 AND 120/);
  });

  it('trava de estorno em fechamento não pago, no INSERT de todo retorno', () => {
    expect(MIG).toMatch(/BEFORE INSERT ON public\.service_order_returns/);
    expect(MIG).toMatch(/NEW\.reverses_return_id/);
    expect(MIG).toMatch(/s\.accounts_payable_id IS NULL/);
    expect(MIG).toMatch(/Cancele o fechamento antes de estornar/);
  });

  it('estorno posterior ao período tira o original do fechamento', () => {
    const reversed = MIG.slice(MIG.indexOf('reversed AS ('), MIG.indexOf('servico_ret AS ('));
    expect(reversed).toMatch(/FROM public\.service_order_returns r/);
    expect(reversed).not.toMatch(/FROM rets r/);
  });

  it('não mexe em políticas de acesso (DES-42) nem em telas de tiras (DES-44)', () => {
    expect(MIG).not.toMatch(/CREATE POLICY|DROP POLICY|ALTER POLICY|ENABLE ROW LEVEL SECURITY/i);
    expect(FORM).toMatch(/strap_freight_amount/);
  });

  it('formulário valida documento e prazo antes de salvar', () => {
    expect(FORM).toMatch(/validateContractorProfile/);
    expect(FORM).toMatch(/disabled=\{saving \|\| hasErrors\}/);
    expect(FORM).toMatch(/Não informado/);
  });

  it('recibo mostra tipo e PIX', () => {
    expect(RECIBO).toMatch(/PIX: /);
    expect(RECIBO).toMatch(/receiptFooterFor/);
  });
});
