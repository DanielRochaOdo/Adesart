-- Keep the ERP send guard, but do not hide the previous failure behind a generic
-- conflict. The job UUID is the reference for operations predating attempts.
CREATE OR REPLACE FUNCTION public.begin_internal_completion_attempt(p_key text,p_owner uuid,p_request jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE previous internal_completion_attempts; attempt internal_completion_attempts; job contract_delivery_jobs;
 previous_error text;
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
   IF previous.state='uncertain' THEN
     RETURN jsonb_build_object('code','COMPLETION_RESULT_UNCERTAIN','attemptId',previous.id,
       'previousError',previous.response_body->>'error');
   END IF;
   IF previous.state='preparing' THEN
     UPDATE internal_completion_attempts SET state='not_sent',last_error='PREPARATION_LEASE_EXPIRED',updated_at=now() WHERE id=previous.id;
   END IF;
 ELSE
   SELECT * INTO job FROM contract_delivery_jobs WHERE operation_key=p_key FOR UPDATE;
   IF job.id IS NOT NULL THEN
     IF job.operation_owner<>p_owner THEN RETURN jsonb_build_object('code','COMPLETION_OWNER_CONFLICT'); END IF;
     -- Email failure metadata is diagnostic only; it NEVER proves ERP rollback.
     previous_error := nullif(regexp_replace(job.last_error,'^ERP_NOT_CONFIRMED:',''),'');
     IF previous_error IS NULL THEN
       SELECT c.erp_response->>'error' INTO previous_error FROM cadastros c WHERE p_key='adesao:'||c.id::text;
     END IF;
     RETURN jsonb_build_object('code','COMPLETION_LEGACY_REVIEW_REQUIRED','jobId',job.id,'previousError',previous_error);
   END IF;
 END IF;
 INSERT INTO internal_completion_attempts(operation_key,operation_owner,revision,state,request_snapshot,changed_fields,lease_expires_at)
 VALUES(p_key,p_owner,coalesce(previous.revision,0)+1,'preparing',p_request,
   CASE WHEN previous.id IS NULL THEN '{}'::text[] ELSE completion_changed_fields(previous.request_snapshot,p_request) END,now()+interval '180 seconds')
 RETURNING * INTO attempt;
 RETURN jsonb_build_object('action','acquired','attemptId',attempt.id,'revision',attempt.revision,'changedFields',attempt.changed_fields);
END $$;

REVOKE ALL ON FUNCTION public.begin_internal_completion_attempt(text,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.begin_internal_completion_attempt(text,uuid,jsonb) TO service_role;
