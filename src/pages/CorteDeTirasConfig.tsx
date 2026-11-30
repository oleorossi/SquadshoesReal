import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Scissors, Warning } from '@phosphor-icons/react';
import { EditorialPageHeader } from '@/components/layout/EditorialPageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { SearchInput } from '@/components/ui/search-input';
import { Switch } from '@/components/ui/switch';
import { useCorteTirasConfig } from '@/hooks/useCorteTiras';
import { partsFromStrapColors, summarizeParts, type CorteTirasPart } from '@/lib/corteTiras';
import { searchMatchesAllTerms } from '@/lib/searchUtils';
import { cn } from '@/lib/utils';

type Filtro = 'todas' | 'sugeridas' | 'marcadas';

export default function CorteDeTirasConfig() {
  const { refs, isLoading, error, migrationPending, previa, save } = useCorteTirasConfig();
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState<Filtro>('sugeridas');
  const [draftParts, setDraftParts] = useState<Record<string, CorteTirasPart[]>>({});

  const lista = useMemo(() => {
    return refs.filter((r) => {
      if (filtro === 'sugeridas' && !r.suggested) return false;
      if (filtro === 'marcadas' && !r.requires_corte_tiras) return false;
      if (busca.trim() && !searchMatchesAllTerms(busca, r.name, r.code ?? '')) return false;
      return true;
    });
  }, [refs, busca, filtro]);

  const marcadas = refs.filter((r) => r.requires_corte_tiras).length;
  const sugeridas = refs.filter((r) => r.suggested).length;

  return (
    <div className="space-y-5 page-enter editorial-stagger">
      <EditorialPageHeader
        sectionLabel="ENGENHARIA · PRODUÇÃO"
        title="Corte de Tiras"
        description="Setor de preparação, no mesmo grupo do Corte Cabedal (balancinho). Aqui entra o que é cortado na máquina de tiras. Você marca as referências; a mesma ficha pode ter uma parte em cada setor."
        actions={
          <Button variant="outline" asChild className="gap-2">
            <Link to="/fichas-tecnicas">
              <ArrowLeft className="h-4 w-4" />
              <span className="hidden sm:inline">Fichas técnicas</span>
            </Link>
          </Button>
        }
      />

      {previa && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm">
          Prévia: a SP143 aparece marcada só nesta tela, com a tira FRENTE. Nada é gravado no banco.
        </div>
      )}
      {migrationPending && !previa && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm flex gap-2">
          <Warning className="h-4 w-4 mt-0.5 shrink-0" />
          A migração deste setor ainda não foi aplicada no banco. A lista já aparece, mas marcar uma referência só funciona depois da publicação.
        </div>
      )}
      {error && <div className="text-sm text-destructive">{error.message}</div>}

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <SearchInput
          value={busca}
          onChange={setBusca}
          placeholder="Buscar por referência…"
          resultCount={lista.length}
          totalCount={filtro === 'sugeridas' ? sugeridas : filtro === 'marcadas' ? marcadas : refs.length}
          className="lg:max-w-xs flex-1"
        />
        <div className="flex flex-wrap gap-1.5">
          {([
            ['sugeridas', `Com tiras (${sugeridas})`],
            ['marcadas', `Já marcadas (${marcadas})`],
            ['todas', `Todas (${refs.length})`],
          ] as const).map(([id, label]) => (
            <Button key={id} size="sm" variant={filtro === id ? 'default' : 'outline'} onClick={() => setFiltro(id)}>
              {label}
            </Button>
          ))}
        </div>
      </div>

      <p className="text-sm text-muted-foreground">
        Sugestão com base nas fichas que já têm tiras cadastradas. Nenhuma foi marcada automaticamente — o Aviamento continua no roteiro para a montagem (frente, traseira, costura de tiras). Só as OPs novas passam a incluir este setor.
      </p>

      {isLoading ? (
        <div className="text-sm text-muted-foreground">Carregando referências…</div>
      ) : (
        <div className="space-y-2">
          {lista.map((r) => {
            const parts = draftParts[r.id] ?? r.parts;
            return (
              <section key={r.id} className={cn('rounded-lg border p-3 lg:p-4', r.requires_corte_tiras ? 'border-primary/40 bg-primary/5' : 'border-border bg-card')}>
                <div className="flex items-start gap-3">
                  <Switch
                    checked={r.requires_corte_tiras}
                    disabled={migrationPending && !previa}
                    onCheckedChange={(v) => {
                      const nextParts = v ? partsFromStrapColors(r.strap_colors, parts.length ? parts : r.parts) : parts.map((p) => ({ ...p, enabled: false }));
                      setDraftParts((d) => ({ ...d, [r.id]: nextParts }));
                      save.mutate({ id: r.id, enabled: v, parts: nextParts });
                    }}
                    aria-label={`Passa por Corte de Tiras: ${r.name}`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Scissors className="h-4 w-4 text-muted-foreground shrink-0" />
                      <Link to={`/fichas-tecnicas?ref=${encodeURIComponent(r.name)}`} className="font-semibold hover:underline">
                        {r.name}
                      </Link>
                      {r.suggested && <Badge variant="secondary">Tem tiras</Badge>}
                      {r.production_sectors.includes('Corte Cabedal') && <Badge variant="outline">Também Corte Cabedal</Badge>}
                      {r.production_sectors.includes('Aviamento') && <Badge variant="outline">Aviamento</Badge>}
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      {r.tiraCount ? `${r.tiraCount} tira(s) na ficha` : 'Sem tiras cadastradas'}
                      {r.requires_corte_tiras ? ` · ${summarizeParts(parts)}` : ''}
                    </div>
                    {r.requires_corte_tiras && parts.length > 0 && (
                      <div className="mt-2 grid grid-cols-1 gap-1.5 md:grid-cols-2">
                        {parts.map((part) => (
                          <label key={part.id} className="flex items-center gap-2 rounded-md border border-border bg-background px-2 py-1.5 text-sm cursor-pointer">
                            <Checkbox
                              checked={part.enabled}
                              disabled={migrationPending && !previa}
                              onCheckedChange={() => {
                                const next = parts.map((p) => p.id === part.id ? { ...p, enabled: !p.enabled } : p);
                                setDraftParts((d) => ({ ...d, [r.id]: next }));
                                save.mutate({ id: r.id, enabled: true, parts: next });
                              }}
                            />
                            <span className="min-w-0">
                              <span className="font-medium">{part.label}</span>
                              <span className="block text-[11px] text-muted-foreground truncate">
                                {part.group_name || 'tira'}{part.consumption != null ? ` · ${part.consumption} cm/par` : ''}
                              </span>
                            </span>
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </section>
            );
          })}
          {lista.length === 0 && (
            <div className="text-sm text-muted-foreground">Nenhuma referência neste filtro.</div>
          )}
        </div>
      )}
    </div>
  );
}
