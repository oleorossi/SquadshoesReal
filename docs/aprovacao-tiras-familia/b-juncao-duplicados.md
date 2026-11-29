# (b) Junção de SKUs duplicados — lista para aprovação

NÃO aplicar sem conferir esta lista. Cada linha é uma combinação grupo + cor canônica com mais de um produto ativo. O destino é o SKU canônico (nome `GRUPO · NAPA · COR`); a origem é o SKU legado ou o item “órfão” (napa nula ou Sudani, quando conta como Soft).

Saldos lidos em 29/11/2026 (America/Sao_Paulo). Há divergência `quantity` vs `current_stock` em vários itens — a junção precisa transferir o saldo real dos dois campos, reservas e referências (demandas/OC se houver), e só então desativar a origem.

**Off White Sudani conta como Napa Soft (d):** TRLK-04 (4 m) → `168df73d-…` TIRA OVERLOCK 5 mm · NAPA SOFT · OFF WHITE.

## Juntar (proposto)

| # | Grupo · cor | Origem (SKU, napa, qty / current_stock) | Destino (SKU, napa, qty / current_stock) | Notas |
|---|---|---|---|---|
| 1 | TIRA OVERLOCK 5MM · ROSADO | TRLK-02 `4e76ea30-…` sem napa, **50 / 50 m** | `1ae373ab-…` NAPA SOFT, 0 / 0 | |
| 2 | TIRA OVERLOCK 5MM · PRETO | OVL `b7c4f333-…` sem napa, 0 / **50 m** | `550093fe-…` NAPA SOFT, 0 / 0 | saldo só em current_stock |
| 3 | TIRA OVERLOCK 5MM · OFF WHITE | TRLK-04 `b46cd0dc-…` NAPA SUDANI, 0 / **4 m** | `168df73d-…` NAPA SOFT, 0 / 0 | **(d) Sudani = Soft** |
| 4 | TIRA OVERLOCK 5MM · NEW WHISKY | TRLK-01 `73c1fabc-…` sem napa, **100 / 100 m** | `712ebcbd-…` NAPA SOFT, 0 / 0 | |
| 5 | TIRA OVERLOCK 5MM · COGUMELO | TRLK-05 `5e09e941-…` NAPA SUDANI, 0 / **100 m** | `c2ea3023-…` nome Soft (napa nula), 0 / 0 | Sudani → Soft; destino precisa ganhar `strap_base_group_id` = Napa Soft |
| 6 | TIRA OVERLOCK 5MM · AMARELO | LIMONCELLO `9afb4983-…` sem napa, 0 / **12 m** | `56451f61-…` NAPA SOFT, 0 / 0 | |
| 7 | TIRA OVERLOCK 5MM · ADOCICADO | TRLK-ADOC `790000c2-…` sem napa, 0 / **1 m** | `f7458fe9-…` NAPA SOFT, 0 / 0 | |
| 8 | TIRA OVERLOCK 5MM · PRATA | TRLK-PRAT `828e894d-…` sem napa, **1 / 1 m** | `0311b689-…` GLOW METALIC, 0 / 0 | cor metálica → Glow |
| 9 | TIRA OVERLOCK 5MM · ROSE | TRLK-ROSE `93e52157-…` sem napa, **1 / 1 m** | `f2b60756-…` NAPA SOFT, 0 / 0 | |
| 10 | TIRA OVERLOCK 5MM · VERDE | TRLK-VERD `b1968664-…` sem napa, 0 / **1 m** | `abeeac19-…` NAPA SOFT, 0 / 0 | |
| 11 | TIRA OVERLOCK 5MM · OURO LIGHT | TRLK-OURO `de772261-…` sem napa, 0 / 0 | `09bed8a5-…` GLOW METALIC, 0 / 0 | |
| 12 | TIRA OVERLOCK 5MM · CHAMPAGNE | TP-D959… `606ecb15-…` napa nula, 0 / 0 | `ad95406a-…` GLOW METALIC, 0 / 0 | mesmo nome canônico; ficar com o que tem napa Glow |
| 13 | TIRA CHATA 8MM · OURO LIGHT | TIRACH-COBR-OURO `644bc7b3-…` sem napa, 0 / **100 m** | `25c8addc-…` GLOW METALIC, 0 / 0 | |
| 14 | TIRA CHATA 8MM · COBRE | TIRACH-COBR-P8KJ00 `1e6aaed0-…` sem napa, 0 / **1 m** | `d1a7842d-…` GLOW METALIC, 0 / 0 | |
| 15 | TIRA CHATA COSTURADA 11MM · CHAMPAGNE | TIRACH-PRET-CHAM `cdc04494-…` sem napa, **1 / 1 m** | `7c405df1-…` GLOW METALIC, 0 / 0 | |
| 16 | TIRA CHATA COSTURADA 11MM · COBRE | TIRACH-PRET-COBR `4e4746da-…` sem napa, 0 / 0 | `95f88159-…` GLOW METALIC, 0 / 0 | |
| 17 | TIRA CHATA 8MM · PRETO | TIRACH-8MM-PRET `7c1bc110-…` sem napa, 0 / 0 | `fe1fbed9-…` NAPA SOFT, 0 / 0 | |
| 18 | TIRA CHATA 8MM · ROSADO | TIRACH-8MM-ROSA `9558616f-…` sem napa, 0 / 0 | `46d7873d-…` NAPA SOFT, 0 / 0 | |
| 19 | TIRA CHATA 8MM · CHAMPAGNE | TP-3EA6… `917cb036-…` napa nula, 0 / 0 | `33b0d9fe-…` GLOW METALIC, 0 / 0 | |
| 20 | Meia Cana 10mm · CAPUCCINO | M-CAPUCCIN `2339edca-…` sem napa, 0 / 0 | `86917e5e-…` NAPA SOFT, 0 / 0 | |
| 21 | Meia Cana 10mm · OFF WHITE | M-OFFWHITE `e0056910-…` sem napa, 0 / 0 | `683becbe-…` NAPA SOFT, 0 / 0 | |
| 22 | ELÁSTICO FORRADO 7MM · CAPUCCINO | `f14d4adb-…` nome Soft mas napa nula, 0 / 0 | *ver REVISAR #23?* Destino sugerido: manter o Soft-nomeado e só preencher napa Soft — o outro item é Madrid (napa distinta) | ver REVISAR |
| 23 | ELÁSTICO FORRADO 7MM · ROCHA | `22aef772-…` nome Soft mas napa nula, 0 / 0 | preencher napa Soft no próprio item; não juntar com Madrid | ver REVISAR |

