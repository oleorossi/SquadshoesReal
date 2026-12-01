import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const SQL = readFileSync('supabase/migrations/20270101072000_fechamento_prestador.sql', 'utf8');
const PANEL = readFileSync('src/components/contractors/ContractorSettlementPanel.tsx', 'utf8');
const HUB = readFileSync('src/pages/TerceirizadosHub.tsx', 'utf8');
const CHROME = readFileSync('src/components/atelier/AtelierHubChrome.tsx', 'utf8');

describe('E2 · fechamento do prestador — banco', () => {
  it('só acrescenta colunas com padrão no prestador (perda ligada por padrão)', () => {
    expect(SQL).toContain("ADD COLUMN IF NOT EXISTS payment_period text NOT NULL DEFAULT 'mensal'");
    expect(SQL).toContain('ADD COLUMN IF NOT EXISTS loss_discount_enabled boolean NOT NULL DEFAULT true');
    expect(SQL).toContain('ADD COLUMN IF NOT EXISTS loss_discount_material boolean NOT NULL DEFAULT true');
    expect(SQL).not.toMatch(/UPDATE public\.contractors\s+SET[\s\S]*WHERE (?!id = p_contractor_id)/);
  });

  it('toda RPC exige admin/gerente', () => {
    for (const fn of [
      'preview_contractor_settlement', 'close_contractor_settlement', 'cancel_contractor_settlement',
      'list_contractor_settlements', 'get_contractor_settlement', 'set_contractor_settlement_rules',
    ]) {
      const body = SQL.slice(SQL.indexOf(`FUNCTION public.${fn}(`));
      expect(body.slice(0, 2500)).toContain('PERFORM public.contractor_settlement_require_manager()');
    }
    expect(SQL).toContain("user_has_any_role(ARRAY['admin', 'gerente'])");
    expect(SQL).toContain("REVOKE ALL ON public.contractor_settlements FROM PUBLIC, anon, authenticated");
  });

  it('consolida os títulos avulsos num título só e protege contra fechar duas vezes', () => {
    expect(SQL).toContain("'contractor_settlement'");
    expect(SQL).toContain("Consolidado no fechamento");
    expect(SQL).toContain('contractor_settlement_lines_source_uq');
    expect(SQL).toContain('WHERE active AND source_id IS NOT NULL');
    expect(SQL).toContain('O valor mudou desde a prévia');
    expect(SQL).toContain('FOR UPDATE');
  });

  it('perda = serviço + material; estorno de retorno fechado vira desconto', () => {
    expect(SQL).toContain('qty_defect_scrapped');
    expect(SQL).toContain("WHEN c.loss_discount_material THEN c.loss_material_cost_per_pair");
    expect(SQL).toContain("'Estorno do retorno já fechado em '");
  });

  it('cancelar só sem pagamento e devolve os títulos a pendente', () => {
    expect(SQL).toContain('já tem pagamento lançado');
    expect(SQL).toContain("SET status = 'pending'");
  });

  it('não emite nota fiscal', () => {
    expect(SQL).not.toMatch(/\bnf-?e\b|cfop|\b5901\b/i);
  });
});

describe('E2 · fechamento do prestador — tela', () => {
  it('aba Fechamento no hub do Ateliê', () => {
    expect(CHROME).toContain("{ id: 'fechamento', label: 'Fechamento', icon: Receipt }");
    expect(HUB).toContain('<ContractorSettlementPanel />');
  });
  it('manda o valor da tela para o banco conferir e tem prévia sem gravar', () => {
    expect(PANEL).toContain('expectedNet: totals.net');
    expect(PANEL).toContain("params.get('previa') === '1'");
    expect(PANEL).toContain('Prévia: nada foi gravado');
  });
  it('só admin/gerente vê', () => {
    expect(PANEL).toContain("r.role === 'admin' || r.role === 'gerente'");
  });
});
