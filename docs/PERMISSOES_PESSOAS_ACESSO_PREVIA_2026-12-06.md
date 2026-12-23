# Pessoas e acesso — prévia v2 (06/12/2026)

PR rascunho **#839** (atualizado; flag `perm_v2` desligada por padrão; migration `20270106010000` **não aplicada**).
Dados reais lidos do banco só com SELECT ou com BEGIN…ROLLBACK. Nenhum usuário, permissão ou funcionário foi alterado.

## 1. Como está hoje (dados reais)

### Usuários do sistema (3)
| Pessoa | Papéis hoje | Último login | Uso nos últimos 60 dias | O que vê hoje |
|---|---|---|---|---|
| Leonardo | admin + 7 papéis | 06/12 (sessão ativa) | é quem grava tudo: 819 ações auditadas, 533 correções de ponto, 444 comandos de PV, 219 apontamentos, 125 fichas, 87 movimentos de estoque | tudo |
| Sandy | admin + 6 papéis | **02/06/2026 (187 dias)** | nenhuma sessão, nenhuma gravação | tudo (Administradora) |
| Thais | consulta + produção + rh | 01/12 (iPhone) | entra, mas **0 gravações**: só consulta | 19 telas escolhidas a dedo, com **excluir** em Ordens, NF-e, Fornecedores, Terceirizados, OC por PV e Etiquetas; vê R$ de pedido (o papel "consulta" libera) |

- **Não existe registro de quais telas cada um abre.** O uso acima sai do que cada um gravou. Para saber o uso real por tela, é preciso ligar um registro leve de acesso (decisão 6).
- As permissões da Thais usam **caminhos antigos** de tela (`/ajuste-estoque`, `/estoque/inventario`, `/estoque/qualidade`, `/grupos`, `/pcp`), que viraram abas/redirects do novo Estoque e da Gestão. Funcionam por mapeamento, mas confundem quem edita.

### Falhas de segurança (o banco libera mais que a tela)
Simulei o acesso da Thais direto pela API, com rollback:

| O que a Thais consegue ler pelo banco hoje | Quantidade |
|---|---|
| Salário de funcionários | 27 |
| Chave PIX de funcionários | 12 |
| Folhas de pagamento (`payroll_runs`) | 52 (a tela bloqueia a folha, o banco não) |
| Vales/adiantamentos | 15 |
| Valor total de pedidos | 121 |
| Preço de venda de fichas | 24 |
| Batidas de ponto de todos | 5.460 |

- `employees` (salário, CPF, PIX, R$/par) pode ser lido por **qualquer usuário aprovado**. `time_records` também.
- **74 policies `USING(true)`** (de 1.180; todas as 429 tabelas têm RLS). **8 delas liberam escrita** em 6 tabelas: `fuel_prices`, `goods_receipt_inspections`, `inventory_counts`, `inventory_count_items`, `production_alerts` e `time_studies`.
- Cerca de **100 tabelas com colunas de valor** podem ser lidas por qualquer aprovado.
- Nenhum usuário tem MFA. Há 0 operadores de corte cadastrados (`production_operator_scopes`).
- A conta parada da Sandy continua com poder de Administradora.

## 2. Cadastro de funcionários hoje
- **Tabelas:**
  - `employees`: 31 cadastros, 22 ativos e 9 inativos.
  - Ligadas a ela: `time_records` (ponto), `punch_device_map` (7), `payroll_runs` (52), `employee_advances`, `employee_absences`, `employee_skills`.
  - `employee_sector_allocation` está **vazia**.
  - `lgpd_consents` está com 0.
- **Telas:**
  - Funcionários fica em RH › Funcionários (`/rh?tab=funcionarios`).
  - Usuários do sistema ficam em Configurações › Usuários.
  - São **cadastros separados, sem ligação**.
- **Como as coisas se ligam hoje:**

| Ligação | Situação hoje |
|---|---|
| Funcionário ↔ usuário | **Não existe** (nenhuma coluna). "Thais Batista" (funcionária, Administrativo) e "Thais" (usuária) só batem pelo nome. |
| Funcionário ↔ setor | `department` é texto livre, fora da lista dos 15 setores. 9 ativos estão sem setor válido: 7 vazios + 2 com "Costura", que deveria ser "Costura Cabedal". Inativos têm "Produção", "Corte Palmilha" e "Comercial". |
| Funcionário ↔ relógio de ponto | Funciona pelo `external_id` + `time_records.employee_id`: 415 dias-batida em 60 dias, 19 pessoas, nenhuma batida órfã. 3 ativos estão **sem ID do relógio**: Rogerio, Jonathan e Jaqueline Lima. |
| Funcionário ↔ motor de horas / capacidade | O motor usa `sector_settings` (equipe e headcount digitados). Como `employee_sector_allocation` está vazia, o motor **não enxerga as pessoas reais**. |
| Funcionário ↔ produção | `production_pointings.operator_employee_id` está preenchido em 0 de 219 apontamentos, e `ficha_cartoes.montador_id` em 0. A produção não fica atribuída a ninguém. |
| Funcionário ↔ operador de corte | `production_operator_scopes` é por **usuário** e não tem relação com o funcionário (0 cadastrados). |

