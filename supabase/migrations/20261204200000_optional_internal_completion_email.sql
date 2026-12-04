-- Record an explicit no-email decision without releasing a delivery to the worker.
ALTER TABLE public.contract_delivery_jobs DROP CONSTRAINT contract_delivery_jobs_status_check;
ALTER TABLE public.contract_delivery_jobs ADD CONSTRAINT contract_delivery_jobs_status_check
 CHECK(status IN ('awaiting_erp','pending','processing','retry','sent','failed','skipped'));

CREATE OR REPLACE FUNCTION public.skip_internal_completion_email(p_key text, p_owner uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE job contract_delivery_jobs;
BEGIN
 INSERT INTO contract_delivery_jobs(operation_key,operation_owner,channel,status,payload)
 VALUES(p_key,p_owner,'email','skipped','{"internalCompletion":true,"emailSkipped":true}'::jsonb)
 ON CONFLICT(operation_key) DO NOTHING;
 SELECT * INTO STRICT job FROM contract_delivery_jobs WHERE operation_key=p_key FOR UPDATE;
 IF job.operation_owner <> p_owner OR job.status NOT IN ('awaiting_erp','skipped') THEN
   RAISE EXCEPTION 'COMPLETION_OPERATION_CONFLICT';
 END IF;
 UPDATE contract_delivery_jobs SET status='skipped',
   payload=payload || '{"emailSkipped":true}'::jsonb, updated_at=now()
 WHERE id=job.id;
 RETURN job.id;
END $$;
REVOKE ALL ON FUNCTION public.skip_internal_completion_email(text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.skip_internal_completion_email(text,uuid) TO service_role;

-- An unfinished operation may receive an email on a subsequent attempt.
CREATE OR REPLACE FUNCTION public.prepare_internal_completion_email(p_key text, p_owner uuid, p_payload jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE job contract_delivery_jobs;
BEGIN
 INSERT INTO contract_delivery_jobs(operation_key,operation_owner,channel,status,payload)
 VALUES(p_key,p_owner,'email','awaiting_erp',p_payload)
 ON CONFLICT(operation_key) DO NOTHING;
 SELECT * INTO STRICT job FROM contract_delivery_jobs WHERE operation_key=p_key FOR UPDATE;
 IF job.operation_owner <> p_owner THEN RAISE EXCEPTION 'COMPLETION_OPERATION_CONFLICT'; END IF;
 IF job.status='skipped' THEN
   UPDATE contract_delivery_jobs SET status='awaiting_erp',payload=p_payload,last_error=NULL,updated_at=now()
   WHERE id=job.id;
 ELSIF job.payload->>'snapshotHash' IS DISTINCT FROM p_payload->>'snapshotHash' THEN
   RAISE EXCEPTION 'COMPLETION_OPERATION_CONFLICT';
 END IF;
 RETURN job.id;
END $$;
REVOKE ALL ON FUNCTION public.prepare_internal_completion_email(text,uuid,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_internal_completion_email(text,uuid,jsonb) TO service_role;
