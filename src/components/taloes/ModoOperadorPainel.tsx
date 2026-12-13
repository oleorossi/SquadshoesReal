import { useMemo, useState } from 'react';
import { ModoCorte } from '@/components/taloes/ModoCorte';
import { AlternadorDinamica } from '@/components/taloes/AlternadorDinamica';
import { CortePorTalao } from '@/components/taloes/CortePorTalao';
import { LancamentoTotalOperador } from '@/components/taloes/LancamentoTotalOperador';
import { aplicarLancamentoLocal } from '@/lib/taloesPrevia';
import { opsExemploOperador, rascunhoExemplo, SETOR_CORTE_EXEMPLO } from '@/lib/modoOperadorExemplo';
import {
  dinamicasDoPapel,
  montarCorte,
  planejarFechamentoTalao,
  planejarLancamentoTotal,
  type DinamicaModoOperador,
  type PapelModoOperador,
  type RascunhoCorte,
} from '@/lib/modoOperador';
import type { TalaoOp } from '@/lib/taloes';
import type { PlanoSetor } from '@/lib/modoCorte';

interface Props {
  papel: PapelModoOperador;
  dinamicaInicial?: DinamicaModoOperador | null;
  /** Abre a OP 06293 nas dinâmicas do operador. */
  aberto?: boolean;
  hoje?: Date;
}

const AVISO = 'Prévia · nada é gravado no banco.';

export function ModoOperadorPainel({ papel, dinamicaInicial, aberto, hoje }: Props) {
  const dinamicas = dinamicasDoPapel(papel);
  const inicial = dinamicaInicial && dinamicas.includes(dinamicaInicial) ? dinamicaInicial : dinamicas[0];
  const [dinamica, setDinamica] = useState<DinamicaModoOperador>(inicial);
  const [ops, setOps] = useState<TalaoOp[]>(() => opsExemploOperador());
  const [rascunho, setRascunho] = useState<RascunhoCorte>(() => rascunhoExemplo());
  const [abertaId, setAbertaId] = useState<string | null>(aberto ? 'op-06293' : null);
  const [confirmacao, setConfirmacao] = useState<string | null>(null);

  const cortes = useMemo(
    () => ops.map((op) => montarCorte(op, SETOR_CORTE_EXEMPLO, rascunho)),
    [ops, rascunho],
  );

  const aplicarPartes = (partes: { lotId: string; sizes: Record<string, number> }[], setor: string) => {
    setOps((atual) => partes.reduce((acc, p) => aplicarLancamentoLocal(acc, p.lotId, setor, p.sizes), atual));
  };

  const guardar = (lotId: string) => {
    const op = cortes.find((o) => o.taloes.some((t) => t.id === lotId));
    if (!op) return;
    const efeito = planejarFechamentoTalao(op, rascunho, lotId);
    if (efeito.fichas > 0) {
      aplicarPartes(efeito.partes, SETOR_CORTE_EXEMPLO);
      setRascunho(efeito.rascunho);
      const n = efeito.fichas;
      setConfirmacao(
        `${n.toLocaleString('pt-BR')} ${n === 1 ? 'ficha entrou' : 'fichas entraram'} no lançamento de ${SETOR_CORTE_EXEMPLO}. Estes pares saíram do rascunho e não entram outra vez.`,
      );
      return;
    }
    setConfirmacao('Corte guardado neste talão. Nenhuma ficha fechou, então o lançamento do setor não mudou.');
  };

  const lancarTotal = (orderId: string, fichas: number) => {
    const op = cortes.find((o) => o.orderId === orderId);
    if (!op) return;
    const efeito = planejarLancamentoTotal(op, rascunho, fichas);
    aplicarPartes(efeito.partes, SETOR_CORTE_EXEMPLO);
    setRascunho(efeito.rascunho);
    const extra = efeito.paresRascunhoConsumidos > 0
      ? ` ${efeito.paresRascunhoConsumidos.toLocaleString('pt-BR')} pares que já estavam digitados entraram nessa conta e não foram somados de novo.`
      : '';
    setConfirmacao(
      `${efeito.fichas.toLocaleString('pt-BR')} ${efeito.fichas === 1 ? 'ficha lançada' : 'fichas lançadas'} de uma vez em ${SETOR_CORTE_EXEMPLO}.${extra}`,
    );
  };

  const lancarSetor = (planos: PlanoSetor[]) => {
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

  return (
    <div data-modo-operador={papel} data-dinamica={dinamica} data-hoje={hoje ? 'fixa' : 'agora'}>
      <AlternadorDinamica papel={papel} dinamicas={dinamicas} atual={dinamica} onEscolher={(d) => { setDinamica(d); setConfirmacao(null); }} />
      {dinamica === 'setor' && (
        <ModoCorte
          ops={ops}
          aviso={AVISO}
          onLancarLote={lancarSetor}
          setorInicial="Palmilha · Fibra"
        />
      )}
      {dinamica === 'corte' && (
        <CortePorTalao
          ops={cortes}
          setor={SETOR_CORTE_EXEMPLO}
          abertaId={abertaId}
          onAbrir={setAbertaId}
          onCorte={(lotId, numero, pares, teto) => {
            setRascunho((atual) => {
              const n = Math.max(0, Math.min(Math.trunc(pares) || 0, teto));
              const grade = { ...(atual[lotId] ?? {}) };
              if (n <= 0) delete grade[numero];
              else grade[numero] = n;
              return { ...atual, [lotId]: grade };
            });
            setConfirmacao(null);
          }}
          onGuardar={guardar}
          confirmacao={confirmacao}
        />
      )}
      {dinamica === 'total' && (
        <LancamentoTotalOperador
          ops={cortes}
          rascunho={rascunho}
          setor={SETOR_CORTE_EXEMPLO}
          abertaId={abertaId}
          onAbrir={setAbertaId}
          onLancar={lancarTotal}
          confirmacao={confirmacao}
        />
      )}
    </div>
  );
}