- **Cadastros incompletos (22 ativos):**
  - Sem CPF: 22 de 22.
  - Sem telefone: 19.
  - Sem cargo: 19.
  - Sem centro de custo: 22.
  - Sem jornada: 12 (4 deles são pagos por par).
  - Sem PIX: 14.
  - Sem ID do relógio: 3.
  - Salário 0 em mensalista: 1 (VITORIA).
  - Nenhum tem consentimento LGPD.
- **Inconsistências:**
  - 9 inativos estão sem data de demissão.
  - 2 inativos ainda têm ponto recente: Leandro (14 dias) e Admilson (3).
  - 5 ativos não têm nenhuma batida em 60 dias: Jaqueline Lima, Albana Socorro, Jonathan, Rogerio e Valmir. Os 3 montadores são pagos por par.
- **Duplicidades:** nenhuma com o mesmo nome, CPF ou ID do relógio. Vale conferir "VITORIA" (admissão 01/11, salário 0) e "vitoria kelly" (admissão 04/12).

## 3. Proposta
**Cada usuário recebe 1 perfil pronto + os setores em que trabalha.** Exceções por pessoa (permitir/negar uma tela) só quando precisar. "Negar" vence.

| Perfil | Para quem | iPhone |
|---|---|---|
| Administrador | tudo, inclusive R$, usuários e permissões | completo |
| Gerência | toca a fábrica: produção, estoque, compras, pedidos; **sem R$** | completo |
| Comercial | pedidos e clientes, **com** valor do pedido e preço de venda | completo |
| Financeiro | contas, NF-e, compras, folha; **vê R$** | completo |
| Administrativo / RH | cadastro de funcionários e ponto; **sem salário e sem folha** | completo |
| Encarregado de setor | lança e corrige a produção dos **seus setores**, vê o ponto da equipe | **só operacional** |
| Operador de setor | só lança a produção do próprio setor | **só operacional** |
| Corte | modo corte da Gestão, só nos setores de corte | **só operacional** |
| Consulta | só olha: pedidos, fichas, produção, estoque; sem R$ | completo |

### Matriz (V ver · L lançar · E editar · X excluir/cancelar · $ ver R$)
| Tela | Admin | Gerência | Comercial | Financ. | Adm/RH | Encarr. | Operador | Corte | Consulta |
|---|---|---|---|---|---|---|---|---|---|
| Painel e A fazer | V | V | V | V | V | V | V | — | V |
| Pedidos de venda | VLEX$ | VLE | VLE$ | V$ | — | — | — | — | V |
| Clientes e fornecedores | VLEX | VLE | VLE | VLE | V | — | — | — | — |
| Fichas técnicas | VLEX$ | VLE | V$ | V | — | V | — | — | V |
| Gestão da produção | VLEX | VLEX | — | — | — | VLE | VL | VL | V |
| Talões e OP | VLEX | VLEX | V | — | — | VL | V | — | V |
| Planejamento (Motor) | VE | VE | — | — | — | — | — | — | V |
| Ateliê e prestadores | VLEX$ | VLE | — | V$ | — | — | — | — | — |
| Estoque | VLEX$ | VLEX | V | V$ | — | VL | — | — | V |
| Solados e Injeção | VLEX | VLEX | — | — | — | VL | — | — | V |
| Compras e OC | VLEX$ | VLE | — | VLE$ | — | — | — | — | V |
| Expedição e etiquetas | VLEX | VLE | V | — | V | V | — | — | V |
| NF-e | VLEX$ | — | — | VLEX$ | — | — | — | — | — |
| Financeiro | VLEX$ | — | — | VLEX$ | — | — | — | — | — |
| Funcionários | VLEX$ | V | — | V$ | VLE | — | — | — | — |
| Ponto e horas | VLEX | V | — | — | VLEX | V | — | — | — |
| Folha e pagamentos | VLEX$ | — | — | VLE$ | — | — | — | — | — |
| Usuários e permissões | VLEX | — | — | — | — | — | — | — | — |

- "Só operacional" no iPhone: Painel, Gestão, Talões, Estoque, Solados e Expedição. As telas de análise ficam para o iPad e o computador.
- O estoque mínimo de Solados/Injeção continua só do Admin, como no #870.
- Excluir = cancelar com histórico. Nada some.

