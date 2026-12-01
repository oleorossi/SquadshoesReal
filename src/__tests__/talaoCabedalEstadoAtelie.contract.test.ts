import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { casamentoTalao } from '@/lib/taloesOs';
import { previaCompleta } from '@/lib/taloesPrevia';

const SQL = readFileSync('supabase/migrations/20270101074100_talao_cabedal_estado_atelie.sql', 'utf8');

describe('painel de talões enxerga o cabedal do Ateliê (cabedal_prep_jobs)', () => {
  it('talao_cabedal_estado consulta o Ateliê antes do fallback por roteiro', () => {
    const corpo = SQL.slice(SQL.indexOf('FUNCTION public.talao_cabedal_estado(p_lot_id'));
    const iAtelie = corpo.indexOf('public.talao_cabedal_estado_atelie(p_order_id)');
    const iOsTalao = corpo.indexOf('atelier_talao_os_items');
    const iFallback = corpo.indexOf("= 'Costura Cabedal'");
    expect(iOsTalao).toBeGreaterThan(0);
    expect(iAtelie).toBeGreaterThan(iOsTalao);
    expect(iFallback).toBeGreaterThan(iAtelie);
  });
  it('helper lê jobs de costura/aviamento do item da OP com prestador e OS', () => {
    expect(SQL).toContain('public.cabedal_prep_jobs');
    expect(SQL).toContain("j.sector IN ('costura_cabedal', 'aviamento')");
    expect(SQL).toContain('j.sale_order_item_id = op.item');
    expect(SQL).toContain('public.service_orders');
    expect(SQL).toContain('public.contractors');
    expect(SQL).toMatch(/'partially_sent', 'sent_to_contractor', 'realized', 'partially_received'\) THEN 'na_rua'/);
    expect(SQL).toMatch(/'received_at_factory', 'done'\) THEN 'pronto'/);
    expect(SQL).toContain("'detalhe'");
  });
  it('é só leitura: STABLE, sem tabela nova nem escrita', () => {
    expect(SQL).not.toMatch(/CREATE\s+TABLE|INSERT\s+INTO|UPDATE\s+public\.|DELETE\s+FROM/i);
    expect(SQL.match(/^STABLE$/gm)?.length).toBe(2);
    expect(SQL).toContain('REVOKE ALL ON FUNCTION public.talao_cabedal_estado_atelie(uuid) FROM PUBLIC, anon');
  });
  it('Montagem mostra o resumo do Ateliê quando o cabedal ainda aguarda', () => {
    const { ops } = previaCompleta();
    const op = ops[0];
    const t = {
      ...op.lots[0],
      cabedal: {
        modo: 'prestador' as const,
        status: 'aguardando' as const,
        prestador: null,
        os: null,
        detalhe: 'Costura Cabedal: aguardando envio · Aviamento: recebido (Claudio · OS-00395)',
        origem: 'atelie',
      },
    };
    const c = casamentoTalao(op, t, []);
    expect(c.cabedal).toBe('aguardando');
    const msg = c.aguardando.find((a) => a.componente === 'cabedal')?.detalhe ?? '';
    expect(msg).toContain('Aviamento: recebido (Claudio · OS-00395)');
  });
});
