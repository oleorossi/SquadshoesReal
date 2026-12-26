import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf8');
const MIG = 'supabase/migrations/20270109220000_unificacao_motor_tiras_calcadista.sql';

describe('Ateliê › Tiras: motor reserva e gera OS; RPC legada sem EXECUTE de authenticated', () => {
  const view = read('src/components/atelier/AtelierStrapsView.tsx');
  const hook = read('src/hooks/useAtelierStraps.ts');
  const sql = read(MIG);

  it('a tela não chama a RPC legada de OS paralela', () => {
    expect(view).not.toContain('Gerar OC');
    expect(view).not.toContain('Gerar OS');
    expect(view).toContain('OS automática');
    expect(view).not.toContain('useGenerateAtelierStrapService');
    expect(hook).not.toContain("rpc('generate_atelier_strap_service'");
    expect(hook).not.toContain("rpc('generate_atelier_strap_purchase_and_service'");
  });

  it('a migration revoga EXECUTE de authenticated e anon nas RPCs legadas', () => {
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.generate_atelier_strap_service(uuid, uuid, numeric, uuid, uuid, numeric) FROM PUBLIC, anon, authenticated');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.generate_atelier_strap_purchase_and_service(uuid, uuid, numeric, uuid, uuid, numeric) FROM PUBLIC, anon, authenticated');
  });
});
