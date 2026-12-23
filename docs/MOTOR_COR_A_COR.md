# Motor · ordem cor a cor

Decisão do Leonardo (t391u): dentro da semana de faturamento o motor produz **cor a cor**,
sem parar a Montagem. Migration: `supabase/migrations/20270103080000_motor_ordem_cor_a_cor.sql`
(só troca funções: sem tabela, sem dado, sem backfill).

## Ordem (Sequência, Kanban, agenda e Fila de Corte usam a mesma)

1. **Fixados** (pin).
2. **Congelados** (já apontaram o 1º setor) — mantêm a posição.
3. **Cor em andamento**: itens liberados, ainda não iniciados, da cor que apontou por último
   num setor de entrada (corte cabedal/forração/fibra/palmilha), só na 1ª semana aberta.
4. **Urgentes** — vêm depois da cor em andamento.
5. **Semana de faturamento** (a semana sempre manda; cor nunca cruza semana).
6. Dentro da semana: **cor** (agrupa a cor; cor 100% bloqueada vai depois). A ordem das cores
   é a que **fecha faturamento antes**: menor `COALESCE(delivery_deadline, billing_anchor)`,
   depois maior avanço do PV, depois menor número de PV. O nome da cor só estabiliza empate.
   Prioridade de cliente **não** entra. Depois: **referência** → avanço do PV → nº do PV.
   Dentro da **mesma cor**, complexo e simples se alternam por pares.

## Bloqueado não segura a cor
Item aguardando material/solado/prestador (estado gravado pela agenda: `wait_reason` /
`earliest_start > hoje`) vai por último na cor; a próxima cor que pode começar sobe.

## Montagem não para
Se um único tipo (complexo ou simples) acumular 2 dias de capacidade da Montagem
(`2 × daily_capacity_pairs`, 1.200 pares hoje) dentro do mesmo bloco (fase × semana), entra o
1º item liberado do outro tipo — preferindo a mesma cor, que já vem primeiro na ordem natural.
Se a cor só tem um tipo, a troca de cor só acontece quando a Montagem precisa.

## Limites conhecidos
- "Bloqueado" lê o estado **atual** (`production_motor_live_blocked`), não o da agenda anterior.
- Cenários sintéticos: `tests/sql/scratch/motor-cor-a-cor-cenarios.sql` (nunca no banco vivo).
- Validação com dado real: `scripts/teste-motor-cor-a-cor-somente-leitura.sql` (BEGIN … ROLLBACK).
