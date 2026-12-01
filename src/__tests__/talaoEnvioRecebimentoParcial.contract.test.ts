import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import { resolve } from 'path';

const root = resolve(__dirname, '..', '..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');
const FILE = '20270101073900_talao_envio_recebimento_parcial.sql';
const MIG = read(`supabase/migrations/${FILE}`);
const CODE = MIG.replace(/--.*$/gm, '');
const PANEL = read('src/components/contractors/TalaoQrPanel.tsx');
const HOOK = read('src/hooks/useTalaoPrestador.ts');
const KIT = read('src/hooks/useTalaoKit.ts');

const fn = (name: string) => {
  const i = CODE.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  expect(i, name).toBeGreaterThan(-1);
  const j = CODE.indexOf('$$;', CODE.indexOf('AS $$', i));
  return CODE.slice(i, j);
};

describe('Talão · envio e recebimento parcial (contrato)', () => {
  it('número da migration não colide com os reservados', () => {
    const nums = readdirSync(resolve(root, 'supabase/migrations')).filter((f) => f.startsWith('20270101073'));
    for (const r of ['073100', '073400', '073500', '073600']) expect(FILE).not.toContain(r);
    expect(nums.filter((f) => f.startsWith('20270101073900'))).toEqual([FILE]);
  });

  it('remessa guarda os pares e a grade; OS antiga segue com uma remessa aberta', () => {
    expect(CODE).toMatch(/ADD COLUMN IF NOT EXISTS qty_sent integer/);
    expect(CODE).toMatch(/ADD COLUMN IF NOT EXISTS grade_sent jsonb/);
    expect(CODE).toMatch(/WHERE status IN \('a_enviar', 'enviado'\) AND qty_sent IS NULL/);
  });

  it('envio: trava o talão, nunca passa do saldo por numeração, uma OS por remessa', () => {
    const e = fn('enviar_taloes_prestador');
    expect(e).toMatch(/p_envio jsonb DEFAULT NULL/);
    expect(e).toMatch(/FROM public\.order_lots WHERE id = ANY\(v_lots\) ORDER BY id FOR UPDATE/);
    expect(e).toMatch(/NOT IN \('livre', 'parcial'\)/);
    expect(e).toMatch(/talao_envio_grade\(v_lot, p_envio, true\)/);
    expect(e).toMatch(/v_q > COALESCE\(\(v_card->>'saldo'\)::int, 0\)/);
    expect(e).toMatch(/qty_sent, grade_sent\)/);
    expect(fn('talao_envio_grade')).toMatch(/só há % par\(es\) na fábrica/);
    expect(fn('enviar_taloes_prestador_com_kit')).toMatch(/p_client_request_id, p_envio\)/);
  });

  it('recebimento: parcial (0 < soma ≤ falta), fecha quando bons + perda = enviado, um retorno canônico por conferência', () => {
    const c = fn('conferir_talao_prestador');
    expect(c).toMatch(/p_os_id uuid DEFAULT NULL/);
    expect(c).toMatch(/v_good \+ v_defect \+ v_loss = 0/);
    expect(c).toMatch(/v_good \+ v_defect \+ v_loss > v_pending/);
    expect(c).toMatch(/v_sent := COALESCE\(v_item\.qty_sent, v_lot\.quantity, 0\)/);
    expect(c.match(/register_service_order_return\(/g)?.length).toBe(1);
    expect(c).toMatch(/IF v_after = 0 THEN/);
  });

  it('kit proporcional ao que vai; consumo sobre os pares da remessa', () => {
    expect(fn('talao_kit_itens')).toMatch(/talao_envio_grade\(r\.id, p_envio, false\)/);
    expect(fn('kit_prestador_linhas')).toMatch(/sum\(COALESCE\(i\.qty_sent, l\.quantity\)\)/);
    expect(KIT).toMatch(/p_envio: envio/);
  });

  it('Montagem: cabedal pronto só com tudo de volta', () => {
    expect(fn('talao_cabedal_estado')).toMatch(/WHEN v_open = 0 AND v_saldo = 0 THEN 'pronto'/);
  });

  it('busca digitada: número da OP comparado como número; OP/PV sozinho lista os talões', () => {
    expect(fn('talao_prestador_buscar')).toMatch(/::bigint = v_m\[1\]::bigint/);
    expect(fn('talao_prestador_opcoes')).toMatch(/v_ids\[1:60\]/);
    expect(CODE).toMatch(/GRANT EXECUTE ON FUNCTION public\.talao_prestador_opcoes\(text\) TO authenticated/);
    expect(CODE).toMatch(/GRANT EXECUTE ON FUNCTION public\.talao_saldo_fabrica\(\) TO authenticated/);
  });

  it('tela: campo digitado é a entrada principal; câmera secundária; parcial só manda o que mudou', () => {
    expect(PANEL).toMatch(/data-bip-input/);
    expect(PANEL).toMatch(/variant="outline" className="h-12 w-12[\s\S]{0,240}data-bip-camera/);
    expect(PANEL).toMatch(/envio: envioPayload\(list, grades\)/);
    expect(HOOK).toMatch(/\.\.\.\(p\.envio\?\.length \? \{ p_envio: p\.envio \} : \{\}\)/);
    expect(HOOK).toMatch(/\.\.\.\(p\.osId \? \{ p_os_id: p\.osId \} : \{\}\)/);
  });
  it('kit_prestador_linhas mantém o ramo do Ateliê da #822 (073800) e conta os pares da remessa', () => {
    const i = CODE.indexOf('CREATE OR REPLACE FUNCTION public.kit_prestador_linhas(');
    const k = CODE.slice(i, CODE.indexOf('$function$;', CODE.indexOf('AS $function$', i)));
    expect(k).toMatch(/atelier_prog AS/);
    expect(k).toMatch(/FROM public\.atelier_job_parts p/);
    expect(k).toMatch(/COALESCE\(m\.talao_os_id, m\.service_order_id\) AS os_key/);
    expect(k).toMatch(/count\(DISTINCT os_key\) FILTER \(WHERE aberta\)/);
    expect(k).toMatch(/sum\(COALESCE\(i\.qty_sent, l\.quantity\)\)/);
    expect(FILE > '20270101073800_atelie_lancar_e_enviar.sql').toBe(true);
  });
});
