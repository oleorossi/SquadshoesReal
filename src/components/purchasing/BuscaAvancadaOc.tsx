import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Funnel, X } from '@phosphor-icons/react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SearchInput } from '@/components/ui/search-input';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useBuscaAvancadaOc } from '@/hooks/useBuscaAvancadaOc';
import {
  FILTROS_VAZIOS,
  STATUS_OC_OPCOES,
  STATUS_PV_OPCOES,
  USOS_BUSCA,
  chipsDaBusca,
  type BuscaFiltros,
  type StatusOcBusca,
} from '@/lib/buscaAvancadaOc';
import type { CompraUso } from '@/lib/compraUso';
import { searchMatchesAllTerms } from '@/lib/searchUtils';
import { cn, formatMoney } from '@/lib/utils';

interface Rascunho {
  texto: string;
  pedido: string;
  material: string;
  fornecedores: string[];
  usos: CompraUso[];
  statusOc: StatusOcBusca[];
  statusPv: string[];
  emissaoDe: string;
  emissaoAte: string;
  entregaDe: string;
  entregaAte: string;
  valorMin: string;
  valorMax: string;
  incluirAntigas: boolean;
}

function telefoneAgora() {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(max-width: 767px)').matches;
}

function useEhTelefone() {
  const [telefone, setTelefone] = useState(telefoneAgora);
  useEffect(() => {
    if (!window.matchMedia) return undefined;
    const mq = window.matchMedia('(max-width: 767px)');
    const atualizar = () => setTelefone(mq.matches);
    atualizar();
    mq.addEventListener('change', atualizar);
    return () => mq.removeEventListener('change', atualizar);
  }, []);
  return telefone;
}

function rascunhoDe(filtros: BuscaFiltros): Rascunho {
  return {
    texto: filtros.texto,
    pedido: filtros.pedido,
    material: filtros.material,
    fornecedores: filtros.fornecedores,
    usos: filtros.usos,
    statusOc: filtros.statusOc,
    statusPv: filtros.statusPv,
    emissaoDe: filtros.emissaoDe ?? '',
    emissaoAte: filtros.emissaoAte ?? '',
    entregaDe: filtros.entregaDe ?? '',
    entregaAte: filtros.entregaAte ?? '',
    valorMin: filtros.valorMin == null ? '' : String(filtros.valorMin),
    valorMax: filtros.valorMax == null ? '' : String(filtros.valorMax),
    incluirAntigas: filtros.incluirAntigas,
  };
}

function numeroOuNull(valor: string): number | null {
  const texto = valor.trim();
  if (!texto) return null;
  const n = Number(texto);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function diaOuNull(valor: string): string | null {
  return /^\d{4}-\d{2}-\d{2}$/.test(valor) ? valor : null;
}

function filtrosDoRascunho(rascunho: Rascunho): BuscaFiltros {
  return {
    texto: rascunho.texto,
    pedido: rascunho.pedido,
    material: rascunho.material,
    fornecedores: rascunho.fornecedores,
    usos: rascunho.usos,
    statusOc: rascunho.statusOc,
    statusPv: rascunho.statusPv,
    emissaoDe: diaOuNull(rascunho.emissaoDe),
    emissaoAte: diaOuNull(rascunho.emissaoAte),
    entregaDe: diaOuNull(rascunho.entregaDe),
    entregaAte: diaOuNull(rascunho.entregaAte),
    valorMin: numeroOuNull(rascunho.valorMin),
    valorMax: numeroOuNull(rascunho.valorMax),
    incluirAntigas: rascunho.incluirAntigas,
  };
}

function alternar<T>(lista: readonly T[], valor: T, ligado: boolean): T[] {
  if (ligado) return lista.includes(valor) ? [...lista] : [...lista, valor];
  return lista.filter((item) => item !== valor);
}

function Campo({ id, rotulo, children, className }: {
  id?: string;
  rotulo: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('space-y-1.5', className)}>
      {id
        ? <Label htmlFor={id} className="text-sm text-foreground">{rotulo}</Label>
        : <p className="text-sm text-foreground">{rotulo}</p>}
      {children}
    </div>
  );
}

