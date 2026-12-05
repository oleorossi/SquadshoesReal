import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const read = (path: string) => readFileSync(resolve(ROOT, path), 'utf8');

const pvCard = read('src/components/sale-orders/PvServiceOrdersCard.tsx');
const globalSearch = read('src/components/layout/GlobalSearch.tsx');
const serviceOrderHooks = read('src/hooks/useContractors.ts');
const generateHooks = read('src/hooks/useGenerateOpServiceOrders.ts');

describe('Descoberta completa das OS de um PV', () => {
  it('cobre todas as identidades persistidas no cabeçalho e nas linhas', () => {
    expect(pvCard).toContain('source_sale_order_id.eq.${saleOrderId}');
    expect(pvCard).toContain('sale_order_id.eq.${saleOrderId}');
    expect(pvCard).toContain(".contains('linked_sale_order_ids', [saleOrderId])");
    expect(pvCard).toContain(".in('source_sale_order_item_id', itemIds)");
    expect(pvCard).toContain(".overlaps('selected_sale_order_item_ids', itemIds)");
    expect(pvCard).toContain(".from('service_order_items')");
    expect(pvCard).toContain('sale_order_id.eq.${saleOrderId},order_id.in.');
    expect(pvCard).toContain('dedupeAndSortPvServiceOrders');
  });

  it('atribui contêineres por linha e não exibe total global como se fosse do PV', () => {
    expect(pvCard).toContain('attributeServiceOrderToPv');
    expect(pvCard).toContain("attribution.totalValue == null ? '—'");
    expect(pvCard).toContain('Totais compartilhados sem rateio não entram na soma');
    expect(pvCard).toContain('Total ativo atribuível ao PV');
  });

  it('não transforma falha de vínculo em ausência silenciosa de OS', () => {
    expect(pvCard).toContain('isError, error, refetch');
    expect(pvCard).toContain('Não foi possível conferir as OS deste pedido.');
    expect(pvCard).toContain('Tentar novamente');
  });
});

describe('Busca global — isolamento por permissão de domínio', () => {
  const buscaLib = read('src/lib/buscaGlobal.ts');
  const buscaHook = read('src/hooks/useBuscaGlobal.ts');
  const buscaSql = read('supabase/migrations/20261205021005_busca_global_os_views_canonicas.sql');

  it('mantém fontes e permissões independentes para Terceirizados e Tiras', () => {
    expect(buscaLib).toContain("os: '/terceirizados'");
    expect(buscaLib).toContain("os_tira: '/tiras-artesanais'");
    expect(buscaSql).toContain('FROM public.v_non_strap_service_orders s');
    expect(buscaSql).toContain('FROM public.v_strap_service_orders s');
    expect(buscaSql).toContain("'os' = ANY (p_tipos)");
    expect(buscaSql).toContain("'os_tira' = ANY (p_tipos)");
    expect(buscaHook).toContain('permitidos.has(r.tipo)');
    expect(globalSearch).not.toContain('const allServiceOrders');
  });

  it('aplica um teto por tipo (inclusive OS) antes de renderizar resultados', () => {
    expect(buscaSql).toContain('GREATEST(1, LEAST(coalesce(p_limite, 5), 10))');
    const osBlock = buscaSql.slice(buscaSql.indexOf("(SELECT 'os'::text"), buscaSql.indexOf("(SELECT 'produto'::text"));
    expect(osBlock.match(/LIMIT v_lim\)/g)).toHaveLength(2);
  });

  it('erro de busca aparece (não vira ausência silenciosa de resultados)', () => {
    expect(globalSearch).toContain('Erro ao buscar');
    expect(buscaHook).toContain('erro: consultavel ? query.error : null');
    expect(buscaLib).toContain('if (error) throw');
  });
});

describe('Atualização do card do PV', () => {
  it('invalida o prefixo do card depois dos escritores canônicos e manuais de OS', () => {
    expect(generateHooks.match(/queryKey: \['pv_service_orders'\]/g)?.length).toBeGreaterThanOrEqual(2);
    expect(serviceOrderHooks.match(/queryKey: \['pv_service_orders'\]/g)?.length).toBeGreaterThanOrEqual(5);
  });
});
