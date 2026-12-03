# Solado — saldo = físico − empenho de todos os pedidos aprovados

> Pedido do dono em 03/12/2026 (05:46 e 05:48). Substitui o R1/R2 de
> `estoque-solado-por-numeracao.md` na aba Estoque de `/solados`.

## Pedido do dono

> "Ao lançar o pedido, eu preciso que o próprio sistema faça o balanço entre as entradas que eu
> faço de solado e o estoque de pedidos futuros. Após o pedido ser aprovado, o solado já deve ser
> consumido para melhorar a minha visualização."
>
> "Preciso que ela vá fazendo a equalização de todos os pedidos que eu tenho como aprovados, com
> negativo. […] 5 mil pares em pedidos aprovados e só 3 mil pares de solado em estoque. Ele deve
> ficar mostrando as quantidades negativas, me informando quantos pares eu preciso dar entrada,
> mesmo sem colocar novos pedidos."

## Regras

| # | Regra |
|---|---|
| E1 | **Empenhado** = pares de solado de TODO PV `Aprovado` ou `Em Produção` que ainda não passaram pela Solagem. PV `Concluído` **não** empenha (decisão do dono, 03/12/2026). |
| E2 | **Saldo** = Físico − Empenhado, por solado × cor × numeração. **Pode ficar negativo.** |
| E3 | **Dar entrada** = `max(Empenhado − Físico, 0)` por numeração; o total soma por numeração (sobra no 35 não cobre falta no 37). |
| E4 | Entrada de solado (ajuste, recebimento) aumenta o físico ⇒ o negativo diminui sozinho. Nada a reconciliar. |
| E5 | A **baixa física continua na Solagem** (`debit_sole_grade_for_solagem_pointing`). Ela reduz o `effective_grade` da reserva ⇒ o empenho encolhe no mesmo instante. Nada é baixado duas vezes. |
| E6 | Reprovar (volta a Rascunho), cancelar ou excluir o PV tira o empenho. Editar itens reajusta (lido na hora). |
| E7 | Pedido novo (`/sales/new`, etapa Solado): cobre a grade com o **saldo livre** (`max(saldo, 0)`) já descontado o empenho dos outros PVs; a OC em trânsito só cobre o que os outros não levaram. O PV em edição não conta contra ele mesmo. |
| E8 | Em compra = OC aberta (não `cancelled/received/suggested/draft`), só o que falta receber. A pedir = `ceil(−(saldo + em compra) / 10) × 10`. |
| E9 | Lista de PVs: pares por numeração; com estoque parcial o físico cobre primeiro quem **fatura antes** (`resolve_billing_week_for_order` mais cedo; empate: `material_reservation_cover_priority`, depois nº do PV). O resto aparece como "sem estoque". O saldo total continua físico − empenhado. |
| E10 | Pares que passaram pela Solagem sem estoque no sistema (`pending_reconciliation`) ficam fora do cálculo. Sem backfill. |

## De onde vem o empenho

1. **Reserva `sole_grade` viva** da OP (`material_reservations.metadata.effective_grade`, filtro
   `material_reservation_is_pv_managed`). Nasce quando a aprovação materializa a OP.
2. **PV aprovado sem nenhuma reserva de solado** (OP ainda não nasceu): demanda do PV pelo motor
   `compute_allocated_per_pv_purchase_need_lines`. Assim o empenho aparece no instante da aprovação.

Medido em 03/12/2026: as duas fontes batem par a par nos 6 PVs abertos (reserva = motor).

## Por que não há tabela nem backfill

O empenho é **derivado** das reservas e da demanda que já existem. Uma tabela de empenho
duplicaria o que a reserva já guarda e precisaria de gatilhos no motor (frágil — ver R8 da spec
antiga). PVs aprovados antes da migration entram no saldo no momento em que ela é aplicada.

## Telas

- `/solados` › lista: selo vermelho "entrada N" por cor quando há pares a dar entrada.
- `/solados` › Estoque: "Saldo geral" (−N pares · dar entrada de N pares) + saldo por numeração
  (iPhone: lista por número; iPad/desktop: matriz) + pedidos aprovados que empenham.
- `/sales/new` › Solado insuficiente: grade com Este pedido / Físico / Empenhado em outros
  pedidos / Saldo antes / Falta, e o saldo do solado depois de aprovar.

## Migrations

- `20270103060000_solado_saldo_empenho_pedidos_aprovados.sql` — só funções de leitura.
