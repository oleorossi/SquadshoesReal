import { useEffect, useMemo, useRef, useState } from 'react';
import { ModoCorte } from '@/components/taloes/ModoCorte';
import { AlternadorDinamica } from '@/components/taloes/AlternadorDinamica';
import { UxGrade } from '@/components/taloes/ux/UxGrade';
import { LancamentoTotalOperador } from '@/components/taloes/LancamentoTotalOperador';
import { SeletorSetoresCompacto, type ItemSetorCompacto } from '@/components/taloes/SeletorSetoresCompacto';
import { aplicarLancamentoLocal } from '@/lib/taloesPrevia';
import { opsExemploOperador, rascunhoExemplo } from '@/lib/modoOperadorExemplo';
import { opPassaPeloSetor, setoresDaGestao } from '@/lib/gestaoLancamento';
import { canonicalStage } from '@/lib/taloes';
import { useCorteRascunho, useGuardarCorte, useLancarFichasOperador } from '@/hooks/useCorteOperador';
import {
  definirRascunho,
  dinamicasDoPapel,
  montarCorte,
  planejarLancamentoTotal,
  type DinamicaModoOperador,
  type PapelModoOperador,
  type RascunhoCorte,
} from '@/lib/modoOperador';
import type { TalaoOp } from '@/lib/taloes';
import type { PlanoSetor } from '@/lib/modoCorte';

export interface GuardarCorteTela {
  lotId: string;
  setor: string;
  numeros: { numero: string; pares: number }[];
}

export interface LancarTotalTela {
  orderId: string;
  setor: string;
  fichas: number;
}

interface Props {
  papel: PapelModoOperador;
  /** OPs reais. Sem isto, a prévia de desenvolvimento usa o exemplo. */
  ops?: TalaoOp[];
  /** Setores do escopo. Sem isto, usa o roteiro das OPs. */
  setores?: readonly string[] | null;
  dinamicaInicial?: DinamicaModoOperador | null;
  aberto?: boolean;
  /** Quando a Gestão desenha o alternador, ela manda a dinâmica. */
  dinamicaControlada?: DinamicaModoOperador | null;
  aviso?: string | null;
  busy?: boolean;
  onGuardar?: (input: GuardarCorteTela) => Promise<{ fichas: number }>;
  onLancarTotal?: (input: LancarTotalTela) => Promise<{ fichas: number; paresRascunhoConsumidos: number }>;
  onLancarSetor?: (planos: PlanoSetor[]) => Promise<void> | void;
}

