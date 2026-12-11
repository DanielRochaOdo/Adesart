-- One immutable revision per ERP attempt. Expiring a send NEVER authorizes a resend.
CREATE TABLE public.internal_completion_attempts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 operation_key text NOT NULL,
 operation_owner uuid NOT NULL REFERENCES auth.users(id),
 revision integer NOT NULL CHECK (revision > 0),
 state text NOT NULL CHECK (state IN ('preparing','not_sent','sending','uncertain','rejected','erp_confirmed','confirmed')),
 request_snapshot jsonb NOT NULL,
 email_snapshot jsonb,
 changed_fields text[] NOT NULL DEFAULT '{}',
 response_body jsonb,
 evidence jsonb,
 canonical_confirmed_at timestamptz,
 last_error text,
 lease_expires_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(operation_key, revision)
);
ALTER TABLE public.internal_completion_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.internal_completion_attempts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.internal_completion_attempts TO service_role;
ALTER TABLE public.contract_delivery_jobs ADD COLUMN completion_attempt_id uuid REFERENCES public.internal_completion_attempts(id);

-- Field paths only: never put recipient/CPF/document contents in diagnostic logs.
CREATE FUNCTION public.completion_changed_fields(a jsonb, b jsonb, prefix text DEFAULT '')
RETURNS text[] LANGUAGE plpgsql IMMUTABLE SET search_path=public AS $$
DECLARE k text; result text[] := '{}'; path text;
BEGIN
 IF a IS NOT DISTINCT FROM b THEN RETURN result; END IF;
 IF jsonb_typeof(a)='object' AND jsonb_typeof(b)='object' THEN
   FOR k IN SELECT jsonb_object_keys(a) UNION SELECT jsonb_object_keys(b) LOOP
     path := CASE WHEN prefix='' THEN k ELSE prefix||'.'||k END;
     result := result || completion_changed_fields(a->k,b->k,path);
   END LOOP;
   RETURN result;
 END IF;
 RETURN ARRAY[CASE WHEN prefix='' THEN 'payload' ELSE prefix END];
END $$;

CREATE FUNCTION public.begin_internal_completion_attempt(p_key text,p_owner uuid,p_request jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE previous internal_completion_attempts; attempt internal_completion_attempts; job contract_delivery_jobs;
BEGIN
 IF p_key IS NULL OR p_key='' OR p_owner IS NULL OR jsonb_typeof(p_request) IS DISTINCT FROM 'object' THEN
   RAISE EXCEPTION 'COMPLETION_INVALID_REQUEST';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_key,0));
 SELECT * INTO previous FROM internal_completion_attempts WHERE operation_key=p_key ORDER BY revision DESC LIMIT 1 FOR UPDATE;
 IF previous.id IS NOT NULL THEN
   IF previous.operation_owner<>p_owner THEN RETURN jsonb_build_object('code','COMPLETION_OWNER_CONFLICT'); END IF;
   IF previous.state='confirmed' THEN RETURN jsonb_build_object('action','replay','attemptId',previous.id,'response',previous.response_body); END IF;
   IF previous.state='erp_confirmed' THEN RETURN jsonb_build_object('code','COMPLETION_ERP_CONFIRMED','attemptId',previous.id); END IF;
   IF previous.state IN ('preparing','sending') AND previous.lease_expires_at>now() THEN
     RETURN jsonb_build_object('code','COMPLETION_IN_PROGRESS','attemptId',previous.id);
   END IF;
   IF previous.state='sending' THEN
     UPDATE internal_completion_attempts SET state='uncertain',last_error='SEND_LEASE_EXPIRED',updated_at=now() WHERE id=previous.id;
     previous.state := 'uncertain';
   END IF;
   IF previous.state='uncertain' THEN RETURN jsonb_build_object('code','COMPLETION_RESULT_UNCERTAIN','attemptId',previous.id); END IF;
   IF previous.state='preparing' THEN
     UPDATE internal_completion_attempts SET state='not_sent',last_error='PREPARATION_LEASE_EXPIRED',updated_at=now() WHERE id=previous.id;
   END IF;
 ELSE
   SELECT * INTO job FROM contract_delivery_jobs WHERE operation_key=p_key FOR UPDATE;
   IF job.id IS NOT NULL THEN
     IF job.operation_owner<>p_owner THEN RETURN jsonb_build_object('code','COMPLETION_OWNER_CONFLICT'); END IF;
     -- An old awaiting_erp/skipped job is not proof that no ERP write happened.
     RETURN jsonb_build_object('code','COMPLETION_LEGACY_REVIEW_REQUIRED','jobId',job.id);
   END IF;
 END IF;
 INSERT INTO internal_completion_attempts(operation_key,operation_owner,revision,state,request_snapshot,changed_fields,lease_expires_at)
 VALUES(p_key,p_owner,coalesce(previous.revision,0)+1,'preparing',p_request,
   CASE WHEN previous.id IS NULL THEN '{}'::text[] ELSE completion_changed_fields(previous.request_snapshot,p_request) END,now()+interval '180 seconds')
 RETURNING * INTO attempt;
 RETURN jsonb_build_object('action','acquired','attemptId',attempt.id,'revision',attempt.revision,'changedFields',attempt.changed_fields);
