import { useEffect, useState } from 'react';
import { fichasQueCabemNaOp, tetoRascunho, type CorteOp, type LinhaNumero, type TalaoCorte } from '@/lib/modoOperador';
import { cortadoDoNumero, talaoEmCurso, type ModoUx } from '@/lib/gestaoUxPrevia';
import { AlternarModo, FaixaAnalise, PassoFichas } from '@/components/taloes/ux/controles';

interface Props {
  ops: CorteOp[];
  modo: ModoUx;
  alterna: boolean;
  podeCortar: boolean;
  hoje?: Date;
  onModo: (m: ModoUx) => void;
  onCorte: (lotId: string, numero: string, pares: number, teto: number) => void;
  onLancar: (orderId: string, fichas: number) => void;
}

/** C — a tela é a grade. Cada número mostra cortado/total. */
export function UxGrade({ ops, modo, alterna, podeCortar, hoje, onModo, onCorte, onLancar }: Props) {
  const inicial = ops.find((o) => o.taloes.some((t) => t.numeros.some((n) => n.rascunho > 0))) ?? ops[0];
  const [orderId, setOrderId] = useState(inicial?.orderId ?? '');
  const [talaoId, setTalaoId] = useState<string | null>(null);
  const [fichas, setFichas] = useState(1);
  const op = ops.find((o) => o.orderId === orderId) ?? ops[0] ?? null;
  const talao = op ? (op.taloes.find((t) => t.id === talaoId) ?? talaoEmCurso(op)) : null;
  const cortar = modo === 'cortar' && podeCortar;

  if (!op || !talao) return <p className="text-sm text-muted-foreground">Nenhuma OP neste setor.</p>;

  return (
    <div data-ux-grade>
      {alterna && <AlternarModo modo={modo} onModo={onModo} />}
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-display text-3xl uppercase leading-none">OP {op.numeroOp}</h2>
          <p className="mt-1 text-sm font-semibold">{op.ref} {op.color}</p>
        </div>
        {ops.length > 1 && (
          <div className="flex shrink-0 gap-1" role="group" aria-label="Trocar OP">
            {ops.map((o) => {
              const on = o.orderId === op.orderId;
              return (
                <button
                  key={o.orderId}
                  type="button"
                  aria-pressed={on}
                  className={`h-11 rounded-md px-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${on ? 'bg-foreground text-background' : 'border border-border bg-card'}`}
                  onClick={() => { setOrderId(o.orderId); setTalaoId(null); }}
                >
                  OP {o.numeroOp}
                </button>
              );
            })}
          </div>
        )}
      </div>
      <FaixaAnalise op={op} hoje={hoje} />
      <div className="mb-3 grid grid-cols-3 gap-1" role="tablist" aria-label="Talão">
        {op.taloes.map((t) => {
          const on = t.id === talao.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={on}
              className={`h-11 rounded-md text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${on ? 'bg-foreground text-background' : 'border border-border bg-card'}`}
              onClick={() => setTalaoId(t.id)}
            >
              Talão {t.n}
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-2 gap-2 md:hidden">
        {talao.numeros.map((n) => (
          <Celula
            key={n.numero}
            talao={talao}
            numero={n.numero}
            cortar={cortar}
            onCorte={onCorte}
          />
        ))}
      </div>

      <div className="hidden overflow-x-auto md:block">
        <table className="w-full border-collapse text-sm" data-matriz-numeros>
          <caption className="sr-only">Cortado e total por número e talão</caption>
          <thead>
            <tr className="text-left text-muted-foreground">
              <th className="py-2 pr-2 font-medium">Número</th>
              <th className="py-2 pr-2 font-medium">Por ficha</th>
              {op.taloes.map((t) => (
                <th key={t.id} className="py-2 pr-2 font-medium">Talão {t.n}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {talao.numeros.map((linha) => (
              <tr key={linha.numero} className="border-t border-border">
                <th className="py-2 pr-2 text-left font-display text-2xl font-normal">{linha.numero}</th>
                <td className="py-2 pr-2 font-mono tabular-nums">{linha.porFicha}</td>
                {op.taloes.map((t) => {
                  const n = t.numeros.find((x) => x.numero === linha.numero);
                  if (!n) return <td key={t.id} />;
                  const leitura = leituraNumero(n);
                  return (
                    <td key={t.id} className={`py-1.5 pr-2 align-middle ${leitura.completo ? 'bg-emerald-500/10' : ''}`} data-numero={n.numero} data-talao={t.n} data-cortado={leitura.cortado} data-total={leitura.total} data-completo={leitura.completo ? '1' : '0'} data-falta-numero={leitura.falta}>
                      {cortar ? (
                        <EditorNumero n={n} lotId={t.id} onCorte={onCorte} compacto />
                      ) : (
                        <button type="button" className={`h-11 min-w-14 rounded-sm px-2 font-display text-2xl tabular-nums ${leitura.completo ? 'text-emerald-600' : ''}`} onClick={() => setTalaoId(t.id)} aria-label={`Talão ${t.n}, número ${n.numero}, ${leitura.cortado} de ${leitura.total}`}>
                          {leitura.cortado}/{leitura.total}
                        </button>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {!cortar && (
        <div className="mt-3">
          {!podeCortar && modo === 'cortar' && <p className="mb-2 text-sm text-muted-foreground">O corte de exemplo está em Corte Cabedal.</p>}
          <PassoFichas
            valor={Math.min(fichas, Math.max(1, fichasQueCabemNaOp(op)))}
            max={fichasQueCabemNaOp(op)}
            onChange={setFichas}
            onLancar={() => onLancar(op.orderId, Math.min(fichas, fichasQueCabemNaOp(op)))}
          />
        </div>
      )}
    </div>
  );
}

function leituraNumero(n: LinhaNumero) {
  const cortado = cortadoDoNumero(n);
  const total = n.noTalao;
  return { cortado, total, falta: Math.max(0, total - cortado), completo: total > 0 && cortado >= total };
}

function Celula({
  talao, numero, cortar, onCorte,
}: {
  talao: TalaoCorte;
  numero: string;
  cortar: boolean;
  onCorte: Props['onCorte'];
}) {
  const n = talao.numeros.find((x) => x.numero === numero);
  if (!n) return null;
  const leitura = leituraNumero(n);
  return (
    <div
      className={`rounded-md border p-2 ${leitura.completo ? 'border-emerald-500 bg-emerald-500/10' : 'border-border bg-card'}`}
      data-numero={n.numero}
      data-falta-numero={leitura.falta}
      data-cortado={leitura.cortado}
      data-total={leitura.total}
      data-completo={leitura.completo ? '1' : '0'}
      data-rascunho-numero={n.rascunho}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-display text-2xl leading-none">{n.numero}</span>
        <span className={`text-xs ${leitura.completo ? 'font-semibold text-emerald-600' : 'text-muted-foreground'}`}>{leitura.completo ? 'completo' : 'cortado'}</span>
      </div>
      {cortar ? (
        <EditorNumero n={n} lotId={talao.id} onCorte={onCorte} />
      ) : (
        <div className={`mt-1 font-display text-4xl leading-none tabular-nums ${leitura.completo ? 'text-emerald-600' : ''}`}>{leitura.cortado}/{leitura.total}</div>
      )}
    </div>
  );
}

function EditorNumero({
  n, lotId, onCorte, compacto,
}: {
  n: LinhaNumero;
  lotId: string;
  onCorte: Props['onCorte'];
  compacto?: boolean;
}) {
  const leitura = leituraNumero(n);
  const teto = tetoRascunho(n);
  const [texto, setTexto] = useState<string | null>(null);
  useEffect(() => { setTexto(null); }, [leitura.cortado]);
  const confirmar = (bruto: string) => {
    const digitos = bruto.replace(/\D/g, '');
    const pedido = digitos === '' ? 0 : Math.min(leitura.total, Math.max(0, Number(digitos) || 0));
    const lancado = Math.max(0, leitura.cortado - n.rascunho);
    const rascunho = Math.max(0, Math.min(teto, pedido - lancado));
    onCorte(lotId, n.numero, rascunho, teto);
    setTexto(null);
  };
  const valor = texto ?? String(leitura.cortado);
  const campo = (
    <input
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      autoComplete="off"
      enterKeyHint="done"
      aria-label={`Pares cortados no ${n.numero}`}
      value={valor}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setTexto(e.target.value.replace(/\D/g, ''))}
      onBlur={(e) => confirmar(e.currentTarget.value)}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
      className={`rounded-sm border border-border bg-background text-center font-display tabular-nums text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${leitura.completo ? 'text-emerald-600' : ''} ${compacto ? 'h-11 w-14 text-xl' : 'h-14 w-full text-4xl'}`}
    />
  );
  const fino = (
    <>
      <button type="button" className="h-11 w-11 shrink-0 rounded-sm border border-border bg-card text-sm disabled:opacity-40" aria-label={`Diminuir pares do ${n.numero}`} disabled={n.rascunho <= 0} onClick={() => onCorte(lotId, n.numero, n.rascunho - 1, teto)}>−</button>
      <button type="button" className="h-11 w-11 shrink-0 rounded-sm border border-border bg-card text-sm disabled:opacity-40" aria-label={`Aumentar pares do ${n.numero}`} disabled={n.rascunho >= teto} onClick={() => onCorte(lotId, n.numero, n.rascunho + 1, teto)}>+</button>
    </>
  );
  const tudo = (
    <button type="button" className={`min-w-11 rounded-sm px-2 text-sm font-semibold disabled:opacity-40 ${compacto ? 'h-11' : 'h-11 min-w-0 flex-1'} ${leitura.completo ? 'bg-emerald-500/15 text-emerald-600' : 'border border-border bg-card'}`} aria-label={`Tudo no ${n.numero}`} disabled={n.rascunho >= teto} onClick={() => onCorte(lotId, n.numero, teto, teto)}>Tudo</button>
  );
  if (compacto) {
    return (
      <div className="flex flex-wrap items-center gap-1">
        {fino}
        {campo}
        <span className={`font-display text-lg tabular-nums ${leitura.completo ? 'text-emerald-600' : 'text-muted-foreground'}`}>/{leitura.total}</span>
        {tudo}
      </div>
    );
  }
  return (
    <div className="mt-1">
      <div className="flex items-center gap-1">
        {campo}
        <span className={`font-display text-2xl tabular-nums ${leitura.completo ? 'text-emerald-600' : 'text-muted-foreground'}`}>/{leitura.total}</span>
      </div>
      <div className="mt-1 flex items-center gap-1">
        {fino}
        {tudo}
      </div>
    </div>
  );
}
