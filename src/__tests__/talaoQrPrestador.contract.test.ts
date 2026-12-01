import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { ATELIER_HUB_TABS, resolveAtelierHubTab } from '@/components/atelier/AtelierHubChrome';

const read = (p: string) => readFileSync(resolve(__dirname, '..', '..', p), 'utf8');
const MIG = read('supabase/migrations/20270101073300_talao_qr_prestador.sql');
const PANEL = read('src/components/contractors/TalaoQrPanel.tsx');
const HUB = read('src/pages/TerceirizadosHub.tsx');

describe('E4 · envio e retorno pelo QR do talão (contrato)', () => {
  it('o envio cria a OS oficial com preço e prazo e despacha depois das linhas', () => {
    expect(MIG).toMatch(/INSERT INTO public\.service_orders \(/);
    expect(MIG).toMatch(/dispatch_tracked, quantity, unit_price, total_value/);
    const linhas = MIG.indexOf('INSERT INTO public.service_order_items (');
    const despachos = MIG.indexOf("v_so, p_contractor_id, r.quantity, now(), 'talao:'");
    expect(linhas).toBeGreaterThan(0);
    expect(despachos).toBeGreaterThan(linhas);
    expect(MIG).toMatch(/service_order_id, unit_price, client_request_id/);
  });

  it('a conferência usa o retorno canônico (conta a pagar e fechamento) e devolve o defeito ao prestador', () => {
    expect(MIG).toMatch(/v_res := public\.register_service_order_return\(/);
    expect(MIG).toMatch(/'retrabalho talao:'/);
    expect(MIG).toMatch(/bons \+ defeito \+ perda = %/);
    expect(MIG).toMatch(/Diga qual é o defeito/);
  });

  it('preço: só admin/gerente altera; valores só para a gestão', () => {
    expect(MIG).toMatch(/Só admin ou gerência altera o R\$\/par/);
    expect(MIG).toMatch(/'amount', CASE WHEN v_money/);
    expect(MIG).toMatch(/'unitPrice', CASE WHEN p_money/);
    expect(MIG).toMatch(/atelier_suggested_pair_price\(p_contractor_id, 'costura'/);
  });

  it('PV fechado ou apagado, OP antiga e talão já enviado não vão', () => {
    for (const s of ['Faturado', 'Expedido', 'Concluído', 'Finalizado s/ NF', 'Cancelado']) {
      expect(MIG).toContain(`'${s}'`);
    }
    expect(MIG).toMatch(/r\.op_created < v_cutover/);
    expect(MIG).toMatch(/v_card->>'state' <> 'livre'/);
  });

  it('acesso e escrita: usuário aprovado, tabela nova só leitura pela API', () => {
    expect((MIG.match(/IF NOT public\.is_approved_user\(\)/g) ?? []).length).toBeGreaterThanOrEqual(5);
    expect(MIG).toMatch(/REVOKE INSERT, UPDATE, DELETE ON public\.atelier_talao_os_returns FROM anon, authenticated/);
    expect(MIG).toMatch(/REVOKE ALL ON FUNCTION public\.talao_prestador_card\(uuid, boolean\) FROM PUBLIC, anon, authenticated/);
  });

  it('a OS antiga sem preço continua com o "voltou" da tela de Talões', () => {
    expect(MIG).toMatch(/CREATE OR REPLACE FUNCTION public\.receber_talao_os/);
    expect(MIG).toMatch(/os\.service_order_id IS NOT NULL/);
    expect(MIG).toMatch(/aberta antes do envio pelo QR/);
  });

  it('aba Bipar talão no Ateliê, carregada só quando aberta, com câmera e romaneio', () => {
    expect(ATELIER_HUB_TABS.has('bipar')).toBe(true);
    expect(resolveAtelierHubTab('talao')).toBe('bipar');
    expect(resolveAtelierHubTab('qr')).toBe('bipar');
    expect(HUB).toContain("{tab === 'bipar' && <TalaoQrPanel />}");
    expect(PANEL).toContain('QrScanDialog');
    expect(PANEL).toContain('printTalaoRomaneio');
    expect(PANEL).toContain('capture="environment"');
  });
});
