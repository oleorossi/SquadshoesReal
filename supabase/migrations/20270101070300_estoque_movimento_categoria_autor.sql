-- Estoque · motivo por categoria, autor obrigatório no movimento manual e
-- diagnóstico quantity × current_stock. Aprovado por Leonardo (t214s1622, item 4).
-- NÃO altera saldo nenhum: a unificação de quantity/current_stock espera a
-- decisão dele sobre os materiais divergentes (ver v_stock_balance_divergence).
-- Testado em BEGIN…ROLLBACK.

-- ── 1. Categoria do movimento ───────────────────────────────────────────────
-- movement_reason continua com os 5 valores de hoje (consumo_op, ajuste,
-- compra, devolucao, estorno) porque motores e relatórios dependem dele.
-- A categoria detalha o "ajuste": perda, amostra, sobra, inventário…
ALTER TABLE public.stock_movements
  ADD COLUMN IF NOT EXISTS movement_category text;

CREATE OR REPLACE FUNCTION public.stock_movement_category(
  p_movement_type text,
  p_movement_reason text,
  p_description text
) RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN p_movement_reason = 'consumo_op' THEN 'consumo_op'
    WHEN p_movement_reason = 'estorno' THEN 'estorno'
    WHEN p_movement_reason = 'compra' THEN 'compra'
    WHEN p_movement_reason = 'devolucao' THEN 'devolucao_cliente'
    -- Tela Movimentar (Entrada / Saída / Ajuste) — prefixos fixos do front.
    WHEN d ILIKE 'Entrada — Sobra%' THEN 'sobra_producao'
    WHEN d ILIKE 'Entrada — Devolução de cliente%' THEN 'devolucao_cliente'
    WHEN d ILIKE 'Entrada — Compra sem OC%' THEN 'compra_sem_oc'
    WHEN d ILIKE 'Entrada — Transferência%' OR d ILIKE 'Saída — Transferência%' THEN 'transferencia'
    WHEN d ILIKE 'Saída — Perda%' THEN 'perda'
    WHEN d ILIKE 'Saída — Consumo manual%' OR d ILIKE 'Baixa manual%' THEN 'consumo_manual'
    WHEN d ILIKE 'Saída — Amostra%' THEN 'amostra'
    -- Tela Ajuste (presets antigos) e contagem.
    WHEN d ILIKE 'Ajuste manual — Avaria%' THEN 'perda'
    WHEN d ILIKE 'Ajuste manual — Saída de amostra%' THEN 'amostra'
    WHEN d ILIKE 'Ajuste manual — Devolução de cliente%' THEN 'devolucao_cliente'
    WHEN d ILIKE 'Ajuste manual — Transferência%' THEN 'transferencia'
    WHEN d ILIKE '%Correção de lançamento%' THEN 'correcao'
    WHEN d ILIKE '%Inventário%' OR d ILIKE '%contagem física%' THEN 'inventario'
    WHEN d ILIKE 'Entrada via NF%' THEN 'compra'
    WHEN d ILIKE 'Cadastro%' THEN 'cadastro'
    WHEN d ILIKE 'Alinhamento%' OR d ILIKE 'Auditoria%' OR d ILIKE 'Baixa grande aprovada%'
      OR d ILIKE 'Junção tiras%' THEN 'alinhamento_sistema'
    WHEN d ILIKE 'Ajuste manual%' THEN 'ajuste_manual'
    ELSE 'outro'
  END
  FROM (SELECT coalesce(p_description, '') AS d) s
$function$;

COMMENT ON FUNCTION public.stock_movement_category(text, text, text) IS
  'Categoria legível do movimento de estoque (perda, amostra, sobra_producao, inventario…). '
  'Movimentos antigos: use a função direto; novos já gravam movement_category.';

ALTER TABLE public.stock_movements
  DROP CONSTRAINT IF EXISTS stock_movements_movement_category_check;
ALTER TABLE public.stock_movements
  ADD CONSTRAINT stock_movements_movement_category_check CHECK (
    movement_category IS NULL OR movement_category = ANY (ARRAY[
      'consumo_op','estorno','compra','devolucao_cliente','sobra_producao','compra_sem_oc',
      'transferencia','perda','consumo_manual','amostra','correcao','inventario',
      'cadastro','alinhamento_sistema','ajuste_manual','outro'
    ])
  ) NOT VALID;

-- Dispara depois de trg_stock_movements_fill_reason (ordem alfabética), então
-- movement_reason já está preenchido.
CREATE OR REPLACE FUNCTION public.tg_stock_movements_fill_reason_category()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.movement_category IS NULL THEN
    NEW.movement_category := public.stock_movement_category(
      NEW.movement_type, NEW.movement_reason, NEW.description);
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_stock_movements_fill_reason_category ON public.stock_movements;
CREATE TRIGGER trg_stock_movements_fill_reason_category
  BEFORE INSERT ON public.stock_movements
  FOR EACH ROW EXECUTE FUNCTION public.tg_stock_movements_fill_reason_category();

-- ── 2. Autor obrigatório no movimento MANUAL ────────────────────────────────
-- 321 de 822 movimentos estão sem usuário. Os automáticos (consumo de OP,
-- estorno, crons) seguem sem exigência. Os manuais (telas Movimentar, Ajuste,
-- Baixa, contagem) precisam de usuário logado OU de "responsible" preenchido
-- (ex.: ajuste feito pelo time técnico direto no banco, com o card de aprovação).
-- Dispara depois de trg_stock_movements_set_user, que já preenche user_id.
CREATE OR REPLACE FUNCTION public.tg_stock_movements_v_require_actor()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.user_id IS NULL
     AND nullif(btrim(coalesce(NEW.responsible, '')), '') IS NULL
     AND coalesce(NEW.description, '') ~* '^(Ajuste manual|Entrada — |Saída — |Ajuste / Inventário — |Baixa manual|Inventário )'
  THEN
    RAISE EXCEPTION 'Movimento manual de estoque sem autor: entre logado ou informe o responsável.'
      USING ERRCODE = '42501',
            HINT = 'Preencha responsible no comando de estoque quando não houver usuário logado.';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_stock_movements_v_require_actor ON public.stock_movements;
CREATE TRIGGER trg_stock_movements_v_require_actor
  BEFORE INSERT ON public.stock_movements
  FOR EACH ROW EXECUTE FUNCTION public.tg_stock_movements_v_require_actor();

-- ── 3. Diagnóstico quantity × current_stock (só leitura) ────────────────────
-- As telas e o comando de estoque usam quantity; current_stock é legado.
-- A unificação fica para depois da decisão do dono sobre cada divergência.
CREATE OR REPLACE VIEW public.v_stock_balance_divergence
WITH (security_invoker = true) AS
SELECT
  p.id,
  p.sku,
  p.name,
  p.color,
  p.unit,
  p.quantity,
  p.current_stock,
  p.reserved_stock,
  (SELECT m.new_stock FROM public.stock_movements m
    WHERE m.product_id = p.id
    ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS saldo_historico,
  round(p.current_stock - p.quantity, 4) AS diferenca,
  round((p.current_stock - p.quantity)
        * coalesce(nullif(p.unit_price, 0), p.purchase_price, 0), 2) AS valor_diferenca
FROM public.products p
WHERE coalesce(p.active, true)
  AND round(coalesce(p.quantity, 0), 4) <> round(coalesce(p.current_stock, 0), 4);

COMMENT ON VIEW public.v_stock_balance_divergence IS
  'Materiais com quantity ≠ current_stock (arredondado a 4 casas). Só diagnóstico.';

GRANT SELECT ON public.v_stock_balance_divergence TO authenticated;
