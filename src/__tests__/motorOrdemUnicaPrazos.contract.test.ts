import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf8');
const m1 = read('supabase/migrations/20270101054700_motor_prazos_config.sql');
const m2 = read('supabase/migrations/20270101054800_motor_ordem_unica_agenda.sql');
const m3 = read('supabase/migrations/20270101054900_motor_compras.sql');
const COR_FILE = '20270103080000_motor_ordem_cor_a_cor.sql';
const m4 = read(`supabase/migrations/${COR_FILE}`);

/** Corpo de uma função CREATE OR REPLACE da migration (até o próximo $function$). */
function fnBody(sql: string, name: string): string {
  const start = sql.indexOf(`FUNCTION public.${name}(`);
  expect(start, `função ${name} não encontrada`).toBeGreaterThanOrEqual(0);
  const open = sql.indexOf('$function$', start);
  const close = sql.indexOf('$function$', open + 10);
  return sql.slice(open, close);
}

describe('motor 1/3 — Prazos do motor (config)', () => {
  it('adiciona os prazos configuráveis com padrões que repetem o comportamento de antes', () => {
    expect(m1).toContain('default_prep_business_days integer,');
    expect(m1).toContain('default_oc_lead_days integer NOT NULL DEFAULT 10');
    expect(m1).toContain('oc_urgency_window_business_days integer NOT NULL DEFAULT 2');
    expect(m1).toContain("motor_cabedal_gate_sector text NOT NULL DEFAULT 'Montagem'");
  });

  it('lead de OC sem cadastro vem da configuração, não do 10 fixo', () => {
    const body = fnBody(m1, 'get_effective_supplier_lead_days');
    expect(body).toContain('motor_default_oc_lead_days()');
  });

  it('prazo efetivo do prestador: referência → padrão → Costura/Aviamento', () => {
    const body = fnBody(m1, 'atelier_effective_prep_business_days');
    expect(body).toContain('prep_business_days');
    expect(body).toContain('default_prep_business_days');
    expect(body).toContain('costura_offset_days');
  });

  it('update_motor_settings NÃO liga auto_motor nem liberação urgente', () => {
    const body = fnBody(m1, 'update_motor_settings');
    const allowed = body.slice(body.indexOf('v_allowed text[]'), body.indexOf('];'));
    expect(allowed).not.toContain('auto_motor_enabled');
    expect(allowed).not.toContain('urgent_release_without_material');
    expect(body).toContain('is_approved_user()');
  });

  it('reserva do kit: só marca reservas do PV (order_id NULL) como atelier_prep, sem mexer em quantidade', () => {
    const body = fnBody(m1, 'atelier_link_kit_reservations_for_item');
    expect(body).toContain('order_id IS NULL');
    expect(body).toContain("'atelier_prep'");
    expect(body).not.toMatch(/quantity_reserved\s*=/);
    expect(body).not.toMatch(/DELETE FROM/i);
  });

  it('materialização liga o kit às reservas ao aprovar', () => {
    const body = fnBody(m1, 'materialize_cabedal_prep_demands');
    expect(body).toContain('atelier_link_kit_reservations_for_item(r.item_id)');
  });

  it('expõe datas previstas do prestador com capacidade', () => {
    const body = fnBody(m1, 'atelier_jobs_expected_dates');
    expect(body).toContain('capacity_pairs_per_day');
    expect(m1).toContain('capacity_pushed');
  });
});

