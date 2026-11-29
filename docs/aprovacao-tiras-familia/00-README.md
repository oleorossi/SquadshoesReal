# Pacote de aprovação — tiras (família, junção e origem)

**Não aplicar sozinho.** Este pacote não entra na migration `20270101067600` (essa só entrega código, mapa Hub↔grupo, trigger de validação, índice e drain). Qualquer SQL aqui mexe em ficha real, saldo potencial ou flags de grupo e depende da aprovação explícita do Leonardo.

Regras de segurança:

- Não tocar em `PV-00249`, `PV-00251` nem `LOTE-00004`.
- Não ligar `auto_motor_enabled` nem `urgent_release_without_material`.
- Não criar OC.
- Conferir o efeito (lista abaixo) **antes** do COMMIT.

## Conteúdo

| Arquivo | O quê | Efeito principal |
|---|---|---|
| `a-preencher-familia-fichas.sql` | Preenche o grupo/família nas fichas I701, S33 e SP143 | I701 em PV-00250 passa a resolver **386,4 m**. SP143 também está no **PV-00255** (aberto). |
| `b-juncao-duplicados.md` | Lista origem → destino das 28 combinações grupo+cor, com saldos | Só junta depois da lista conferida. Casos com napa distinta estão marcados **REVISAR**. |
| `c-origem-comprar-pronto.sql` | `strap_origin='comprar_pronto'` (e `strap_uses_napa=false`) em Elástico Especial G 20/25/30 mm e Tira chata 16 mm | Dado real; não vai na migration automática. |
| `higiene-dead-letter-e-demandas.md` | Arquivo de higiene (dead_letter → cancelled com nota; demandas superseded) | Sem efeito em saldo/OC. Não apaga demanda referenciada. |

## (d) Off White Sudani conta como Napa Soft

A junção inclui **TRLK-04** (4 m em `current_stock`, napa Sudani) → `TIRA OVERLOCK 5 mm · NAPA SOFT · OFF WHITE` (`168df73d-dc4a-4234-8130-faaf2fe62160`).

## Observação de saldo

Vários SKUs antigos têm `quantity = 0` e `current_stock > 0` (ex.: TRLK-04 4 m, OVL 50 m, LIMONCELLO 12 m, TIRACH-COBR-OURO 100 m). O resolver usa `products.quantity`. A junção precisa transferir o saldo real (os dois campos) para o destino.
