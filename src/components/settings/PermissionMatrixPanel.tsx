import { useMemo, useState } from 'react';
import {
  Lock, LockOpen, Eye, Plus, PencilSimple, Trash, SealCheck, ArrowCounterClockwise, Copy, Warning, ShieldCheck, CaretRight,
} from '@phosphor-icons/react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import {
  Drawer, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle,
} from '@/components/ui/drawer';
import {
  DEFAULT_MATRIX, PERM_ACTIONS, PERM_MODULES, PERM_PROFILES, SENSITIVE_FIELDS,
  cloneDefaults, diffMatrix, hasAction, profileSummary, toggleAction,
  type MatrixState, type PermAction,
} from '@/lib/permissionModel';
import { PermFieldsTab, PermHistoryTab, PermMatrixOverview, PermUsersTab } from '@/components/settings/PermissionViews';

const ACTION_ICON: Record<PermAction, typeof Eye> = {
  ver: Eye, criar: Plus, editar: PencilSimple, excluir: Trash, aprovar: SealCheck,
};

const SECTIONS = [
  { key: 'perfis', label: 'Perfis' },
  { key: 'matriz', label: 'Matriz' },
  { key: 'valores', label: 'Valores' },
  { key: 'usuarios', label: 'Usuários' },
  { key: 'historico', label: 'Histórico' },
] as const;
type SectionKey = typeof SECTIONS[number]['key'];

/**
 * Configurações › Permissões — gestão por setor (perfil) × módulo × ação +
 * campos sensíveis. PRÉVIA: edita em memória; "Salvar" só liga quando a
 * migration 20270101075000 for aplicada (RPC salvar_matriz_perfil).
 */
