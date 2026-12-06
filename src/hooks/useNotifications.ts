import { useQuery } from '@tanstack/react-query';
import { apiService } from '@/lib/apiService';
import { supabase } from '@/integrations/supabase/client';
import { openBalanceOf } from '@/lib/ledgerBalance';
import {
  avisoApontamentoHref,
  avisoFinanceiroHref,
  avisoGargalosHref,
  avisoOcHref,
} from '@/lib/avisoHref';

export interface NotificationItem {
  id: string;
  category: 'finance' | 'stock' | 'production' | 'hr' | 'purchasing' | 'crm';
  severity: 'critical' | 'warning' | 'info';
  title: string;
  description: string;
  link?: string;
  sector?: string;
}

type DashboardNotificationData = Pick<
  Awaited<ReturnType<typeof apiService.getDashboardNotifications>>,
  'overduePayables' | 'overdueReceivables' |
  'pendingPOs' | 'pendingAdvances' | 'staleOrders'
>;

const EMPTY_DASHBOARD_NOTIFICATIONS: DashboardNotificationData = {
  overduePayables: [],
  overdueReceivables: [],
  pendingPOs: [],
  pendingAdvances: [],
  staleOrders: [],
};

function dashboardLedgerRow<Row extends { amount: number }>(row: Row): Row & { status: string } {
  // As consultas do dashboard já filtram os status encerrados, mas não trazem
  // a coluna. String vazia preserva o tratamento anterior de openBalanceOf.
  return { status: '', ...row };
}


