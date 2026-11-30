import { Faders, X } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import {
  contarFiltrosAtivos, type FiltrosTaloes, type OpcaoFiltro, type OpcoesFiltrosTaloes,
} from '@/lib/taloesBusca';

type ChaveLista = {
  [K in keyof FiltrosTaloes]: FiltrosTaloes[K] extends string[] ? K : never;
}[keyof FiltrosTaloes];

const GRUPOS: { chave: ChaveLista; titulo: string; chaveOpcao: keyof OpcoesFiltrosTaloes; pares?: boolean }[] = [
  { chave: 'cores', titulo: 'Cor', chaveOpcao: 'cores' },
  { chave: 'tamanhos', titulo: 'Tamanho', chaveOpcao: 'tamanhos', pares: true },
  { chave: 'refs', titulo: 'Referência', chaveOpcao: 'refs' },
  { chave: 'pvs', titulo: 'Pedido (PV)', chaveOpcao: 'pvs' },
  { chave: 'pedidos', titulo: 'Pedido do cliente', chaveOpcao: 'pedidos' },
  { chave: 'clientes', titulo: 'Cliente', chaveOpcao: 'clientes' },
  { chave: 'ops', titulo: 'OP', chaveOpcao: 'ops' },
  { chave: 'setores', titulo: 'Setor atual', chaveOpcao: 'setores' },
  { chave: 'pendentes', titulo: 'Setor pendente', chaveOpcao: 'pendentes', pares: true },
  { chave: 'status', titulo: 'Situação do talão', chaveOpcao: 'status' },
  { chave: 'complexidade', titulo: 'Cabedal', chaveOpcao: 'complexidade' },
  { chave: 'semanas', titulo: 'Semana de faturamento', chaveOpcao: 'semanas' },
  { chave: 'prazos', titulo: 'Prazo', chaveOpcao: 'prazos' },
  { chave: 'prestadores', titulo: 'Prestador', chaveOpcao: 'prestadores' },
  { chave: 'oss', titulo: 'OS', chaveOpcao: 'oss' },
];

function toggle(lista: string[], valor: string): string[] {
  return lista.includes(valor) ? lista.filter((v) => v !== valor) : [...lista, valor];
}

function Chip({ opcao, on, pares, onClick }: { opcao: OpcaoFiltro; on: boolean; pares?: boolean; onClick: () => void }) {
  const detalhe = pares
    ? `${opcao.pares.toLocaleString('pt-BR')} p · ${opcao.taloes} talões`
    : `${opcao.ops} OP · ${opcao.taloes} talões`;
  return (
    <button
      type="button"
      aria-pressed={on}
      data-filtro-chip={opcao.valor}
      onClick={onClick}
      className={`inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-full border px-2.5 text-left text-xs ${
        on ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background'
      }`}
    >
      <span className="truncate font-medium">{opcao.label}</span>
      <span className={`shrink-0 tabular-nums ${on ? 'opacity-90' : 'text-muted-foreground'}`}>{detalhe}</span>
    </button>
  );
}

