# Solado sob pedido — solicitação de injeção integrada ao estoque

Aprovado pelo dono em 06/12/2026 ("Pode implementar", t431u; escopo ajustado em t433u).
Origem: Page "Solado injetado: contagem, baixa e gestão".

## Regra do dono

1. Conta o estoque físico e lança **uma vez** a sobra no Ajuste de `/estoque` (planilha, iPad/desktop). Nada novo de contagem.
2. A solicitação de injeção olha o estoque livre por **código / cor / numeração** e cobre os PVs pela **ordem do prazo de faturamento** (mais cedo primeiro). O que o estoque cobre **não é pedido**; o resto é solicitado.
3. Tela **pedido a pedido**: para cada PV, por numeração — necessário, coberto pelo estoque, já em OC, a injetar.
4. Estoque de segurança e quebra % são **opcionais e nascem desligados**.
5. A OC automática de solado usa a **mesma fila**, para não pedir duas vezes.

## Banco (migration `20270105010000_solado_gestao_sob_pedido.sql`, não aplicada)

| Objeto | O quê |
|---|---|
| `sole_supply_policy` | Quebra %, segurança (on/off), dias de cobertura, histórico e fatia de giro alto. Global (`product_id` NULL) ou por solado. **Vazia = desligado.** RLS + `aplicar_bloqueio_operador_corte()`. |
| `sole_size_turnover(ids, dias)` | Giro real por numeração (reservas de solado convertidas/consumidas). `giro_alto` = numerações que somam a fatia `top_share`. |
| `sole_injection_plan(ids, quebra, seguranca)` | Fila: furo (pending_reconciliation) → semana de faturamento → prioridade de cobertura → nº do PV; segurança por último. O físico cobre a fila; depois a OC aberta (a do próprio PV — `source_pv_ids` com 1 PV — e o bolsão das demais). `a_injetar = falta − OC + quebra`. Só leitura. |
| `sole_shortage_for_orders(op_ids)` | Aviso por OP × numeração antes de liberar/lançar Solagem: precisa × físico. **Não trava.** |
| `compute_allocated_per_pv_purchase_need_lines` | Igual à produção, exceto a ordem da grade: faturamento → prioridade → criação. OCs existentes só mudam na próxima reconciliação do outbox. |

## Telas

- `/solados?visao=injecao` (iPad/desktop): KPIs, "Por solado" e "Pedido a pedido", simulação de quebra e segurança (não grava). Link para lançar a contagem no Ajuste.
- Aviso de falta por numeração em `/solagem` e no lançamento de talões quando o setor é Solagem (iPhone incluso, versão compacta). Texto: pode lançar, a Solagem baixa só o saldo.
- iPhone: só o operacional (Por pedido / Por solado e o aviso). A aba Injeção não aparece.

## Fora do escopo

Baixa física (continua na Solagem), alteração de OCs reais, `auto_motor_enabled` e `urgent_release_without_material` (continuam false).

## v2 — PDF, entrada pedido a pedido e estoque mínimo (06/12/2026, t435u–t440u)

- **Pedido ao injetor** = necessário do PV − estoque (primeiro o já vinculado ao PV, depois o livre pela fila) − OC aberta; mais a **reposição do estoque mínimo**, sempre numa linha separada ("Estoque de segurança"), nunca misturada ao PV.
- **Estoque mínimo** (ligado no seed): `produção mensal planejada` (10.000) ÷ dias úteis do mês (`is_business_day`) × `dias de cobertura` (3). Distribuído pelo mix real de grade dos PVs (reservas `sole_grade` abertas + últimos 90 dias), só na curva A (~80% do volume). Função `sole_safety_targets`.
- **Mínimo manual** por solado/numeração em `sole_safety_min_override`: prevalece sobre o calculado, aparece como "manual" e volta para automático ao apagar. Editável em Engenharia › Solados › Injeção › Estoque mínimo (iPad/desktop, admin).
- **PDF** (jsPDF + autotable, `src/lib/soleInjectionPdf.ts`): uma página por PV (cabeçalho Squad Shoes, PV, cliente, prazo de faturamento, OC vinculada, injetor, grade por numeração e total); "PDF dos pedidos" num arquivo só ou "Por injetor". A segurança sai numa página própria.
- **Entrada pedido a pedido** (`sole_receive_for_order`, também no iPhone, aba Entrada): escolhe o PV e a OC e lança o recebido por numeração. Até o saldo da OC vai pelo `execute_purchase_order_command('receive')` (parcial ok); o que passar entra pelo `execute_stock_command('adjust_products')` como estoque livre. O rateio vincula primeiro ao PV escolhido e o livre cobre os próximos PVs pela fila de faturamento (`apply_inbound_allocation_edit`). Cada par entra por um caminho só: sem entrada dupla.