export function useNotifications() {
  return useQuery({
    // QueryKey próprio (PR 2026-05-24): antes compartilhava
    // ['dashboard_notifications'] com NotificationsTab, mas retornam shapes
    // diferentes (objeto vs array). React Query cacheia por key, então quem
    // montasse primeiro escrevia shape errado pro outro consumidor —
    // NotificationBell quebrava com 'notifications.filter is not a function'.
    queryKey: ['notifications_aggregated'],
    queryFn: async () => {
      // DES-29: UMA ida ao servidor (get_notification_bell_feed) no lugar das
      // 11 consultas em 2 ondas. A RPC é SECURITY INVOKER — cada bloco respeita
      // a RLS de quem chama, igual às consultas avulsas. Se a RPC ainda não
      // existir (deploy do front antes da migration) ou falhar, cai no caminho
      // antigo abaixo, sem mudar nada na tela.
      const feed = await fetchBellFeed();
      const sources = feed ?? await fetchBellSourcesLegacy();
      const { data, sectorNotifications, bottlenecks, crmScheduled, strapPurchaseNotifications } = sources;

      const notifications: NotificationItem[] = [];

      strapPurchaseNotifications.forEach(entry => {
        const criticality = String(entry.criticality || '').toLocaleLowerCase('pt-BR');
        notifications.push({
          id: `strap-purchase-${entry.id}`,
          category: 'purchasing',
          severity: criticality.includes('urgente')
            ? 'critical'
            : criticality.includes('atrasad') ? 'warning' : 'info',
          title: entry.title || `OC ${entry.order_number || ''} requer atenção`,
          description: entry.message || 'Abra a fila administrativa para revisar a ordem automática de tira pronta.',
          link: '/admin/aprovacao-ordens-compra',
        });
      });

      const {
        overduePayables,
        overdueReceivables,
        pendingPOs,
        pendingAdvances,
        staleOrders,
      } = data;

      // --- Contas a pagar vencidas ---
      if (overduePayables && overduePayables.length > 0) {
        const totalOverdue = overduePayables.reduce((s, p) => s + openBalanceOf(dashboardLedgerRow(p), 'payable'), 0);
        notifications.push({
          id: 'overdue-payables',
          category: 'finance',
          severity: 'critical',
          title: `${overduePayables.length} conta(s) a pagar vencida(s)`,
          description: `Total: ${fmt(totalOverdue)}`,
          link: avisoFinanceiroHref({ tab: 'payable', status: 'overdue' }),
        });
      }

      // --- Contas a receber vencidas ---
      if (overdueReceivables && overdueReceivables.length > 0) {
        const totalOverdue = overdueReceivables.reduce((s, r) => s + openBalanceOf(dashboardLedgerRow(r), 'receivable'), 0);
        notifications.push({
          id: 'overdue-receivables',
          category: 'finance',
          severity: 'warning',
          title: `${overdueReceivables.length} conta(s) a receber vencida(s)`,
          description: `Total: ${fmt(totalOverdue)}`,
          link: avisoFinanceiroHref({ tab: 'receivable', status: 'overdue' }),
        });
      }

      // Estoque mínimo foi removido (specs/remover-estoque-minimo.md): o sino
      // não alerta mais "abaixo do mínimo" nem "zerado" — compra é só sob
      // demanda de PV. Saldo zero continua visível em /estoque?tab=saldo&vista=zerados.

      // --- OCs pendentes ---
      if (pendingPOs && pendingPOs.length > 0) {
        const autoCount = pendingPOs.filter(p => p.auto_generated).length;
        notifications.push({
          id: 'pending-pos',
          category: 'purchasing',
          severity: 'info',
          title: `${pendingPOs.length} ordem(ns) de compra pendente(s)`,
          description: autoCount > 0 ? `${autoCount} gerada(s) automaticamente` : 'Aguardando revisão',
          link: avisoOcHref({ status: 'draft,suggested,pending' }),
        });
      }

      // --- Adiantamentos em aberto ---
      if (pendingAdvances && pendingAdvances.length > 0) {
        const totalAdv = pendingAdvances.reduce((s, a) => s + a.amount, 0);
        notifications.push({
          id: 'pending-advances',
          category: 'hr',
          severity: 'info',
          title: `${pendingAdvances.length} adiantamento(s) em aberto`,
          description: `Total: ${fmt(totalAdv)}`,
          link: '/rh?tab=folha',
        });
      }

      // --- OPs em produção há mais de 15 dias ---
      if (staleOrders && staleOrders.length > 0) {
        notifications.push({
          id: 'stale-ops',
          category: 'production',
          severity: 'warning',
          title: `${staleOrders.length} OP(s) em produção há mais de 15 dias`,
          description: staleOrders.slice(0, 3).map(o => o.order_number).join(', ') + (staleOrders.length > 3 ? '...' : ''),
          link: '/orders',
        });
      }
      // --- Gargalos de setor (Costura, Aviamento, Corte) ---
      if (bottlenecks && bottlenecks.length > 0) {
        const critical = bottlenecks.filter(b => b.severity === 'critical');
        const warning = bottlenecks.filter(b => b.severity === 'warning');
        if (critical.length > 0) {
          notifications.push({
            id: 'bottleneck-critical',
            category: 'production',
            severity: 'critical',
            title: `${critical.length} gargalo(s) crítico(s) detectado(s)`,
            description: critical.slice(0, 2).map(b =>
              `${b.sector} semana ${new Date(b.week_start + 'T00:00:00').toLocaleDateString('pt-BR')} (${b.utilization_pct}%)`
            ).join('; '),
            link: avisoGargalosHref(),
          });
        }
        if (warning.length > 0) {
          notifications.push({
            id: 'bottleneck-warning',
            category: 'production',
            severity: 'warning',
            title: `${warning.length} setor(es) próximo(s) da saturação`,
            description: warning.slice(0, 2).map(b =>
              `${b.sector} semana ${new Date(b.week_start + 'T00:00:00').toLocaleDateString('pt-BR')} (${b.utilization_pct}%)`
            ).join('; '),
            link: avisoGargalosHref(),
          });
        }
      }

      // --- Agendamentos CRM (próximos 3 dias + atrasados) ---
      if (crmScheduled.length > 0) {
        const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
        const tomorrowStart = new Date(todayStart); tomorrowStart.setDate(tomorrowStart.getDate() + 1);
        const overdue = crmScheduled.filter(c => new Date(c.scheduled_for) < todayStart);
        const today = crmScheduled.filter(c => {
          const d = new Date(c.scheduled_for);
          return d >= todayStart && d < tomorrowStart;
        });
        const upcoming = crmScheduled.filter(c => new Date(c.scheduled_for) >= tomorrowStart);

        if (overdue.length > 0) {
          notifications.push({
            id: 'crm-overdue',
            category: 'crm',
            severity: 'critical',
            title: `${overdue.length} contato(s) CRM atrasado(s)`,
            description: overdue.slice(0, 3).map(c =>
              `${c.clients?.razao_social || c.external_contact_name || '—'}: ${c.subject}`
            ).join('; ') + (overdue.length > 3 ? '...' : ''),
            link: '/crm',
          });
        }
        if (today.length > 0) {
          notifications.push({
            id: 'crm-today',
            category: 'crm',
            severity: 'warning',
            title: `${today.length} contato(s) CRM hoje`,
            description: today.slice(0, 3).map(c =>
              `${c.clients?.razao_social || c.external_contact_name || '—'}: ${c.subject}`
            ).join('; ') + (today.length > 3 ? '...' : ''),
            link: '/crm',
          });
        }
        if (upcoming.length > 0) {
          notifications.push({
            id: 'crm-upcoming',
            category: 'crm',
            severity: 'info',
            title: `${upcoming.length} contato(s) CRM próximo(s) (3 dias)`,
            description: upcoming.slice(0, 3).map(c =>
              `${c.clients?.razao_social || c.external_contact_name || '—'} em ${new Date(c.scheduled_for).toLocaleDateString('pt-BR')}`
            ).join('; ') + (upcoming.length > 3 ? '...' : ''),
            link: '/crm',
          });
        }
      }

      // --- Notificações de Setor ---

      if (sectorNotifications && sectorNotifications.length > 0) {
        sectorNotifications.forEach(sn => {
          notifications.push({
            id: sn.id,
            category: 'production',
            severity: 'info',
            title: `Novo trabalho em ${sn.sector}`,
            description: sn.message,
            link: avisoApontamentoHref(sn.sector),
            sector: sn.sector
          });
        });
      }

      return notifications;
    },

    staleTime: 5 * 60 * 1000, // 5 min
    refetchInterval: 10 * 60 * 1000, // auto-refresh 10 min
  });
}