describe('motor 2/3 — ordem única + agenda', () => {
  it('estado do motor fica em tabela própria (não reescreve production_queue)', () => {
    expect(m2).toContain('CREATE TABLE IF NOT EXISTS public.production_motor_state');
    expect(m2).toContain('CREATE TABLE IF NOT EXISTS public.production_motor_forecast');
    expect(m2).not.toMatch(/UPDATE\s+public\.production_queue/i);
  });

  it('close_score passa a medir pares produzidos', () => {
    const body = fnBody(m2, 'production_sequence_close_score');
    expect(body.toLowerCase()).toContain('processed');
  });

  it('ordem original (migration 2/3): fixado → congelado → urgente → semana → progresso → mescla por pares → cor/ref', () => {
    // Histórico: a definição vigente hoje é a da migration "cor a cor" (bloco abaixo).
    const body = fnBody(m2, 'production_motor_order');
    expect(body).toContain('interleave_key');
    expect(body).toContain('billing_anchor');
    expect(body).toContain('is_urgent');
  });

  it('agenda: complexo espera a volta do prestador; falta de material espera a OC; setores da rua não entram', () => {
    const body = fnBody(m2, 'recompute_production_schedule_impl_249');
    expect(body).toContain('_rq_cab');
    expect(body).toContain('motor_material_eta');
    expect(body).toContain("'Corte Cabedal'");
    expect(body).toContain('production_motor_forecast');
    expect(body).toContain('refresh_purchase_order_motor_priority');
  });

  it('list_production_sequence expõe os campos do motor para Fila/Gestão', () => {
    expect(m2).toContain('DROP FUNCTION IF EXISTS public.list_production_sequence');
    for (const col of ['item_class', 'billing_anchor', 'is_urgent', 'earliest_start', 'wait_reason', 'projected_completion']) {
      expect(m2).toContain(col);
    }
    expect(m2).toContain('CREATE OR REPLACE VIEW public.v_production_motor_plan');
  });

  it('queue_position do Kanban segue a mesma ordem do motor', () => {
    expect(m2).toContain('v_production_queue_detail');
    expect(m2).toContain('SELECT ms.motor_position FROM production_motor_state ms WHERE ms.order_key = q.order_id');
  });
});