function ListaMarcas({ nome, opcoes, selecionados, onToggle, comBusca = false }: {
  nome: string;
  opcoes: { value: string; label: string }[];
  selecionados: readonly string[];
  onToggle: (valor: string, ligado: boolean) => void;
  comBusca?: boolean;
}) {
  const [filtro, setFiltro] = useState('');
  const visiveis = useMemo(
    () => opcoes.filter((opcao) => searchMatchesAllTerms(filtro, opcao.label)),
    [opcoes, filtro],
  );
  return (
    <div className="space-y-2">
      {comBusca && (
        <SearchInput
          value={filtro}
          onChange={setFiltro}
          placeholder="Nome do fornecedor"
          aria-label="Filtrar a lista de fornecedores"
          disableSlashFocus
          hideHint
        />
      )}
      <div className="grid grid-cols-1 gap-0.5 sm:grid-cols-2">
        {visiveis.map((opcao) => {
          const id = `ba-${nome}-${opcao.value}`;
          return (
            <div key={opcao.value} className="flex min-h-11 items-center gap-3 rounded-sm px-1 hover:bg-muted/40">
              <Checkbox
                id={id}
                checked={selecionados.includes(opcao.value)}
                onCheckedChange={(marcado) => onToggle(opcao.value, !!marcado)}
              />
              <Label htmlFor={id} className="cursor-pointer font-normal leading-snug">{opcao.label}</Label>
            </div>
          );
        })}
        {comBusca && visiveis.length === 0 && (
          <p className="py-2 text-sm text-muted-foreground">Nenhum fornecedor com esse nome.</p>
        )}
      </div>
    </div>
  );
}

