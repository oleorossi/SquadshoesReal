import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const SQL = readFileSync(
  resolve(ROOT, 'supabase/migrations/20270101066200_atelie_ressalva_entrada_baixa_e_delete_where.sql'),
  'utf8',
);

describe('Ateliê — ressalva com entrada automática e baixa imediata', () => {
  it('regulariza a falta com IN e OUT na mesma transação, sem estoque negativo', () => {
    expect(SQL).toContain('atelier_settle_open_kit_shortages');
    expect(SQL).toContain('Entrada automática por ressalva no Ateliê —');
    expect(SQL).toContain('Baixa automática por ressalva no Ateliê —');
    expect(SQL).toContain("'ajuste'");
    expect(SQL).toContain("'consumo_op'");
    expect(SQL).toContain('app.atelier_ressalva_settlement');
    expect(SQL).toContain('atelier_confirm_lot_release');
  });

  it('corrige o DELETE sem WHERE das temporárias de envio (pg-safeupdate)', () => {
    expect(SQL).toContain('DELETE FROM atelier_split_buffer WHERE TRUE;');
    expect(SQL).toContain('DELETE FROM atelier_remessa_remain WHERE TRUE;');
    expect(SQL).toContain('DELETE FROM atelier_remessa_take WHERE TRUE;');
    expect(SQL).toContain("app.atelier_send_os");
    expect(SQL).toContain('tg_atelier_os_only_from_cut');
  });

  it('a migration 066200 liquidava o kit com entrada fictícia (substituída por 074500)', () => {
    expect(SQL).toContain('v_settle := public.atelier_settle_open_kit_shortages(p_lot_id)');
  });

  it('os textos da ressalva dizem que nada entra no estoque sem nota', () => {
    const board = readFileSync(resolve(ROOT, 'src/components/atelier/AtelierOperacao.tsx'), 'utf8');
    const split = readFileSync(resolve(ROOT, 'src/components/atelier/AtelierSplitDialog.tsx'), 'utf8');
    const remessa = readFileSync(resolve(ROOT, 'src/components/atelier/AtelierRemessaPanel.tsx'), 'utf8');
    const shortage = readFileSync(resolve(ROOT, 'src/lib/atelierKitShortage.ts'), 'utf8');
    const lancamento = readFileSync(resolve(ROOT, 'src/components/atelier/AtelierLancamento.tsx'), 'utf8');
    for (const src of [board, split, remessa, shortage, lancamento]) {
      expect(src).not.toContain('baixada na hora');
      expect(src).not.toContain('entrada automática na quantidade que falta');
    }
    expect(shortage).toContain('Nada entra no estoque sem nota');
    expect(split).toContain('Confirmo o envio com ressalva');
    expect(remessa).toContain('Confirmo o envio com ressalva');
    expect(split).toContain('baixada do estoque quando a nota de entrada chegar');
    expect(remessa).toContain('baixada do estoque quando a nota de entrada chegar');
    expect(board).toContain('Confirma o envio com ressalva?');
    expect(board).toContain('Nada entra no estoque sem nota');
    expect(lancamento).toContain('Confirmo o envio com ressalva');
    expect(lancamento).toContain('baixada quando a nota de entrada chegar');
  });
});
