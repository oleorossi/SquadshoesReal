# Permissões do SquadShoes — diagnóstico, proposta e matriz

> **PRÉVIA.** Nada disto está aplicado. Não houve migration em produção, nem mudança de usuário, papel ou dado.
> O banco foi usado só para leitura e para um teste dentro de transação descartada (veja §5).
> Branch `feat/permissoes-previa` · migration escrita (não aplicada): `supabase/migrations/20270101075000_permissoes_matriz_campos_sensiveis.sql`.

---

## 1. Como está hoje (diagnóstico)

### O que existe
- **8 papéis** no banco (`app_role`): `admin, gerente, producao, almoxarifado, comercial, consulta, nfe_operator, rh` — mais o **Operador de corte** (não é papel: é um escopo em `production_operator_scopes`; hoje há 0 cadastrados).
- **3 usuários reais:** Leonardo (admin + todos os outros papéis), Sandy (admin + 6 papéis) e Thais (consulta + produção + RH). Os dois admins acumulam quase todos os papéis.
- **Tela de permissões:** Configurações › Usuários › (expandir o usuário) › "Permissões por Menu". Matriz **por usuário** (não por setor) com Ver/Criar/Editar/Excluir **por item de menu**, mais "modelos" (Gerente, Produção, Almoxarifado…). Grava em `user_permissions` (43 linhas hoje).
- **Como o front esconde telas:** `useAccessControl` → `ROUTE_MODULE_MAP` (rota → módulo) + `ROLE_MODULES` (papel → módulos) + `user_permissions` (lista de liberados que sobrepõe o papel). Gates de ação via `useCan(path)` em ~50 arquivos.
- **Valores no pedido:** um único interruptor, `canSeeFinancialValues`: **só `producao` e `almoxarifado` (sozinhos) não veem**. Qualquer outro papel vê.
- **No banco:** `is_approved_user()` (qualquer usuário aprovado) é a regra da maioria das policies; `user_has_any_role(['admin','gerente'])` protege escrita em financeiro, produtos, OC e fichas; `sale_orders` UPDATE só admin/comercial (policy restritiva); `user_permissions` é lida por **8 funções** (apontamento, comandos de PV, NF-e avulsa, RLS do operador) e por **nenhuma policy**.
- **Operador de corte:** `aplicar_bloqueio_operador_corte()` cria a policy restritiva `zz_bloqueio_operador_corte` em todas as tabelas RLS (menos 5 de sessão) — é o único perfil que **hoje é protegido no banco** de ponta a ponta. Toda tabela nova precisa chamar essa função.

### Deficiências concretas
| # | Problema | Evidência |
|---|---|---|
| D1 | **Valor do pedido só é escondido na tela.** O banco entrega `sale_orders.total`, `commission_value` e `sale_order_items.unit_price` a qualquer usuário aprovado. Quem abrir a API (ou o app com outra tela) vê tudo. | policy `rls_sale_orders_all` / `rls_sale_order_items_all` = `is_approved_user()`; `GRANT SELECT` de coluna a `authenticated` |
| D2 | **Preço de venda e custo da sandália não têm nenhum gate.** Ficha técnica, aba Precificação, "Custo/par" e o preço-base aparecem (e são editáveis na tela) para qualquer um que abra Fichas. | `technical_sheets.sale_price/cost_price` com SELECT livre; o detalhe lê `select('*')`; gate só em `useCan('/fichas-tecnicas')` (ver/editar), não em valor |
| D3 | **O interruptor de valores é uma lista negra de 2 papéis.** Thais (consulta + produção + RH) **vê o valor de todos os pedidos hoje** porque "consulta" não está na lista. Gerente, consulta, RH, NF-e e comercial também veem. | `ROLES_BLOCKED_FROM_FINANCIAL_VALUES = {producao, almoxarifado}` |
| D4 | **~59 tabelas com colunas de valor legíveis por qualquer usuário aprovado**, incl. `service_orders`/`service_order_items` (tarifa e valor da OS), `contractor_service_rates`, `contractor_reference_rates`, `price_list_items`, `purchase_orders/items`, `labor_costs`, `sector_labor_rates`, `employees`. Mais **~70 tabelas com policy `USING (true)`** para leitura. | consulta a `pg_policies` / `information_schema` (heurística por nome de coluna) |
| D5 | **A matriz de ações (criar/editar/excluir) é só front.** Nenhuma policy lê `user_permissions`; só 8 RPCs específicas. Esconder o botão "Excluir" não impede o `DELETE` direto. Há ~118 chamadas `.delete()` no front. | `pg_policies` com `user_permissions` = 0 |
| D6 | **Granularidade só por tela.** Não há conceito de campo (valor), de "aprovar", nem de setor. Um menu liberado libera tudo dentro dele, inclusive valores. | `PermRow` = módulo/path + 4 flags |
| D7 | **Papéis acumulados anulam restrições.** A regra "ver valor se **algum** papel não está na lista negra" faz qualquer papel extra liberar valores. Os 2 admins têm 7–8 papéis; Thais tem 3. | `canSeeFinancialValues` (`roleKeys.some`) |
| D8 | **Perfis que o negócio já usa não existem:** Compras, Financeiro, Expedição, Corte (leitura), Ateliê/Terceirizados. Hoje cairiam em `producao`/`gerente`, que dão acesso demais. | `ROLE_MODULES` |
| D9 | **Sem auditoria de permissão.** Mudar papel ou liberar menu não deixa histórico (sem trigger em `user_roles`/`user_permissions`; sem motivo). | 0 triggers nas duas tabelas |
| D10 | **Exclusão sem política.** "Excluir" é um flag por tela; pedidos têm soft-delete, mas OS, fichas e OC têm `DELETE` liberado a qualquer aprovado (`Approved users can delete service_orders` etc.). | `pg_policies` de `service_orders`, `contractors` |

