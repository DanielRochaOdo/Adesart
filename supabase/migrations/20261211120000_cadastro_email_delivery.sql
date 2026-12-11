-- Email is a separate delivery. Its preparation cannot gate an ERP operation.
ALTER TABLE public.internal_completion_attempts ADD COLUMN email_error text;
CREATE OR REPLACE FUNCTION public.mark_internal_completion_sending(p_attempt uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 UPDATE internal_completion_attempts SET state='sending',lease_expires_at=now()+interval '180 seconds',updated_at=now()
 WHERE id=p_attempt AND state='preparing' AND lease_expires_at>now();
 IF NOT FOUND THEN RAISE EXCEPTION 'COMPLETION_ATTEMPT_EXPIRED'; END IF;
END $$;

-- Keep the original job and each deliberate resend as separate, immutable deliveries.
ALTER TABLE public.contract_delivery_jobs ADD COLUMN cadastro_id uuid REFERENCES public.cadastros(id) ON DELETE SET NULL;
CREATE INDEX contract_delivery_cadastro_email_idx ON public.contract_delivery_jobs(cadastro_id,created_at DESC) WHERE channel='email';

CREATE FUNCTION public.queue_cadastro_email(p_cadastro uuid,p_actor uuid,p_request uuid,p_payload jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE job contract_delivery_jobs; operation text := 'cadastro-email:'||p_cadastro::text||':'||p_request::text;
BEGIN
 IF p_actor IS NULL OR p_request IS NULL OR p_cadastro IS NULL THEN RAISE EXCEPTION 'EMAIL_REQUEST_INVALID'; END IF;
 IF NOT EXISTS(SELECT 1 FROM cadastros WHERE id=p_cadastro AND status='enviado') THEN
   RAISE EXCEPTION 'EMAIL_CADASTRO_NOT_COMPLETED';
 END IF;
 IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR coalesce(p_payload->>'email','')='' OR
    coalesce(p_payload->>'snapshotHash','')='' OR p_payload->>'manualDelivery' IS DISTINCT FROM 'true' THEN
   RAISE EXCEPTION 'EMAIL_SNAPSHOT_INVALID';
 END IF;
 INSERT INTO contract_delivery_jobs(cadastro_id,operation_key,operation_owner,channel,status,payload)
 VALUES(p_cadastro,operation,p_actor,'email','pending',p_payload)
 ON CONFLICT(operation_key) DO NOTHING;
 SELECT * INTO STRICT job FROM contract_delivery_jobs WHERE operation_key=operation FOR UPDATE;
 IF job.operation_owner<>p_actor OR job.payload->>'snapshotHash' IS DISTINCT FROM p_payload->>'snapshotHash' THEN
   RAISE EXCEPTION 'EMAIL_REQUEST_CONFLICT';
 END IF;
 RETURN job.id;
END $$;
REVOKE ALL ON FUNCTION public.queue_cadastro_email(uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.queue_cadastro_email(uuid,uuid,uuid,jsonb) TO service_role;

-- The completion proof remains mandatory. Only delivery release is isolated;
-- its error is recorded and the HTTP response reports the pending/failed email.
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
 BEGIN
   UPDATE contract_delivery_jobs j SET status='pending',next_attempt_at=now(),updated_at=now(),
     payload=j.payload||jsonb_build_object('completedAt',now())
   WHERE operation_key=operation AND status='awaiting_erp' AND
     ((j.completion_attempt_id IS NULL AND confirmed_attempt IS NULL) OR
      (j.completion_attempt_id::text=confirmed_attempt AND EXISTS(
        SELECT 1 FROM internal_completion_attempts a WHERE a.id=j.completion_attempt_id AND a.state='erp_confirmed')));
 EXCEPTION WHEN OTHERS THEN
   UPDATE internal_completion_attempts SET email_error='EMAIL_RELEASE_FAILED:'||SQLSTATE||':'||SQLERRM,updated_at=now()
   WHERE id::text=confirmed_attempt AND operation_key=operation;
   RAISE WARNING 'EMAIL_RELEASE_FAILED operation=% attempt=% code=% error=%',operation,confirmed_attempt,SQLSTATE,SQLERRM;
 END;
 RETURN NEW;
END $$;