END $$;

CREATE FUNCTION public.prepare_internal_attempt_email(p_attempt uuid,p_payload jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE attempt internal_completion_attempts; job contract_delivery_jobs; delivery_state text;
BEGIN
 SELECT * INTO STRICT attempt FROM internal_completion_attempts WHERE id=p_attempt FOR UPDATE;
 IF attempt.state<>'preparing' OR attempt.lease_expires_at<=now() THEN RAISE EXCEPTION 'COMPLETION_ATTEMPT_EXPIRED'; END IF;
 IF attempt.email_snapshot IS NOT NULL THEN
   IF attempt.email_snapshot IS DISTINCT FROM p_payload THEN RAISE EXCEPTION 'COMPLETION_SNAPSHOT_CONFLICT'; END IF;
   SELECT id INTO STRICT job.id FROM contract_delivery_jobs WHERE completion_attempt_id=p_attempt;
   RETURN job.id;
 END IF;
 IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR
    (coalesce((p_payload->>'emailSkipped')::boolean,false)=false AND
     (coalesce(p_payload->>'snapshotHash','')='' OR coalesce(p_payload->>'email','')='')) THEN
   RAISE EXCEPTION 'COMPLETION_INVALID_SNAPSHOT';
 END IF;
 delivery_state := CASE WHEN p_payload->>'emailSkipped'='true' THEN 'skipped' ELSE 'awaiting_erp' END;
 SELECT * INTO job FROM contract_delivery_jobs WHERE operation_key=attempt.operation_key FOR UPDATE;
 IF job.id IS NOT NULL THEN
   IF job.operation_owner<>attempt.operation_owner OR job.status NOT IN ('awaiting_erp','skipped') THEN
     RAISE EXCEPTION 'COMPLETION_DELIVERY_ALREADY_RELEASED';
   END IF;
   -- The previous snapshot lives on its own attempt; never rewrite its history.
   UPDATE internal_completion_attempts SET changed_fields=changed_fields || completion_changed_fields(job.payload,p_payload,'email') WHERE id=p_attempt;
   UPDATE contract_delivery_jobs SET payload=p_payload,status=delivery_state,completion_attempt_id=p_attempt,
     last_error=NULL,updated_at=now() WHERE id=job.id;
 ELSE
   INSERT INTO contract_delivery_jobs(operation_key,operation_owner,channel,status,payload,completion_attempt_id)
   VALUES(attempt.operation_key,attempt.operation_owner,'email',delivery_state,p_payload,p_attempt) RETURNING * INTO job;
 END IF;
 UPDATE internal_completion_attempts SET email_snapshot=p_payload,updated_at=now() WHERE id=p_attempt;
 RETURN job.id;
END $$;

CREATE FUNCTION public.mark_internal_completion_sending(p_attempt uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 UPDATE internal_completion_attempts SET state='sending',lease_expires_at=now()+interval '180 seconds',updated_at=now()
 WHERE id=p_attempt AND state='preparing' AND email_snapshot IS NOT NULL AND lease_expires_at>now();
 IF NOT FOUND THEN RAISE EXCEPTION 'COMPLETION_ATTEMPT_EXPIRED'; END IF;
END $$;

CREATE FUNCTION public.record_internal_completion_outcome(p_attempt uuid,p_state text,p_response jsonb,p_error text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE attempt internal_completion_attempts;
BEGIN
 SELECT * INTO STRICT attempt FROM internal_completion_attempts WHERE id=p_attempt FOR UPDATE;
 IF p_state='not_sent' THEN
   -- A lost RPC response may mean sending was persisted: never reset that state.
   UPDATE internal_completion_attempts SET state='not_sent',last_error=p_error,updated_at=now() WHERE id=p_attempt AND state='preparing';
   RETURN;
 END IF;
 IF p_state NOT IN ('uncertain','erp_confirmed','confirmed') THEN RAISE EXCEPTION 'COMPLETION_INVALID_TRANSITION'; END IF;
 IF p_state IN ('uncertain','erp_confirmed') AND attempt.state IN ('erp_confirmed','confirmed') THEN
   UPDATE internal_completion_attempts SET last_error=coalesce(p_error,last_error),updated_at=now() WHERE id=p_attempt;
   RETURN;
 END IF;
 IF p_state='confirmed' THEN
   IF attempt.state<>'erp_confirmed' OR p_response->>'success' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'COMPLETION_INVALID_TRANSITION'; END IF;
   IF attempt.canonical_confirmed_at IS NULL THEN
     RAISE EXCEPTION 'COMPLETION_CANONICAL_CONFIRMATION_REQUIRED';
   END IF;
 ELSIF attempt.state NOT IN ('sending','uncertain') THEN RAISE EXCEPTION 'COMPLETION_INVALID_TRANSITION';
 END IF;
 UPDATE internal_completion_attempts SET state=p_state,response_body=coalesce(p_response,response_body),last_error=p_error,updated_at=now() WHERE id=p_attempt;
END $$;

-- Explicit service-only reconciliation. Evidence must refer to this attempt in the ERP,
-- never just to an active CPF. No expiry or error text can release a resend.
CREATE FUNCTION public.resolve_internal_completion_rejection(p_key text,p_owner uuid,p_evidence jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE attempt internal_completion_attempts; job contract_delivery_jobs; legacy boolean := false;
BEGIN
 IF coalesce(p_evidence->>'reference','')='' OR coalesce(p_evidence->>'reviewedBy','')='' OR
    p_evidence->>'operationKey' IS DISTINCT FROM p_key OR p_evidence->>'noCreationConfirmed' IS DISTINCT FROM 'true' THEN
   RAISE EXCEPTION 'COMPLETION_RECONCILIATION_EVIDENCE_REQUIRED';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_key,0));
 SELECT * INTO attempt FROM internal_completion_attempts WHERE operation_key=p_key ORDER BY revision DESC LIMIT 1 FOR UPDATE;
 IF EXISTS(SELECT 1 FROM cadastros WHERE p_key='adesao:'||id::text AND erp_response->>'success'='true') OR
    EXISTS(SELECT 1 FROM api_logs WHERE success IS TRUE AND
      ((endpoint='erp-novo-dependente' AND request_body->>'completion_operation_key'=p_key) OR
       (endpoint='erp-novo-usuario2' AND p_key='adesao:'||(request_body->>'cadastro_id')))) THEN
   RAISE EXCEPTION 'COMPLETION_ALREADY_CONFIRMED';
 END IF;
 SELECT * INTO job FROM contract_delivery_jobs WHERE operation_key=p_key FOR UPDATE;
 IF job.id IS NOT NULL AND (job.operation_owner<>p_owner OR job.status NOT IN ('awaiting_erp','skipped')) THEN
   RAISE EXCEPTION 'COMPLETION_DELIVERY_ALREADY_RELEASED';
 END IF;
 IF attempt.id IS NULL THEN
   legacy := true;
   IF job.id IS NULL THEN RAISE EXCEPTION 'COMPLETION_OPERATION_NOT_FOUND'; END IF;
   INSERT INTO internal_completion_attempts(operation_key,operation_owner,revision,state,request_snapshot,email_snapshot,lease_expires_at)
   VALUES(p_key,p_owner,1,'uncertain','{}',job.payload,now()) RETURNING * INTO attempt;
 END IF;
 IF attempt.operation_owner<>p_owner OR attempt.state<>'uncertain' THEN RAISE EXCEPTION 'COMPLETION_NOT_RECONCILABLE'; END IF;
 IF (legacy AND p_evidence->>'jobId' IS DISTINCT FROM job.id::text) OR
    (NOT legacy AND p_evidence->>'attemptId' IS DISTINCT FROM attempt.id::text) THEN
   RAISE EXCEPTION 'COMPLETION_RECONCILIATION_EVIDENCE_REQUIRED';
 END IF;
 UPDATE internal_completion_attempts SET state='rejected',evidence=p_evidence,updated_at=now() WHERE id=attempt.id;
 RETURN attempt.id;
END $$;

-- Release only the snapshot belonging to the attempt that the backend confirmed.
CREATE OR REPLACE FUNCTION public.confirm_internal_completion_email() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE operation text; confirmed_attempt text;
BEGIN
 IF (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role') IS DISTINCT FROM 'service_role' THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME='cadastros' THEN
   IF NEW.status<>'enviado' OR coalesce((NEW.erp_response->>'success')::boolean,false)=false THEN RETURN NEW; END IF;
   operation := 'adesao:'||NEW.id::text;
   confirmed_attempt := NEW.erp_response->>'completionAttemptId';
 ELSE
   IF NEW.endpoint<>'erp-novo-dependente' OR NEW.success IS DISTINCT FROM true THEN RETURN NEW; END IF;
   operation := NEW.request_body->>'completion_operation_key';
   confirmed_attempt := NEW.request_body->>'completion_attempt_id';
 END IF;
 UPDATE internal_completion_attempts SET canonical_confirmed_at=now(),updated_at=now()
 WHERE id::text=confirmed_attempt AND operation_key=operation AND state='erp_confirmed';
 UPDATE contract_delivery_jobs j SET status='pending',next_attempt_at=now(),updated_at=now(),
   payload=j.payload||jsonb_build_object('completedAt',now())
 WHERE operation_key=operation AND status='awaiting_erp' AND
   ((j.completion_attempt_id IS NULL AND confirmed_attempt IS NULL) OR
    (j.completion_attempt_id::text=confirmed_attempt AND EXISTS(
      SELECT 1 FROM internal_completion_attempts a WHERE a.id=j.completion_attempt_id AND a.state='erp_confirmed')));
 RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.completion_changed_fields(jsonb,jsonb,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.begin_internal_completion_attempt(text,uuid,jsonb) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.prepare_internal_attempt_email(uuid,jsonb) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.mark_internal_completion_sending(uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.record_internal_completion_outcome(uuid,text,jsonb,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.resolve_internal_completion_rejection(text,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.begin_internal_completion_attempt(text,uuid,jsonb),public.prepare_internal_attempt_email(uuid,jsonb),
 public.mark_internal_completion_sending(uuid),public.record_internal_completion_outcome(uuid,text,jsonb,text),
 public.resolve_internal_completion_rejection(text,uuid,jsonb) TO service_role;
