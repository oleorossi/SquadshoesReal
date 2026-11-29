import { useRef, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { cn, formatCurrency } from '@/lib/utils';
import { FileArrowUp as FileUp, Warning as AlertTriangle, CircleNotch as Loader2 } from '@phosphor-icons/react';
import {
  buildCountPreview,
  COUNT_SKIP_LABEL,
  parseCountSheet,
  previewToDrafts,
  type CountCatalogItem,
  type CountPreview,
} from '@/lib/stockCountImport';

/**
 * Importar planilha de contagem física → prévia das diferenças → rascunhos da
 * tela de Ajuste. NADA é gravado aqui: o operador revisa a prévia, carrega no
 * ajuste e só o botão Salvar da tela grava (comando de estoque canônico, com
 * trava de concorrência e aviso de reserva sem cobertura).
 */
interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onLoadDrafts: (drafts: Record<string, string>, preview: CountPreview) => void;
}

/** Baixa que merece um segundo olhar antes de salvar (R$). */
const BIG_LOSS = 500;
const CHUNK = 100;

function isSoleCategory(category: string | null | undefined) {
  const c = (category ?? '').toLowerCase();
  return c === 'solado' || c === 'sola' || c.startsWith('solado');
}

type Row = {
  id: string; sku: string | null; name: string; color: string | null; unit: string | null;
  quantity: number | string | null; reserved_stock: number | string | null;
  unit_price: number | string | null; purchase_price: number | string | null;
  category: string | null; stock_grade: Record<string, unknown> | null; active: boolean | null;
};

const COLS = 'id, sku, name, color, unit, quantity, reserved_stock, unit_price, purchase_price, category, stock_grade, active';

async function loadCatalog(ids: string[], skus: string[]): Promise<CountCatalogItem[]> {
  const rows: Row[] = [];
  const uuid = /^[0-9a-f-]{36}$/i;
  const validIds = ids.filter((id) => uuid.test(id));
  for (let i = 0; i < validIds.length; i += CHUNK) {
    const { data, error } = await supabase.from('products').select(COLS).in('id', validIds.slice(i, i + CHUNK));
    if (error) throw error;
    rows.push(...((data ?? []) as unknown as Row[]));
  }
  for (let i = 0; i < skus.length; i += CHUNK) {
    const { data, error } = await supabase.from('products').select(COLS).in('sku', skus.slice(i, i + CHUNK)).eq('active', true);
    if (error) throw error;
    rows.push(...((data ?? []) as unknown as Row[]));
  }
  const byId = new Map<string, CountCatalogItem>();
  for (const r of rows) {
    const grade = r.stock_grade && Object.keys(r.stock_grade).some((k) => !k.startsWith('_'));
    byId.set(r.id, {
      id: r.id,
      sku: r.sku,
      name: r.name,
      color: r.color,
      unit: r.unit,
      quantity: Number(r.quantity) || 0,
      reserved_stock: Number(r.reserved_stock) || 0,
      unit_price: Number(r.unit_price) || Number(r.purchase_price) || 0,
      graded: Boolean(grade) || isSoleCategory(r.category),
    });
  }
  return [...byId.values()];
}

const fmt = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 4 });

