import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { buildTalaoRomaneioHtml } from '@/lib/printTalaoRomaneio';
import { sampleTalaoCard } from '@/lib/talaoPrestador';

const read = (p: string) => readFileSync(resolve(__dirname, '..', '..', p), 'utf8');
const MIG = read('supabase/migrations/20270101073400_kit_material_prestador.sql');
const REPLAY = read('supabase/migrations/20270101073500_kit_envio_replay_por_produto.sql');
const PANEL = read('src/components/contractors/TalaoQrPanel.tsx');
const VIEWS = read('src/components/contractors/TalaoKitViews.tsx');
const HOOK = read('src/hooks/useTalaoPrestador.ts');

describe('E5 · kit e material em poder do prestador (contrato)', () => {
  it('o kit vem da ficha (material de Costura) pelo motor de consumo da OP, na grade do talão', () => {
    expect(MIG).toMatch(/public\.calculate_order_consumption_by_grade\(r\.reference_id, v_grade/);
    expect(MIG).toMatch(/resolve_effective_op_grade\(r\.grade, r\.quantity\)/);
    expect(MIG).toMatch(/= 'costura'/);
    expect(MIG).toMatch(/'semKit'/);
  });

  it('envio e kit na mesma transação, idempotente pelo mesmo id do envio', () => {
    expect(MIG).toMatch(/CREATE OR REPLACE FUNCTION public\.enviar_taloes_prestador_com_kit\(/);
    expect(MIG).toMatch(/v_res := public\.enviar_taloes_prestador\(p_contractor_id, p_lot_ids/);
    expect(MIG).toMatch(/public\.registrar_kit_envio\(\(v_res->>'os_id'\)::uuid, p_kit, p_client_request_id\)/);
    expect(HOOK).toContain("rpc('enviar_taloes_prestador_com_kit'");
    expect(HOOK).toContain('p_kit: p.kit ?? []');
  });

  it('replay do kit é por produto: material novo no mesmo request_id entra; o já gravado não duplica', () => {
    expect(REPLAY).toMatch(/CREATE OR REPLACE FUNCTION public\.registrar_kit_envio\(/);
    expect(REPLAY).toMatch(/client_request_id = p_client_request_id AND product_id = v_pid/);
    expect(REPLAY).not.toMatch(/IF EXISTS \(SELECT 1 FROM public\.atelier_kit_movements WHERE client_request_id = p_client_request_id\) THEN\s+RETURN/);
    expect(PANEL).toContain('setRequestId(newId())');
    expect(PANEL).toContain('onError: (e) => toast.error');
  });

  it('não mexe no estoque nem na custódia das tiras', () => {
    const code = MIG.replace(/--.*$/gm, '');
    expect(code).not.toMatch(/stock_movements|inventory|contractor_material_custody_movements/i);
    expect(MIG).toMatch(/NÃO movimenta estoque/);
  });

  it('saldo = enviado − consumo previsto (bons + perda que voltaram) − devolvido ± ajuste, sem ficar negativo', () => {
    expect(MIG).toMatch(/sum\(r\.qty_good \+ r\.qty_loss\)/);
    expect(MIG).toMatch(/m\.quantity \* LEAST\(1, p\.voltou \/ p\.pares\)/);
    expect(MIG).toMatch(/GREATEST\(0, round\(sum\(CASE WHEN kind = 'enviado' THEN quantity - consumo/);
  });

  it('acesso: aprovados veem saldo sem R$; ajuste só gestão com motivo e audit; escrita só por RPC', () => {
    expect(MIG).toMatch(/'value', CASE WHEN v_money/);
    expect(MIG).toMatch(/'unitCost', CASE WHEN v_money/);
    expect(MIG).toMatch(/Só admin ou gerência ajusta/);
    expect(MIG).toMatch(/'ajuste_kit_prestador'/);
    expect(MIG).toMatch(/REVOKE INSERT, UPDATE, DELETE ON public\.atelier_kit_movements FROM anon, authenticated/);
    expect(MIG).toMatch(/REVOKE ALL ON FUNCTION public\.talao_kit_itens\(uuid\[\]\) FROM PUBLIC, anon, authenticated/);
    expect(MIG).toMatch(/REVOKE ALL ON FUNCTION public\.kit_prestador_linhas\(uuid\) FROM PUBLIC, anon, authenticated/);
    expect(MIG).toMatch(/USING \(public\.user_has_any_role\(ARRAY\['admin', 'gerente'\]\)\)/);
  });

  it('kit só em OS do QR ainda na rua; devolução limitada ao saldo', () => {
    expect(MIG).toMatch(/aberta antes do envio pelo QR: o kit é registrado só nas OS novas/);
    expect(MIG).toMatch(/já voltou: não dá para mandar kit/);
    expect(MIG).toMatch(/o prestador tem % % em poder/);
  });

  it('tela: lista de separação no Enviar e aba Material', () => {
    expect(PANEL).toContain('<KitSeparacao');
    expect(PANEL).toContain("{ id: 'material', label: 'Material'");
    expect(PANEL).toContain('<KitMaterialView canManage={canManage} />');
    expect(VIEWS).toContain('Registrar sobra que voltou');
    expect(VIEWS).toMatch(/canManage && <Button.*data-ajustar/);
  });

  it('romaneio lista o kit que vai junto', () => {
    const html = buildTalaoRomaneioHtml({
      osNumber: 'OS-EX11', contractorName: 'Ateliê Exemplo', sentAt: '2026-12-01', dueBackOn: '2026-12-08',
      taloes: [sampleTalaoCard()], kit: [{ name: 'LINHANYL', unit: 'kg', quantity: 0.108 }, { name: 'Zero', unit: 'm', quantity: 0 }],
    });
    expect(html).toContain('Kit de material que vai junto');
    expect(html).toContain('0,108 kg');
    expect(html).not.toContain('Zero');
    const semKit = buildTalaoRomaneioHtml({
      osNumber: 'OS-EX11', contractorName: 'A', sentAt: '2026-12-01', dueBackOn: '2026-12-08', taloes: [sampleTalaoCard()],
    });
    expect(semKit).not.toContain('Kit de material');
  });
});