## REVISAR — napas distintas (não juntar automaticamente)

| # | Grupo · cor | Itens (não fundir sem decisão) |
|---|---|---|
| 24 | ELÁSTICO FORRADO 7MM · OFF WHITE | Madrid `53883f80-…` 0/0 **e** Soft `1e83c194-…` 0/0 — napas diferentes |
| 25 | ELÁSTICO FORRADO 7MM · CAPUCCINO | Madrid `00502097-…` 0/0 **e** Soft-nomeado sem napa `f14d4adb-…` 0/0 |
| 26 | ELÁSTICO FORRADO 7MM · ROCHA | Madrid `ca0ced80-…` 0/0 **e** Soft-nomeado sem napa `22aef772-…` 0/0 |
| 27 | TIRA CHATA 8MM · CAPUCCINO | legado TIRACH-8MM-CAPU `8b1c453f-…` 0/0 **e** Madrid `244475c4-…` 0/0 — não há Soft desta cor |
| 28 | TIRA CHATA 8MM · ROCHA | legado TIRACH-8MM-ROCH `3c3b90b7-…` 0/0 **e** Madrid `f84c21e5-…` 0/0 — não há Soft desta cor |
| 29 | TIRA CHATA 8MM · OFF WHITE (4 itens) | Soft `7a47b199-…` 0/0 (destino canônico); Sudani `57123283-…` 0/0 (juntar no Soft, mesmo espírito de (d)); Madrid `6c7b804e-…` 0/0 (**REVISAR**); Roots-nomeado sem napa `7b568e88-…` 0/0 (juntar no Soft ou revisar) |
| 30 | TIRA OVERLOCK 5MM · COBRE | Glow+Massabox `4da0dab0-…` 0/0 **e** Glow `811b5eec-…` 0/0 — napas diferentes |

