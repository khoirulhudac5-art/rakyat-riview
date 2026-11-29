-- NOT APPLIED. Restore exact generator definition captured read-only from production.
-- No table, row, card, batch, trigger or capacity deletion.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $guard$ BEGIN IF md5(pg_get_functiondef('public.admin_generate_v2_cards_direct(uuid,integer,jsonb,text)'::regprocedure))<>'73a91b44c1efcbf5fdffb32f60039fda' THEN RAISE EXCEPTION 'Unexpected generator: manual review required'; END IF; END $guard$;
CREATE OR REPLACE FUNCTION public.admin_generate_v2_cards_direct(p_request_id uuid, p_quantity integer, p_cards jsonb, p_actor text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_item jsonb;
  v_code text;
  i integer;
BEGIN
  IF p_request_id IS NULL OR p_quantity IS NULL OR p_quantity NOT IN (1, 10, 50, 100)
     OR p_cards IS NULL OR jsonb_array_length(p_cards) <> p_quantity
     OR p_actor IS NULL OR length(btrim(p_actor)) NOT BETWEEN 1 AND 150 THEN
    RAISE EXCEPTION 'Invalid generation payload' USING ERRCODE='22023';
  END IF;

  -- Advisory lock on request_id to serialize retries
  PERFORM pg_advisory_xact_lock(hashtextextended(p_request_id::text, 74921));

  -- Idempotency check: if batch was already completed, return existing batch items
  IF EXISTS(SELECT 1 FROM public.buyer_card_batch WHERE request_id = p_request_id) THEN
    RETURN jsonb_build_object(
      'success', true,
      'batch_id', p_request_id,
      'idempotent', true,
      'cards', (
        SELECT jsonb_agg(jsonb_build_object('card_code', card_code) ORDER BY ordinal)
        FROM public.buyer_card_batch_items
        WHERE request_id = p_request_id
      )
    );
  END IF;

  INSERT INTO public.buyer_card_batch(request_id, quantity, actor)
  VALUES(p_request_id, p_quantity, btrim(p_actor));

  FOR i IN 0..p_quantity - 1 LOOP
    v_item := p_cards->i;
    v_code := v_item->>'card_code';

    IF v_code IS NULL OR v_code !~ '^[A-Za-z0-9_-]{8,30}$' THEN
      RAISE EXCEPTION 'Invalid card format in batch: %', v_code USING ERRCODE='22023';
    END IF;

    IF EXISTS(SELECT 1 FROM public.card WHERE card_code = v_code) THEN
      RAISE EXCEPTION 'Card code collision: %', v_code USING ERRCODE='23505';
    END IF;

    INSERT INTO public.card(card_code, claim_mode)
    VALUES(v_code, 'google_first_claim');

    INSERT INTO public.buyer_card_inventory(card_code, state, ready_at, updated_by)
    VALUES(v_code, 'ready', now(), btrim(p_actor));

    INSERT INTO public.buyer_card_batch_items(request_id, card_code, ordinal)
    VALUES(p_request_id, v_code, i + 1);
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'batch_id', p_request_id,
    'idempotent', false,
    'cards', (
      SELECT jsonb_agg(jsonb_build_object('card_code', card_code) ORDER BY ordinal)
      FROM public.buyer_card_batch_items
      WHERE request_id = p_request_id
    )
  );
END;
$function$
;
COMMIT;