---

## 2. Modelo proposto

**Princípios**
1. **Setor (perfil) × módulo × ação.** Ações: Ver · Criar · Editar · Excluir · Aprovar (só onde fazem sentido).
2. **Camada de campos sensíveis** separada da tela: valor do pedido, preço de venda, custo industrial, tarifa de prestador, valor de OC, financeiro, folha. **Padrão fechado: só Admin vê.** Liberar por perfil é uma escolha explícita.
3. **Matriz editável por perfil** + **exceção por usuário** (permitir/negar uma ação ou um valor, com motivo e prazo opcional). *Negar vence permitir.*
4. **Aplicado no banco**, não só no front: funções `perm_can()` / `perm_can_see_field()` + **views mascaradas** (`security_invoker`) que devolvem `NULL` nas colunas de valor + RPCs com checagem. Depois da migração das telas, `REVOKE SELECT` das colunas de valor nas tabelas base.
5. **Excluir é cancelar com histórico.** Pedido, OS, OC, título e movimento de estoque nunca são apagados por usuário comum: viram *cancelado* com motivo. "Excluir" de verdade fica só com Admin e só onde não há movimento (rascunho, cadastro sem uso).
6. **Auditoria:** toda mudança de matriz/exceção grava quem, quando, antes → depois e motivo (`permission_audit_log`, só Admin lê).
7. **Admin é irrestrito e não editável** — é o único que gerencia permissões.
8. **Usuário herda perfis dos papéis que já tem** (mapeamento sem migrar ninguém) + perfis explícitos. Perfis novos (Compras, Corte, Ateliê, Expedição, Financeiro) não exigem alterar o `app_role`.

### Perfis
- **Administrador** (papel atual `admin`): Acesso total, inclusive valores. Único que gerencia permissões.
- **Gerência / PCP** (papel atual `gerente`): Planeja e acompanha toda a produção. Não vê valores por padrão.
- **Comercial** (papel atual `comercial`): Pedidos e clientes. Vê valor do pedido e preço de venda.
- **Compras** (perfil novo): Necessidade, OC e fornecedores. Vê valor de OC e custo de material.
- **Estoque / Almoxarifado** (papel atual `almoxarifado`): Saldo, entrada de nota, contagem. Sem valores.
- **Corte** (perfil novo): Lança corte e talões do setor. Vê pedido e referência sem valores.
- **Ateliê / Terceirizados** (perfil novo): Envia e recebe de prestadores. Vê quantidades, não tarifas.
- **Costura / Montagem / Acabamento** (papel atual `producao`): Lança talão dos setores internos. Sem valores.
- **Expedição** (perfil novo): Conferência e envio. Vê pedido sem valores.
- **Financeiro** (perfil novo): Títulos, fechamentos e pagamentos. Vê todos os valores financeiros.
- **Fiscal / NF-e** (papel atual `nfe_operator`): Emite NF-e. Vê valor do pedido para emitir.
- **RH** (papel atual `rh`): Funcionários, ponto e banco de horas. Folha só admin.
- **Consulta** (papel atual `consulta`): Somente leitura, sem valores.

