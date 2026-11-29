-- Applied to production svuagnobufhfpgzmsyxx after explicit user approval, 2026-11-29.
-- Only replaces the generator. Existing tables, rows, ACL, triggers and limits stay.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
DO $guard$ BEGIN IF md5(pg_get_functiondef('public.admin_generate_v2_cards_direct(uuid,integer,jsonb,text)'::regprocedure))<>'1b98f240327b9fc526d82c4f87167974' OR (SELECT proacl::text FROM pg_proc WHERE oid='public.admin_generate_v2_cards_direct(uuid,integer,jsonb,text)'::regprocedure)<>'{postgres=X/postgres,service_role=X/postgres}' THEN RAISE EXCEPTION 'Production generator baseline changed'; END IF; END $guard$;
CREATE OR REPLACE FUNCTION public.admin_generate_v2_cards_direct(
 p_request_id uuid,p_quantity integer,p_cards jsonb,p_actor text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $function$
-- rr_batch_range_prod_20261129
DECLARE item jsonb; pos integer:=0; existing public.buyer_card_batch%ROWTYPE; failure_code text;
BEGIN
 IF p_request_id IS NULL OR p_quantity IS NULL OR p_quantity NOT BETWEEN 1 AND 1000
 OR p_cards IS NULL OR jsonb_typeof(p_cards)<>'array'
 OR p_actor IS NULL OR length(btrim(p_actor)) NOT BETWEEN 1 AND 150 THEN
  RAISE EXCEPTION 'Invalid generation payload' USING ERRCODE='22023';
 END IF;
 IF jsonb_array_length(p_cards)<>p_quantity THEN
  RAISE EXCEPTION 'Invalid generation payload' USING ERRCODE='22023';
 END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_cards) c WHERE jsonb_typeof(c)<>'object' OR c->>'card_code' IS NULL OR c->>'card_code' !~ '^[A-Za-z0-9_-]{8,30}$')
 OR (SELECT count(DISTINCT c->>'card_code') FROM jsonb_array_elements(p_cards) c)<>p_quantity THEN
  RAISE EXCEPTION 'Invalid or duplicate card codes' USING ERRCODE='22023';
 END IF;
 -- Preserve the deployed request lock and its namespace for concurrent retries.
 PERFORM pg_advisory_xact_lock(hashtextextended(p_request_id::text,74921));
 SELECT * INTO existing FROM public.buyer_card_batch WHERE request_id=p_request_id;
 IF FOUND THEN
  IF existing.quantity<>p_quantity OR existing.actor<>btrim(p_actor)
  OR (SELECT count(*) FROM public.buyer_card_batch_items WHERE request_id=p_request_id)<>p_quantity
  OR (SELECT count(DISTINCT card_code) FROM public.buyer_card_batch_items WHERE request_id=p_request_id)<>p_quantity
  OR EXISTS(SELECT 1 FROM public.buyer_card_batch_items WHERE request_id=p_request_id AND ordinal NOT BETWEEN 1 AND p_quantity) THEN
   RAISE EXCEPTION 'Batch identity or completeness mismatch' USING ERRCODE='22023';
  END IF;
  RETURN jsonb_build_object('success',true,'batch_id',p_request_id,'idempotent',true,'cards',
   (SELECT jsonb_agg(jsonb_build_object('card_code',card_code) ORDER BY ordinal) FROM public.buyer_card_batch_items WHERE request_id=p_request_id));
 END IF;
 -- Every new-batch write rolls back before a definitive not_started response.
 BEGIN
  INSERT INTO public.buyer_card_batch(request_id,quantity,actor) VALUES(p_request_id,p_quantity,btrim(p_actor));
  FOR item IN SELECT * FROM jsonb_array_elements(p_cards) LOOP
   INSERT INTO public.card(card_code,claim_mode) VALUES(item->>'card_code','google_first_claim');
   INSERT INTO public.buyer_card_inventory(card_code,state,ready_at,updated_by) VALUES(item->>'card_code','ready',now(),btrim(p_actor));
   pos:=pos+1;
   INSERT INTO public.buyer_card_batch_items(request_id,card_code,ordinal) VALUES(p_request_id,item->>'card_code',pos);
  END LOOP;
 EXCEPTION
  WHEN unique_violation THEN failure_code:='CARD_CODE_COLLISION';
  WHEN check_violation THEN failure_code:='BATCH_SYSTEM_LIMIT';
 END;
 IF failure_code IS NOT NULL THEN
  RETURN jsonb_build_object('success',false,'batch_id',p_request_id,'creation_state','not_started','code',failure_code);
 END IF;
 RETURN jsonb_build_object('success',true,'batch_id',p_request_id,'idempotent',false,'cards',
  (SELECT jsonb_agg(jsonb_build_object('card_code',card_code) ORDER BY ordinal) FROM public.buyer_card_batch_items WHERE request_id=p_request_id));
END;
$function$;
-- CREATE OR REPLACE preserves the existing postgres owner and service_role ACL.
COMMIT;