### Tela única "Pessoas e acesso" (Configurações, atrás da flag)
- **Pessoas:** todos os funcionários e usuários numa lista só, agrupada por setor.
  - No topo, um painel de saúde com ativos, quem tem acesso, cadastros incompletos e alertas (conta parada, inativo batendo ponto, setor inválido, vínculo a confirmar).
  - Ao tocar numa pessoa aparecem o cadastro, os dados pessoais e de pagamento (só "preenchido/falta"; o valor fica trancado para quem não é Financeiro/Admin) e o **acesso ao sistema** (liga/desliga, perfil, setores, "o que vai ver" e o modo do iPhone).
  - O botão **Novo** cria o funcionário já com acesso opcional.
- **Perfis:** a matriz por perfil, com botões de 48px, copiar de outro perfil e voltar ao padrão.
- **Matriz:** visão geral.
- **Histórico:** quem mudou o quê, quando e por quê. O motivo é obrigatório.

### Banco (migration 20270106010000, não aplicada; testada com ROLLBACK)
- **Tabelas novas:**
  - `permission_profiles`, `permission_screens`, `permission_fields`, `permission_profile_grants`.
  - `user_access` (perfil + setores, com "suspender" sem apagar), `permission_user_overrides`, `permission_audit_log`.
  - Todas com RLS, só leitura direta, e `aplicar_bloqueio_operador_corte()` no fim.
- **`employees.user_id`** (opcional e único): liga a pessoa ao login.
- **Funções:**
  - `perm_can`, `perm_can_see_field`, `minhas_permissoes()`.
  - `pessoas_diretorio()`: devolve só indicadores, nunca o salário, CPF ou PIX.
  - `salvar_matriz_perfil`, `salvar_acesso_usuario` (não deixa mudar o próprio acesso e exige setor para Encarregado/Operador/Corte), `salvar_excecao_usuario`, `vincular_funcionario_usuario`.
- **Views mascaradas:** pedidos, itens, fichas, OS, OC, itens de OC e **`v_employees_mascarado`** (salário, diária, R$/par, PIX, CPF).
- **Resultado da simulação:**
  - Pela view, a Thais vê **0** salários, 0 totais de PV e 0 preços de ficha. Você vê 27 salários e 121 totais.
  - O diretório devolve 33 linhas sem nenhum valor.
  - A Thais não consegue salvar a matriz nem inserir direto.
  - O Admin não edita o próprio perfil nem salva sem motivo.
  - Depois de virar Encarregado (Montagem), a Thais deixa de ver o diretório.
  - As 7 tabelas novas recebem o bloqueio do corte.
  - Ressalva: até a fase 3 a tabela-base `employees` continua aberta (27 salários).

## 4. Quem é cada usuário real → perfil sugerido
| Usuário | Hoje | Sugerido |
|---|---|---|
| Leonardo | admin + 7 | **Administrador** |
| Sandy | admin + 6, parada desde 02/06 | **Suspender** (sem apagar) até voltar. Quando voltar: Administrador ou Gerência. |
| Thais (= funcionária Thais Batista, Administrativo) | consulta + produção + rh, 19 telas | **Administrativo / RH**, ligada ao cadastro da Thais Batista |

Os 22 funcionários ativos não têm acesso, e continuam assim até você decidir. Exemplo de próximo passo: encarregados de setor com o perfil Encarregado no iPhone.

## 5. Prints (em /workspace/previa-permissoes/v2/)
- **iPhone 390×844:**
  - `iphone-1-pessoas`, `iphone-2-lista`
  - `iphone-3-thais`, `iphone-3b-thais-acesso`
  - `iphone-4-gisele-acesso` (exemplo: dar acesso de Operador do Aviamento)
  - `iphone-5-novo`, `iphone-6-incompletos`
  - `iphone-7-perfil-encarregado`, `iphone-7b-encarregado-telas`, `iphone-7c-perfil-comercial`
  - `iphone-8-alterado`, `iphone-9-revisar`
  - `iphone-10-matriz`, `iphone-11-historico`
- **iPad retrato:** `ipad-retrato-1-pessoas`, `ipad-retrato-2-perfis`, `ipad-retrato-3-matriz`
- **iPad paisagem:** `ipad-paisagem-1-pessoas` (lista + detalhe lado a lado), `ipad-paisagem-2-perfis`, `ipad-paisagem-3-matriz`
- **Computador:** `desktop-1-pessoas`, `desktop-2-matriz-completa`
- **Antes × depois (Thais em RH › Funcionários):** `comparativo-thais-funcionarios.png`, `comparativo-thais-funcionarios-lista.png`. **Os salários nesses prints são fictícios (R$ 1.234,56 cada).**