function Grupos({ filtros, opcoes, onChange }: {
  filtros: FiltrosTaloes;
  opcoes: OpcoesFiltrosTaloes;
  onChange: (f: FiltrosTaloes) => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      {GRUPOS.map((g) => {
        const opts = opcoes[g.chaveOpcao];
        if (!opts.length) return null;
        const selecionados = filtros[g.chave] as string[];
        return (
          <fieldset key={g.chave} data-filtro-grupo={g.chave} className="min-w-0">
            <legend className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              {g.titulo}
              {selecionados.length ? ` · ${selecionados.length}` : ''}
            </legend>
            <div className="flex flex-wrap gap-1.5">
              {opts.map((o) => (
                <Chip
                  key={o.valor}
                  opcao={o}
                  pares={g.pares}
                  on={selecionados.includes(o.valor)}
                  onClick={() => onChange({ ...filtros, [g.chave]: toggle(selecionados, o.valor) })}
                />
              ))}
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}

/** Chips dos filtros ativos, com X para tirar um valor. */
export function FiltrosAtivosChips({ filtros, onChange, onLimpar }: {
  filtros: FiltrosTaloes;
  onChange: (f: FiltrosTaloes) => void;
  onLimpar: () => void;
}) {
  const ativos: { chave: ChaveLista; valor: string; titulo: string }[] = [];
  for (const g of GRUPOS) {
    for (const v of filtros[g.chave] as string[]) ativos.push({ chave: g.chave, valor: v, titulo: g.titulo });
  }
  if (!ativos.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-filtros-ativos>
      {ativos.map((a) => (
        <button
          key={`${a.chave}:${a.valor}`}
          type="button"
          className="inline-flex min-h-8 items-center gap-1 rounded-full border border-primary bg-primary/10 px-2 text-xs"
          onClick={() => onChange({ ...filtros, [a.chave]: (filtros[a.chave] as string[]).filter((x) => x !== a.valor) })}
          aria-label={`Tirar filtro ${a.titulo} ${a.valor}`}
        >
          <span className="text-muted-foreground">{a.titulo}:</span>
          <span className="font-medium">{a.valor}</span>
          <X className="h-3.5 w-3.5" aria-hidden />
        </button>
      ))}
      <Button type="button" variant="ghost" className="h-8 px-2 text-xs" onClick={onLimpar}>
        Limpar filtros
      </Button>
    </div>
  );
}

export function FiltrosTaloesConteudo({ filtros, opcoes, onChange, onLimpar }: {
  filtros: FiltrosTaloes;
  opcoes: OpcoesFiltrosTaloes;
  onChange: (f: FiltrosTaloes) => void;
  onLimpar: () => void;
}) {
  const n = contarFiltrosAtivos(filtros);
  return (
    <div data-painel-filtros className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Toque para combinar. As opções e as contas vêm dos talões já carregados.
        </p>
        {n > 0 && (
          <Button type="button" variant="outline" className="h-11 shrink-0 lg:h-9" onClick={onLimpar}>
            Limpar filtros
          </Button>
        )}
      </div>
      <Grupos filtros={filtros} opcoes={opcoes} onChange={onChange} />
    </div>
  );
}

export function BotaoFiltrosTaloes({ n, aberto, onClick }: { n: number; aberto?: boolean; onClick: () => void }) {
  return (
    <Button
      type="button"
      variant={n > 0 || aberto ? 'default' : 'outline'}
      className="h-11 lg:h-9"
      onClick={onClick}
      aria-pressed={!!aberto}
      aria-expanded={!!aberto}
      data-abrir-filtros
    >
      <Faders className="mr-1 h-4 w-4" aria-hidden />
      Filtros{n > 0 ? ` (${n})` : ''}
    </Button>
  );
}

/** Gaveta no celular (X fixo do Sheet) e painel no computador — estados separados para o overlay não aparecer no desktop. */
export function FiltrosTaloesShell({ sheetAberto, onSheetAberto, painelAberto, filtros, opcoes, onChange, onLimpar }: {
  sheetAberto: boolean;
  onSheetAberto: (v: boolean) => void;
  painelAberto: boolean;
  filtros: FiltrosTaloes;
  opcoes: OpcoesFiltrosTaloes;
  onChange: (f: FiltrosTaloes) => void;
  onLimpar: () => void;
}) {
  return (
    <>
      {painelAberto && (
        <section className="hidden rounded-lg border border-border bg-card p-3 lg:block" aria-label="Filtros dos talões">
          <FiltrosTaloesConteudo filtros={filtros} opcoes={opcoes} onChange={onChange} onLimpar={onLimpar} />
        </section>
      )}
      <Sheet open={sheetAberto} onOpenChange={onSheetAberto}>
        <SheetContent
          side="bottom"
          className="flex h-[85dvh] max-h-[85dvh] w-full max-w-none flex-col gap-0 overflow-hidden p-0"
          aria-label="Filtros dos talões"
        >
          <SheetHeader className="shrink-0 border-b border-border px-4 pb-3 pr-14 pt-4 text-left">
            <SheetTitle>Filtros</SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
            <FiltrosTaloesConteudo filtros={filtros} opcoes={opcoes} onChange={onChange} onLimpar={onLimpar} />
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
