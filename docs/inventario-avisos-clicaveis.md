# Inventário de avisos do SquadShoes

Levantamento dos avisos, alertas, selos e pendências que pedem ação do usuário, e o destino de solução usado neste PR (avisos clicáveis).

Legenda do estado:
- **Clicável (novo)** — a linha inteira abre a tela de solução já filtrada, com retorno à origem.
- **Clicável (já existia, melhorado)** — já ia para alguma tela; agora com deep link e/ou Voltar.
- **Clicável (já existia)** — já abria a solução; não foi preciso mudar o destino.
- **Sem tela de solução** — o aviso informa, mas ainda não há tela/fluxo para resolver; proposta no final.

## Pedidos

| ID | Onde aparece | Texto típico | Tela/ação que resolve | Estado | Deep link |
|---|---|---|---|---|---|
| PV-CABEDAL-HOLD | Pedido aberto (computador, iPad e celular), card Aguardando cabedal | `SP143 · NATURAL — Ateliê — aviamento ainda sem recebimento (0/960)` | Receber o cabedal no Ateliê, no item/setor do aviso | Clicável (novo) | `/terceirizados?tab=receber&pedido=PV-00255&ref=SP143&cor=NATURAL&item=…&setor=aviamento&acao=receber` |
| PV-CABEDAL-HOLD-OFF | Mesmo painel | `SP143 · OFF WHITE … (0/1200)` | Idem, na cor Off White | Clicável (novo) | mesmo padrão, `cor=OFF WHITE` |
| PV-CABEDAL-FOOTER | Rodapé do painel | Abrir o recebimento no Ateliê | Aba Receber do pedido | Clicável (novo) | `/terceirizados?tab=receber&pedido=PV-00255&acao=receber` |
| PV-CABEDAL-BADGE | Selo Ateliê (N) na lista de pedidos | Cabedal ainda no Ateliê + linhas por item | Receber o item no Ateliê | Clicável (novo) | `avisoAtelieFromHold` por linha |
| PV-AGUARDANDO | Status / filtro Aguardando Cabedal | O pedido está aprovado, mas o cabedal complexo ainda não voltou | Gerar ordens no próprio painel; receber no Ateliê | Clicável (novo) nas linhas | — |
| PV-READINESS | Diálogo de pendências ao aprovar/promover o PV | Tiras desatualizadas, variação de material, preço zero, etc. | Ficha técnica da referência | Clicável (já existia, melhorado) | `/fichas-tecnicas?ref=<id>` |
| PV-PESO | Chip de peso incompleto (pedido, manifesto, MDF-e, entregas) | Peso incompleto: N fichas sem cadastro | Ficha técnica, aba de produção, campo de peso | Clicável (já existia, melhorado) | `/fichas-tecnicas?ref=<id>&tab=production&focus=peso` |
| PV-RASCUNHO | Painel A fazer / lista | Rascunho ainda não aprovado / falha ao ir para produção | Pedido | Clicável (já existia, melhorado) | `/sales?pv=<id>` + returnTo |

## Produção e talões

| ID | Onde aparece | Texto típico | Tela/ação que resolve | Estado | Deep link |
|---|---|---|---|---|---|
| TAL-REMESSA | Talões · Remessa · OS | Talão na rua / a enviar | Aba Remessa já posicionada no talão/OP | Clicável (novo destino) | `/producao/taloes?pv=PV-00255&aba=os&op=…&talao=1&acao=receber` |
| TAL-MONTAGEM | Talões · Montagem | Casar palmilha, solado e cabedal | Aba Montagem do pedido | Clicável (destino pronto) | `/producao/taloes?pv=…&aba=montagem` |
| TAL-ATRASO | Talões · Gerenciamento | OP atrasada, talão aberto, meta da semana | Relatório semanal (consulta) | Clicável (já existia na tela) | `/producao/taloes?aba=gerenciamento` |
| TAL-SEM-FOTO | Ficha impressa e cards de talão | Sem foto da sandália / cor usa foto da ref | Ficha técnica, aba de fotos, cor | Destino pronto; alerta impresso não é tocável | `/fichas-tecnicas?ref=<id>&tab=media&cor=` |
| OP-STALE | Sino de notificações | OP em produção há mais de 15 dias | Lista de OPs | Clicável (já existia, melhorado) | `/orders` |
| GARGALO | Sino | Gargalo crítico / setor perto da saturação | Análises · gargalos | Clicável (já existia, melhorado) | `/producao/analises?view=gargalos` |
| SETOR-NOVO | Sino | Novo trabalho em Corte/Costura/… | Apontamento do setor | Clicável (já existia, melhorado) | `/producao/apontamento?sub=corte` |

## Ateliê / OS

| ID | Onde aparece | Texto típico | Tela/ação que resolve | Estado | Deep link |
|---|---|---|---|---|---|
| AT-RECEBER | Aba Receber (destino dos avisos de cabedal) | Saldo a receber; se o item ainda não está na rua, avisa e aponta o Corte | Formulário de recebimento parcial/total já aberto | Clicável (novo) | query `acao=receber` |
| AT-CORTE | Aba Corte | Aguardando corte / kit pendente / pronto para envio | Enviar a remessa no Corte | Destino inferido pelo texto do aviso | `tab=corte&acao=enviar` |
| AT-TIRAS | A fazer | Tiras do Ateliê pendentes | Aba Tiras do Ateliê | Clicável (já existia) | `/atelie?view=tiras&pedido=` (redireciona ao hub) |
| OS-PRESTADOR | Terceirizados · rua | OS na rua, atraso de volta | Acompanhar/receber na rua ou Receber | Clicável em parte (OS ativas) | `/terceirizados?tab=rua` |

