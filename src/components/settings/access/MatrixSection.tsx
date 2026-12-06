import { cn } from '@/lib/utils';
import { PERM_PROFILES, PERM_SCREENS, effectiveActions, type MatrixState } from '@/lib/permissionModel';
import { Eyebrow, Letters } from './shared';

/** Visão geral: telas × perfis com as letras V L E X $. Toque no perfil para editar. */
export function MatrixOverview({ state, onOpenProfile }: { state: MatrixState; onOpenProfile: (p: string) => void }) {
  return (
    <div className="space-y-2">
      <p className="px-1 text-sm text-muted-foreground">
        Telas × perfis. Toque no perfil para editar. <span className="font-mono">V</span> ver · <span className="font-mono">L</span> lançar ·{' '}
        <span className="font-mono">E</span> editar · <span className="font-mono">X</span> excluir · <span className="font-mono">$</span> ver R$
      </p>
      <div role="region" aria-label="Matriz de permissões" tabIndex={0} className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b bg-muted/40">
              <th scope="col" className="sticky left-0 z-10 w-[7rem] min-w-[7rem] border-r bg-muted px-2 py-2 text-left">
                <Eyebrow>Tela</Eyebrow>
              </th>
              {PERM_PROFILES.map((p) => (
                <th key={p.key} scope="col" className="min-w-[3.6rem] px-0.5 py-1.5 text-center">
                  <button type="button" onClick={() => onOpenProfile(p.key)} className="h-9 w-full rounded px-0.5 text-2xs font-bold leading-tight hover:bg-background">
                    {p.short}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {PERM_SCREENS.map((s, i) => {
              const newArea = i === 0 || PERM_SCREENS[i - 1].area !== s.area;
              return (
                <tr key={s.key} className={cn('border-b last:border-0', newArea && i > 0 && 'border-t-2 border-t-border')}>
                  <th scope="row" className="sticky left-0 z-10 border-r bg-card px-2 py-1.5 text-left text-2xs font-semibold leading-tight">
                    {s.label}
                    {newArea && <span className="block font-mono text-[0.6rem] font-normal uppercase tracking-wider text-muted-foreground">{s.area}</span>}
                  </th>
                  {PERM_PROFILES.map((p) => (
                    <td key={p.key} className="px-0.5 py-1.5 text-center">
                      <Letters letters={effectiveActions({ profile: p.key, state }, s.key)} className="justify-center" compact />
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const EXEMPLOS = [
  { at: 'Exemplo', who: 'Leonardo', what: 'Encarregado de setor › Estoque: + Editar', why: 'Encarregado da Montagem corrige a contagem do setor.' },
  { at: 'Exemplo', who: 'Leonardo', what: 'Thais: perfil Consulta → Administrativo / RH', why: 'Cuida do ponto e do cadastro dos funcionários.' },
  { at: 'Exemplo', who: 'Leonardo', what: 'Gisele Bastos: acesso criado · Operador de setor · Aviamento', why: 'Vai lançar o Aviamento pelo iPhone.' },
];

export function HistorySection() {
  return (
    <div className="space-y-2">
      <p className="px-1 text-sm text-muted-foreground">Toda mudança de perfil, acesso ou setor fica aqui: quem, quando, o quê e por quê. Ninguém apaga.</p>
      <ul className="divide-y overflow-hidden rounded-lg border bg-card">
        {EXEMPLOS.map((h, i) => (
          <li key={i} className="space-y-0.5 px-3 py-2.5">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold">{h.what}</span>
            </div>
            <p className="text-xs text-muted-foreground">“{h.why}” — {h.who}</p>
            <span className="inline-block rounded bg-muted px-1.5 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">{h.at}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
