# Estoque — simplificação (29/11/2026)

Pedido do dono (t213u): o setor de Estoque está simples demais em partes e
complexo onde deveria ser simples; a tela Ajuste deveria simplificar entradas e
saídas.

## Diagnóstico (dados de 29/11)

- Mesma ação em 3 lugares: Baixa manual (ícone da linha), Ajuste (planilha) e
  Inventário ABC (contagem) — regras e textos diferentes.
- Grupos (/grupos) = aba Organização de /estoque. Estoque tem 6 abas + 5 telas.
- Não existe entrada avulsa: sobra/devolução vira "Ajuste" com saldo final digitado.
- Recebimento de OC não alimenta o estoque desde 27/06/2026 (36 entradas de compra no total).
- movement_reason no banco é sempre "ajuste" para ajustes: perda/amostra/devolução só no texto.
- 146/271 materiais sem local, 76 sem preço; lote e bin nunca usados.
- 13 materiais com quantity ≠ current_stock; as telas usam quantity.
- 321/822 movimentos sem usuário.
- 3 estruturas de contagem no banco (cycle_counts, inventory_counts, cyclic_inventory_*).
- Estoque mínimo continua DESLIGADO (specs/remover-estoque-minimo.md).

## Entregue neste PR (só front, sem migration)

1. **Movimentar** (substitui "Baixa manual"): Entrada · Saída · Ajuste/Inventário,
   motivo obrigatório por chips, unidade no campo, prévia "saldo fica X → Y",
   saída respeita reserva (enforceReserved). Grava via adjustStockSafe.
2. **Importar contagem** em /ajuste-estoque: lê a planilha de contagem (aba
   Contagem, coluna Contado, ID/SKU), mostra prévia (entradas, baixas, valor,
   baixas > R$ 500, saldo mudado desde a planilha, abaixo da reserva, linhas
   recusadas) e carrega como rascunho. Só o Salvar grava (adjust_products).

## Próximas fases (precisam de aprovação)

- F2: lista por família → cor com colunas fixas Físico · Reservado · Disponível · Em OC · Valor.
- F3: menu Estoque com 5 abas (Saldos, Movimentar, Contagem, Histórico, Relatórios);
  /grupos vira atalho; Qualidade e Curva ABC vão para Relatórios.
- F4 (banco): movement_reason por categoria (entrada_sobra, perda, amostra,
  inventario…), user_id obrigatório nos ajustes, unificar quantity/current_stock.
- F5: recebimento de OC dando entrada no estoque (hoje parado desde 27/06).
