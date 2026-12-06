import { useEffect, useMemo, useState } from 'react';
import {
  Plus, Warning, CheckCircle, Circle, DeviceMobile, Desktop, Link as LinkIcon, Clock, Lock, UserCircle,
} from '@phosphor-icons/react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SearchInput } from '@/components/ui/search-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Drawer, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle } from '@/components/ui/drawer';
import { useFieldAccess } from '@/hooks/useFieldAccess';
import type { PersonRow } from '@/hooks/usePeopleDirectory';
import {
  PERM_PROFILES, PERM_SCREENS, effectiveActions, missingFields, phoneScreens, profileFromLegacyRoles, type MatrixState,
} from '@/lib/permissionModel';
import { Avatar, Eyebrow, Letters, LockedValue, Segmented, daysSince, fmtDateBR, titleCase } from './shared';

type Filter = 'todos' | 'acesso' | 'sem' | 'incompletos' | 'inativos';

export function suggestedProfile(p: PersonRow): string | null {
  if (!p.user_id) return null;
  return p.perfil ?? profileFromLegacyRoles(p.papeis);
}

export default function PeopleSection({ people, sectors, state, now = new Date() }: {
  people: PersonRow[]; sectors: string[]; state: MatrixState; now?: Date;
}) {
  const isWide = useIsWide();
  const [filter, setFilter] = useState<Filter>('todos');
  const [q, setQ] = useState('');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const keyOf = (p: PersonRow) => p.employee_id ?? p.user_id ?? p.nome;
  const incomplete = (p: PersonRow) => !!p.employee_id && p.ativo && missingFields(p).length > 0;

  const counts = useMemo(() => ({
    todos: people.filter((p) => p.ativo).length,
    acesso: people.filter((p) => p.user_id).length,
    sem: people.filter((p) => p.ativo && !p.user_id).length,
    incompletos: people.filter(incomplete).length,
    inativos: people.filter((p) => !p.ativo).length,
  }), [people]);

  const alerts = useMemo(() => buildAlerts(people, sectors, now), [people, sectors, now]);

  const filtered = useMemo(() => {
    const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    const nq = norm(q.trim());
    return people.filter((p) => {
      if (filter === 'todos' && !p.ativo) return false;
      if (filter === 'acesso' && !p.user_id) return false;
      if (filter === 'sem' && (p.user_id || !p.ativo)) return false;
      if (filter === 'incompletos' && !incomplete(p)) return false;
      if (filter === 'inativos' && p.ativo) return false;
      return !nq || norm(`${p.nome} ${p.setor ?? ''} ${p.cargo ?? ''}`).includes(nq);
    });
  }, [people, filter, q]);

  const groups = useMemo(() => {
    const order = new Map(sectors.map((s, i) => [s, i]));
    const m = new Map<string, PersonRow[]>();
    for (const p of filtered) {
      const g = p.user_id && !p.employee_id ? 'Só usuário do sistema' : (p.setor || 'Sem setor');
      m.set(g, [...(m.get(g) ?? []), p]);
    }
    const rank = (g: string) => (g === 'Só usuário do sistema' ? -2 : g === 'Sem setor' ? -1 : order.get(g) ?? 900);
    return [...m.entries()].sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]));
  }, [filtered, sectors]);

  const selected = creating ? BLANK : people.find((p) => keyOf(p) === selectedKey) ?? null;
  const open = (p: PersonRow) => { setCreating(false); setSelectedKey(keyOf(p)); };
  const close = () => { setSelectedKey(null); setCreating(false); };

  const list = (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <SearchInput value={q} onChange={setQ} placeholder="Buscar nome, setor ou cargo" aria-label="Buscar pessoas" className="min-w-0 flex-1" inputClassName="h-11" disableSlashFocus />
        <Button className="h-11 gap-1.5" onClick={() => { setSelectedKey(null); setCreating(true); }}>
          <Plus className="h-4 w-4" weight="bold" aria-hidden /> <span>Novo</span>
        </Button>
      </div>
      <Segmented
        label="Filtrar pessoas"
        value={filter}
        onChange={(v) => setFilter(v as Filter)}
        items={[
          { key: 'todos', label: 'Ativos', count: counts.todos },
          { key: 'acesso', label: 'Com acesso', count: counts.acesso },
          { key: 'sem', label: 'Sem acesso', count: counts.sem },
          { key: 'incompletos', label: 'Incompletos', count: counts.incompletos },
          { key: 'inativos', label: 'Inativos', count: counts.inativos },
        ]}
      />
      {groups.length === 0 && <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">Ninguém neste filtro.</p>}
      {groups.map(([g, rows]) => (
        <section key={g} aria-label={g}>
          <div className="flex items-baseline justify-between px-1 pb-1.5 pt-2">
            <Eyebrow>{g}</Eyebrow>
            <span className="font-mono text-2xs text-muted-foreground">{rows.length}</span>
          </div>
          <ul className="divide-y overflow-hidden rounded-lg border bg-card">
            {rows.map((p) => (
              <li key={keyOf(p)}>
                <PersonRowButton p={p} active={!creating && selectedKey === keyOf(p)} onClick={() => open(p)} sectors={sectors} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );

  const detail = selected && (
    <PersonDetail key={creating ? 'novo' : keyOf(selected)} p={selected} isNew={creating} sectors={sectors} state={state} now={now} onClose={close} />
  );

  return (
    <div className="space-y-4">
      <HealthStrip counts={counts} alerts={alerts} />
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] lg:items-start lg:gap-5">
        {list}
        {isWide && (
          <aside aria-label="Detalhe da pessoa" className="sticky top-4 max-h-[calc(100vh-2rem)] overflow-y-auto">
            {detail ?? (
              <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed px-6 py-14 text-center text-muted-foreground">
                <UserCircle className="h-8 w-8" aria-hidden />
                <p className="text-sm">Toque numa pessoa para ver o cadastro e o acesso.</p>
              </div>
            )}
          </aside>
        )}
      </div>
      {!isWide && (
        <Drawer open={!!selected} onOpenChange={(o) => { if (!o) close(); }}>
          <DrawerContent className="max-h-[92vh]">
            <DrawerHeader className="sr-only">
              <DrawerTitle>{creating ? 'Novo funcionário' : selected?.nome}</DrawerTitle>
              <DrawerDescription>Cadastro e acesso ao sistema</DrawerDescription>
            </DrawerHeader>
            <div className="overflow-y-auto px-4 pb-2">{detail}</div>
            <DrawerFooter className="pt-2">
              <Button className="h-12" onClick={() => { toast.success('Prévia: nada foi gravado.'); close(); }}>
                {creating ? 'Cadastrar (prévia)' : 'Salvar (prévia)'}
              </Button>
            </DrawerFooter>
          </DrawerContent>
        </Drawer>
      )}
    </div>
  );
}

/** ≥1024px (iPad paisagem e computador): lista + detalhe lado a lado; abaixo, gaveta. */
function useIsWide() {
  const q = '(min-width: 1024px)';
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setWide(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return wide;
}

function PersonRowButton({ p, active, onClick, sectors }: { p: PersonRow; active: boolean; onClick: () => void; sectors: string[] }) {
  const prof = PERM_PROFILES.find((x) => x.key === suggestedProfile(p));
  const miss = p.employee_id && p.ativo ? missingFields(p) : [];
  const badSector = !!p.setor && sectors.length > 0 && !p.setor_valido;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'true' : undefined}
      className={cn('flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-muted/50', active && 'bg-muted')}
    >
      <Avatar name={p.nome} strong={!!p.user_id} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <p className={cn('truncate text-md font-semibold', !p.ativo && 'text-muted-foreground line-through decoration-1')}>{titleCase(p.nome)}</p>
          {p.vinculo === 'sugerido' && <LinkIcon className="h-3.5 w-3.5 shrink-0 text-[hsl(var(--warning))]" weight="bold" aria-label="Vínculo a confirmar" />}
        </div>
        <p className="truncate text-xs text-muted-foreground">
          {[p.cargo, p.tipo_pagto === 'producao' ? 'por par' : p.tipo_pagto, p.employee_id ? null : 'sem cadastro de funcionário'].filter(Boolean).join(' · ') || '—'}
        </p>
        {(miss.length > 0 || badSector) && (
          <p className="mt-0.5 truncate text-2xs font-medium text-[hsl(var(--warning-soft-foreground))]">
            {badSector ? `Setor “${p.setor}” fora da lista · ` : ''}{miss.length > 0 ? `Falta ${miss.slice(0, 3).join(', ')}${miss.length > 3 ? ` +${miss.length - 3}` : ''}` : ''}
          </p>
        )}
      </div>
      <div className="shrink-0 text-right">
        {prof ? (
          <span className="inline-flex h-6 items-center rounded-full bg-foreground px-2 text-2xs font-bold text-background">{prof.short}</span>
        ) : (
          <span className="text-2xs text-muted-foreground">sem acesso</span>
        )}
      </div>
    </button>
  );
}

function HealthStrip({ counts, alerts }: { counts: Record<Filter, number>; alerts: Alert[] }) {
  return (
    <section aria-label="Saúde do cadastro e dos acessos" className="rounded-lg border bg-card">
      <dl className="grid grid-cols-4 divide-x">
        <Tile label="Ativos" value={counts.todos} />
        <Tile label="Com acesso" value={counts.acesso} />
        <Tile label="Incompletos" value={counts.incompletos} warn={counts.incompletos > 0} />
        <Tile label="Alertas" value={alerts.length} warn={alerts.length > 0} />
      </dl>
      {alerts.length > 0 && (
        <ul className="divide-y border-t">
          {alerts.map((a) => (
            <li key={a.key} className="flex items-start gap-2 px-3 py-2 text-sm">
              <Warning className={cn('mt-0.5 h-4 w-4 shrink-0', a.level === 'alto' ? 'text-destructive' : 'text-[hsl(var(--warning))]')} weight="bold" aria-hidden />
              <p><strong className="font-semibold">{a.title}</strong> <span className="text-muted-foreground">{a.detail}</span></p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Tile({ label, value, warn }: { label: string; value: number; warn?: boolean }) {
  return (
    <div className="px-2 py-2.5 text-center">
      <dd className={cn('font-mono text-xl font-bold leading-none', warn && 'text-[hsl(var(--warning-soft-foreground))]')}>{value}</dd>
      <dt className="mt-1 text-2xs uppercase tracking-wider text-muted-foreground">{label}</dt>
    </div>
  );
}

interface Alert { key: string; level: 'alto' | 'medio'; title: string; detail: string }
export function buildAlerts(people: PersonRow[], sectors: string[], now: Date): Alert[] {
  const out: Alert[] = [];
  for (const p of people.filter((x) => x.user_id)) {
    const d = daysSince(p.ultimo_acesso, now);
    if (d != null && d > 60) {
      out.push({ key: `parado-${p.user_id}`, level: suggestedProfile(p) === 'admin' ? 'alto' : 'medio', title: `${titleCase(p.nome.split(' ')[0])} não entra há ${d} dias`, detail: `e continua com acesso de ${PERM_PROFILES.find((x) => x.key === suggestedProfile(p))?.label ?? 'usuário'}.` });
    }
  }
  const inativosBatendo = people.filter((p) => !p.ativo && p.ponto_60d > 0);
  if (inativosBatendo.length) out.push({ key: 'inativos-ponto', level: 'medio', title: `${inativosBatendo.length} inativos ainda têm ponto recente`, detail: `(${inativosBatendo.map((p) => titleCase(p.nome.split(' ')[0])).join(', ')}) — sem data de demissão.` });
  const semSetor = people.filter((p) => p.ativo && p.employee_id && (!p.setor || (sectors.length > 0 && !p.setor_valido)));
  if (semSetor.length) out.push({ key: 'setor', level: 'medio', title: `${semSetor.length} ativos sem setor válido`, detail: '— a Gestão e o ponto por setor não os enxergam.' });
  const sugeridos = people.filter((p) => p.vinculo === 'sugerido');
  if (sugeridos.length) out.push({ key: 'vinculo', level: 'medio', title: `${sugeridos.length} usuário${sugeridos.length > 1 ? 's' : ''} sem vínculo com funcionário`, detail: '— confirme para ligar acesso, ponto e setor.' });
  return out;
}

const BLANK: PersonRow = {
  employee_id: null, user_id: null, nome: '', ativo: true, setor: null, setor_valido: true, cargo: null, tipo_pagto: 'mensalista',
  admissao: null, demissao: null, tem_cpf: false, tem_fone: false, tem_pix: false, tem_jornada: false, tem_id_relogio: false,
  ponto_60d: 0, email_mascarado: null, ultimo_acesso: null, papeis: [], perfil: null, setores: [], vinculo: null,
};

function PersonDetail({ p, isNew, sectors, state, now, onClose }: {
  p: PersonRow; isNew: boolean; sectors: string[]; state: MatrixState; now: Date; onClose: () => void;
}) {
  const { canSee } = useFieldAccess();
  const [access, setAccess] = useState(!!p.user_id);
  const [profile, setProfile] = useState<string | null>(suggestedProfile(p));
  const [chosen, setChosen] = useState<string[]>(p.setores.length ? p.setores : p.setor && p.setor_valido ? [p.setor] : []);
  const [setor, setSetor] = useState(p.setor ?? '');
  const prof = PERM_PROFILES.find((x) => x.key === profile);
  const miss = missingFields({ ...p, setor });
  const seesPay = canSee('rh.salario');
  const d = daysSince(p.ultimo_acesso, now);
  const visible = profile ? PERM_SCREENS.map((s) => ({ s, l: effectiveActions({ profile, state }, s.key) })).filter((x) => x.l) : [];
  const phone = profile ? new Set(phoneScreens(profile, state)) : new Set<string>();

  return (
    <article className="space-y-4 lg:rounded-lg lg:border lg:bg-card lg:p-4 lg:shadow-sm">
      <header className="flex items-center gap-3">
        <Avatar name={p.nome || 'Novo'} strong={access} className="h-12 w-12 text-md" />
        <div className="min-w-0 flex-1">
          <Eyebrow>{isNew ? 'Novo funcionário' : p.employee_id ? 'Funcionário' : 'Usuário do sistema'}</Eyebrow>
          {isNew ? (
            <Input autoFocus={false} placeholder="Nome completo" className="mt-1 h-11 text-md font-semibold" aria-label="Nome completo" />
          ) : (
            <h3 className="truncate text-lg font-bold leading-tight">{titleCase(p.nome)}</h3>
          )}
        </div>
        {!isNew && (
          <span className={cn('rounded-full px-2 py-0.5 text-2xs font-bold uppercase tracking-wider', p.ativo ? 'bg-[hsl(var(--success-soft))] text-[hsl(var(--success-soft-foreground))]' : 'bg-muted text-muted-foreground')}>
            {p.ativo ? 'Ativo' : 'Inativo'}
          </span>
        )}
        <button type="button" onClick={onClose} className="sr-only">Fechar</button>
      </header>

      {p.vinculo === 'sugerido' && (
        <div className="flex items-start gap-2 rounded-md border border-[hsl(var(--warning)/0.4)] bg-[hsl(var(--warning-soft))] px-3 py-2 text-sm text-[hsl(var(--warning-soft-foreground))]">
          <LinkIcon className="mt-0.5 h-4 w-4 shrink-0" weight="bold" aria-hidden />
          <p>Parece a mesma pessoa do usuário <strong>{p.email_mascarado}</strong>. <button type="button" className="font-semibold underline" onClick={() => toast.success('Prévia: vínculo não gravado.')}>Confirmar vínculo</button></p>
        </div>
      )}

      <section aria-label="Cadastro" className="space-y-2.5">
        <Eyebrow>Cadastro</Eyebrow>
        <label className="block">
          <span className="text-xs font-medium text-muted-foreground">Setor</span>
          <Select value={setor || undefined} onValueChange={setSetor}>
            <SelectTrigger className={cn('mt-1 h-11 w-full text-md', !setor && 'text-muted-foreground')} aria-label="Setor">
              <SelectValue placeholder="Escolha o setor…" />
            </SelectTrigger>
            <SelectContent>
              {p.setor && !p.setor_valido && <SelectItem value={p.setor}>{p.setor} (fora da lista)</SelectItem>}
              {['Administrativo', 'Comercial', 'Estoque', ...sectors].map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
            </SelectContent>
          </Select>
        </label>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
          <Field k="Cargo" v={p.cargo} />
          <Field k="Pagamento" v={p.tipo_pagto === 'producao' ? 'Por par' : p.tipo_pagto ? titleCase(p.tipo_pagto) : null} />
          <Field k="Admissão" v={p.admissao ? fmtDateBR(p.admissao) : null} />
          <Field k="ID do relógio" v={p.tem_id_relogio ? 'Cadastrado' : null} />
          <Field k="Jornada" v={p.tem_jornada ? 'Definida' : p.tipo_pagto === 'producao' ? 'Não se aplica' : null} />
          <Field k="Ponto (60 dias)" v={p.employee_id ? `${p.ponto_60d} dia${p.ponto_60d === 1 ? '' : 's'}` : null} plain />
        </dl>
      </section>

      <section aria-label="Dados pessoais e pagamento" className="space-y-2 rounded-md border bg-muted/30 p-3">
        <div className="flex items-center justify-between">
          <Eyebrow>Dados pessoais e pagamento</Eyebrow>
          {!seesPay && <span className="inline-flex items-center gap-1 text-2xs text-muted-foreground"><Lock className="h-3 w-3" weight="bold" aria-hidden />Financeiro e Admin</span>}
        </div>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
          <Check k="CPF" ok={p.tem_cpf} />
          <Check k="Telefone" ok={p.tem_fone} />
          <Check k="PIX" ok={p.tem_pix} />
          <div>
            <dt className="text-xs text-muted-foreground">{p.tipo_pagto === 'producao' ? 'Valor por par' : 'Salário'}</dt>
            <dd className="mt-0.5">{seesPay ? <span className="text-muted-foreground">abre em Funcionários</span> : <LockedValue />}</dd>
          </div>
        </dl>
      </section>

      {miss.length > 0 && p.ativo && (
        <p className="flex items-start gap-1.5 text-xs text-[hsl(var(--warning-soft-foreground))]">
          <Warning className="mt-0.5 h-3.5 w-3.5 shrink-0" weight="bold" aria-hidden />
          Para completar: {miss.join(', ')}.
        </p>
      )}

      <section aria-label="Acesso ao sistema" className="space-y-3 border-t pt-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-md font-semibold">Acesso ao sistema</p>
            <p className="text-xs text-muted-foreground">
              {access ? (p.user_id ? `${p.email_mascarado ?? ''}${d != null ? ` · último acesso há ${d} dia${d === 1 ? '' : 's'}` : ''}` : 'Vai receber um convite por e-mail') : 'Só funcionário: aparece no ponto e na produção.'}
            </p>
          </div>
          <Switch checked={access} onCheckedChange={setAccess} aria-label="Pode entrar no sistema" />
        </div>

        {access && (
          <>
            {!p.user_id && <Input type="email" placeholder="E-mail para o convite" className="h-11" aria-label="E-mail para o convite" />}
            <fieldset>
              <legend className="mb-1.5 text-xs font-medium text-muted-foreground">Perfil</legend>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                {PERM_PROFILES.map((x) => (
                  <button
                    key={x.key}
                    type="button"
                    aria-pressed={profile === x.key}
                    onClick={() => setProfile(x.key)}
                    className={cn(
                      'min-h-11 rounded-md border px-2 py-1.5 text-left text-sm font-semibold leading-tight transition-colors',
                      profile === x.key ? 'border-foreground bg-foreground text-background' : 'bg-card hover:bg-muted',
                    )}
                  >
                    {x.label}
                  </button>
                ))}
              </div>
              {prof && <p className="mt-1.5 text-xs text-muted-foreground">{prof.description}</p>}
            </fieldset>

            {prof?.needsSectors && (
              <fieldset>
                <legend className="mb-1.5 text-xs font-medium text-muted-foreground">Setores em que lança {chosen.length === 0 && <span className="text-destructive">· obrigatório</span>}</legend>
                <div className="flex flex-wrap gap-1.5">
                  {sectors.filter((s) => profile !== 'corte' || /corte/i.test(s)).map((s) => {
                    const on = chosen.includes(s);
                    return (
                      <button
                        key={s}
                        type="button"
                        aria-pressed={on}
                        onClick={() => setChosen((c) => (on ? c.filter((x) => x !== s) : [...c, s]))}
                        className={cn('h-9 rounded-full border px-3 text-xs font-semibold', on ? 'border-foreground bg-foreground text-background' : 'bg-card text-muted-foreground hover:bg-muted')}
                      >
                        {s}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            )}

            {prof && (
              <div className="rounded-md border">
                <div className="flex items-center justify-between border-b px-3 py-2">
                  <p className="text-sm font-semibold">O que vai ver</p>
                  <span className="inline-flex items-center gap-1 text-2xs text-muted-foreground">
                    {prof.phone === 'operacional' ? <DeviceMobile className="h-3.5 w-3.5" aria-hidden /> : <Desktop className="h-3.5 w-3.5" aria-hidden />}
                    {prof.phone === 'operacional' ? 'iPhone: só operacional' : 'iPhone: completo'}
                  </span>
                </div>
                <ul className="max-h-60 divide-y overflow-y-auto">
                  {visible.map(({ s, l }) => (
                    <li key={s.key} className="flex items-center gap-2 px-3 py-1.5 text-sm">
                      <span className="min-w-0 flex-1 truncate">{s.label}</span>
                      {prof.phone === 'operacional' && !phone.has(s.key) && <span className="text-2xs text-muted-foreground">só iPad/PC</span>}
                      <Letters letters={l} />
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </section>

      <div className="hidden gap-2 lg:flex">
        <Button className="h-11 flex-1" onClick={() => toast.success('Prévia: nada foi gravado.')}>{isNew ? 'Cadastrar (prévia)' : 'Salvar (prévia)'}</Button>
        <Button variant="outline" className="h-11" onClick={onClose}>Fechar</Button>
      </div>
      {!isNew && !p.ativo && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Clock className="h-3.5 w-3.5" aria-hidden />Desligado — o histórico (ponto, produção, folha) é mantido.</p>
      )}
    </article>
  );
}

function Field({ k, v, plain }: { k: string; v: string | null; plain?: boolean }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{k}</dt>
      <dd className={cn('mt-0.5 font-medium', !v && !plain && 'text-[hsl(var(--warning-soft-foreground))]')}>{v ?? 'Falta'}</dd>
    </div>
  );
}

function Check({ k, ok }: { k: string; ok: boolean }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{k}</dt>
      <dd className={cn('mt-0.5 inline-flex items-center gap-1 font-medium', ok ? 'text-foreground' : 'text-[hsl(var(--warning-soft-foreground))]')}>
        {ok ? <CheckCircle className="h-4 w-4 text-[hsl(var(--success))]" weight="fill" aria-hidden /> : <Circle className="h-4 w-4" aria-hidden />}
        {ok ? 'Preenchido' : 'Falta'}
      </dd>
    </div>
  );
}