function fmt(v: number) {
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

// ── Fontes do sino ───────────────────────────────────────────────────────────

type BellRow = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

interface BellSources {
  data: DashboardNotificationData;
  sectorNotifications: BellRow[];
  bottlenecks: BellRow[];
  crmScheduled: BellRow[];
  strapPurchaseNotifications: BellRow[];
}

/** Caminho novo: uma RPC. `null` = indisponível → caminho antigo. */
async function fetchBellFeed(): Promise<BellSources | null> {
  try {
    const { data, error } = await supabase.rpc('get_notification_bell_feed' as never);
    if (error || !data || typeof data !== 'object') return null;
    const f = data as Record<string, BellRow[] | undefined>;
    const arr = (v: BellRow[] | undefined) => (Array.isArray(v) ? v : []);
    return {
      data: {
        overduePayables: arr(f.overduePayables) as DashboardNotificationData['overduePayables'],
        overdueReceivables: arr(f.overdueReceivables) as DashboardNotificationData['overdueReceivables'],
        pendingPOs: arr(f.pendingPOs) as DashboardNotificationData['pendingPOs'],
        pendingAdvances: arr(f.pendingAdvances) as DashboardNotificationData['pendingAdvances'],
        staleOrders: arr(f.staleOrders) as DashboardNotificationData['staleOrders'],
      },
      sectorNotifications: arr(f.sectorNotifications),
      bottlenecks: arr(f.bottlenecks),
      crmScheduled: arr(f.crm),
      strapPurchaseNotifications: arr(f.strapPurchase),
    };
  } catch {
    return null;
  }
}

/** Caminho antigo (fallback): as 11 consultas avulsas. */
async function fetchBellSourcesLegacy(): Promise<BellSources> {
  // Promise.allSettled — if one source fails (e.g. notifications table is
  // unreachable), still render whatever the other call returned.
  // crmRes: agendamentos CRM em até 3 dias OU atrasados (alerta no sino).
  const now = new Date();
  const in3days = new Date(now);
  in3days.setDate(in3days.getDate() + 3);
  const [dashRes, sectorRes, bottleneckRes, crmRes, strapPurchaseRes] = await Promise.allSettled([
    apiService.getDashboardNotifications(),
    supabase
      .from('notifications')
      .select('*')
      .eq('read', false)
      .order('created_at', { ascending: false })
      .limit(20),
    supabase
      .from('v_sector_bottlenecks')
      .select('sector, week_start, ops_count, total_pairs_planned, severity, utilization_pct')
      .eq('is_bottleneck', true)
      .order('week_start', { ascending: true })
      .limit(10),
    supabase
      .from('crm_interactions')
      .select('id, subject, scheduled_for, interaction_type, external_contact_name, clients(razao_social)')
      .is('completed_at', null)
      .not('scheduled_for', 'is', null)
      .lte('scheduled_for', in3days.toISOString())
      .order('scheduled_for', { ascending: true })
      .limit(30),
    supabase
      .from('v_strap_purchase_order_notifications_operational')
      .select('id, event_type, purchase_order_id, order_number, criticality, title, message, created_at')
      .order('created_at', { ascending: false })
      .limit(30),
  ]);
  const data: DashboardNotificationData = dashRes.status === 'fulfilled'
    ? dashRes.value
    : EMPTY_DASHBOARD_NOTIFICATIONS;
  const sectorNotifications =
    sectorRes.status === 'fulfilled' && !sectorRes.value.error
      ? (sectorRes.value.data || [])
      : [];
  if (sectorRes.status === 'fulfilled' && sectorRes.value.error) {
    console.warn('[useNotifications] sector query failed:', sectorRes.value.error.message);
  }
  const bottlenecks =
    bottleneckRes.status === 'fulfilled' && !bottleneckRes.value.error
      ? (bottleneckRes.value.data || [])
      : [];
  if (bottleneckRes.status === 'fulfilled' && bottleneckRes.value.error) {
    console.warn('[useNotifications] bottleneck query failed:', bottleneckRes.value.error.message);
  }

  const crmScheduled =
    crmRes.status === 'fulfilled' && !crmRes.value.error
      ? (crmRes.value.data || [])
      : [];
  if (crmRes.status === 'fulfilled' && crmRes.value.error) {
    console.warn('[useNotifications] crm query failed:', crmRes.value.error.message);
  }
  const strapPurchaseNotifications =
    strapPurchaseRes.status === 'fulfilled' && !strapPurchaseRes.value.error
      ? (strapPurchaseRes.value.data || [])
      : [];
  if (strapPurchaseRes.status === 'fulfilled' && strapPurchaseRes.value.error) {
    console.warn('[useNotifications] strap purchase query failed:', strapPurchaseRes.value.error.message);
  }
  return { data, sectorNotifications, bottlenecks, crmScheduled, strapPurchaseNotifications };
}
