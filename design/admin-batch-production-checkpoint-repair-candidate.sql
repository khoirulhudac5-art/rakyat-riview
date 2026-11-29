-- REVIEW ONLY / NOT APPLIED. Production checkpoint repair requires approval.
-- No function, grant, trigger, card, owner, capacity, stage or enable flag changes.
-- Proves exactly the approved generator delta; never blindly refresh a fingerprint.
BEGIN;
SET LOCAL search_path='';
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
DO $checkpoint_fix$
DECLARE before_state jsonb; old_fp text; normalized_fp text; new_fp text; changed integer;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION 'Reviewed production executor required'; END IF;
 IF md5(pg_get_functiondef('public.admin_generate_v2_cards_direct(uuid,integer,jsonb,text)'::regprocedure))<>'73a91b44c1efcbf5fdffb32f60039fda'
 OR (SELECT proacl::text FROM pg_proc WHERE oid='public.admin_generate_v2_cards_direct(uuid,integer,jsonb,text)'::regprocedure)<>'{postgres=X/postgres,service_role=X/postgres}' THEN RAISE EXCEPTION 'Approved generator definition/ACL changed';END IF;
 SELECT to_jsonb(s),s.fingerprint INTO STRICT before_state,old_fp FROM rr_v2_control.state s WHERE s.id FOR UPDATE;
 IF before_state->>'stage'<>'6' OR before_state->>'state'<>'closed' THEN RAISE EXCEPTION 'Control state changed'; END IF;
 WITH base_old(value) AS (SELECT md5(jsonb_build_object('public',(SELECT md5(jsonb_build_object(
 'relations',(SELECT jsonb_agg(to_jsonb(t) ORDER BY t.relname) FROM (SELECT c.relname,c.relkind,c.relacl,c.reloptions,c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','v','S'))t),
 'columns',(SELECT jsonb_agg(to_jsonb(t) ORDER BY table_name,ordinal_position) FROM information_schema.columns t WHERE table_schema='public'),
 'functions',(SELECT jsonb_agg(jsonb_build_array(p.proname,(CASE WHEN p.oid='public.admin_generate_v2_cards_direct(uuid,integer,jsonb,text)'::regprocedure THEN 'CREATE OR REPLACE FUNCTION public.admin_generate_v2_cards_direct(p_request_id uuid, p_quantity integer, p_cards jsonb, p_actor text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''''
AS $function$
DECLARE
  v_item jsonb;
  v_code text;
  i integer;
BEGIN
  IF p_request_id IS NULL OR p_quantity IS NULL OR p_quantity NOT IN (1, 10, 50, 100)
     OR p_cards IS NULL OR jsonb_array_length(p_cards) <> p_quantity
     OR p_actor IS NULL OR length(btrim(p_actor)) NOT BETWEEN 1 AND 150 THEN
    RAISE EXCEPTION ''Invalid generation payload'' USING ERRCODE=''22023'';
  END IF;

  -- Advisory lock on request_id to serialize retries
  PERFORM pg_advisory_xact_lock(hashtextextended(p_request_id::text, 74921));

  -- Idempotency check: if batch was already completed, return existing batch items
  IF EXISTS(SELECT 1 FROM public.buyer_card_batch WHERE request_id = p_request_id) THEN
    RETURN jsonb_build_object(
      ''success'', true,
      ''batch_id'', p_request_id,
      ''idempotent'', true,
      ''cards'', (
        SELECT jsonb_agg(jsonb_build_object(''card_code'', card_code) ORDER BY ordinal)
        FROM public.buyer_card_batch_items
        WHERE request_id = p_request_id
      )
    );
  END IF;

  INSERT INTO public.buyer_card_batch(request_id, quantity, actor)
  VALUES(p_request_id, p_quantity, btrim(p_actor));

  FOR i IN 0..p_quantity - 1 LOOP
    v_item := p_cards->i;
    v_code := v_item->>''card_code'';

    IF v_code IS NULL OR v_code !~ ''^[A-Za-z0-9_-]{8,30}$'' THEN
      RAISE EXCEPTION ''Invalid card format in batch: %'', v_code USING ERRCODE=''22023'';
    END IF;

    IF EXISTS(SELECT 1 FROM public.card WHERE card_code = v_code) THEN
      RAISE EXCEPTION ''Card code collision: %'', v_code USING ERRCODE=''23505'';
    END IF;

    INSERT INTO public.card(card_code, claim_mode)
    VALUES(v_code, ''google_first_claim'');

    INSERT INTO public.buyer_card_inventory(card_code, state, ready_at, updated_by)
    VALUES(v_code, ''ready'', now(), btrim(p_actor));

    INSERT INTO public.buyer_card_batch_items(request_id, card_code, ordinal)
    VALUES(p_request_id, v_code, i + 1);
  END LOOP;

  RETURN jsonb_build_object(
    ''success'', true,
    ''batch_id'', p_request_id,
    ''idempotent'', false,
    ''cards'', (
      SELECT jsonb_agg(jsonb_build_object(''card_code'', card_code) ORDER BY ordinal)
      FROM public.buyer_card_batch_items
      WHERE request_id = p_request_id
    )
  );
END;
$function$
' ELSE pg_get_functiondef(p.oid) END),p.proacl) ORDER BY p.oid::regprocedure::text) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prokind='f'),
 'constraints',(SELECT jsonb_agg(jsonb_build_array(c.conname,pg_get_constraintdef(c.oid)) ORDER BY c.conname) FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace WHERE n.nspname='public'),
 'policies',(SELECT jsonb_agg(to_jsonb(p) ORDER BY tablename,policyname) FROM pg_policies p WHERE schemaname='public'),
 'triggers',(SELECT jsonb_agg(pg_get_triggerdef(t.oid) ORDER BY t.tgname,c.relname) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT t.tgisinternal),
 'views',(SELECT jsonb_agg(jsonb_build_array(c.relname,pg_get_viewdef(c.oid,true)) ORDER BY c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='v'),
 'column_acl',(SELECT jsonb_agg(jsonb_build_array(c.relname,a.attname,a.attacl) ORDER BY c.relname,a.attnum) FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND a.attnum>0 AND NOT a.attisdropped),
 'owners',(SELECT jsonb_agg(jsonb_build_array(c.relname,c.relowner) ORDER BY c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','v','S')),
 'schema_acl',(SELECT jsonb_build_array(nspowner,nspacl) FROM pg_namespace WHERE nspname='public'),
 'default_acl',(SELECT jsonb_agg(to_jsonb(d) ORDER BY d.oid) FROM pg_default_acl d),
 'membership',(SELECT jsonb_agg(to_jsonb(m) ORDER BY m.roleid,m.member,m.grantor) FROM pg_auth_members m)
)::text)),
 'schema',(SELECT jsonb_agg(jsonb_build_array(nspname,nspowner,nspacl) ORDER BY nspname) FROM pg_namespace WHERE nspname IN ('rr_v2_test','rr_v2_control')),
 'tables',(SELECT jsonb_agg(jsonb_build_array(n.nspname,c.relname,c.relkind,c.relowner,c.relacl,c.relrowsecurity,c.relforcerowsecurity) ORDER BY n.nspname,c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('rr_v2_test','rr_v2_control')),
 'functions',(SELECT jsonb_agg(jsonb_build_array(p.proname,(CASE WHEN p.oid='public.admin_generate_v2_cards_direct(uuid,integer,jsonb,text)'::regprocedure THEN 'CREATE OR REPLACE FUNCTION public.admin_generate_v2_cards_direct(p_request_id uuid, p_quantity integer, p_cards jsonb, p_actor text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''''
AS $function$
DECLARE
  v_item jsonb;
  v_code text;
  i integer;
BEGIN
  IF p_request_id IS NULL OR p_quantity IS NULL OR p_quantity NOT IN (1, 10, 50, 100)
     OR p_cards IS NULL OR jsonb_array_length(p_cards) <> p_quantity
     OR p_actor IS NULL OR length(btrim(p_actor)) NOT BETWEEN 1 AND 150 THEN
    RAISE EXCEPTION ''Invalid generation payload'' USING ERRCODE=''22023'';
  END IF;

  -- Advisory lock on request_id to serialize retries
  PERFORM pg_advisory_xact_lock(hashtextextended(p_request_id::text, 74921));

  -- Idempotency check: if batch was already completed, return existing batch items
  IF EXISTS(SELECT 1 FROM public.buyer_card_batch WHERE request_id = p_request_id) THEN
    RETURN jsonb_build_object(
      ''success'', true,
      ''batch_id'', p_request_id,
      ''idempotent'', true,
      ''cards'', (
        SELECT jsonb_agg(jsonb_build_object(''card_code'', card_code) ORDER BY ordinal)
        FROM public.buyer_card_batch_items
        WHERE request_id = p_request_id
      )
    );
  END IF;

  INSERT INTO public.buyer_card_batch(request_id, quantity, actor)
  VALUES(p_request_id, p_quantity, btrim(p_actor));

  FOR i IN 0..p_quantity - 1 LOOP
    v_item := p_cards->i;
    v_code := v_item->>''card_code'';

    IF v_code IS NULL OR v_code !~ ''^[A-Za-z0-9_-]{8,30}$'' THEN
      RAISE EXCEPTION ''Invalid card format in batch: %'', v_code USING ERRCODE=''22023'';
    END IF;

    IF EXISTS(SELECT 1 FROM public.card WHERE card_code = v_code) THEN
      RAISE EXCEPTION ''Card code collision: %'', v_code USING ERRCODE=''23505'';
    END IF;

    INSERT INTO public.card(card_code, claim_mode)
    VALUES(v_code, ''google_first_claim'');

    INSERT INTO public.buyer_card_inventory(card_code, state, ready_at, updated_by)
    VALUES(v_code, ''ready'', now(), btrim(p_actor));

    INSERT INTO public.buyer_card_batch_items(request_id, card_code, ordinal)
    VALUES(p_request_id, v_code, i + 1);
  END LOOP;

  RETURN jsonb_build_object(
    ''success'', true,
    ''batch_id'', p_request_id,
    ''idempotent'', false,
    ''cards'', (
      SELECT jsonb_agg(jsonb_build_object(''card_code'', card_code) ORDER BY ordinal)
      FROM public.buyer_card_batch_items
      WHERE request_id = p_request_id
    )
  );
END;
$function$
' ELSE pg_get_functiondef(p.oid) END),p.proowner,p.proacl) ORDER BY p.oid::regprocedure::text) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('rr_v2_test','rr_v2_control')),
 'public_function_owners',(SELECT jsonb_agg(jsonb_build_array(p.oid::regprocedure::text,p.proowner) ORDER BY p.oid::regprocedure::text) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'),
 'columns',(SELECT jsonb_agg(to_jsonb(c) ORDER BY table_schema,table_name,ordinal_position) FROM information_schema.columns c WHERE table_schema IN ('rr_v2_test','rr_v2_control')),
 'column_acl',(SELECT jsonb_agg(jsonb_build_array(n.nspname,c.relname,a.attname,a.attacl) ORDER BY n.nspname,c.relname,a.attnum) FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('rr_v2_test','rr_v2_control') AND a.attnum>0 AND NOT a.attisdropped),
 'constraints',(SELECT jsonb_agg(jsonb_build_array(n.nspname,c.conname,pg_get_constraintdef(c.oid)) ORDER BY n.nspname,c.conname) FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace WHERE n.nspname IN ('rr_v2_test','rr_v2_control')),
 'triggers',(SELECT jsonb_agg(pg_get_triggerdef(t.oid) ORDER BY n.nspname,c.relname,t.tgname) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('rr_v2_test','rr_v2_control') AND NOT t.tgisinternal),
 'policies',(SELECT jsonb_agg(to_jsonb(p) ORDER BY schemaname,tablename,policyname) FROM pg_policies p WHERE schemaname IN ('rr_v2_test','rr_v2_control')))::text)),
 gen_old(value) AS (SELECT md5(jsonb_build_object('base',(SELECT value FROM base_old),
 'read_views',(SELECT jsonb_agg(jsonb_build_array(c.relname,pg_get_viewdef(c.oid,true),c.reloptions) ORDER BY c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='rr_v2_control' AND c.relname IN ('admin_read_inventory','admin_read_audit')),
 'read_checkpoint',(SELECT to_jsonb(c) FROM rr_v2_control.admin_read_checkpoint c WHERE id),
 'read_role',(SELECT to_jsonb(r) FROM pg_roles r WHERE rolname='rr_admin_read_definer'))::text)),
 claim_old(value) AS (SELECT md5(jsonb_build_object('base',(SELECT value FROM gen_old),
 'schema',(SELECT jsonb_build_array(nspowner,nspacl) FROM pg_namespace WHERE nspname='rr_v2_generate'),
 'control',(SELECT to_jsonb(c) FROM rr_v2_generate.control c WHERE id),
 'functions',(SELECT jsonb_agg(jsonb_build_array(p.oid::regprocedure::text,pg_get_functiondef(p.oid),p.proacl,p.proowner) ORDER BY p.oid::regprocedure::text) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='rr_v2_generate'),
 'relations',(SELECT jsonb_agg(jsonb_build_array(c.relname,c.relowner,c.relacl,c.relrowsecurity,c.relforcerowsecurity,c.reloptions) ORDER BY c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='rr_v2_generate'),
 'constraints',(SELECT jsonb_agg(jsonb_build_array(conname,pg_get_constraintdef(oid)) ORDER BY conname) FROM pg_constraint WHERE connamespace='rr_v2_generate'::regnamespace),
 'columns',(SELECT jsonb_agg(to_jsonb(c) ORDER BY table_name,ordinal_position) FROM information_schema.columns c WHERE table_schema='rr_v2_generate'),
 'column_acl',(SELECT jsonb_agg(jsonb_build_array(c.relname,a.attname,a.attacl) ORDER BY c.relname,a.attnum) FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='rr_v2_generate' AND a.attnum>0 AND NOT a.attisdropped),
 'audit',pg_get_viewdef('rr_v2_generate.previous_audit'::regclass,true))::text)),
 final_old(value) AS (SELECT md5(jsonb_build_object('base',(SELECT value FROM claim_old),
 'schema',(SELECT jsonb_build_array(nspowner,nspacl) FROM pg_namespace WHERE nspname='rr_claim_pilot'),
 'control',(SELECT to_jsonb(c) FROM rr_claim_pilot.control c WHERE id),
 'functions',(SELECT jsonb_agg(jsonb_build_array(p.oid::regprocedure::text,pg_get_functiondef(p.oid),p.proacl,p.proowner) ORDER BY p.oid::regprocedure::text) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='rr_claim_pilot'),
 'relations',(SELECT jsonb_agg(jsonb_build_array(c.relname,c.relowner,c.relacl,c.relrowsecurity,c.relforcerowsecurity,c.reloptions) ORDER BY c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='rr_claim_pilot'),
 'constraints',(SELECT jsonb_agg(jsonb_build_array(conname,pg_get_constraintdef(oid)) ORDER BY conname) FROM pg_constraint WHERE connamespace='rr_claim_pilot'::regnamespace),
 'columns',(SELECT jsonb_agg(to_jsonb(c) ORDER BY table_name,ordinal_position) FROM information_schema.columns c WHERE table_schema='rr_claim_pilot'),
 'column_acl',(SELECT jsonb_agg(jsonb_build_array(c.relname,a.attname,a.attacl) ORDER BY c.relname,a.attnum) FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='rr_claim_pilot' AND a.attnum>0 AND NOT a.attisdropped))::text))
 SELECT value INTO normalized_fp FROM final_old;
 IF normalized_fp IS DISTINCT FROM old_fp THEN RAISE EXCEPTION 'Additional catalog drift: refusing checkpoint repair'; END IF;
 new_fp:=rr_v2_test.fingerprint();
 UPDATE rr_v2_control.state s SET fingerprint=new_fp
 WHERE s.id AND s.fingerprint=old_fp AND (to_jsonb(s)-'fingerprint')=(before_state-'fingerprint');
 GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed<>1 THEN RAISE EXCEPTION 'Checkpoint compare-and-set failed';END IF;
 PERFORM rr_v2_control.admin_read_admit();
 PERFORM rr_v2_control.assert_admin_read_acl();
 IF EXISTS(SELECT 1 FROM rr_v2_control.state s WHERE s.id AND ((to_jsonb(s)-'fingerprint') IS DISTINCT FROM (before_state-'fingerprint') OR s.fingerprint IS DISTINCT FROM rr_v2_test.fingerprint())) THEN RAISE EXCEPTION 'Post-repair verification failed';END IF;
END $checkpoint_fix$;
COMMIT;