## Estoque

| ID | Onde aparece | Texto típico | Tela/ação que resolve | Estado | Deep link |
|---|---|---|---|---|---|
| EST-ALERTAS | Estoque · alertas | Saldo zerado (o mínimo foi removido) | Consulta de saldo / compra sob demanda de PV | Clicável (já existia) | `/estoque?tab=alerts` |
| EST-PEND-MATERIAL | Compras · pendências de material | Material faltando no PV, sem OC ou em compra | Pendências de material / OC | Clicável (já existia) | `/compras/pendencias-material` |
| EST-SEM-FORNECEDOR | Geração de OC | Item sem fornecedor cai em “A definir” | Cadastro do fornecedor do material | Clicável em parte (aviso no diálogo) | grupo/produto |

## OCs / compras

| ID | Onde aparece | Texto típico | Tela/ação que resolve | Estado | Deep link |
|---|---|---|---|---|---|
| OC-APROVAR | A fazer e sino | A OC ainda precisa da sua aprovação | Abrir a OC | Clicável (já existia, melhorado) | `/purchase-orders?q=OC-…&open=<id>` |
| OC-RASCUNHO | A fazer | OCs em rascunho/sugerida | Lista filtrada | Clicável (já existia) | `/purchase-orders?status=draft,suggested` |
| OC-TIRAS | Sino (admin) | OC automática de tira pronta | Aprovação de OCs de tira | Clicável (já existia) | `/admin/aprovacao-ordens-compra` |

## Fichas técnicas / cadastro

| ID | Onde aparece | Texto típico | Tela/ação que resolve | Estado | Deep link |
|---|---|---|---|---|---|
| FT-TIRAS | Pendências do PV / auditoria da ficha | Tiras desatualizadas | Ficha, aba de aviamento/tiras | Clicável (já existia, melhorado) | `/fichas-tecnicas?ref=<id>&tab=range-aviamento` (quando o diálogo já aponta a ficha) |
| FT-VARIACAO | Idem | Sem variação de material (DS22, EC23, I100, etc.) | Ficha, aba de variantes | Clicável (já existia, melhorado) | `?tab=variants` |
| FT-PRECO-ZERO | Idem | Preço zero (ex.: SP117 Ouro Light) | Ficha, aba de custos | Clicável (já existia, melhorado) | `?tab=costs` |
| FT-SEM-COR | Cadastro da referência | Referência sem nenhuma cor | Pedido usa a cor; fotos por cor na ficha | Destino parcial | `?tab=media` |
| FT-SEM-FOTO | Talões, etiquetas, catálogo | Sem foto / cor sem foto específica | Ficha, aba de fotos, cor | Destino pronto | `?tab=media&cor=` |
| FT-GRADE-INVALIDA | Criação de item do PV | Grade inválida (não fecha 12/15/18) | Corrigir a grade no próprio item do pedido | Já é o formulário do PV | item do pedido |
| FT-AUDITORIA | Painel de auditoria das fichas | Pendências de prontidão industrial | Abrir a ficha | Clicável (já existia) | `/fichas-tecnicas?ref=` |

## Financeiro, motor e início

| ID | Onde aparece | Texto típico | Tela/ação que resolve | Estado | Deep link |
|---|---|---|---|---|---|
| FIN-PAGAR | Sino e financeiro | Contas a pagar vencidas | Financeiro, a pagar, vencidos | Clicável (já existia, melhorado) | `/financeiro?tab=payable&status=overdue` |
| FIN-RECEBER | Sino | Contas a receber vencidas | Financeiro, a receber, vencidos | Clicável (já existia, melhorado) | `/financeiro?tab=receivable&status=overdue` |
| A-FAZER | Início · A fazer | Prazos, cabedal, OC, rascunhos, etc. | Já abria o link; agora volta para A fazer | Clicável (já existia, melhorado) | returnTo=/a-fazer |
| MOTOR-PRAZO | Ateliê · resumo do motor | Setor que espera o cabedal, capacidade | Configuração do motor (somente admin) | Informativo; flags do motor continuam desligadas | `/motor?tab=prazos` |
| CRM | Sino | Contato CRM atrasado / hoje | CRM | Clicável (já existia) | `/crm` (ainda sem o contato específico) |
| RH-ADIANT | Sino | Adiantamentos em aberto | RH · folha | Clicável (já existia) | `/rh?tab=folha` |

## Avisos que ainda não têm tela de solução (proposta)

| Aviso | Proposta |
|---|---|
| Referência ativa sem nenhuma cor cadastrada | Tela de cadastro de cores da referência (hoje a cor entra no PV). Enquanto isso, o aviso deve abrir a ficha em Fotos por cor. |
| Grade cadastrada inválida no produto (DS20 New Whisky, G01 Dália) | Editor da curva/grade padrão da referência, com a regra 12/15/18 visível. |
| Motor desligado (`auto_motor_enabled` e `urgent_release_without_material` ficam false) | Não abrir tela de religar o motor por um aviso. Só o admin no Motor, com confirmação do dono. |
| Sequências puladas (PV, OP, OS) depois de teste | Não há tela: é efeito da sequência do banco. Só relatório/auditoria. |
| DashboardAlerts (legado, pouco usado) | Mensagens soltas, sem `href`. Ou aposentar, ou passar a usar o mesmo catálogo do sino e do A fazer. |
| Sino de CRM e OPs atrasadas | Aprofundar o deep link: `/crm?contato=` e `/orders?q=OP-…` / `/producao/taloes?op=`. |

Nada deste inventário grava no banco. Os destinos são só navegação e formulários que o usuário confirma.