describe('motor — ordem cor a cor (decisão do Leonardo, t391u)', () => {
  const candidates = fnBody(m4, 'production_motor_candidates');
  const order = fnBody(m4, 'production_motor_order');
  const reorder = fnBody(m4, 'production_motor_reorder_group');
  const corte = fnBody(m4, 'list_corte_wip_for_sector');

  /** Código SQL sem os comentários `--` (para não casar com texto explicativo). */
  const code = (sql: string) => sql.replace(/--.*$/gm, '');

  it('a definição vigente de production_motor_order é a da migration cor a cor (ninguém sobrescreve depois)', () => {
    const dir = resolve(__dirname, '../../supabase/migrations');
    const definers = readdirSync(dir)
      .filter((f) => f.endsWith('.sql'))
      .filter((f) => readFileSync(resolve(dir, f), 'utf8').includes('FUNCTION public.production_motor_order('))
      .sort();
    expect(definers[definers.length - 1]).toBe(COR_FILE);
  });

  it('é só troca de função: nenhuma tabela, dado, backfill nem flag do motor', () => {
    const sql = code(m4);
    expect(sql).not.toMatch(/\b(CREATE|ALTER|DROP)\s+TABLE\b/i);
    expect(sql).not.toMatch(/\b(INSERT\s+INTO|DELETE\s+FROM|TRUNCATE)\b/i);
    expect(sql).not.toMatch(/\bUPDATE\s+public\./i);
    expect(sql).not.toMatch(/SET\s+auto_motor_enabled|SET\s+urgent_release_without_material/i);
    expect(sql).not.toMatch(/aplicar_bloqueio_operador_corte/); // nenhuma tabela nova
    expect(sql).not.toMatch(/PV-00249|PV-00251|LOTE-00004/);
  });

  it('mantém pin > congelado > cor em andamento > urgente > semana de faturamento, nessa precedência', () => {
    // fases calculadas nos candidatos
    const phase = candidates.slice(candidates.indexOf('ph AS ('), candidates.indexOf('grp AS ('));
    const i0 = phase.indexOf('b.pinned_position IS NOT NULL THEN 0');
    const i1 = phase.indexOf('WHEN b.is_frozen THEN 1');
    const i2 = phase.indexOf('THEN 2');
    const i3 = phase.indexOf('WHEN b.is_urgent THEN 3');
    const i4 = phase.indexOf('ELSE 4');
    expect(i0).toBeGreaterThanOrEqual(0);
    expect([i0, i1, i2, i3, i4]).toEqual([...[i0, i1, i2, i3, i4]].sort((a, b) => a - b));
    // e o ORDER BY final usa essa mesma precedência
    const ob = order.slice(order.indexOf('row_number() OVER ('));
    const idx = [
      '(c.pinned_position IS NULL), c.pinned_position',
      'CASE WHEN c.is_frozen THEN 0 ELSE 1 END',
      'COALESCE(c.frozen_position, 2147483647)',
      'c.phase,',
      'CASE WHEN c.phase >= 2 THEN c.billing_anchor END NULLS LAST',
      'ord.part_pos',
    ].map((t) => ob.indexOf(t));
    idx.forEach((i) => expect(i).toBeGreaterThanOrEqual(0));
    expect(idx).toEqual([...idx].sort((a, b) => a - b));
  });

  it('cor canônica: lower(btrim(color)); dentro da semana a ordem é cor → referência → avanço → nº do PV', () => {
    expect(candidates).toContain("lower(btrim(COALESCE(l.color, ''))) AS color_norm");
    // cadastro sem código de referência cai no nome (hoje há refs com code vazio)
    expect(candidates).toContain("COALESCE(NULLIF(btrim(l.reference_code), ''), l.reference_name, '')");
    const nat = candidates.slice(candidates.indexOf('ORDER BY c.grp_blocked'));
    const cols = ['c.grp_blocked', 'c.color_norm', 'c.blocked', 'c.color_key', 'c.ref_norm', 'c.pv_progress DESC', 'c.pv_number NULLS LAST']
      .map((t) => nat.indexOf(t));
    cols.forEach((i) => expect(i).toBeGreaterThanOrEqual(0));
    expect(cols).toEqual([...cols].sort((a, b) => a - b));
  });

  it('complexo e simples se alternam DENTRO da mesma cor (mescla por pares particionada por cor)', () => {
    expect(candidates).toContain('PARTITION BY p.phase, p.billing_anchor, p.color_norm, p.item_class');
    expect(candidates).toContain('AS color_key');
  });

  it('item bloqueado não segura a cor: cor 100% bloqueada vai depois; bloqueado fica por último na cor', () => {
    expect(candidates).toContain('bool_and(p.blocked) AS grp_blocked');
    // bloqueado vem do estado gravado pela agenda (não depende da ordem → sem ciclo)
    expect(candidates).toContain('LEFT JOIN public.production_motor_state s ON s.order_key = l.order_key');
    expect(candidates).toContain("s.wait_reason = 'aguardando_solado'");
    expect(candidates).toContain('s.earliest_start > public.br_today()');
    // bloqueio vencido (data passada) deixa de bloquear sozinho
    expect(candidates).toContain('s.wait_reason IS NOT NULL');
  });

  it('cor em andamento: última OP que apontou em setor-raiz; só vale para item liberado da 1ª semana aberta', () => {
    const cur = candidates.slice(candidates.indexOf('cur AS ('), candidates.indexOf('base AS ('));
    expect(cur).toContain('public.production_pointings');
    expect(cur).toContain('ORDER BY pp.created_at DESC');
    for (const stage of ["'corte cabedal'", "'palmilha · fibra'", "'palmilha · forração'"]) {
      expect(cur).toContain(stage);
    }
    expect(candidates).toContain('NOT b.is_urgent AND NOT b.blocked');
    expect(candidates).toContain('b.billing_anchor IS NOT DISTINCT FROM (SELECT f.anchor FROM first_open f)');
    expect(candidates).toContain('b.pinned_position IS NULL AND NOT b.is_frozen AND NOT b.is_urgent');
  });

  it('Montagem não para: regra pura, limite de 2 dias de Montagem, só dentro do mesmo bloco de semana', () => {
    expect(m4).toMatch(/FUNCTION public\.production_motor_reorder_group\([\s\S]*?\)\s+RETURNS uuid\[\]\s+LANGUAGE plpgsql\s+IMMUTABLE/);
    // traz o 1º item do OUTRO tipo, que pode começar (não bloqueado), quando o mesmo tipo passou do limite
    expect(reorder).toContain('v_run_pairs >= GREATEST(COALESCE(p_run_limit, 0), 1)');
    expect(reorder).toContain('p_classes[v_j] IS DISTINCT FROM v_run_class');
    expect(reorder).toContain('NOT COALESCE(p_blocked[v_j], false)');
    // agrupa por (fase, semana): nunca cruza semana nem mistura urgente com normal
    expect(order).toContain('GROUP BY c.phase, c.billing_anchor');
    expect(order).toContain('WHERE c.phase >= 2');
    // limite = 2 × pares/dia do setor-porta (Montagem, configurável), 600 se não houver cadastro
    expect(order).toContain('2 * COALESCE(');
    expect(order).toContain('public.sector_settings');
    expect(order).toContain('motor_cabedal_gate_sector');
    expect(order).toContain("'Montagem'");
  });

  it('congelados e fixados não se mexem: desempate só pela chave antiga', () => {
    expect(candidates).toContain('AS legacy_key');
    expect(order).toContain('CASE WHEN c.phase < 2 THEN c.legacy_key END NULLS LAST');
    expect(order).toContain('COALESCE(c.frozen_position, 2147483647)');
  });

  it('Fila de Corte segue a ordem do motor e não usa mais a coluna inexistente technical_sheet_id', () => {
    expect(corte).toContain('LEFT JOIN public.production_motor_order() mo ON mo.order_id = o.id');
    expect(corte).toContain('ORDER BY mo.motor_position NULLS LAST, so.delivery_deadline NULLS LAST, o.order_number');
    expect(code(corte)).not.toContain('technical_sheet_id');
    expect(corte).toContain('is_approved_user()');
  });

  it('as 4 funções ficam sem acesso para anon e liberadas só para authenticated/service_role', () => {
    for (const fn of [
      'production_motor_reorder_group(uuid[], text[], integer[], boolean[], integer)',
      'production_motor_candidates()',
      'production_motor_order()',
      'list_corte_wip_for_sector(text)',
    ]) {
      expect(m4).toContain(`REVOKE ALL ON FUNCTION public.${fn} FROM PUBLIC, anon;`);
      expect(m4).toContain(`GRANT EXECUTE ON FUNCTION public.${fn} TO authenticated, service_role;`);
    }
  });

  it('a assinatura da ordem não mudou (quem chama continua igual): agenda e Sequência leem as mesmas colunas', () => {
    const sig = order.length > 0 ? m4.slice(m4.indexOf('FUNCTION public.production_motor_order()'), m4.indexOf('$function$', m4.indexOf('FUNCTION public.production_motor_order()'))) : '';
    for (const col of ['order_key uuid', 'sale_order_item_id uuid', 'item_class text', 'billing_anchor date', 'is_urgent boolean', 'interleave_key numeric', 'motor_position integer']) {
      expect(sig).toContain(col);
    }
    expect(m4).not.toMatch(/DROP FUNCTION[^;]*production_motor_order/i);
  });

  it('cenários sintéticos cobrem a regra de cor, o bloqueio, o urgente e a Montagem não para', () => {
    const path = 'tests/sql/scratch/motor-cor-a-cor-cenarios.sql';
    expect(existsSync(resolve(__dirname, '../..', path))).toBe(true);
    const sc = read(path);
    expect(sc).toContain(`\\ir ../../../supabase/migrations/${COR_FILE}`);
    for (const t of [
      '1 cor agrupada', '2 mescla na cor', '3 semana manda', '4b azul bloqueada', '5 bloqueado por último na cor',
      '7 Montagem não para', '8 só um tipo: sem troca', '9 complexo bloqueado não é trazido', '10 não cruza semana',
      '12 pin > congelados > resto', '14a urgente depois da cor em andamento', '15 urgente sem cor em andamento',
      '16 cor em andamento bloqueada', '17 só a 1ª semana aberta', '18 avanço do PV, depois número', '19b ref sem código usa o nome',
    ]) {
      expect(sc, `cenário ausente: ${t}`).toContain(t);
    }
    // nunca roda no banco vivo
    expect(sc).toContain('NUNCA rodar no banco de produção');
    expect(existsSync(resolve(__dirname, '../../tests/sql/integration/motor-cor-a-cor-cenarios.sql'))).toBe(false);
  });

  it('a tela Sequência e o painel do motor descrevem a regra cor a cor', () => {
    const page = read('src/pages/ProducaoSequencia.tsx');
    expect(page).toContain('Dentro da semana o motor produz cor a cor');
    expect(page).toContain('a Montagem');
    expect(page).toContain('Item sem material, solado ou cabedal não segura a cor');
    expect(page).toContain('Fila de Corte seguem esta mesma ordem');
    expect(page).not.toContain('mesclados por pares → cor → ref');
    expect(read('src/components/motor/MotorPanels.tsx')).toContain('cor a cor dentro da semana de faturamento');
  });
});