### Matriz módulo × ação (V ver · C criar · E editar · X excluir/cancelar · A aprovar · — sem acesso)
| Módulo | Admin | Gerência | Comercial | Compras | Estoque | Corte | Ateliê | Produção | Expedição | Financeiro | Fiscal | RH | Consulta |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| **Pedidos de venda** | VCEXA | VCE | VCE | V | — | V | V | V | V | V | V | — | V |
| **Fichas técnicas e Referências** | VCEXA | VCEA | V | V | V | V | V | V | — | — | — | — | V |
| **OP e Talões** | VCEXA | VCEA | — | — | V | V | V | V | V | — | — | — | V |
| **Lançar produção** | VCEX | VCE | — | — | — | VC | VC | VCE | — | — | — | — | — |
| **Ateliê, OS e prestadores** | VCEXA | VCEA | — | — | — | — | VCE | — | — | V | — | — | — |
| **Estoque** | VCEXA | VCE | — | V | VCE | — | V | V | V | — | — | — | V |
| **Compras e OC** | VCEXA | VC | — | VCEA | V | — | — | — | — | V | — | — | — |
| **Financeiro** | VCEXA | — | — | — | — | — | — | — | — | VCEA | — | — | — |
| **Expedição** | VCEXA | VCE | V | — | V | — | — | — | VCE | — | V | — | V |
| **Fiscal / NF-e** | VCEXA | — | — | — | — | — | — | — | — | V | VCEA | — | — |
| **Cadastros** | VCEX | VCE | VCE | VCE | V | — | V | — | V | V | V | V | — |
| **RH e Ponto** | VCEXA | — | — | — | — | — | — | — | — | — | — | VCE | — |
| **Configurações e Usuários** | VCEX | — | — | — | — | — | — | — | — | — | — | — | — |

| Valor sensível | Admin | Gerência | Comercial | Compras | Estoque | Corte | Ateliê | Produção | Expedição | Financeiro | Fiscal | RH | Consulta |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| **Valor do pedido e dos itens** | ● | ○ | ● | ○ | ○ | ○ | ○ | ○ | ○ | ● | ● | ○ | ○ |
| **Comissão e frete** | ● | ○ | ● | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |
| **Preço de venda da sandália** | ● | ○ | ● | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |
| **Custo industrial, margem e cálculo** | ● | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |
| **Tarifa e valor pago ao prestador** | ● | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ● | ○ | ○ | ○ |
| **Valor de OC e preço de compra** | ● | ○ | ○ | ● | ○ | ○ | ○ | ○ | ○ | ● | ○ | ○ | ○ |
| **Custo de material em estoque** | ● | ○ | ○ | ● | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |
| **Títulos, fechamentos e saldos** | ● | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ● | ○ | ○ | ○ |
| **Salários e folha** | ● | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |

Leitura rápida:
- **Corte** vê Pedidos, Fichas e OP/Talões **sem nenhum valor** e só lança o próprio setor.
- **Valores:** além do Admin, só quem precisa para trabalhar: **Comercial** (pedido + preço de venda + comissão), **Fiscal** (valor do pedido, para emitir NF-e), **Compras** (OC e custo de material), **Financeiro** (títulos, OC, tarifa de prestador, valor do pedido).
- **Custo industrial/margem** e **folha de pagamento**: só Admin.
- **Excluir** (`X`) não é concedido a nenhum perfil que não seja Admin em Pedidos, Estoque, Compras, Financeiro e Fiscal — o caminho é **cancelar com motivo**.

---

## 3. Como entra no banco (fases)

| Fase | O que | Risco | Reversível |
|---|---|---|---|
| **1** | Migration `…075000`: tabelas `permission_*`, funções `perm_*`, RPCs `minhas_permissoes`/`salvar_matriz_perfil`/`salvar_excecao_usuario`, **views mascaradas**, bloqueio do Operador de corte. **Não bloqueia nada.** | baixo (aditiva) | sim (drop) |
| **2** | Telas passam a ler as views mascaradas e `minhas_permissoes()`; `useFieldAccess` troca a matriz do código pela do banco; liga `Permissões` com gravação. Flag `perm_v2` por navegador para testar antes. | médio (tela) | sim (flag) |
| **3** | `REVOKE SELECT` das colunas de valor nas tabelas base para `authenticated` + policies de escrita que consultam `perm_can()` onde hoje só há `is_approved_user()`. **Aqui a proteção vira real.** | alto (quebra qualquer tela que ainda leia a tabela direto) | sim (GRANT) — mas só rodar com as telas já migradas |
| **4** | Exclusão restrita: trocar `DELETE` livre por cancelamento com histórico (OS, OC, fichas, prestadores). | médio | parcial |

**Fase 3 não está na migration.** Primeiro as telas migram (fase 2), depois se revoga.

---

