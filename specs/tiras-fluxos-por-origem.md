# Tiras — fluxo por origem (Revisão 3, grill de 10/10/2026, noite)

> **Vence** `tiras-redesenho.md` (Revisão 2, R1–R14) onde divergir.
> Já em produção: E1 (cópia de PV), E2 (consumo/Setor de Tiras) e Fatia 1 (origem no PV).

## Três origens, padrão por tipo no catálogo (Q28)

Confirmado pelo dono em 07/12/2026: a OS de tira de prestador é **automática**.
O motor artesanal abre a OS Pendente em `ensure_strap_production_contribution`
quando a receita tem `executor_type = 'contractor'`. A overlock 5 mm mantém a
OS interna do pseudo-prestador FÁBRICA, para custo. Rendimento oficial da meia
cana: **52 m** de tira por metro de napa.

| Tipo de tira | Origem padrão | OS e estoque |
|---|---|---|
| **TIRA OVERLOCK 5MM** | **Fábrica** | OS interna (FÁBRICA) para custo. No Ateliê: **Produzido** e **Reservar estoque**. A napa sai do estoque por esse lançamento. |
| Demais tiras de napa | **Prestador** | A OS nasce no motor. O card mostra **OS automática: OS-xxxxx** e abre essa OS. Não gera uma segunda. |
| Strass | **Comprar pronto** | OC da tira (Revisão 2, R9–R11) |

O PV troca a origem só na exceção (R2 continua valendo).

Prestador e preço das chatas ainda serão definidos. A trava nova da receita
(fábrica só com `origem_padrao = sempre_fabrica`, contractor com custo maior
que zero, prestador FÁBRICA só na overlock 5 mm) vale no INSERT da versão nova,
para não derrubar a receita vigente.

## Decisões

| # | Decisão |
|---|---|
| Q29 | A Overlock 5 mm aparece na aba **Tiras** do Ateliê (não vira etapa da OP). |
| Q35 | **Sem processo automático** para a Overlock: ela só aparece no Ateliê. |
| Q36 | A napa da Overlock só sai do estoque quando o usuário clica **"Debitar napa"** no Ateliê. **A OP deixa de reservar e de debitar napa de qualquer tira.** |
| Q30 | Prestador: o sistema gera **em rascunho** a **OC da napa** (fornecedor de napa, entrega no prestador) e a **OS de mão de obra** do prestador. Nenhuma das duas mexe em estoque. |
| Q31 | A tira que volta do prestador **não entra no estoque**: só marca "recebida" naquele PV. |
| Q32 | Custo do par = napa comprada + mão de obra do prestador (R$/m). |
| Q33 | As reservas de napa de tiras nos PVs abertos são **liberadas** (a napa de prestador nunca sai do estoque, e a Overlock só sai pelo Ateliê). |
| Q34 | As 38 OS de prestador antigas (mai–jul/2026) **já foram pagas**: viram **Concluída só como registro**, sem conta a pagar (pular `tg_create_ap_for_service_order`) e sem movimentar estoque. |

### Confirmado em 07/12/2026
- A OS de prestador **não** depende de botão no Ateliê. Nasce Pendente no motor.
- O Ateliê deixa de oferecer "Gerar OS" para o prestador. Se o motor já criou a
  OS, gerar outra é recusado.
- A overlock continua com lançamento manual no Ateliê (Produzido / Reservar estoque).

## Fatias (substitui as da Revisão 2)
2. **Aba Tiras no Ateliê:**
   - lista por PV, a partir do PV Aprovado, de: Overlock (botão Debitar napa), Prestador (botão Gerar OC da napa e OS; marcar Recebida) e Comprar pronto (só leitura);
   - a OP para de reservar e debitar napa de tira, e as reservas abertas são liberadas;
   - as 38 OS antigas são fechadas.
3. **OC automática do Comprar pronto** + reserva da tira pronta na OP.
4. **Limpeza.**
