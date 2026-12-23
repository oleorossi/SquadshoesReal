import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

const read = (p: string) => readFileSync(resolve(__dirname, '..', '..', p), 'utf8');
const MIG = read('supabase/migrations/20270101073500_alertas_sugestao_prestador.sql');
const PANEL = read('src/components/contractors/TalaoQrPanel.tsx');
const BOARD = read('src/components/contractors/OsBoardPanel.tsx');
const VIEW = read('src/components/contractors/PrestadorSugestao.tsx');
const HOOK = read('src/hooks/usePrestadorSugestao.ts');

describe('E6 · alertas e sugestão de prestador (contrato)', () => {
  it('nota com pesos explícitos (pontualidade 45, defeito 30, fila 25) e porquê em palavras', () => {
    expect(MIG).toMatch(/0\.45 \* COALESCE\(s\.punctuality_pct, 70\)/);
    expect(MIG).toMatch(/0\.30 \* CASE WHEN s\.defect_pct IS NULL THEN 70/);
    expect(MIG).toMatch(/0\.25 \* CASE WHEN s\.q IS NULL THEN 60/);
    expect(MIG).toMatch(/'sem histórico em 90 dias'/);
    expect(MIG).toMatch(/'sem capacidade cadastrada'/);
    expect(MIG).toMatch(/Só sugere — a escolha é sua/);
  });

  it('mesmo recorte do Quadro: OS ativa, não arquivada, PV fechado fora, produção interna fora', () => {
    expect(MIG).toMatch(/'Faturado', 'Expedido', 'Concluído', 'Finalizado s\/ NF', 'Cancelado', 'Cancelada'/);
    expect(MIG).toMatch(/so\.archived_at IS NULL/);
    expect(MIG).toMatch(/NOT COALESCE\(so\.internal_execution, false\)/);
    expect(MIG).toMatch(/COALESCE\(so\.quoted_deadline,/);
  });

  it('A fazer: atrasou = Urgente com alternativa; vence hoje/amanhã = Hoje; kit > 30 dias = Atenção', () => {
    expect(MIG).toMatch(/'os-atrasada:'/);
    expect(MIG).toMatch(/'os-vence:'/);
    expect(MIG).toMatch(/'kit-antigo:'/);
    expect(MIG).toMatch(/o\.deadline <= p\.today \+ 1/);
    expect(MIG).toMatch(/melhor nota agora/);
    expect(MIG).toMatch(/> 30\n/);
  });

  it('snapshot resiliente: se os itens de prestador falharem, o A fazer sai igual', () => {
    expect(MIG).toMatch(/FROM private\.build_a_fazer_item_rows\(\);/);
    expect(MIG).toMatch(/EXCEPTION WHEN OTHERS THEN\s+RAISE WARNING 'A fazer: itens de prestador ficaram de fora/);
    expect(MIG).toMatch(/ON CONFLICT \(snapshot_id, item_key\) DO NOTHING/);
  });

  it('acesso: RPCs para aprovados; R$/par só gestão; funções internas fechadas', () => {
    expect(MIG).toMatch(/'avgPrice', CASE WHEN v_money THEN m\.avg_price END/);
    expect(MIG).not.toMatch(/'price'|'unitPrice'/);
    expect(MIG).toMatch(/REVOKE ALL ON FUNCTION private\.prestador_metricas\(int\) FROM PUBLIC, anon, authenticated/);
    expect(MIG).toMatch(/REVOKE ALL ON FUNCTION private\.prestador_ranking\(uuid\[\], int\) FROM PUBLIC, anon, authenticated/);
    expect(MIG).toMatch(/REVOKE ALL ON FUNCTION private\.a_fazer_prestador_rows\(\) FROM PUBLIC, anon, authenticated/);
    expect(MIG).toMatch(/REVOKE ALL ON FUNCTION public\.prestador_sugestao\(uuid\[\]\) FROM PUBLIC, anon/);
    expect(MIG.match(/IF NOT public\.is_approved_user\(\) THEN/g)?.length).toBe(2);
  });

  it('não grava nada fora do snapshot do A fazer', () => {
    const code = MIG.replace(/--.*$/gm, '');
    const inserts = code.match(/INSERT INTO [a-z_.]+/g) ?? [];
    expect(new Set(inserts)).toEqual(new Set(['INSERT INTO public.a_fazer_snapshots', 'INSERT INTO public.a_fazer_items']));
    expect(code).not.toMatch(/UPDATE public\.(service_orders|contractors|atelier_)/);
  });

  it('frontend: sugestão no Enviar (só preenche o campo) e desempenho no Quadro', () => {
    expect(HOOK).toContain("rpc('prestador_sugestao', { p_lot_ids: lotIds })");
    expect(HOOK).toContain("rpc('prestador_desempenho', { p_days: days })");
    expect(PANEL).toMatch(/<SugestaoPrestadorCard[\s\S]*onChoose=\{choose\}/);
    expect(PANEL).toMatch(/const choose = \(id: string\) => \{ setContractorId\(id\); setPriceText\(null\); setDue\(null\); \}/);
    expect(BOARD).toContain('<DesempenhoPrestadores previa={previa} />');
    expect(VIEW).toMatch(/data\.canSeeMoney && <th/);
  });
});
