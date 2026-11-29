import { useState, useEffect } from 'react';
import { useUrlTabState } from '@/hooks/useUrlTabState';
import { useAllNfeEmitidas, useEmitNfe, useCheckNfeStatus, useCancelNfe, useCompanies, useSyncNfeFromProvider, useDownloadNfeFile, usePreviewNfe, NfeEmitida, type NfePreviewResponse } from '@/hooks/useNfe';
import { useAccessControl, useCan } from '@/hooks/useAccessControl';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SearchInput } from '@/components/ui/search-input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { HubTabsList } from '@/components/layout/HubTabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { CircleNotch as Loader2, FileText, ArrowsClockwise as RefreshCw, XCircle, Download, MagnifyingGlass as Search, Buildings as Building2, Plus, CheckCircle, WarningCircle as AlertCircle, Clock, Calculator, Pulse as Activity, NotePencil as FileEdit, Eye, CaretLeft as ChevronLeft } from '@phosphor-icons/react';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { useNavigate, useSearchParams } from 'react-router-dom';
import CompaniesPanel from '@/components/nfe/CompaniesPanel';
import TaxConfigPanel from '@/components/nfe/TaxConfigPanel';
import NfeDiagnosticPanel from '@/components/nfe/NfeDiagnosticPanel';
import NfeCCePanel from '@/components/nfe/NfeCCePanel';
import StandaloneNfePanel from '@/components/nfe/StandaloneNfePanel';
import { NfeBillingHealthCard } from '@/components/nfe/NfeBillingHealthCard';
import { LookupNfeByKey } from '@/components/nfe/LookupNfeByKey';
import { NfeViewerDialog } from '@/components/nfe/NfeViewerDialog';
import { NfePreviewPanel, fmtMoney, fmtCnpjCpf } from '@/components/nfe/NfePreviewPanel';
import { AppErrorBoundary } from '@/components/ErrorBoundary';
import { EditorialPageHeader } from '@/components/layout/EditorialPageHeader';
import { StatCard, StatGrid } from '@/components/ui/stat-card';
import { Panel } from '@/components/ui/panel';
import { EmptyState } from '@/components/ui/empty-state';
import { searchMatchesAllTerms } from '@/lib/searchUtils';
import { useSaleOrderDisplayStatus } from '@/hooks/useSaleOrderDisplayStatus';

// ─── Status badge ─────────────────────────────────────────────────────────────

function NfeStatusBadge({ status }: { status: string }) {
  const map: Record<string, { label: string; className: string; icon: React.ReactNode }> = {
    processando: { label: 'Processando', className: 'bg-amber-500/10 text-amber-600 border-amber-500/20', icon: <Clock className="h-3 w-3" /> },
    autorizada:  { label: 'Autorizada',  className: 'bg-green-500/10 text-green-600 border-green-500/20', icon: <CheckCircle className="h-3 w-3" /> },
    cancelada:   { label: 'Cancelada',   className: 'bg-muted text-muted-foreground border-border', icon: <XCircle className="h-3 w-3" /> },
    rejeitada:   { label: 'Rejeitada',   className: 'bg-red-500/10 text-red-600 border-red-500/20', icon: <AlertCircle className="h-3 w-3" /> },
    erro:        { label: 'Erro',        className: 'bg-red-500/10 text-red-600 border-red-500/20', icon: <AlertCircle className="h-3 w-3" /> },
  };
  const cfg = map[status] || map.processando;
  return (
    <Badge variant="outline" className={`gap-1 text-xs ${cfg.className}`}>
      {cfg.icon} {cfg.label}
    </Badge>
  );
}

// ─── Emit dialog (wizard 2 passos: configurar → conferir → emitir) ───────────

function EmitDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [orderNumber, setOrderNumber] = useState('');
  const [companyId, setCompanyId] = useState('');
  const [searching, setSearching] = useState(false);
  const [foundOrder, setFoundOrder] = useState<any>(null);
  const displayPvStatus = useSaleOrderDisplayStatus(foundOrder ? [foundOrder] : []);
  const [step, setStep] = useState<'config' | 'preview'>('config');
  const [previewData, setPreviewData] = useState<NfePreviewResponse | null>(null);
  const emit = useEmitNfe();
  const preview = usePreviewNfe();
  const { data: companies = [] } = useCompanies();
  const { isAdmin, roles } = useAccessControl();

  // Audit Phase 3 fix: bloqueia o botão Emitir quando o usuário não tem role pra NF-e.
  // O backend (emit-nfe edge) já bloqueia, mas mostrar feedback antes evita o 403 silencioso.
  const canEmitNfe = isAdmin || roles.includes('gerente') || roles.includes('nfe_operator');

  const resetAndClose = () => {
    setStep('config');
    setPreviewData(null);
    setFoundOrder(null);
    setOrderNumber('');
    onClose();
  };

  const search = async () => {
    if (!orderNumber.trim()) return;
    setSearching(true);
    // Try exact match first to prevent ilike prefix ambiguity (e.g. "PV-001" matching "PV-0010").
    const { data: exact } = await supabase
      .from('sale_orders')
      .select('id, order_number, client_name, total, status, nfe_required, company_id')
      .eq('order_number', orderNumber.trim())
      .maybeSingle();
    if (exact) {
      setFoundOrder(exact);
      // Já seleciona o CNPJ emitente escolhido no PV ('' = primária/padrão).
      setCompanyId((exact as any).company_id || '');
      setSearching(false);
      return;
    }
    const { data } = await supabase
      .from('sale_orders')
      .select('id, order_number, client_name, total, status, nfe_required, company_id')
      .ilike('order_number', `%${orderNumber.trim()}%`)
      .order('order_number', { ascending: true })
      .limit(1);
    setFoundOrder(data?.[0] || null);
    if (data?.[0]) setCompanyId((data[0] as any).company_id || '');
    if (!data?.[0]) toast.error('Pedido não encontrado');
    setSearching(false);
  };

  // Audit Phase 3 fix: bloqueia emissão em PV informal (nfe_required=false) no client
  // pra mostrar mensagem clara em vez de erro 400 do edge function.
  const isInformalOrder = foundOrder?.nfe_required === false;

  // Auditoria A6: lock síncrono local pra bloquear double-click antes que
  // emit.isPending propague pelo react. Sem isso, 2 cliques rápidos
  // disparavam 2 mutateAsync paralelas — backend ainda bloqueia (409 no
  // segundo), mas a request já saiu, é desperdício e pode confundir logs.
  const [submitting, setSubmitting] = useState(false);

  const handlePreview = async () => {
    if (!foundOrder) return;
    if (isInformalOrder) {
      toast.error('Este PV é informal (sem NF-e). Edite o pedido e desmarque "Pedido informal" antes de emitir.');
      return;
    }
    if (!canEmitNfe) {
      toast.error('Sem permissão pra emitir NF-e. Necessário admin, gerente ou operador NF-e.');
      return;
    }
    try {
      const data = await preview.mutateAsync({ saleOrderId: foundOrder.id, companyId: companyId || undefined });
      setPreviewData(data);
      setStep('preview');
    } catch {
      // toast já dispara via onError do hook — mantém step='config'
    }
  };

  const handleConfirmEmit = async () => {
    if (submitting) return; // duplo clique
    if (!foundOrder) return;
    setSubmitting(true);
    try {
      await emit.mutateAsync({ saleOrderId: foundOrder.id, companyId: companyId || undefined });
      resetAndClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) resetAndClose(); }}>
      <DialogContent className={step === 'preview' ? 'max-w-5xl max-h-[90vh] overflow-y-auto' : 'max-w-md'}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {step === 'preview' ? <Eye className="h-4 w-4" /> : <FileText className="h-4 w-4" />}
            {step === 'preview' ? `Conferir NF-e — ${foundOrder?.order_number || ''}` : 'Emitir Nova NF-e'}
          </DialogTitle>
          <div className="flex items-center gap-2 text-xs text-muted-foreground mt-1">
            <span className={step === 'config' ? 'font-medium text-foreground' : ''}>1. Configurar</span>
            <span>→</span>
            <span className={step === 'preview' ? 'font-medium text-foreground' : ''}>2. Conferir e emitir</span>
          </div>
        </DialogHeader>

        {step === 'config' && (
          <div className="space-y-4 py-2">
            {companies.length > 0 && (() => {
              const primary = companies.find(c => c.is_primary);
              const primaryLabel = primary
                ? `${primary.nome_fantasia || primary.razao_social} — ${fmtCnpjCpf(primary.cnpj)} ★`
                : 'Empresa principal';
              return (
                <div>
                  <Label>Empresa Emitente</Label>
                  <Select value={companyId || '__primary__'} onValueChange={v => setCompanyId(v === '__primary__' ? '' : v)}>
                    <SelectTrigger>
                      <SelectValue placeholder={primaryLabel} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__primary__">{primaryLabel}</SelectItem>
                      {companies.filter(c => !c.is_primary).map(c => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.nome_fantasia || c.razao_social} — {fmtCnpjCpf(c.cnpj)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              );
            })()}
            <div>
              <Label>Número do Pedido (PV)</Label>
              <div className="flex gap-2 mt-1">
                <Input
                  value={orderNumber}
                  onChange={e => setOrderNumber(e.target.value)}
                  placeholder="PV-2026-00001"
                  onKeyDown={e => e.key === 'Enter' && search()}
                />
                <Button variant="outline" size="icon" onClick={search} disabled={searching} aria-label="Buscar NF-e">
                  {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                </Button>
              </div>
            </div>
            {foundOrder && (
              <Card className={isInformalOrder ? "border-amber-500/30 bg-amber-500/5" : "border-green-500/30 bg-green-500/5"}>
                <CardContent className="pt-4 space-y-1 text-sm">
                  <p className="font-medium">{foundOrder.order_number}</p>
                  <p className="text-muted-foreground">{foundOrder.client_name}</p>
                  <p className="font-medium">{fmtMoney(Number(foundOrder.total || 0))}</p>
                  <Badge variant="outline" className="text-xs">{displayPvStatus(foundOrder.id, foundOrder.status)}</Badge>
                  {isInformalOrder && (
                    <p className="text-xs text-amber-700 mt-2 flex items-center gap-1">
                      <AlertCircle className="h-3 w-3" /> Pedido informal — NF-e bloqueada
                    </p>
                  )}
                </CardContent>
              </Card>
            )}
            {!canEmitNfe && (
              <p className="text-xs text-red-600 flex items-center gap-1">
                <AlertCircle className="h-3 w-3" /> Sem permissão pra emitir NF-e
              </p>
            )}
          </div>
        )}

        {step === 'preview' && previewData && (
          <NfePreviewPanel preview={previewData.preview} />
        )}

        <DialogFooter>
          {step === 'config' ? (
            <>
              <Button variant="outline" onClick={resetAndClose}>Cancelar</Button>
              <Button onClick={handlePreview} disabled={!foundOrder || preview.isPending || isInformalOrder || !canEmitNfe}>
                {preview.isPending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Eye className="h-4 w-4 mr-2" />}
                Visualizar antes de emitir
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => setStep('config')} disabled={emit.isPending || submitting}>
                <ChevronLeft className="h-4 w-4 mr-1" /> Voltar
              </Button>
              <Button onClick={handleConfirmEmit} disabled={emit.isPending || submitting}>
                {emit.isPending || submitting ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <CheckCircle className="h-4 w-4 mr-2" />}
                Confirmar e emitir NF-e
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Cancel dialog ────────────────────────────────────────────────────────────

function CancelDialog({ nfe, open, onClose }: { nfe: NfeEmitida | null; open: boolean; onClose: () => void }) {
  const [justificativa, setJustificativa] = useState('');
  const cancel = useCancelNfe();

  const handleCancel = async () => {
    if (!nfe) return;
    await cancel.mutateAsync({ nfeId: nfe.id, justificativa, dataEmissao: nfe.data_emissao });
    onClose();
    setJustificativa('');
  };

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-red-600">
            <XCircle className="h-4 w-4" /> Cancelar NF-e {nfe?.numero}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <p className="text-sm text-muted-foreground">
            O cancelamento é irreversível. A justificativa deve ter no mínimo 15 caracteres e será enviada à SEFAZ.
          </p>
          <div>
            <Label>Justificativa</Label>
            <Textarea
              value={justificativa}
              onChange={e => setJustificativa(e.target.value)}
              placeholder="Motivo do cancelamento..."
              rows={3}
              className="mt-1"
            />
            <p className="text-xs text-muted-foreground mt-1">{justificativa.length}/15 mínimo</p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Voltar</Button>
          <Button variant="destructive" onClick={handleCancel} disabled={justificativa.trim().length < 15 || cancel.isPending}>
            {cancel.isPending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <XCircle className="h-4 w-4 mr-2" />}
            Confirmar Cancelamento
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── NF-e row ─────────────────────────────────────────────────────────────────

function NfeRow({ nfe, onCancel, onView, canCancel }: { nfe: any; onCancel: (n: NfeEmitida) => void; onView: (n: NfeEmitida) => void; canCancel: boolean }) {
  const downloadFile = useDownloadNfeFile();
  const checkStatus = useCheckNfeStatus();
  const order = (nfe as any).sale_orders;

  // Quando o PV não está vinculado (ex: NF antiga sincronizada do ClickNotas),
  // cai pro destinatário gravado direto na NF — sem isso a linha mostrava "—/—"
  // e o operador não tinha como identificar a quem a NF foi emitida.
  const orderLabel = order?.order_number || (nfe.numero ? `NF ${nfe.numero}` : 'NF sem vínculo');
  const clientLabel = order?.client_name || nfe.nome_destinatario || (nfe.cnpj_destinatario ? `CNPJ ${nfe.cnpj_destinatario}` : 'Destinatário não identificado');

  // Click na linha abre o visualizador (DANFE + XML). Cliques nos botões de
  // ação param a propagação pra não disparar o viewer indesejadamente.
  const handleRowClick = () => onView(nfe);
  const stop = (e: React.MouseEvent) => e.stopPropagation();

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={handleRowClick}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleRowClick(); } }}
      className="flex items-center gap-3 py-3 border-b border-border/50 last:border-0 cursor-pointer hover:bg-muted/40 transition-colors px-2 -mx-2 rounded"
      title="Clique para visualizar DANFE e XML"
    >
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-mono text-sm font-medium">{orderLabel}</span>
          <NfeStatusBadge status={nfe.status} />
          {nfe.numero && order?.order_number && <span className="text-xs text-muted-foreground">NF {nfe.numero}/{nfe.serie}</span>}
          {!order && nfe.numero && <span className="text-xs text-muted-foreground">Série {nfe.serie || '1'}</span>}
        </div>
        <div className="text-sm text-muted-foreground truncate">{clientLabel}</div>
        {nfe.motivo_rejeicao && (
          <div className="text-xs text-red-500 mt-0.5 truncate" title={nfe.motivo_rejeicao}>
            {nfe.motivo_rejeicao}
          </div>
        )}
        <div className="text-xs text-muted-foreground mt-0.5">
          {new Date(nfe.created_at).toLocaleString('pt-BR')}
          {nfe.cnpj_emitente && ` · CNPJ ${nfe.cnpj_emitente}`}
          {nfe.status === 'cancelada' && nfe.protocolo_cancelamento && (
            <span className="ml-1">· Prot. cancel.: {nfe.protocolo_cancelamento}</span>
          )}
        </div>
      </div>
      <div className="text-sm font-medium shrink-0">
        R$ {Number(nfe.valor_total).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
      </div>
      <div className="flex items-center gap-1 shrink-0" onClick={stop}>
        {/* Botão refresh aparece também pra NFs autorizadas SEM URLs ainda
            persistidas (caso comum: emissão antiga onde danfe_url/xml_url
            ficaram vazios). Antes só aparecia em 'processando'. */}
        {nfe.status === 'processando' && (
          <Button
            variant="ghost"
            size="icon"
            title="Verificar status"
            onClick={() => checkStatus.mutate(nfe.id)}
            disabled={checkStatus.isPending}
          >
            {checkStatus.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          </Button>
        )}
        {/* DANFE/XML abrem viewer público (meudanfe.com.br) pela chave de
            acesso. A API do ClickNotas não expõe os arquivos via endpoint
            próprio (testado exaustivamente: 404 em todas as variantes). */}
        {nfe.status === 'autorizada' && (
          <>
            <Button
              variant="ghost"
              size="icon"
              title="Baixar DANFE (PDF)"
              onClick={() => downloadFile.mutate({ chave: nfe.chave_acesso, format: 'danfe' })}
              disabled={downloadFile.isPending}
            >
              {downloadFile.isPending && downloadFile.variables?.format === 'danfe'
                ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                : <Download className="h-3.5 w-3.5" />}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              title="Baixar XML"
              onClick={() => downloadFile.mutate({ chave: nfe.chave_acesso, format: 'xml' })}
              disabled={downloadFile.isPending}
            >
              {downloadFile.isPending && downloadFile.variables?.format === 'xml'
                ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                : <FileText className="h-3.5 w-3.5" />}
            </Button>
          </>
        )}
        {nfe.status === 'autorizada' && canCancel && (
          <Button variant="ghost" size="icon" title="Cancelar NF-e" className="text-red-500 hover:text-red-600" onClick={() => onCancel(nfe)}>
            <XCircle className="h-3.5 w-3.5" />
          </Button>
        )}
      </div>
    </div>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

export default function NfePage() {
  // A aba mora na URL (contrato do lote L6a): antes era <Tabs defaultValue>, então
  // F5 e o botão Voltar devolviam o usuário à primeira aba.
  const { value: abaAtiva, setValue: setAbaAtiva } = useUrlTabState({
    values: ['nfes', 'avulsa', 'empresas', 'tributacao', 'cce', 'diagnostico'] as const,
    defaultValue: 'nfes',
  });
  const [statusFilter, setStatusFilter] = useState('');
  const [companyFilter, setCompanyFilter] = useState('');
  // ?q= da URL: a busca global (⌘K) navega pra cá com o nº/chave da NF
  // já aplicado — cai direto na nota (spec melhorias-busca-sistema R8).
  // REATIVO (não só no mount): quem já está em /nfe e seleciona outra NF no ⌘K
  // não remonta a página (AppLayout keia só por pathname) — o efeito sincroniza.
  const [searchParams] = useSearchParams();
  const urlQ = searchParams.get('q') || '';
  const [searchText, setSearchText] = useState(urlQ);
  useEffect(() => { if (urlQ) setSearchText(urlQ); }, [urlQ]);
  const [emitOpen, setEmitOpen] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<NfeEmitida | null>(null);
  const [viewTarget, setViewTarget] = useState<NfeEmitida | null>(null);
  // Default: oculta rejeições antigas de PVs que depois conseguiram emitir.
  // Operador costuma tentar 5–10× até acertar IE/cidade do destinatário e a
  // lista enche de "Rejeitada" duplicada do mesmo PV. Toggle pra ver tudo.
  const [hideObsoleteRejections, setHideObsoleteRejections] = useState(true);
  const navigate = useNavigate();
  const { data: companies = [] } = useCompanies();
  const { isAdmin, roles } = useAccessControl();
  const perm = useCan('/nfe');
  const canEmitNfe = isAdmin || roles.includes('gerente') || roles.includes('nfe_operator');
  const syncFromProvider = useSyncNfeFromProvider();

  const { data: allNfe = [], isLoading } = useAllNfeEmitidas({
    status: statusFilter || undefined,
    company_id: companyFilter || undefined,
    search: searchText,
  });

  // PVs que já tiveram NF autorizada — usadas pra ocultar tentativas rejeitadas
  // anteriores do mesmo PV (mantém só a última rejeição se nada deu certo).
  const pvsComAutorizada = new Set<string>(
    allNfe
      .filter((n: any) => n.status === 'autorizada' && n.sale_order_id)
      .map((n: any) => n.sale_order_id as string),
  );

  const obsoleteRejectionIds = (() => {
    if (!hideObsoleteRejections) return new Set<string>();
    const ids = new Set<string>();
    for (const n of allNfe as any[]) {
      if (n.status === 'rejeitada' && n.sale_order_id && pvsComAutorizada.has(n.sale_order_id)) {
        ids.add(n.id);
      }
    }
    return ids;
  })();

  // Server já filtrou por search_norm + PV; client só oculta rejeições obsoletas
  // e refina campos embutidos do join (ordem/cliente do PV) que o norm da NF
  // pode não cobrir sozinho.
  const filtered = allNfe.filter((n: any) => {
    if (obsoleteRejectionIds.has(n.id)) return false;
    if (!searchText.trim()) return true;
    return searchMatchesAllTerms(
      searchText,
      n.sale_orders?.order_number,
      n.sale_orders?.client_name,
      n.nome_destinatario,
      n.cnpj_destinatario,
      n.numero,
      n.chave_acesso,
      n.cnpj_emitente,
    );
  });

  const stats = {
    total: filtered.length,
    autorizadas: filtered.filter((n: any) => n.status === 'autorizada').length,
    processando: filtered.filter((n: any) => n.status === 'processando').length,
    rejeitadas: filtered.filter((n: any) => n.status === 'rejeitada').length,
  };

  return (
    <div className="space-y-6 page-enter editorial-stagger">
      <EditorialPageHeader
        sectionLabel="FISCAL · NF-e"
        title="Notas Fiscais"
        description="Centro fiscal — emissão, empresas, tributação e diagnóstico em um só lugar"
        actions={(
          <>
            {/* Sync é leitura do provedor — não exige papel de emissão. Antes
                ficava atrás de canEmitNfe e sumia pra comercial/outros papéis
                com acesso a /nfe (NF feita no painel ClickNotas não entrava). */}
            <Button
              variant="outline"
              onClick={() => syncFromProvider.mutate()}
              disabled={syncFromProvider.isPending}
              className="gap-2"
              title="Importa NF-es emitidas direto no painel do ClickNotas"
            >
              {syncFromProvider.isPending
                ? <Loader2 className="h-4 w-4 animate-spin" />
                : <RefreshCw className="h-4 w-4" />}
              Sincronizar com ClickNotas
            </Button>
            {canEmitNfe && perm.canCreate && (
              <Button onClick={() => setEmitOpen(true)} className="gap-2">
                <Plus className="h-4 w-4" /> Emitir NF-e
              </Button>
            )}
          </>
        )}
      />

      {/* Stats */}
      <StatGrid>
        <StatCard label="Total emitidas" value={stats.total} />
        <StatCard label="Autorizadas" value={stats.autorizadas} tone="success" />
        <StatCard label="Processando" value={stats.processando} tone="warning" />
        <StatCard label="Rejeitadas" value={stats.rejeitadas} tone="destructive" />
      </StatGrid>

      {/* Lookup por chave de acesso (44 dígitos) — abre meudanfe.com.br pra
          baixar XML e DANFE oficiais da SEFAZ. ClickNotas não expõe download
          direto via API, daí o atalho. */}
      <LookupNfeByKey />

      {/* M2: PVs com inconsistência fiscal (Faturado sem NF, NF sem Faturado, etc.) */}
      <NfeBillingHealthCard />

      <Tabs value={abaAtiva} onValueChange={setAbaAtiva}>
        <HubTabsList
          tabs={[
            { value: 'nfes', label: 'NF-es Emitidas', icon: FileText },
            { value: 'avulsa', label: 'NF Avulsa', icon: Plus },
            { value: 'empresas', label: 'Empresas / CNPJs', icon: Building2 },
            { value: 'tributacao', label: 'Tributação', icon: Calculator },
            { value: 'cce', label: 'Cartas de Correção', icon: FileEdit },
            { value: 'diagnostico', label: 'Diagnóstico', icon: Activity },
          ]}
        />

        <TabsContent value="nfes" className="mt-4">
          {/* Filters */}
          <div className="flex gap-3 mb-4 flex-wrap">
            <SearchInput
              className="flex-1 min-w-48"
              placeholder="Buscar por PV, cliente, nº da NF, CNPJ ou chave de acesso…"
              value={searchText}
              onChange={setSearchText}
              debounceMs={300}
              resultCount={filtered.length}
              totalCount={allNfe.length}
            />
            {companies.length > 1 && (
              <Select value={companyFilter || '__all__'} onValueChange={v => setCompanyFilter(v === '__all__' ? '' : v)}>
                <SelectTrigger className="w-52">
                  <SelectValue placeholder="Todas as empresas" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">Todas as empresas</SelectItem>
                  {companies.map((c: any) => (
                    <SelectItem key={c.id} value={c.id}>{c.razao_social || c.nome_fantasia || c.cnpj}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Select value={statusFilter || '__all__'} onValueChange={v => setStatusFilter(v === '__all__' ? '' : v)}>
              <SelectTrigger className="w-44">
                <SelectValue placeholder="Todos os status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__">Todos</SelectItem>
                <SelectItem value="processando">Processando</SelectItem>
                <SelectItem value="autorizada">Autorizada</SelectItem>
                <SelectItem value="cancelada">Cancelada</SelectItem>
                <SelectItem value="rejeitada">Rejeitada</SelectItem>
              </SelectContent>
            </Select>
            {obsoleteRejectionIds.size > 0 && hideObsoleteRejections && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setHideObsoleteRejections(false)}
                className="h-9 gap-2 text-muted-foreground"
                title="Mostrar tentativas rejeitadas de PVs que depois foram autorizados"
              >
                + Mostrar {obsoleteRejectionIds.size} {obsoleteRejectionIds.size === 1 ? 'rejeição obsoleta' : 'rejeições obsoletas'}
              </Button>
            )}
            {!hideObsoleteRejections && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setHideObsoleteRejections(true)}
                className="h-9 gap-2 text-muted-foreground"
              >
                − Ocultar rejeições obsoletas
              </Button>
            )}
          </div>

          <Panel
            eyebrow="FISCAL · NF-e"
            title="NF-es Emitidas"
            subtitle={!isLoading ? `${filtered.length} ${filtered.length === 1 ? 'nota' : 'notas'}` : undefined}
          >
            {isLoading ? (
              <div className="flex justify-center py-12">
                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
              </div>
            ) : filtered.length === 0 ? (
              <EmptyState
                icon={FileText}
                title={searchText.trim() ? `Nenhum resultado para "${searchText.trim()}"` : 'Nenhuma NF-e encontrada'}
                description={searchText.trim() ? 'Confira o termo (nº da NF, PV, cliente, CNPJ ou chave) ou limpe a busca.' : 'Ajuste os filtros ou emita uma nova nota fiscal.'}
                action={searchText.trim() ? (
                  <Button variant="outline" size="sm" onClick={() => setSearchText('')}>Limpar busca</Button>
                ) : canEmitNfe && perm.canCreate ? (
                  <Button variant="outline" size="sm" onClick={() => setEmitOpen(true)}>
                    Emitir primeira NF-e
                  </Button>
                ) : undefined}
              />
            ) : (
              <div className="divide-y divide-border/50">
                {filtered.map((n: any) => (
                  <NfeRow key={n.id} nfe={n} onCancel={setCancelTarget} onView={setViewTarget} canCancel={canEmitNfe && perm.canDelete} />
                ))}
              </div>
            )}
          </Panel>
        </TabsContent>

        <TabsContent value="avulsa" className="mt-4">
          <StandaloneNfePanel />
        </TabsContent>

        <TabsContent value="empresas" className="mt-4">
          <CompaniesPanel />
        </TabsContent>

        <TabsContent value="tributacao" className="mt-4">
          <TaxConfigPanel />
        </TabsContent>

        <TabsContent value="cce" className="mt-4">
          <AppErrorBoundary fallbackTitle="Erro ao carregar Cartas de Correção">
            <NfeCCePanel />
          </AppErrorBoundary>
        </TabsContent>

        <TabsContent value="diagnostico" className="mt-4">
          <NfeDiagnosticPanel />
        </TabsContent>
      </Tabs>

      <EmitDialog open={emitOpen} onClose={() => setEmitOpen(false)} />
      <CancelDialog nfe={cancelTarget} open={!!cancelTarget} onClose={() => setCancelTarget(null)} />

      <NfeViewerDialog
        nfe={viewTarget}
        open={!!viewTarget}
        onOpenChange={(v) => { if (!v) setViewTarget(null); }}
        clientLabel={(viewTarget as any)?.sale_orders?.client_name || viewTarget?.nome_destinatario || undefined}
        orderNumber={(viewTarget as any)?.sale_orders?.order_number || undefined}
      />
    </div>
  );
}