describe('motor 3/3 — compras automáticas', () => {
  it('OC do kit continua rascunho/sugerida (OC real só pelo clique Gerar OC)', () => {
    const body = fnBody(m3, 'process_cabedal_prep_purchase_shortages_po');
    expect(body).toContain("CASE WHEN v_supplier_id IS NULL THEN 'draft' ELSE 'suggested' END");
    expect(body).not.toMatch(/status\s*=\s*'pending'/);
    expect(body).toContain('v_promised := v_send');
    expect(body).toContain('expedite');
  });

  it('prioridade fica em tabela própria e não altera a OC', () => {
    const body = fnBody(m3, 'refresh_purchase_order_motor_priority');
    expect(body).not.toMatch(/UPDATE\s+public\.purchase_orders/i);
    expect(body).toContain("'atrasada'");
    expect(body).toContain('weekly_purchase_cap_brl');
  });

  it('gatilho de despacho preserva as datas do motor na OC do kit', () => {
    const body = fnBody(m3, 'refresh_purchase_order_dispatch_fields');
    expect(body).toContain("source_type = 'cabedal_prep' AND sector_need_date IS NOT NULL");
  });

  it('sugestão de compra usa os materiais de cada item (sem multiplicar pelo nº de itens)', () => {
    const body = fnBody(m3, 'list_cabedal_motor_purchase_snapshot');
    expect(body).toContain('sale_order_material_demand_lines');
    expect(body).toContain('sale_order_item_id');
  });
});