export function ModoOperadorPainel({
  papel, ops: opsProp, setores: setoresProp, dinamicaInicial, dinamicaControlada, aberto, aviso, busy,
  onGuardar, onLancarTotal, onLancarSetor,
}: Props) {
  const usandoBanco = !!opsProp;
  const opsBase = opsProp ?? opsExemploOperador();
  const dinamicas = dinamicasDoPapel(papel);
  const inicial = dinamicaInicial && dinamicas.includes(dinamicaInicial) ? dinamicaInicial : dinamicas[0];
  const [dinamicaLocal, setDinamica] = useState<DinamicaModoOperador>(inicial);
  const dinamica = dinamicaControlada && dinamicas.includes(dinamicaControlada) ? dinamicaControlada : dinamicaLocal;
  const [ops, setOps] = useState<TalaoOp[]>(opsBase);
  const [rascunho, setRascunho] = useState<RascunhoCorte>(usandoBanco ? {} : rascunhoExemplo());
  const setores = useMemo(() => {
    const todos = setoresDaGestao(ops);
    if (!setoresProp?.length) return todos;
    const ok = new Set(setoresProp.map(canonicalStage));
    const filtrados = todos.filter((s) => ok.has(canonicalStage(s)));
    return filtrados.length ? filtrados : [...setoresProp];
  }, [ops, setoresProp]);
  const [setor, setSetor] = useState(setores[0] ?? '');
  const setorAtivo = setores.find((s) => canonicalStage(s) === canonicalStage(setor)) ?? setores[0] ?? '';
  const leitura = useCorteRascunho(usandoBanco ? setorAtivo || null : null, usandoBanco);
  const guardarMut = useGuardarCorte();
  const lancarMut = useLancarFichasOperador();
  const [abertaId, setAbertaId] = useState<string | null>(aberto ? (opsBase[0]?.order_id ?? null) : null);
  const [confirmacao, setConfirmacao] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => { setOps(opsBase); }, [opsProp]);
  const filaCorte = useRef(new Map<string, Map<string, number>>());
  const timerCorte = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gravandoCorte = useRef(0);

  useEffect(() => {
    if (filaCorte.current.size > 0 || gravandoCorte.current > 0) return;
    if (leitura.data) setRascunho(leitura.data.rascunho);
  }, [setorAtivo, leitura.dataUpdatedAt]); // reidrata ao trocar de setor ou depois de gravar

  const flushCorte = async () => {
    const lotes = [...filaCorte.current.entries()];
    filaCorte.current.clear();
    if (!lotes.length) return;
    gravandoCorte.current += 1;
    setErro(null);
    try {
      for (const [lotId, nums] of lotes) {
        const numeros = [...nums.entries()].map(([numero, pares]) => ({ numero, pares }));
        if (onGuardar) {
          await onGuardar({ lotId, setor: setorAtivo, numeros });
        } else if (usandoBanco) {
          await guardarMut.mutateAsync({ lotId, setor: setorAtivo, numeros });
        }
      }
    } catch (e) {
      setErro((e as Error).message || 'Não gravou o corte.');
    } finally {
      gravandoCorte.current = Math.max(0, gravandoCorte.current - 1);
    }
  };

  const agendarCorte = (lotId: string, numero: string, pares: number) => {
    if (!usandoBanco && !onGuardar) return;
    const doLote = filaCorte.current.get(lotId) ?? new Map<string, number>();
    doLote.set(numero, pares);
    filaCorte.current.set(lotId, doLote);
    if (timerCorte.current) clearTimeout(timerCorte.current);
    timerCorte.current = setTimeout(() => { void flushCorte(); }, 400);
  };

  const cortes = useMemo(
    () => ops.filter((op) => !setorAtivo || opPassaPeloSetor(op, setorAtivo)).map((op) => montarCorte(op, setorAtivo, rascunho)),
    [ops, rascunho, setorAtivo],
  );

  const aplicarPartes = (partes: { lotId: string; sizes: Record<string, number> }[], setor: string) => {
    setOps((atual) => partes.reduce((acc, p) => aplicarLancamentoLocal(acc, p.lotId, setor, p.sizes), atual));
  };

  const lancarTotal = async (orderId: string, fichas: number) => {
    const op = cortes.find((o) => o.orderId === orderId);
    if (!op) return;
    setErro(null);
    if (onLancarTotal) {
      try {
        const res = await onLancarTotal({ orderId, setor: setorAtivo, fichas });
        const extra = res.paresRascunhoConsumidos > 0
          ? ` ${res.paresRascunhoConsumidos.toLocaleString('pt-BR')} pares que já estavam digitados entraram nessa conta e não foram somados de novo.`
          : '';
        setConfirmacao(`${res.fichas.toLocaleString('pt-BR')} ${res.fichas === 1 ? 'ficha lançada' : 'fichas lançadas'} de uma vez em ${setorAtivo}.${extra}`);
      } catch (e) {
        setErro((e as Error).message || 'Não lançou as fichas.');
      }
      return;
    }
    if (usandoBanco) {
      try {
        const res = await lancarMut.mutateAsync({ orderId, setor: setorAtivo, fichas });
        const extra = res.paresRascunhoConsumidos > 0
          ? ` ${res.paresRascunhoConsumidos.toLocaleString('pt-BR')} pares que já estavam digitados entraram nessa conta e não foram somados de novo.`
          : '';
        setConfirmacao(`${res.fichas.toLocaleString('pt-BR')} ${res.fichas === 1 ? 'ficha lançada' : 'fichas lançadas'} de uma vez em ${setorAtivo}.${extra}`);
      } catch (e) {
        setErro((e as Error).message || 'Não lançou as fichas.');
      }
      return;
    }
    const efeito = planejarLancamentoTotal(op, rascunho, fichas);
    setOps((atual) => efeito.partes.reduce((acc, p) => aplicarLancamentoLocal(acc, p.lotId, setorAtivo, p.sizes), atual));
    setRascunho(efeito.rascunho);
    const extra = efeito.paresRascunhoConsumidos > 0
      ? ` ${efeito.paresRascunhoConsumidos.toLocaleString('pt-BR')} pares que já estavam digitados entraram nessa conta e não foram somados de novo.`
      : '';
    setConfirmacao(
      `${efeito.fichas.toLocaleString('pt-BR')} ${efeito.fichas === 1 ? 'ficha lançada' : 'fichas lançadas'} de uma vez em ${setorAtivo}.${extra}`,
    );
  };

  const lancarSetor = async (planos: PlanoSetor[]) => {
    setErro(null);
    if (onLancarSetor) {
      try {
        await onLancarSetor(planos);
      } catch (e) {
        setErro((e as Error).message || 'Não lançou.');
      }
      return;
    }
    setOps((atual) => {
      let next = atual;
      for (const p of planos) {
        if (p.pulado || p.erro) continue;
        const partes = p.limitado?.partesLanca?.length ? p.limitado.partesLanca : p.partes;
        for (const parte of partes) {
          if (!parte.sizes || !Object.keys(parte.sizes).length) continue;
          next = aplicarLancamentoLocal(next, parte.talao.id, p.setor, parte.sizes);
        }
      }
      return next;
    });
    setConfirmacao(null);
  };

  const itensSetor: ItemSetorCompacto[] = setores.map((nome) => ({
    nome,
    selecionado: canonicalStage(nome) === canonicalStage(setorAtivo),
  }));

  return (
    <div data-modo-operador={papel} data-dinamica={dinamica} data-fonte={usandoBanco ? 'banco' : 'exemplo'}>
      {dinamicaControlada ? null : (
        <AlternadorDinamica papel={papel} dinamicas={dinamicas} atual={dinamica} onEscolher={(d) => { setDinamica(d); setConfirmacao(null); setErro(null); }} />
      )}
      {(aviso || erro || leitura.data?.ausente) && (
        <div role={erro ? 'alert' : 'status'} className={`mb-3 rounded-md border p-3 text-sm ${erro ? 'border-red-500/40 bg-red-500/10 text-red-600' : 'border-amber-500/40 bg-amber-500/10 text-amber-600'}`}>
          {erro || aviso || 'A gravação do corte por número ainda não está no banco. Dá para ver a falta; guardar entra quando a atualização for aplicada.'}
        </div>
      )}
      {dinamica !== 'setor' && setores.length > 0 && (
        <div className="mb-3">
          <SeletorSetoresCompacto
            itens={itensSetor}
            selecao="single"
            aria-label="Setor do operador"
            onEscolher={(nome) => { setSetor(nome); setAbertaId(null); setConfirmacao(null); }}
          />
        </div>
      )}
      {dinamica === 'setor' && (
        <ModoCorte
          ops={ops}
          aviso={usandoBanco ? aviso : 'Prévia · nada é gravado no banco.'}
          onLancarLote={lancarSetor}
          setorInicial="Palmilha · Fibra"
          busy={busy}
        />
      )}
      {dinamica === 'corte' && (
        <UxGrade
          ops={cortes}
          modo="cortar"
          alterna={false}
          podeCortar
          onModo={() => {}}
          onCorte={(lotId, numero, pares, teto) => {
            setRascunho((atual) => definirRascunho(atual, lotId, numero, pares, teto));
            setConfirmacao(null);
            agendarCorte(lotId, numero, Math.max(0, Math.min(Math.trunc(pares) || 0, teto)));
          }}
          onLancar={() => {}}
        />
      )}
      {dinamica === 'total' && (
        <LancamentoTotalOperador
          ops={cortes}
          rascunho={rascunho}
          setor={setorAtivo}
          abertaId={abertaId}
          onAbrir={setAbertaId}
          onLancar={lancarTotal}
          confirmacao={confirmacao}
        />
      )}
    </div>
  );
}