Os itens 24–30 fazem parte das 28 combinações grupo+cor. A proposta segura é juntar só legado-sem-napa ou Sudani no canônico Soft/Glow; **não** fundir Madrid com Soft, nem Glow+Massabox com Glow, sem decisão pontual.

UUIDs completos das junções propostas (origem → destino):

```
4e76ea30-cb1c-4098-ae49-c98f9f679a02 → 1ae373ab-0289-4389-9e72-2396fc7347c8   (TRLK-02 50 m)
b7c4f333-d422-428b-a53f-0645f1dd3efc → 550093fe-51ac-4d6d-985e-0ac6a0dc7bb1   (OVL 50 m)
b46cd0dc-1a85-4330-ab72-0bb8a4329cfc → 168df73d-dc4a-4234-8130-faaf2fe62160   (TRLK-04 4 m, Sudani→Soft)
73c1fabc-b060-454a-8228-890458a5542f → 712ebcbd-a581-4d42-9706-622788d002db   (TRLK-01 100 m)
5e09e941-7552-408e-bcf9-de143c389d77 → c2ea3023-93a7-4d18-8dd0-5c12a010db99   (TRLK-05 100 m)
9afb4983-eca7-44f3-8340-a45418b3e604 → 56451f61-ebfa-45e8-81cf-f5a1618e175a   (LIMONCELLO 12 m)
790000c2-d772-4da8-a497-cd7407c7540a → f7458fe9-3f63-40ae-9cd4-20716323c2c0   (TRLK-ADOC 1 m)
828e894d-8713-4cff-a94c-577f42f6da42 → 0311b689-617e-42f2-9872-b553b57dff0b   (TRLK-PRAT 1 m)
93e52157-705f-4073-ae44-3784d318c3f2 → f2b60756-2c82-4841-b197-9c88ea0cecb5   (TRLK-ROSE 1 m)
b1968664-bafe-417a-b361-2ec1b57a5917 → abeeac19-c6e3-4544-9546-78e4c71012ef   (TRLK-VERD 1 m)
de772261-c1a4-43e7-a44b-dbd966dadfca → 09bed8a5-bf99-4c96-a74e-d1a855e9cf81   (TRLK-OURO)
606ecb15-c30a-43e3-b4dd-93ef2afce943 → ad95406a-46c5-4b91-a3ea-481e0cdd78bd   (TP Champagne overlock)
644bc7b3-5650-4955-9ad1-5818fd1ea328 → 25c8addc-bc46-4eb4-b5e2-cdb01e93de0b   (TIRACH-COBR-OURO 100 m)
1e6aaed0-575f-4ebc-bb40-6c0becdf46f9 → d1a7842d-c47e-4ff2-ae08-d59f3ecfc910   (TIRACH-COBR-P8KJ00 1 m)
cdc04494-8c58-4a12-aa0b-22e72f8e3aec → 7c405df1-8f43-4ee6-9871-f3c00269cfca   (TIRACH-PRET-CHAM 1 m)
4e4746da-48f3-4365-90e6-fcad535bcc19 → 95f88159-3771-4333-91ee-98ace61f3cbe   (TIRACH-PRET-COBR)
7c1bc110-39d2-4ae3-85b1-56e0630717d2 → fe1fbed9-0e5b-4bb8-8cba-0504fa709506
9558616f-6691-4e95-ae62-fd313fd6cabd → 46d7873d-98fb-4d41-b4c7-2e5cca8dc646
917cb036-5ef9-4230-b85d-7e24ed7b03ce → 33b0d9fe-7106-4af3-ba1d-6a09d1cb71ff
2339edca-98e1-49c5-8fe1-48b30b662172 → 86917e5e-1166-4840-8ec5-1774b70a55e8
e0056910-bb9c-4c33-9185-e70bb38f64c0 → 683becbe-4d6b-415e-afe6-f1a08f76c976
```

Não há script de movimentação de saldo neste pacote: a junção só avança com esta lista aprovada e um plano de transferência (quantity, current_stock, reservas, demandas) item a item.
