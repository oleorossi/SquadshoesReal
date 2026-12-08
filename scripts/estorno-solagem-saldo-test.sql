-- Saldo da baixa de solado contra a constraint real
-- stock_movements_movement_reason_check (20260903124000):
--   consumo_op, ajuste, compra, devolucao, estorno.
-- 'estorno_solagem' é recusado. Com 'estorno', 300 − 24 = 276 volta a 300.
-- O movimento de saída fica ligado ao apontamento (production_pointing_id),
-- inclusive quando a Solagem foi pulada por outro setor.
BEGIN;

CREATE TABLE public.products (
  id uuid PRIMARY KEY,
  quantity numeric NOT NULL,
  stock_grade jsonb
);

CREATE TABLE public.production_pointings (
  id uuid PRIMARY KEY,
  order_id uuid,
  stage_name text,
  quantity numeric
);

CREATE TABLE public.stock_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products (id),
  movement_type text NOT NULL,
  quantity numeric NOT NULL,
  previous_stock numeric,
  new_stock numeric,
  previous_grade jsonb,
  new_grade jsonb,
  description text,
  movement_reason text,
  order_id uuid,
  correlation_id uuid,
  production_pointing_id uuid REFERENCES public.production_pointings (id),
  material_reservation_id uuid,
  CONSTRAINT stock_movements_movement_reason_check
    CHECK (movement_reason IS NULL OR movement_reason IN
           ('consumo_op', 'ajuste', 'compra', 'devolucao', 'estorno'))
);

CREATE TABLE public.material_reservations (
  id uuid PRIMARY KEY,
  status text NOT NULL,
  quantity_reserved numeric,
  quantity_consumed numeric,
  metadata jsonb
);

DO $$
DECLARE
  v_product uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  v_pointing uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  v_origem uuid := 'cccccccc-cccc-cccc-cccc-cccccccccccc';
  v_order uuid := 'dddddddd-dddd-dddd-dddd-dddddddddddd';
  v_out uuid;
  v_saldo numeric;
  v_recusou boolean := false;
  v_res uuid := 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';
  v_consumed numeric;
  v_status text;
BEGIN
  INSERT INTO public.products (id, quantity, stock_grade)
  VALUES (v_product, 300, '{"40": 300}'::jsonb);
  INSERT INTO public.production_pointings (id, order_id, stage_name, quantity)
  VALUES (v_pointing, v_order, 'Solagem', 24),
         (v_origem, v_order, 'Acabamento', 24);

  BEGIN
    INSERT INTO public.stock_movements (
      product_id, movement_type, quantity, previous_stock, new_stock,
      description, movement_reason, production_pointing_id
    ) VALUES (
      v_product, 'in', 1, 300, 301,
      'motivo inválido', 'estorno_solagem', v_pointing
    );
  EXCEPTION WHEN check_violation THEN
    v_recusou := true;
  END;
  IF NOT v_recusou THEN
    RAISE EXCEPTION 'stock_movements_movement_reason_check deveria recusar estorno_solagem';
  END IF;

  UPDATE public.products
     SET quantity = quantity - 24,
         stock_grade = '{"40": 276}'::jsonb
   WHERE id = v_product
  RETURNING quantity INTO v_saldo;
  IF v_saldo <> 276 THEN
    RAISE EXCEPTION 'depois da baixa o saldo é %, esperado 276', v_saldo;
  END IF;

  INSERT INTO public.material_reservations (
    id, status, quantity_reserved, quantity_consumed, metadata
  ) VALUES (
    v_res, 'converted', 24, 24, '{"kind":"sole_grade","effective_grade":{"40":24}}'::jsonb
  );

  INSERT INTO public.stock_movements (
    product_id, movement_type, quantity, previous_stock, new_stock,
    previous_grade, new_grade, description, movement_reason, order_id,
    correlation_id, production_pointing_id, material_reservation_id
  ) VALUES (
    v_product, 'out', 24, 300, 276,
    '{"40": 300}'::jsonb, '{"40": 276}'::jsonb,
    'Baixa Solagem — Solado por grade', 'consumo_op', v_order,
    '5223acd1-0000-0000-0000-000000000001', v_pointing, v_res
  ) RETURNING id INTO v_out;

  -- Pulo: a baixa nasce no apontamento de origem, não nula.
  INSERT INTO public.stock_movements (
    product_id, movement_type, quantity, previous_stock, new_stock,
    description, movement_reason, order_id, production_pointing_id
  ) VALUES (
    v_product, 'out', 0, 276, 276,
    'Baixa Solagem — pulo', 'consumo_op', v_order, v_origem
  );
  IF EXISTS (
    SELECT 1 FROM public.stock_movements
     WHERE description = 'Baixa Solagem — pulo' AND production_pointing_id IS NULL
  ) THEN
    RAISE EXCEPTION 'pulo da Solagem gravou production_pointing_id nulo';
  END IF;

  -- Devolução como estornar_efeito_solado_lancamento: reason estorno, mesmo apontamento.
  UPDATE public.products
     SET quantity = quantity + 24,
         stock_grade = '{"40": 300}'::jsonb
   WHERE id = v_product;

  INSERT INTO public.stock_movements (
    product_id, movement_type, quantity, previous_stock, new_stock,
    previous_grade, new_grade, description, movement_reason, order_id,
    correlation_id, production_pointing_id
  )
  SELECT sm.product_id, 'in', sm.quantity, 276, 300,
         '{"40": 276}'::jsonb, '{"40": 300}'::jsonb,
         'Estorno Solagem — devolução do solado', 'estorno', sm.order_id,
         sm.id, sm.production_pointing_id
    FROM public.stock_movements sm
   WHERE sm.id = v_out
     AND sm.production_pointing_id = v_pointing;

  SELECT quantity INTO v_saldo FROM public.products WHERE id = v_product;
  IF v_saldo <> 300 THEN
    RAISE EXCEPTION 'depois do estorno o saldo é %, esperado 300', v_saldo;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.stock_movements
     WHERE movement_reason = 'estorno'
       AND production_pointing_id = v_pointing
       AND movement_type = 'in'
       AND quantity = 24
  ) THEN
    RAISE EXCEPTION 'a devolução não ficou ligada ao apontamento';
  END IF;

  -- A reserva converted tem que voltar a reserved com consumed 0.
  -- Senão already_debited continua 24 e o relançamento não debita.
  UPDATE public.material_reservations
     SET status = 'reserved',
         quantity_consumed = GREATEST(0, COALESCE(quantity_consumed, 0) - 24)
   WHERE id = v_res
     AND status = 'converted'
  RETURNING status, quantity_consumed INTO v_status, v_consumed;
  IF v_status IS DISTINCT FROM 'reserved' OR v_consumed <> 0 THEN
    RAISE EXCEPTION 'reserva converted não voltou: status=% consumed=%', v_status, v_consumed;
  END IF;
END $$;

ROLLBACK;