describe('motor — telas', () => {
  it('Prazos do motor usa as RPCs novas e não grava as chaves do Leonardo', () => {
    const panel = read('src/components/atelier/MotorPrazosPanel.tsx');
    const hook = read('src/hooks/useMotorConfig.ts');
    expect(hook).toContain("'get_motor_config'");
    expect(hook).toContain("'update_motor_settings'");
    expect(panel).not.toMatch(/mutate\(\{\s*auto_motor_enabled/);
    expect(panel).not.toMatch(/mutate\(\{\s*urgent_release_without_material/);
    expect(read('src/pages/MotorProducao.tsx')).toContain('<MotorPrazosPanel />');
    expect(read('src/pages/TerceirizadosHub.tsx')).toContain('<MotorPrazosResumo />');
  });

  it('lista de OCs lê a prioridade do motor só para o selo; abertas recentes vêm primeiro', () => {
    const page = read('src/pages/PurchaseOrders.tsx');
    expect(page).not.toContain('sortByMotorPriority(filtered, motorPriority)');
    expect(page).toContain('motorUrgencyLabel');
    expect(page).toContain("closed = new Set(['cancelled', 'canceled', 'received'])");
    const hook = read('src/hooks/usePurchaseOrderMotorPriority.ts');
    expect(hook).not.toMatch(/\.(insert|update|upsert|delete)\(/);
  });
});
