-- Dedicated internal credential; never expose it through client APIs.
CREATE TABLE public.contract_delivery_worker_config (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  token text NOT NULL DEFAULT encode(extensions.gen_random_bytes(32), 'hex'),
  project_url text NOT NULL CHECK(project_url ~ '^https://[a-z0-9]+[.]supabase[.]co$')
);
ALTER TABLE public.contract_delivery_worker_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.contract_delivery_worker_config FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.contract_delivery_worker_config TO service_role;
INSERT INTO public.contract_delivery_worker_config(singleton,project_url)
VALUES(true,'https://plonbokgcxwsdqfyjkwl.supabase.co');

CREATE OR REPLACE FUNCTION public.process_contract_delivery_queue()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,extensions AS $$
DECLARE config public.contract_delivery_worker_config; request_id bigint;
BEGIN
  SELECT * INTO STRICT config FROM public.contract_delivery_worker_config WHERE singleton;
  SELECT net.http_post(
    url:=config.project_url||'/functions/v1/process-contract-deliveries',
    headers:=jsonb_build_object('Content-Type','application/json','X-Contract-Worker-Token',config.token),
    body:='{"source":"pg_cron"}'::jsonb,timeout_milliseconds:=120000
  ) INTO request_id;
  RAISE LOG 'Contract delivery request_id=%',request_id;
END;
$$;
REVOKE ALL ON FUNCTION public.process_contract_delivery_queue() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.process_contract_delivery_queue() TO service_role;
-- Existing two-minute cron keeps its identity and uses the corrected dispatcher.