function Formulario({ rascunho, setRascunho, fornecedores, onSubmit, onLimpar, preencher }: {
  rascunho: Rascunho;
  setRascunho: (rascunho: Rascunho) => void;
  fornecedores: string[];
  onSubmit: () => void;
  onLimpar: () => void;
  preencher: boolean;
}) {
  const patch = (parcial: Partial<Rascunho>) => setRascunho({ ...rascunho, ...parcial });
  const min = numeroOuNull(rascunho.valorMin);
  const max = numeroOuNull(rascunho.valorMax);
  const valorInvertido = min != null && max != null && min > max;
  return (
    <form
      className={cn('flex min-h-0 flex-col overflow-hidden', preencher ? 'flex-1' : 'max-h-full')}
      onSubmit={(evento) => {
        evento.preventDefault();
        onSubmit();
      }}
    >
      <div className={cn(
        'min-h-0 overflow-y-auto overscroll-contain px-4 py-3 pb-8',
        preencher ? 'flex-1' : 'max-h-[calc(92dvh-11rem)]',
      )}>
        <div className="grid items-start gap-x-8 gap-y-4 lg:grid-cols-2">
          <div className="space-y-4">
            <Campo id="ba-texto" rotulo="Texto">
              <SearchInput
                id="ba-texto"
                value={rascunho.texto}
                onChange={(texto) => patch({ texto })}
                placeholder="Nº da OC, PV, fornecedor, material ou observação"
                aria-label="Texto livre da busca avançada"
                enterKeyHint="search"
              />
            </Campo>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
              <Campo id="ba-pedido" rotulo="Pedido ou cliente">
                <SearchInput
                  id="ba-pedido"
                  value={rascunho.pedido}
                  onChange={(pedido) => patch({ pedido })}
                  placeholder="Nº do PV ou nome do cliente"
                  aria-label="Pedido de venda ou cliente"
                  disableSlashFocus
                  hideHint
                />
              </Campo>
              <Campo id="ba-material" rotulo="Material ou produto">
                <SearchInput
                  id="ba-material"
                  value={rascunho.material}
                  onChange={(material) => patch({ material })}
                  placeholder="Nome, SKU ou cor do item"
                  aria-label="Material ou produto"
                  disableSlashFocus
                  hideHint
                />
              </Campo>
            </div>
            <Campo rotulo="Fornecedor">
              <ListaMarcas
                nome="forn"
                comBusca
                opcoes={fornecedores.map((nome) => ({ value: nome, label: nome }))}
                selecionados={rascunho.fornecedores}
                onToggle={(valor, ligado) => patch({ fornecedores: alternar(rascunho.fornecedores, valor, ligado) })}
              />
            </Campo>
          </div>

          <div className="space-y-4">
            <Campo rotulo="Tipo ou uso">
              <p className="text-sm text-muted-foreground">Cabedal, forração e tiras, como na aba Por tipo.</p>
              <ListaMarcas
                nome="uso"
                opcoes={USOS_BUSCA.map((uso) => ({ value: uso, label: uso }))}
                selecionados={rascunho.usos}
                onToggle={(valor, ligado) => patch({ usos: alternar(rascunho.usos, valor as CompraUso, ligado) })}
              />
            </Campo>
            <div className="grid gap-4 sm:grid-cols-2">
              <Campo rotulo="Status da OC">
                <ListaMarcas
                  nome="st"
                  opcoes={STATUS_OC_OPCOES.map((opcao) => ({ value: opcao.value, label: opcao.label }))}
                  selecionados={rascunho.statusOc}
                  onToggle={(valor, ligado) => patch({ statusOc: alternar(rascunho.statusOc, valor as StatusOcBusca, ligado) })}
                />
              </Campo>
              <Campo rotulo="Status do pedido">
                <ListaMarcas
                  nome="pv"
                  opcoes={STATUS_PV_OPCOES.map((status) => ({ value: status, label: status }))}
                  selecionados={rascunho.statusPv}
                  onToggle={(valor, ligado) => patch({ statusPv: alternar(rascunho.statusPv, valor, ligado) })}
                />
              </Campo>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <p className="text-sm text-foreground">Emissão</p>
                <div className="grid grid-cols-2 gap-2">
                  <Campo id="ba-emi-de" rotulo="De">
                    <Input id="ba-emi-de" type="date" className="h-11" value={rascunho.emissaoDe} onChange={(e) => patch({ emissaoDe: e.target.value })} />
                  </Campo>
                  <Campo id="ba-emi-ate" rotulo="Até">
                    <Input id="ba-emi-ate" type="date" className="h-11" value={rascunho.emissaoAte} onChange={(e) => patch({ emissaoAte: e.target.value })} />
                  </Campo>
                </div>
              </div>
              <div className="space-y-1.5">
                <p className="text-sm text-foreground">Previsão de entrega</p>
                <div className="grid grid-cols-2 gap-2">
                  <Campo id="ba-ent-de" rotulo="De">
                    <Input id="ba-ent-de" type="date" className="h-11" value={rascunho.entregaDe} onChange={(e) => patch({ entregaDe: e.target.value })} />
                  </Campo>
                  <Campo id="ba-ent-ate" rotulo="Até">
                    <Input id="ba-ent-ate" type="date" className="h-11" value={rascunho.entregaAte} onChange={(e) => patch({ entregaAte: e.target.value })} />
                  </Campo>
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Campo id="ba-vmin" rotulo="Valor mínimo">
                <Input id="ba-vmin" type="number" min="0" step="0.01" inputMode="decimal" className="h-11" placeholder="0,00" value={rascunho.valorMin} onChange={(e) => patch({ valorMin: e.target.value })} />
              </Campo>
              <Campo id="ba-vmax" rotulo="Valor máximo">
                <Input id="ba-vmax" type="number" min="0" step="0.01" inputMode="decimal" className="h-11" placeholder="0,00" value={rascunho.valorMax} onChange={(e) => patch({ valorMax: e.target.value })} />
              </Campo>
            </div>
            {valorInvertido && (
              <p className="text-sm text-destructive">O valor mínimo está acima do máximo. Nenhuma OC entra nessa faixa.</p>
            )}
            <div className="flex min-h-11 items-center gap-3">
              <Checkbox
                id="ba-antigas"
                checked={rascunho.incluirAntigas}
                onCheckedChange={(marcado) => patch({ incluirAntigas: !!marcado })}
              />
              <Label htmlFor="ba-antigas" className="cursor-pointer font-normal">
                Incluir canceladas e antigas
              </Label>
            </div>
          </div>
        </div>
      </div>
      <div className="shrink-0 border-t border-border bg-background px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" className="h-12 sm:h-10" onClick={onLimpar}>
            Limpar campos
          </Button>
          <Button type="submit" className="h-12 sm:h-10">
            Aplicar
          </Button>
        </div>
      </div>
    </form>
  );
}

