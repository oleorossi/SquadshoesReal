import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { SeletorSetoresCompacto } from '@/components/taloes/SeletorSetoresCompacto';
import { UxFila } from '@/components/taloes/ux/UxFila';
import { UxGrade } from '@/components/taloes/ux/UxGrade';
import { UxLista } from '@/components/taloes/ux/UxLista';
import { FLUXO_SETORES } from '@/lib/taloes';
import { SETOR_CORTE_EXEMPLO } from '@/lib/modoOperadorExemplo';
import type { PapelModoOperador } from '@/lib/modoOperador';
import {
  ajustarCorte,
  cortesDoEstado,
  estadoDaPrevia,
  lancarFichasEstado,
  modoInicial,
  opcaoUxFromParam,
  podeAlternarModo,
  ROTULO_OPCAO,
  textoLancamento,
  type EstadoUx,
  type ModoUx,
  type OpcaoUx,
} from '@/lib/gestaoUxPrevia';
import { canonicalStage } from '@/lib/taloes';

const FRASE: Record<OpcaoUx, string> = {
  a: 'Cada OP numa linha. A ação fica na linha.',
  b: 'O que fazer agora, e a fila do que vem depois.',
  c: 'A grade é a tela. Cada número mostra o cortado e o total.',
};

const PAPEL: Record<PapelModoOperador, string> = {
  operador: 'Operador',
  encarregado: 'Encarregado',
  admin: 'Administrador',
};

interface Props {
  opcao: OpcaoUx;
  papel: PapelModoOperador;
  hoje?: Date;
  mostrarSeletor?: boolean;
  setores?: readonly string[];
}

export function GestaoUxPrevia({ opcao, papel, hoje, mostrarSeletor, setores }: Props) {
  const listaSetores = setores?.length ? [...setores] : [...FLUXO_SETORES];
  const [setor, setSetor] = useState(listaSetores.includes(SETOR_CORTE_EXEMPLO) ? SETOR_CORTE_EXEMPLO : listaSetores[0]);
  const [modo, setModo] = useState<ModoUx>(modoInicial(papel));
  const [estado, setEstado] = useState<EstadoUx>(() => estadoDaPrevia());
  const [aviso, setAviso] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const modoEfetivo: ModoUx = papel === 'encarregado' ? 'lancar' : modo;
  const ops = useMemo(() => cortesDoEstado(estado, setor), [estado, setor]);

  const onCorte = (lotId: string, numero: string, pares: number, teto: number) => {
    setEstado((atual) => ajustarCorte(atual, setor, lotId, numero, pares, teto));
    setAviso(null);
    setErro(null);
  };
  const onLancar = (orderId: string, fichas: number) => {
    setErro(null);
    try {
      const res = lancarFichasEstado(estado, orderId, setor, fichas);
      setEstado(res.estado);
      setAviso(textoLancamento(res.fichas, res.pares, setor));
    } catch (e) {
      setErro((e as Error).message || 'Não lançou.');
    }
  };

  const comum = {
    ops,
    modo: modoEfetivo,
    alterna: podeAlternarModo(papel),
    podeCortar: canonicalStage(setor) === canonicalStage(SETOR_CORTE_EXEMPLO),
    hoje,
    onModo: (m: ModoUx) => { setModo(m); setAviso(null); setErro(null); },
    onCorte,
    onLancar,
  };

  return (
    <div data-ux-previa={opcao} data-papel-ux={papel} data-modo-ux={modoEfetivo}>
      {mostrarSeletor && (
        <nav aria-label="Prévia de UX" data-seletor-ux className="mb-3 flex flex-wrap items-center gap-1">
          {(['a', 'b', 'c'] as const).map((id) => {
            const on = id === opcao;
            const q = `previa=ux-${id}&papel=${papel}`;
            return (
              <Link
                key={id}
                to={`?${q}`}
                aria-current={on ? 'page' : undefined}
                className={`inline-flex h-9 items-center rounded-md px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${on ? 'bg-foreground text-background' : 'text-muted-foreground'}`}
              >
                {id.toUpperCase()} · {ROTULO_OPCAO[id].curto}
              </Link>
            );
          })}
        </nav>
      )}
      <header className="mb-3">
        <h1 className="font-display text-2xl uppercase leading-none text-foreground md:text-3xl">Gestão</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {PAPEL[papel]} · {setor}
        </p>
        <p className="mt-1 hidden text-sm text-muted-foreground md:block">{FRASE[opcao]} Exemplo da OP 06293. Nada é gravado.</p>
      </header>
      {listaSetores.length > 1 ? (
        <div className="mb-3">
          <SeletorSetoresCompacto
            itens={listaSetores.map((nome) => ({ nome, selecionado: canonicalStage(nome) === canonicalStage(setor) }))}
            selecao="single"
            aria-label="Setor"
            onEscolher={(nome) => { setSetor(nome); setAviso(null); }}
          />
        </div>
      ) : null}
      {(aviso || erro) && (
        <div role={erro ? 'alert' : 'status'} className={`mb-3 rounded-md border p-3 text-sm ${erro ? 'border-red-500/40 bg-red-500/10 text-red-600' : 'border-emerald-500/40 bg-emerald-500/10 text-foreground'}`}>
          {erro || aviso}
        </div>
      )}
      {opcao === 'a' && <UxLista {...comum} />}
      {opcao === 'b' && <UxFila {...comum} />}
      {opcao === 'c' && <UxGrade {...comum} />}
    </div>
  );
}
