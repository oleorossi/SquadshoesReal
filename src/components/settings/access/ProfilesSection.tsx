import { ArrowCounterClockwise, Copy, CurrencyDollar, DeviceMobile, Desktop, Eye, Lock, PencilSimple, Plus, Trash } from '@phosphor-icons/react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  PERM_ACTIONS, PERM_PROFILES, PERM_SCREENS, effectiveActions, hasAction, profileSummary,
  type MatrixState, type PermAction, type PermArea,
} from '@/lib/permissionModel';
import { Eyebrow } from './shared';

const ICON: Record<PermAction, typeof Eye> = { ver: Eye, lancar: Plus, editar: PencilSimple, excluir: Trash, valores: CurrencyDollar };
const AREAS: PermArea[] = ['Sistema', 'Vendas', 'Engenharia', 'Produção', 'Suprimentos', 'Saída e fiscal', 'Financeiro', 'Pessoas'];

export default function ProfilesSection({ profile, onProfile, draft, saved, onCell, onCopy, onRestore, peopleCount }: {
  profile: string; onProfile: (p: string) => void; draft: MatrixState; saved: MatrixState;
  onCell: (p: string, screen: string, a: PermAction) => void; onCopy: (from: string) => void; onRestore: () => void;
  peopleCount: Record<string, string[]>;
}) {
  const info = PERM_PROFILES.find((p) => p.key === profile)!;
  const sum = profileSummary(draft, profile);
  const locked = profile === 'admin';
  const people = peopleCount[profile] ?? [];

  return (
    <div className="space-y-4">
      <nav aria-label="Perfis" className="-mx-1 overflow-x-auto px-1 pb-1">
        <ul className="flex min-w-max gap-1.5">
          {PERM_PROFILES.map((p) => (
            <li key={p.key}>
              <button
                type="button"
                onClick={() => onProfile(p.key)}
                aria-pressed={profile === p.key}
                className={cn(
                  'flex h-10 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold transition-colors',
                  profile === p.key ? 'border-foreground bg-foreground text-background' : 'bg-card text-muted-foreground hover:text-foreground',
                )}
              >
                {p.label}
                {(peopleCount[p.key]?.length ?? 0) > 0 && <span className="font-mono text-2xs opacity-70">{peopleCount[p.key].length}</span>}
              </button>
            </li>
          ))}
        </ul>
      </nav>

      <section aria-label={`Perfil ${info.label}`} className="rounded-lg border bg-card p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <Eyebrow>Perfil</Eyebrow>
            <h3 className="ed-display text-2xl leading-none">{info.label}</h3>
            <p className="mt-1.5 text-sm text-muted-foreground">{info.description}</p>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-1 text-2xs font-semibold text-muted-foreground">
            {info.phone === 'operacional' ? <DeviceMobile className="h-3.5 w-3.5" aria-hidden /> : <Desktop className="h-3.5 w-3.5" aria-hidden />}
            {info.phone === 'operacional' ? 'iPhone operacional' : 'iPhone completo'}
          </span>
        </div>
        <dl className="mt-3 grid grid-cols-3 gap-2">
          <Stat label="Telas" value={sum.screens} />
          <Stat label="Com lançamento" value={sum.writes} />
          <Stat label="Com R$" value={sum.values} warn={sum.values > 0 && !locked} />
        </dl>
        <p className="mt-2.5 text-xs text-muted-foreground">
          {people.length ? <>Quem fica neste perfil: <strong className="text-foreground">{people.join(', ')}</strong></> : 'Ninguém neste perfil hoje.'}
          {info.needsSectors && ' · Recebe também os setores em que lança.'}
        </p>
        {!locked && (
          <div className="mt-3 flex flex-wrap gap-2">
            <Select value="" onValueChange={(v) => v && onCopy(v)}>
              <SelectTrigger className="h-10 w-auto gap-1.5 text-sm font-medium" aria-label="Copiar de outro perfil">
                <Copy className="h-4 w-4 text-muted-foreground" aria-hidden />
                <SelectValue placeholder="Copiar de…" />
              </SelectTrigger>
              <SelectContent>
                {PERM_PROFILES.filter((p) => p.key !== profile && p.key !== 'admin').map((p) => <SelectItem key={p.key} value={p.key}>{p.label}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button variant="outline" className="h-10 gap-1.5" onClick={onRestore}>
              <ArrowCounterClockwise className="h-4 w-4" aria-hidden /> Padrão
            </Button>
          </div>
        )}
        {locked && (
          <p className="mt-3 flex items-center gap-1.5 rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
            <Lock className="h-4 w-4" weight="bold" aria-hidden /> Administrador tem tudo e não é editável — evita alguém se trancar fora.
          </p>
        )}
      </section>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-2xs text-muted-foreground">
        {PERM_ACTIONS.map((a) => {
          const Icon = ICON[a.key];
          return <span key={a.key} className="inline-flex items-center gap-1"><Icon className="h-3.5 w-3.5" aria-hidden />{a.label}: {a.hint}</span>;
        })}
      </div>

      {AREAS.map((area) => {
        const screens = PERM_SCREENS.filter((s) => s.area === area);
        if (!screens.length) return null;
        return (
          <section key={area} aria-label={area} className="space-y-1.5">
            <Eyebrow className="px-1">{area}</Eyebrow>
            <ul className="divide-y overflow-hidden rounded-lg border bg-card">
              {screens.map((s) => {
                const letters = locked ? s.actions : effectiveActions({ profile, state: draft }, s.key);
                const before = effectiveActions({ profile, state: saved }, s.key);
                const changed = !locked && before !== letters;
                return (
                  <li key={s.key} className={cn('p-3 md:flex md:items-center md:gap-4', changed && 'bg-[hsl(var(--warning-soft)/0.4)]')}>
                    <div className="mb-2 flex min-w-0 items-baseline justify-between gap-2 md:mb-0 md:flex-1">
                      <div className="min-w-0">
                        <p className="text-md font-semibold leading-tight">
                          {s.label}
                          {s.bySector && <span className="ml-1.5 align-middle text-2xs font-medium text-muted-foreground">· por setor</span>}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">{s.hint}</p>
                      </div>
                      {changed && <span className="shrink-0 text-2xs font-bold uppercase tracking-wider text-[hsl(var(--warning-soft-foreground))]">alterado</span>}
                    </div>
                    <div className="grid grid-cols-5 gap-1.5 md:w-[21rem] md:shrink-0">
                      {PERM_ACTIONS.map((a) => {
                        const Icon = ICON[a.key];
                        const applicable = s.actions.includes(a.letter) && !s.adminOnly;
                        const on = hasAction(letters, a.key);
                        return (
                          <button
                            key={a.key}
                            type="button"
                            disabled={!applicable || locked}
                            aria-pressed={on}
                            aria-label={`${a.label} em ${s.label}`}
                            title={a.key === 'valores' && s.valuesHint ? s.valuesHint : a.hint}
                            onClick={() => onCell(profile, s.key, a.key)}
                            className={cn(
                              'flex h-12 flex-col items-center justify-center gap-0.5 rounded-md border text-2xs font-semibold transition-colors',
                              !s.actions.includes(a.letter) && 'invisible',
                              s.actions.includes(a.letter) && !on && 'border-border bg-card text-muted-foreground hover:bg-muted',
                              on && a.key === 'valores' && 'border-[hsl(var(--warning))] bg-[hsl(var(--warning-soft))] text-[hsl(var(--warning-soft-foreground))]',
                              on && a.key === 'excluir' && 'border-destructive bg-destructive text-destructive-foreground',
                              on && a.key !== 'valores' && a.key !== 'excluir' && 'border-foreground bg-foreground text-background',
                              (locked || s.adminOnly) && 'cursor-not-allowed opacity-80',
                            )}
                          >
                            <Icon className="h-4 w-4" weight={on ? 'bold' : 'regular'} aria-hidden />
                            {a.label}
                          </button>
                        );
                      })}
                    </div>
                    {s.adminOnly && !locked && <p className="mt-1.5 text-2xs text-muted-foreground">Só Administrador.</p>}
                    {s.valuesHint && hasAction(letters, 'valores') && !locked && (
                      <p className="mt-1.5 text-2xs text-[hsl(var(--warning-soft-foreground))]">R$ liberado: {s.valuesHint.toLowerCase()}.</p>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function Stat({ label, value, warn }: { label: string; value: number; warn?: boolean }) {
  return (
    <div className="rounded-md border bg-muted/30 px-2 py-1.5">
      <dd className={cn('font-mono text-xl font-bold leading-none', warn && 'text-[hsl(var(--warning-soft-foreground))]')}>{value}</dd>
      <dt className="mt-1 text-2xs uppercase tracking-wider text-muted-foreground">{label}</dt>
    </div>
  );
}