function Janela({ aberto, onOpenChange }: { aberto: boolean; onOpenChange: (aberto: boolean) => void }) {
  const busca = useBuscaAvancadaOc();
  const telefone = useEhTelefone();
  const [rascunho, setRascunho] = useState<Rascunho>(() => rascunhoDe(busca.filtros));

  useEffect(() => {
    if (aberto) setRascunho(rascunhoDe(busca.filtros));
  }, [aberto, busca.filtros]);

  const aplicar = () => {
    busca.definir(filtrosDoRascunho(rascunho));
    onOpenChange(false);
  };
  const formulario = (
    <Formulario
      rascunho={rascunho}
      setRascunho={setRascunho}
      fornecedores={busca.fornecedores}
      onSubmit={aplicar}
      onLimpar={() => setRascunho(rascunhoDe(FILTROS_VAZIOS))}
      preencher={telefone}
    />
  );

  if (telefone) {
    return (
      <Sheet open={aberto} onOpenChange={onOpenChange}>
        <SheetContent side="bottom" className="h-[min(92dvh,100dvh)] max-h-[min(92dvh,100dvh)] gap-0 overflow-hidden p-0">
          <SheetHeader className="space-y-1 px-4 pb-1 pr-14 pt-4 text-left">
            <SheetTitle className="font-display text-2xl uppercase leading-none tracking-tight">Busca avançada</SheetTitle>
            <SheetDescription>Os filtros se somam e valem em todas as abas.</SheetDescription>
          </SheetHeader>
          {formulario}
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <Dialog open={aberto} onOpenChange={onOpenChange}>
      <DialogContent
        style={{ overflow: 'hidden' }}
        className="flex h-auto max-h-[min(92dvh,calc(100dvh-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px)))] w-[min(96vw,72rem)] !max-w-[72rem] flex-col gap-0 !overflow-hidden p-0"
      >
        <DialogHeader className="space-y-1 px-4 pb-1 pr-14 pt-4 text-left">
          <DialogTitle>Busca avançada</DialogTitle>
          <DialogDescription>Os filtros se somam e valem em todas as abas.</DialogDescription>
        </DialogHeader>
        {formulario}
      </DialogContent>
    </Dialog>
  );
}

/** Resumo das OCs por pedido e o botão que abre a busca. Fica no topo da tela. */
export function BuscaAvancadaBarra() {
  const busca = useBuscaAvancadaOc();
  const [aberto, setAberto] = useState(false);
  const ativos = chipsDaBusca(busca.filtros).length;
  const rotulo = busca.resumo
    ? `${busca.resumo.quantidade} OC(s) · ${formatMoney(busca.resumo.total)}`
    : '…';
  return (
    <>
      <Badge variant="outline" className="gap-1 px-3 py-1 tabular-nums" aria-live="polite" title="OCs de todas as origens que a busca deixa passar">
        {rotulo}
      </Badge>
      <Button
        type="button"
        variant="outline"
        className="h-11 gap-2"
        aria-expanded={aberto}
        aria-haspopup="dialog"
        onClick={() => setAberto(true)}
      >
        <Funnel className="h-4 w-4" />
        Busca avançada
        {ativos > 0 && <span className="tabular-nums">{ativos}</span>}
      </Button>
      <Janela aberto={aberto} onOpenChange={setAberto} />
    </>
  );
}

/** Filtros já aplicados, com um X em cada um. */
export function BuscaAvancadaChips() {
  const busca = useBuscaAvancadaOc();
  const chips = chipsDaBusca(busca.filtros);
  if (chips.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2" aria-label="Filtros ativos">
      {chips.map((chip) => (
        <button
          key={chip.id}
          type="button"
          className="inline-flex min-h-11 items-center gap-1.5 rounded-sm border border-border bg-card px-3 text-sm text-foreground hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8"
          onClick={() => busca.definir(chip.sem)}
        >
          <span className="max-w-[18rem] truncate">{chip.rotulo}</span>
          <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="sr-only">Remover {chip.rotulo}</span>
        </button>
      ))}
      <Button type="button" variant="ghost" className="h-11 px-3 sm:h-9" onClick={busca.limpar}>
        Limpar tudo
      </Button>
    </div>
  );
}