export function StockCountImportDialog({ open, onOpenChange, onLoadDrafts }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const [preview, setPreview] = useState<CountPreview | null>(null);

  const reset = () => { setPreview(null); setFileName(null); };

  const handleFile = async (file: File) => {
    setLoading(true);
    setFileName(file.name);
    setPreview(null);
    try {
      const XLSX = await import('xlsx'); // lazy: só quem importa paga o pacote
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const sheetName = wb.SheetNames.find((n) => n.toLowerCase().startsWith('contagem')) ?? wb.SheetNames[0];
      const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sheetName], { header: 1, raw: true, defval: null });
      const entries = parseCountSheet(rows);
      const filled = entries.filter((e) => e.counted !== null);
      if (filled.length === 0) {
        toast.info('Nenhuma linha com "Contado" preenchido.');
      }
      const ids = [...new Set(filled.map((e) => e.id).filter(Boolean) as string[])];
      const skus = [...new Set(filled.filter((e) => !e.id).map((e) => e.sku).filter(Boolean) as string[])];
      const catalog = await loadCatalog(ids, skus);
      setPreview(buildCountPreview(entries, catalog));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível ler a planilha.');
      setFileName(null);
    } finally {
      setLoading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const bigLosses = preview?.rows.filter((r) => r.value <= -BIG_LOSS).length ?? 0;
  const changed = preview?.rows.filter((r) => r.changedSinceSheet).length ?? 0;
  const belowReserved = preview?.rows.filter((r) => r.belowReserved).length ?? 0;

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) reset(); onOpenChange(o); }}>
      <DialogContent className="sm:max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Importar contagem física</DialogTitle>
          <DialogDescription>
            Envie a planilha de contagem preenchida (coluna "Contado"). Você vê as diferenças antes; nada é gravado até clicar em Salvar no ajuste.
          </DialogDescription>
        </DialogHeader>

        <input
          ref={fileRef}
          type="file"
          accept=".xlsx,.xls,.csv"
          className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void handleFile(f); }}
        />
        <div className="flex items-center gap-3">
          <Button type="button" variant="outline" onClick={() => fileRef.current?.click()} disabled={loading} className="gap-2">
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4" />}
            {fileName ? 'Trocar planilha' : 'Escolher planilha'}
          </Button>
          {fileName && <span className="text-sm text-muted-foreground truncate">{fileName}</span>}
        </div>

        {preview && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat label="Com diferença" value={String(preview.rows.length)} />
              <Stat label={`Entradas (${preview.totals.entradas})`} value={formatCurrency(preview.totals.valorEntradas)} tone="success" />
              <Stat label={`Baixas (${preview.totals.baixas})`} value={formatCurrency(preview.totals.valorBaixas)} tone="destructive" />
              <Stat label="Iguais / em branco" value={`${preview.unchanged} / ${preview.blank}`} />
            </div>

            {(bigLosses > 0 || changed > 0 || belowReserved > 0) && (
              <div className="space-y-1 rounded-md border border-warning/40 bg-warning/10 p-2 text-xs">
                {bigLosses > 0 && <p><AlertTriangle className="mr-1 inline h-3.5 w-3.5 text-warning" />{bigLosses} baixa(s) acima de {formatCurrency(BIG_LOSS)} — confira antes de salvar.</p>}
                {changed > 0 && <p><AlertTriangle className="mr-1 inline h-3.5 w-3.5 text-warning" />{changed} item(ns) mudaram de saldo depois que a planilha foi gerada — a diferença abaixo já usa o saldo de agora.</p>}
                {belowReserved > 0 && <p><AlertTriangle className="mr-1 inline h-3.5 w-3.5 text-warning" />{belowReserved} item(ns) ficam abaixo do reservado para OP.</p>}
              </div>
            )}

            {preview.rows.length > 0 && (
              <div className="max-h-[40vh] overflow-auto rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Material</TableHead>
                      <TableHead className="text-right">Sistema</TableHead>
                      <TableHead className="text-right">Contado</TableHead>
                      <TableHead className="text-right">Diferença</TableHead>
                      <TableHead className="text-right">Valor</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {preview.rows.map((r) => (
                      <TableRow key={r.product.id} className={cn(r.value <= -BIG_LOSS && 'bg-destructive/5')}>
                        <TableCell className="py-1.5">
                          <p className="text-sm font-medium">{r.product.name}{r.product.color ? ` · ${r.product.color}` : ''}</p>
                          <p className="text-[11px] text-muted-foreground font-mono">
                            {r.product.sku} · linha {r.line}
                            {r.changedSinceSheet && <span className="ml-1 text-warning">· saldo mudou</span>}
                            {r.belowReserved && <span className="ml-1 text-warning">· abaixo da reserva</span>}
                          </p>
                        </TableCell>
                        <TableCell className="py-1.5 text-right font-mono text-sm">{fmt(r.current)} {r.product.unit}</TableCell>
                        <TableCell className="py-1.5 text-right font-mono text-sm font-semibold">{fmt(r.counted)}</TableCell>
                        <TableCell className={cn('py-1.5 text-right font-mono text-sm font-semibold', r.delta > 0 ? 'text-success' : 'text-destructive')}>
                          {r.delta > 0 ? '+' : ''}{fmt(r.delta)}
                        </TableCell>
                        <TableCell className={cn('py-1.5 text-right font-mono text-sm', r.value < 0 ? 'text-destructive' : 'text-success')}>
                          {formatCurrency(r.value)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}

            {preview.skipped.length > 0 && (
              <details className="rounded-md border p-2 text-xs">
                <summary className="cursor-pointer font-semibold">{preview.skipped.length} linha(s) não entram</summary>
                <ul className="mt-1 space-y-0.5">
                  {preview.skipped.map((s) => (
                    <li key={`${s.line}-${s.reason}`}>Linha {s.line} ({s.sku ?? 'sem SKU'}): {COUNT_SKIP_LABEL[s.reason]}</li>
                  ))}
                </ul>
              </details>
            )}

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => { reset(); onOpenChange(false); }}>Cancelar</Button>
              <Button
                type="button"
                disabled={preview.rows.length === 0}
                onClick={() => { onLoadDrafts(previewToDrafts(preview), preview); reset(); onOpenChange(false); }}
              >
                Carregar {preview.rows.length} diferença(s) no ajuste
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'success' | 'destructive' }) {
  return (
    <div className="rounded-md border bg-muted/20 p-2">
      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={cn('font-mono text-base font-semibold', tone === 'success' && 'text-success', tone === 'destructive' && 'text-destructive')}>{value}</p>
    </div>
  );
}
