import { useMemo, useState } from 'react';
import { Lock, LockOpen, ShieldCheck, ArrowRight, ClockCounterClockwise, UserCircle, Plus, Warning } from '@phosphor-icons/react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useAllUserRoles, useProfiles } from '@/hooks/useUserManagement';
import {
  PERM_MODULES, PERM_PROFILES, SENSITIVE_FIELDS, canSeeField, effectiveActions, profilesFromLegacyRoles,
  type MatrixState,
} from '@/lib/permissionModel';

/* ─────────────────────────── Matriz (visão geral) ─────────────────────────── */

function cellTone(letters: string) {
  if (!letters) return 'text-muted-foreground/40';
  if (/[cexa]/.test(letters)) return 'font-bold text-foreground';
  return 'text-muted-foreground';
}

export function PermMatrixOverview({ state, onOpenProfile }: { state: MatrixState; onOpenProfile: (p: string) => void }) {
  const profiles = PERM_PROFILES;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Visão geral: o que cada setor faz em cada módulo. Toque no setor para editar.
        <span className="ml-1 font-mono text-xs">V ver · C criar · E editar · X excluir · A aprovar</span>
      </p>
      <div className="overflow-x-auto rounded-lg border bg-card" role="region" aria-label="Matriz de permissões" tabIndex={0}>
        <table className="w-max min-w-full border-collapse text-xs">
          <thead>
            <tr className="border-b bg-muted/40">
              <th scope="col" className="sticky left-0 z-10 w-[6.75rem] min-w-[6.75rem] border-r bg-muted px-2 py-2 text-left font-mono text-2xs uppercase tracking-wider text-muted-foreground">Módulo</th>
              {profiles.map((p) => (
                <th key={p.key} scope="col" className="min-w-[3.6rem] px-0.5 py-1.5 text-center">
                  <button type="button" onClick={() => onOpenProfile(p.key)} className="h-9 w-full rounded px-0.5 text-2xs font-bold leading-tight hover:bg-background">
                    {p.short}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {PERM_MODULES.map((m) => (
              <tr key={m.key} className="border-b last:border-0">
                <th scope="row" className="sticky left-0 z-10 border-r bg-card px-2 py-2 text-left text-2xs font-semibold leading-tight">{m.label}</th>
                {profiles.map((p) => {
                  const l = p.key === 'admin' ? effectiveActions({ profiles: ['admin'], state }, m.key) : (state.matrix[p.key]?.[m.key] ?? '');
                  return (
                    <td key={p.key} className={cn('px-0.5 py-2 text-center font-mono text-2xs tracking-tight', cellTone(l))}>
                      {l ? l.toUpperCase() : '—'}
                    </td>
                  );
                })}
              </tr>
            ))}
            <tr className="border-y bg-muted/40">
              <th scope="row" className="sticky left-0 z-10 border-r bg-muted px-2 py-1.5 text-left font-mono text-2xs uppercase tracking-wider text-muted-foreground">Valores</th>
              <td colSpan={profiles.length} className="px-2 py-1.5 text-left font-mono text-2xs uppercase tracking-wider text-muted-foreground">
                🔒 só vê quem tem ●
              </td>
            </tr>
            {SENSITIVE_FIELDS.map((f) => (
              <tr key={f.key} className="border-b last:border-0">
                <th scope="row" className="sticky left-0 z-10 border-r bg-card px-2 py-2 text-left text-2xs font-semibold leading-tight">{f.label}</th>
                {profiles.map((p) => {
                  const on = p.key === 'admin' || (state.fields[f.key] ?? []).includes(p.key);
                  return (
                    <td key={p.key} className="px-1 py-2 text-center">
                      <span className={cn('text-md', on ? 'text-foreground' : 'text-muted-foreground/30')} aria-label={on ? 'vê' : 'não vê'}>{on ? '●' : '○'}</span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ─────────────────────────── Valores sensíveis ─────────────────────────── */

export function PermFieldsTab({ state, onToggle }: { state: MatrixState; onToggle: (field: string, profile: string) => void }) {
  const groups = useMemo(() => {
    const g = new Map<string, typeof SENSITIVE_FIELDS[number][]>();
    for (const f of SENSITIVE_FIELDS) g.set(f.group, [...(g.get(f.group) ?? []), f]);
    return [...g.entries()];
  }, []);
  const toggleable = PERM_PROFILES.filter((p) => p.key !== 'admin');

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-2 rounded-lg border bg-card p-3 text-sm">
        <Lock className="mt-0.5 h-4 w-4 shrink-0" weight="bold" aria-hidden />
        <p>
          <strong>Padrão fechado:</strong> todo valor abaixo é visível <strong>só para o Admin</strong>.
          Libere por setor apenas onde o trabalho exige (ex.: Comercial vê o valor do pedido).
        </p>
      </div>
      {groups.map(([group, fields]) => (
        <section key={group} aria-label={group} className="space-y-2">
          <h3 className="font-mono text-2xs font-bold uppercase tracking-[0.14em] text-muted-foreground">{group}</h3>
          {fields.map((f) => {
            const allowed = toggleable.filter((p) => (state.fields[f.key] ?? []).includes(p.key));
            return (
              <article key={f.key} className="rounded-lg border bg-card p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h4 className="text-md font-semibold leading-tight">{f.label}</h4>
                    <p className="text-xs text-muted-foreground">Aparece em: {f.where}</p>
                  </div>
                  <Badge variant={allowed.length === 0 ? 'default' : 'outline'} className="shrink-0">
                    {allowed.length === 0 ? 'só admin' : `admin + ${allowed.length}`}
                  </Badge>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label={`Quem vê ${f.label}`}>
                  <span className="inline-flex h-10 items-center gap-1 rounded-md border border-dashed px-2.5 text-xs font-semibold text-muted-foreground">
                    <ShieldCheck className="h-3.5 w-3.5" weight="bold" aria-hidden /> Admin
                  </span>
                  {toggleable.map((p) => {
                    const on = (state.fields[f.key] ?? []).includes(p.key);
                    return (
                      <button
                        key={p.key}
                        type="button"
                        aria-pressed={on}
                        onClick={() => onToggle(f.key, p.key)}
                        className={cn(
                          'inline-flex h-10 items-center gap-1 rounded-md border px-2.5 text-xs font-semibold transition-colors',
                          on ? 'border-foreground bg-foreground text-background' : 'border-border bg-card text-muted-foreground hover:bg-muted',
                        )}
                      >
                        {on ? <LockOpen className="h-3.5 w-3.5" weight="bold" aria-hidden /> : <Lock className="h-3.5 w-3.5" aria-hidden />}
                        {p.short}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-2 break-words font-mono text-2xs text-muted-foreground">Protege no banco: {f.db}</p>
                <p className="mt-1 flex items-center gap-1 text-2xs font-semibold uppercase tracking-wider text-[hsl(var(--warning))]">
                  <Warning className="h-3 w-3" weight="bold" aria-hidden /> Hoje: só esconde na tela · Proposta: view mascarada no banco
                </p>
              </article>
            );
          })}
        </section>
      ))}
    </div>
  );
}

/* ─────────────────────────── Usuários ─────────────────────────── */

const LEGACY_SEES_VALUES_BLOCKLIST = new Set(['producao', 'almoxarifado']);

export function PermUsersTab({ state }: { state: MatrixState }) {
  const { data: profiles = [] } = useProfiles();
  const { data: allRoles = [] } = useAllUserRoles();
  const [open, setOpen] = useState<string | null>(null);

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Cada usuário herda os perfis dos papéis que já tem. A exceção individual (liberar ou negar uma ação ou um valor) sempre pede motivo e vai para o histórico.
      </p>
      <ul className="space-y-2">
        {profiles.map((u) => {
          const roles = allRoles.filter((r) => r.user_id === u.id).map((r) => r.role);
          const prof = profilesFromLegacyRoles(roles);
          const input = { profiles: prof, state };
          const modules = PERM_MODULES.filter((m) => effectiveActions(input, m.key).includes('v'));
          const seesNow = roles.includes('admin') || roles.some((r) => !LEGACY_SEES_VALUES_BLOCKLIST.has(r));
          const seesProposal = SENSITIVE_FIELDS.filter((f) => canSeeField(input, f.key));
          const proposalSeesOrder = canSeeField(input, 'pedido.valor');
          const isOpen = open === u.id;
          return (
            <li key={u.id} className="rounded-lg border bg-card">
              <button type="button" onClick={() => setOpen(isOpen ? null : u.id)} aria-expanded={isOpen} className="flex min-h-14 w-full items-center gap-3 p-3 text-left">
                <UserCircle className="h-8 w-8 shrink-0 text-muted-foreground" weight="duotone" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-md font-semibold">{u.full_name || u.email}</span>
                  <span className="mt-0.5 flex flex-wrap gap-1">
                    {prof.length === 0 && <Badge variant="outline">sem perfil</Badge>}
                    {prof.map((k) => <Badge key={k} variant={k === 'admin' ? 'destructive' : 'outline'}>{PERM_PROFILES.find((p) => p.key === k)!.short}</Badge>)}
                  </span>
                </span>
              </button>
              {isOpen && (
                <div className="space-y-3 border-t px-3 py-3 text-sm">
                  <div>
                    <p className="font-mono text-2xs font-bold uppercase tracking-[0.14em] text-muted-foreground">Valor do pedido — hoje × proposta</p>
                    <div className="mt-1 flex items-center gap-2">
                      <Badge variant={seesNow ? 'warning-soft' : 'success-soft'}>hoje: {seesNow ? 'vê' : 'oculto'}</Badge>
                      <ArrowRight className="h-4 w-4 text-muted-foreground" aria-hidden />
                      <Badge variant={proposalSeesOrder ? 'warning-soft' : 'success-soft'}>proposta: {proposalSeesOrder ? 'vê' : 'oculto'}</Badge>
                    </div>
                    {seesNow !== proposalSeesOrder && (
                      <p className="mt-1 text-xs text-muted-foreground">Mudaria para este usuário se a proposta for aprovada.</p>
                    )}
                  </div>
                  <div>
                    <p className="font-mono text-2xs font-bold uppercase tracking-[0.14em] text-muted-foreground">Acesso efetivo ({modules.length} módulos)</p>
                    <ul className="mt-1 flex flex-wrap gap-1">
                      {modules.length === 0 && <li className="text-xs text-muted-foreground">Nenhum módulo.</li>}
                      {modules.map((m) => (
                        <li key={m.key}><Badge variant="outline" className="normal-case tracking-normal">{m.label} · {effectiveActions(input, m.key).toUpperCase()}</Badge></li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <p className="font-mono text-2xs font-bold uppercase tracking-[0.14em] text-muted-foreground">Valores liberados ({seesProposal.length}/{SENSITIVE_FIELDS.length})</p>
                    <p className="mt-1 text-xs text-muted-foreground">{seesProposal.length === 0 ? 'Nenhum — tudo aparece como valor restrito.' : seesProposal.map((f) => f.label).join(' · ')}</p>
                  </div>
                  <div className="rounded-md border border-dashed p-2.5">
                    <p className="text-xs text-muted-foreground">Exceções individuais: nenhuma.</p>
                    <Button variant="outline" size="sm" className="mt-2 h-10 gap-1.5" onClick={() => toast.info('Prévia: exceção por usuário liga com a migration (permission_user_overrides).')}>
                      <Plus className="h-4 w-4" aria-hidden /> Adicionar exceção
                    </Button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* ─────────────────────────── Histórico ─────────────────────────── */

const EXAMPLE_HISTORY = [
  { when: 'Exemplo · hoje 09:12', who: 'Leonardo', what: 'Comercial · Valor do pedido: passou a ver', why: 'Representante precisa conferir o total do PV' },
  { when: 'Exemplo · ontem 17:40', who: 'Leonardo', what: 'Corte · Pedidos: Ver (sem valores)', why: 'Operador precisa conferir a grade' },
  { when: 'Exemplo · 28/11 11:05', who: 'Leonardo', what: 'Thais · exceção: negar Valor do pedido', why: 'Acumula Consulta e Produção' },
];

export function PermHistoryTab() {
  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2 rounded-lg border bg-card p-3 text-sm">
        <ClockCounterClockwise className="mt-0.5 h-4 w-4 shrink-0" weight="bold" aria-hidden />
        <p>Toda mudança de perfil, valor ou exceção grava <strong>quem</strong>, <strong>quando</strong>, <strong>antes → depois</strong> e o <strong>motivo</strong>. Só o Admin lê.</p>
      </div>
      <ul className="space-y-2" aria-label="Histórico de alterações (exemplos)">
        {EXAMPLE_HISTORY.map((h) => (
          <li key={h.what} className="rounded-lg border bg-card p-3">
            <p className="font-mono text-2xs font-bold uppercase tracking-wider text-muted-foreground">{h.when} · {h.who}</p>
            <p className="mt-0.5 text-md font-semibold leading-tight">{h.what}</p>
            <p className="text-xs text-muted-foreground">Motivo: {h.why}</p>
          </li>
        ))}
      </ul>
      <p className="text-center text-xs text-muted-foreground">Linhas de exemplo da prévia — o histórico real começa quando a migration for aplicada.</p>
    </div>
  );
}
