-- Internal completions share the existing delivery worker; public Link sessions are unchanged.
ALTER TABLE public.contract_delivery_jobs ALTER COLUMN contract_session_id DROP NOT NULL;
ALTER TABLE public.contract_delivery_jobs ADD COLUMN operation_key text;
ALTER TABLE public.contract_delivery_jobs ADD COLUMN operation_owner uuid REFERENCES auth.users(id);
ALTER TABLE public.contract_delivery_jobs ADD CONSTRAINT contract_delivery_operation_key_unique UNIQUE(operation_key);
ALTER TABLE public.contract_delivery_jobs DROP CONSTRAINT contract_delivery_jobs_status_check;
ALTER TABLE public.contract_delivery_jobs ADD CONSTRAINT contract_delivery_jobs_status_check
 CHECK(status IN ('awaiting_erp','pending','processing','retry','sent','failed'));
ALTER TABLE public.contract_delivery_jobs ADD CONSTRAINT contract_delivery_origin_check
 CHECK ((contract_session_id IS NOT NULL AND operation_key IS NULL) OR
        (contract_session_id IS NULL AND operation_key IS NOT NULL AND operation_owner IS NOT NULL AND channel = 'email'));

-- Confirm the outbox in the same transaction that records ERP success.
CREATE OR REPLACE FUNCTION public.confirm_internal_completion_email() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE operation text;
BEGIN
 -- Only a backend service confirmation can release the outbox; client PATCHes cannot.
 IF (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role') IS DISTINCT FROM 'service_role' THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME = 'cadastros' THEN
   IF NEW.status <> 'enviado' OR COALESCE((NEW.erp_response->>'success')::boolean, false) = false THEN RETURN NEW; END IF;
   operation := 'adesao:' || NEW.id::text;
 ELSE
   IF NEW.endpoint <> 'erp-novo-dependente' OR NEW.success IS DISTINCT FROM true THEN RETURN NEW; END IF;
   operation := NEW.request_body->>'completion_operation_key';
 END IF;
 UPDATE contract_delivery_jobs SET status='pending', next_attempt_at=now(), updated_at=now(),
   payload = payload || jsonb_build_object('completedAt', now())
 WHERE operation_key=operation AND status='awaiting_erp';
 RETURN NEW;
END $$;
CREATE TRIGGER internal_email_on_cadastro AFTER UPDATE ON public.cadastros
 FOR EACH ROW EXECUTE FUNCTION public.confirm_internal_completion_email();
CREATE TRIGGER internal_email_on_dependent AFTER INSERT ON public.api_logs
 FOR EACH ROW EXECUTE FUNCTION public.confirm_internal_completion_email();
REVOKE ALL ON FUNCTION public.confirm_internal_completion_email() FROM PUBLIC, anon, authenticated;

-- A replay must never reset a delivered/processing job or replace its recipient.
CREATE OR REPLACE FUNCTION public.prepare_internal_completion_email(p_key text, p_owner uuid, p_payload jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE job contract_delivery_jobs;
BEGIN
 INSERT INTO contract_delivery_jobs(operation_key,operation_owner,channel,status,payload)
 VALUES(p_key,p_owner,'email','awaiting_erp',p_payload)
 ON CONFLICT(operation_key) DO NOTHING;
 SELECT * INTO STRICT job FROM contract_delivery_jobs WHERE operation_key=p_key FOR UPDATE;
 IF job.operation_owner <> p_owner OR job.payload->>'snapshotHash' IS DISTINCT FROM p_payload->>'snapshotHash' THEN
   RAISE EXCEPTION 'COMPLETION_OPERATION_CONFLICT';
 END IF;
 RETURN job.id;
END $$;
REVOKE ALL ON FUNCTION public.prepare_internal_completion_email(text,uuid,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_internal_completion_email(text,uuid,jsonb) TO service_role;

-- Explicit administrative retry: never resend a sent job or a still-running lease.
CREATE OR REPLACE FUNCTION public.retry_internal_completion_email(p_job_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE retried uuid;
BEGIN
 UPDATE contract_delivery_jobs SET status='retry',attempts=0,next_attempt_at=now(),updated_at=now()
 WHERE id=p_job_id AND operation_key IS NOT NULL AND status='failed'
 RETURNING id INTO retried;
 IF retried IS NULL THEN RAISE EXCEPTION 'INTERNAL_EMAIL_NOT_RETRYABLE'; END IF;
 RETURN retried;
END $$;
REVOKE ALL ON FUNCTION public.retry_internal_completion_email(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.retry_internal_completion_email(uuid) TO service_role;