export default function PermissionMatrixPanel({ initialSection = 'perfis' as SectionKey, initialProfile = 'corte' }: { initialSection?: SectionKey; initialProfile?: string }) {
  const [section, setSection] = useState<SectionKey>(initialSection);
  const [profile, setProfile] = useState(initialProfile);
  const [saved] = useState<MatrixState>(() => cloneDefaults());
  const [draft, setDraft] = useState<MatrixState>(() => cloneDefaults());
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reason, setReason] = useState('');

  const changes = useMemo(() => diffMatrix(saved, draft), [saved, draft]);
  const dirty = changes.length > 0;

  const setCell = (p: string, moduleKey: string, action: PermAction) =>
    setDraft((d) => {
      const next = toggleAction(d.matrix[p]?.[moduleKey], action);
      return { ...d, matrix: { ...d.matrix, [p]: { ...d.matrix[p], [moduleKey]: next } } };
    });
  const setField = (fieldKey: string, p: string) =>
    setDraft((d) => {
      const cur = d.fields[fieldKey] ?? [];
      const next = cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p];
      return { ...d, fields: { ...d.fields, [fieldKey]: next } };
    });
  const copyFrom = (from: string) => {
    setDraft((d) => ({ ...d, matrix: { ...d.matrix, [profile]: { ...(d.matrix[from] ?? {}) } } }));
    toast.success(`Matriz de "${PERM_PROFILES.find((p) => p.key === from)?.short}" copiada — revise e salve.`);
  };
  const restore = () => {
    setDraft((d) => ({
      matrix: { ...d.matrix, [profile]: { ...(DEFAULT_MATRIX[profile] ?? {}) } },
      fields: Object.fromEntries(Object.entries(d.fields).map(([k, v]) => {
        const base = cloneDefaults().fields[k] ?? [];
        const without = v.filter((x) => x !== profile);
        return [k, base.includes(profile) ? [...without, profile] : without];
      })),
    }));
    toast.success('Padrão restaurado para este perfil.');
  };

  return (
    <div className="space-y-4 pb-24">
      <div role="status" className="flex items-start gap-2 rounded-lg border border-warning/40 bg-[hsl(var(--warning-soft))] px-3 py-2.5 text-sm text-[hsl(var(--warning-soft-foreground))]">
        <Warning className="mt-0.5 h-4 w-4 shrink-0" weight="bold" aria-hidden />
        <p>
          <strong>Prévia.</strong> Nada aqui altera o acesso de ninguém ainda. Os valores abaixo são a <strong>proposta padrão</strong>;
          a gravação e a proteção no banco só entram depois da aprovação.
        </p>
      </div>

      <nav aria-label="Seções de permissões" className="-mx-1 overflow-x-auto px-1">
        <ul className="flex min-w-max gap-1 rounded-lg border bg-muted/50 p-1">
          {SECTIONS.map((s) => (
            <li key={s.key}>
              <button
                type="button"
                onClick={() => setSection(s.key)}
                aria-current={section === s.key ? 'page' : undefined}
                className={cn(
                  'h-10 min-w-[4.5rem] rounded-md px-3 text-sm font-semibold transition-colors',
                  section === s.key ? 'bg-foreground text-background' : 'text-muted-foreground hover:bg-background hover:text-foreground',
                )}
              >
                {s.label}
              </button>
            </li>
          ))}
        </ul>
      </nav>

      {section === 'perfis' && (
        <ProfilesSection
          profile={profile}
          onProfile={setProfile}
          draft={draft}
          saved={saved}
          onCell={setCell}
          onCopy={copyFrom}
          onRestore={restore}
        />
      )}
      {section === 'matriz' && <PermMatrixOverview state={draft} onOpenProfile={(p) => { setProfile(p); setSection('perfis'); }} />}
      {section === 'valores' && <PermFieldsTab state={draft} onToggle={setField} />}
      {section === 'usuarios' && <PermUsersTab state={draft} />}
      {section === 'historico' && <PermHistoryTab />}

      {dirty && (
        <div className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))] z-20 -mx-1 rounded-lg border-2 border-foreground bg-background p-2.5 shadow-lg lg:bottom-4">
          <div className="flex items-center gap-2">
            <p className="min-w-0 flex-1 text-sm">
              <strong>{changes.length}</strong> alteraç{changes.length === 1 ? 'ão' : 'ões'} não salva{changes.length === 1 ? '' : 's'}
            </p>
            <Button variant="outline" size="sm" className="h-10" onClick={() => setDraft(cloneDefaults())}>Descartar</Button>
            <Button size="sm" className="h-10" onClick={() => setReviewOpen(true)}>Revisar e salvar</Button>
          </div>
        </div>
      )}

      <Drawer open={reviewOpen} onOpenChange={setReviewOpen}>
        <DrawerContent>
          <DrawerHeader className="text-left">
            <DrawerTitle>Revisar alterações</DrawerTitle>
            <DrawerDescription>Confira o que muda e informe o motivo. Fica no histórico.</DrawerDescription>
          </DrawerHeader>
          <div className="max-h-[50dvh] space-y-2 overflow-y-auto px-4" aria-label="Resumo das alterações">
            {changes.map((c) => {
              const prof = PERM_PROFILES.find((p) => p.key === c.profile)!;
              const label = c.kind === 'modulo'
                ? PERM_MODULES.find((m) => m.key === c.key)!.label
                : SENSITIVE_FIELDS.find((f) => f.key === c.key)!.label;
              return (
                <div key={`${c.profile}-${c.key}`} className="rounded-md border bg-card px-3 py-2 text-sm">
                  <p className="font-semibold">{prof.short} · {label}</p>
                  <p className="text-muted-foreground">
                    {c.kind === 'campo'
                      ? (c.to ? 'Passa a ver o valor' : 'Deixa de ver o valor')
                      : `${describe(c.from)} → ${describe(c.to)}`}
                  </p>
                </div>
              );
            })}
          </div>
          <div className="px-4 pt-3">
            <label htmlFor="perm-motivo" className="text-sm font-semibold">Motivo da mudança</label>
            <Textarea id="perm-motivo" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder="Ex.: Corte precisa ver o pedido para conferir a grade" className="mt-1" />
          </div>
          <DrawerFooter>
            <Button
              disabled={reason.trim().length < 5}
              onClick={() => {
                toast.info('Prévia: a gravação liga quando a migration for aplicada (RPC salvar_matriz_perfil).');
                setReviewOpen(false);
              }}
            >
              Salvar alterações
            </Button>
            <Button variant="outline" onClick={() => setReviewOpen(false)}>Voltar</Button>
          </DrawerFooter>
        </DrawerContent>
      </Drawer>
    </div>
  );
}