## 4. O que a prévia mostra
- **Configurações › Permissões** (nova aba): Perfis (edição por módulo × ação, copiar de outro perfil, restaurar padrão, "Revisar e salvar" com motivo), Matriz (visão geral perfil × módulo × valores), Valores (quem vê cada valor sensível), Usuários (perfis herdados, "hoje × proposta" do valor do pedido, exceções), Histórico (auditoria). **"Salvar" ainda não grava** (banner de prévia).
- **Antes/depois** (flag `perm_v2` ligada): Pedidos e Ficha técnica vistos por um usuário sem acesso a valores — valor do pedido, preço de venda, "Custo/par" e a aba Precificação viram 🔒 *valor restrito*.
- Telas de Pedidos/Fichas **ainda mostram botões de Criar/Editar** para esse usuário: o gate de ação por perfil entra na fase 2 (hoje só `useCan` por menu).

## 5. Verificação feita
- **Banco (somente leitura):** perfis/papéis/policies/colunas citados acima.
- **Teste em transação descartada** (`BEGIN … erro proposital`; confirmado depois que nada persistiu): migration inteira aplicada e testada com os JWT de **Thais** (consulta+produção+RH) e **Leonardo** (admin):
  - Thais: `perm_can_see_field('pedido.valor')` = **false**; `v_sale_orders_mascarado` → **0/118** totais visíveis; `v_technical_sheets_mascarada` → **0/81** preços; `v_service_orders_mascarada` → **0/5**; **não** consegue chamar `salvar_matriz_perfil` nem gravar direto em `permission_profile_grants`; não lê a auditoria.
  - Leonardo: vê **118/118**; consegue salvar a matriz (2 mudanças → 2 linhas de auditoria); **não** consegue editar o perfil Admin nem salvar sem motivo.
  - Exceção "permitir valor do pedido" para Thais → passa a ver 118/118.
  - As 8 tabelas novas ganharam `zz_bloqueio_operador_corte`; seed: 13 perfis · 13 módulos · 9 campos · 62 grants de módulo · 108 grants de campo.
  - ⚠ Na tabela base `sale_orders`, Thais **ainda lê `total` direto** — é exatamente a fase 3 (`REVOKE`) que fecha isso.
- **Código:** `tsc`, ESLint, tokens, aria, 13 testes do modelo + 6 do contrato da migration, e a suíte inteira.

---

## 6. Decisões que dependem do Leonardo
1. **Gerência/PCP vê valores?** Proposta: **não** (só Admin, como você pediu). Hoje o papel `gerente` vê valores e escreve em financeiro/OC. Se a Sandy ou outro gerente precisa ver, é só ligar na aba Valores.
2. **Comercial vê valor do pedido, preço de venda e comissão?** Proposta: sim (é o trabalho dele). Alternativa: só Admin e o representante vê o próprio.
3. **Financeiro e Compras como perfis novos** (valor de OC, títulos, tarifa de prestador). Existe alguém hoje nessas funções?
4. **Operador de corte passa a ver Pedidos e Referência (sem valores)?** Hoje ele não vê nada além do Modo corte. A proposta dá leitura sem valores; quer manter totalmente restrito?
5. **Consulta:** hoje vê valores e quase tudo. Proposta: leitura **sem** valores. Thais (consulta+produção+RH) deixaria de ver o valor dos pedidos.
6. **Quem aprova** (Pedido, Ficha, OC, OP, OS, Financeiro): Gerência aprova ficha/OP/OS; Compras aprova OC; Financeiro aprova financeiro. Admin aprova tudo. Confirma?
7. **Exclusão:** concordar com "só Admin exclui; o resto cancela com motivo e histórico", inclusive OS, OC e fichas (hoje qualquer aprovado apaga OS).
8. **Prestadores veem o próprio saldo?** Fora do escopo desta prévia (login de prestador não existe).
9. **Quando aplicar a fase 3** (revogar leitura direta dos valores): só depois das telas migradas; confirma a ordem?
10. **Os dois admins** acumulam 7–8 papéis. Com o modelo novo basta o papel `admin`; posso limpar os papéis redundantes **só quando você pedir** (não foi tocado).

## 8. Prints (iPhone 390×844 @2x, em /workspace/previa-permissoes/)

- Painel: `1-perfis-corte.png`, `1b…`, `1c-perfis-alterado.png`, `1d-revisar-salvar.png`, `1e-perfil-admin.png`, `2-matriz.png`, `2b-matriz-rolada.png`, `3-valores.png`, `3b-valores-2.png`, `4-usuarios-thais.png`, `5-historico.png`
- Matriz completa (desktop): `matriz-proposta-desktop.png`
- Antes × depois (perfil sem valores): `comparativo-t1-pedidos.png`, `comparativo-t2-ficha-detalhe.png`, `comparativo-t3-ficha-abas.png`, `comparativo-t4-ficha-precificacao.png`