function describe(letters: string) {
  if (!letters) return 'sem acesso';
  return PERM_ACTIONS.filter((a) => letters.includes(a.letter)).map((a) => a.label.toLowerCase()).join(', ');
}

function ProfilesSection({
  profile, onProfile, draft, saved, onCell, onCopy, onRestore,
}: {
  profile: string; onProfile: (p: string) => void; draft: MatrixState; saved: MatrixState;
  onCell: (p: string, m: string, a: PermAction) => void; onCopy: (from: string) => void; onRestore: () => void;
}) {
  const info = PERM_PROFILES.find((p) => p.key === profile)!;
  const isAdmin = profile === 'admin';
  const sum = profileSummary(draft, profile);
  const visibleFields = SENSITIVE_FIELDS.filter((f) => isAdmin || (draft.fields[f.key] ?? []).includes(profile));

  return (
    <div className="space-y-3">
      <div role="tablist" aria-label="Perfil" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
        {PERM_PROFILES.map((p) => (
          <button
            key={p.key}
            role="tab"
            aria-selected={p.key === profile}
            type="button"
            onClick={() => onProfile(p.key)}
            className={cn(
              'h-10 shrink-0 rounded-md border px-3 text-sm font-semibold transition-colors',
              p.key === profile ? 'border-foreground bg-foreground text-background' : 'border-border bg-card text-foreground hover:bg-muted',
            )}
          >
            {p.short}
          </button>
        ))}
      </div>

      <section className="rounded-lg border bg-card p-3" aria-label={`Resumo do perfil ${info.label}`}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-mono text-2xs font-bold uppercase tracking-[0.14em] text-muted-foreground">Perfil</p>
            <h3 className="text-lg font-bold leading-tight">{info.label}</h3>
          </div>
          {info.legacyRole
            ? <Badge variant="outline" className="shrink-0">papel atual: {info.legacyRole}</Badge>
            : <Badge variant="warning-soft" className="shrink-0">perfil novo</Badge>}
        </div>
        <p className="mt-1 text-sm text-muted-foreground">{info.description}</p>
        <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
          <Stat label="Módulos" value={isAdmin ? PERM_MODULES.length : sum.modules} />
          <Stat label="Com edição" value={isAdmin ? PERM_MODULES.length : sum.writes} />
          <Stat label="Valores" value={`${sum.fields}/${SENSITIVE_FIELDS.length}`} tone={sum.fields === 0 ? 'ok' : undefined} />
        </dl>
        {!isAdmin && (
          <div className="mt-3 flex flex-wrap gap-2">
            <label className="sr-only" htmlFor="perm-copy">Copiar matriz de outro perfil</label>
            <div className="relative">
              <Copy className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <select
                id="perm-copy"
                className="h-10 appearance-none rounded-md border bg-background pl-8 pr-3 text-sm"
                value=""
                onChange={(e) => e.target.value && onCopy(e.target.value)}
              >
                <option value="">Copiar de…</option>
                {PERM_PROFILES.filter((p) => p.key !== profile && p.key !== 'admin').map((p) => <option key={p.key} value={p.key}>{p.short}</option>)}
              </select>
            </div>
            <Button variant="outline" size="sm" className="h-10 gap-1.5" onClick={onRestore}>
              <ArrowCounterClockwise className="h-4 w-4" aria-hidden /> Restaurar padrão
            </Button>
          </div>
        )}
      </section>

      {isAdmin ? (
        <p className="flex items-start gap-2 rounded-lg border bg-muted/30 px-3 py-3 text-sm text-muted-foreground">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-foreground" weight="bold" aria-hidden />
          Administrador tem acesso total a todos os módulos e valores. Não é editável aqui — é a única forma de gerenciar permissões.
        </p>
      ) : (
        <ul className="space-y-2" aria-label="Módulos e ações">
          {PERM_MODULES.map((m) => {
            const letters = draft.matrix[profile]?.[m.key] ?? '';
            const changed = letters !== (saved.matrix[profile]?.[m.key] ?? '');
            const has = letters.includes('v');
            return (
              <li key={m.key} className={cn('rounded-lg border bg-card p-3', changed && 'border-foreground', !has && 'bg-muted/20')}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className={cn('text-md font-semibold leading-tight', !has && 'text-muted-foreground')}>{m.label}</p>
                    <p className="text-xs text-muted-foreground">{m.hint}</p>
                  </div>
                  {changed && <Badge variant="default" className="shrink-0">alterado</Badge>}
                </div>
                <div className="mt-2 grid grid-cols-5 gap-1.5" role="group" aria-label={`Ações em ${m.label}`}>
                  {PERM_ACTIONS.map((a) => {
                    const applicable = m.actions.includes(a.key);
                    const Icon = ACTION_ICON[a.key];
                    const on = hasAction(letters, a.key);
                    return (
                      <button
                        key={a.key}
                        type="button"
                        disabled={!applicable}
                        aria-pressed={on}
                        aria-label={`${a.label} em ${m.label}`}
                        onClick={() => onCell(profile, m.key, a.key)}
                        className={cn(
                          'flex h-12 flex-col items-center justify-center gap-0.5 rounded-md border text-2xs font-semibold transition-colors',
                          !applicable && 'cursor-not-allowed border-dashed border-border/60 bg-transparent text-muted-foreground/30',
                          applicable && !on && 'border-border bg-card text-muted-foreground hover:bg-muted',
                          applicable && on && a.key !== 'excluir' && 'border-foreground bg-foreground text-background',
                          applicable && on && a.key === 'excluir' && 'border-destructive bg-destructive text-destructive-foreground',
                        )}
                      >
                        <Icon className="h-4 w-4" weight={on ? 'bold' : 'regular'} aria-hidden />
                        {a.label}
                      </button>
                    );
                  })}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <section aria-label="Valores que este perfil enxerga" className="rounded-lg border bg-card p-3">
        <div className="flex items-center gap-2">
          {visibleFields.length === 0 ? <Lock className="h-4 w-4" weight="bold" aria-hidden /> : <LockOpen className="h-4 w-4" weight="bold" aria-hidden />}
          <h4 className="text-md font-bold">Valores que {info.short} enxerga</h4>
        </div>
        {visibleFields.length === 0 ? (
          <p className="mt-1.5 text-sm text-muted-foreground">Nenhum. Preços, custos e tarifas aparecem como <ValorOcultoExemplo />.</p>
        ) : (
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {visibleFields.map((f) => <li key={f.key}><Badge variant="outline" className="normal-case tracking-normal">{f.label}</Badge></li>)}
          </ul>
        )}
        <p className="mt-2 flex items-center gap-1 text-xs text-muted-foreground">
          Edite na aba <CaretRight className="h-3 w-3" aria-hidden /> <strong>Valores</strong>.
        </p>
      </section>
    </div>
  );
}

function ValorOcultoExemplo() {
  return (
    <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 align-middle text-muted-foreground">
      <Lock className="h-3 w-3" weight="bold" aria-hidden /><span className="font-mono tracking-widest">•••</span>
    </span>
  );
}

function Stat({ label, value, tone }: { label: string; value: number | string; tone?: 'ok' }) {
  return (
    <div className="rounded-md border bg-muted/30 px-2 py-1.5">
      <dd className={cn('font-mono text-xl font-bold leading-none', tone === 'ok' && 'text-[hsl(var(--success))]')}>{value}</dd>
      <dt className="mt-1 text-2xs uppercase tracking-wider text-muted-foreground">{label}</dt>
    </div>
  );
}
