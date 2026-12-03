-- Shared listing contract. SECURITY INVOKER preserves cadastros/profiles RLS.
CREATE INDEX IF NOT EXISTS cadastros_status_updated_id_page_idx
  ON public.cadastros (status, updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS cadastros_status_created_page_idx
  ON public.cadastros (status, created_at);

CREATE OR REPLACE FUNCTION public.filter_cadastros_v1(p_filter jsonb)
RETURNS SETOF public.cadastros
LANGUAGE sql STABLE SECURITY INVOKER
AS $$
  SELECT c.* FROM public.cadastros c
  WHERE auth.uid() IS NOT NULL
    AND CASE p_filter->>'status'
      WHEN 'pendentes' THEN c.status IN ('incompleto', 'adesoes_pendentes')
      WHEN 'enviados' THEN c.status = 'enviado'
      ELSE false END
    AND (p_filter->>'status' <> 'pendentes' OR NOT EXISTS (
      SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'VENDEDOR'
    ) OR c.vendedor_id = auth.uid())
    AND (nullif(p_filter->>'tipo', '') IS NULL OR c.tipo_cadastro = p_filter->>'tipo')
    AND (nullif(p_filter->>'vendedor', '') IS NULL OR c.vendedor_id = (p_filter->>'vendedor')::uuid)
    AND (nullif(p_filter->>'status_adesao', '') IS NULL OR c.status_adesao_id = (p_filter->>'status_adesao')::uuid)
    AND (nullif(p_filter->>'inicio', '') IS NULL OR
      CASE WHEN p_filter->>'status' = 'enviados' THEN c.updated_at ELSE c.created_at END
      >= ((p_filter->>'inicio')::date::timestamp AT TIME ZONE 'America/Fortaleza'))
    AND (nullif(p_filter->>'fim', '') IS NULL OR
      CASE WHEN p_filter->>'status' = 'enviados' THEN c.updated_at ELSE c.created_at END
      < (((p_filter->>'fim')::date + 1)::timestamp AT TIME ZONE 'America/Fortaleza'))
    AND CASE WHEN p_filter->>'busca' = 'empresa' THEN
      (coalesce(p_filter->>'nome', '') = '' OR strpos(lower(coalesce(c.empresa_nome,'')), lower(p_filter->>'nome')) > 0)
      AND (coalesce(p_filter->>'cnpj','') = '' OR strpos(regexp_replace(coalesce(c.empresa_cnpj,''), '\D','','g'), p_filter->>'cnpj') > 0)
      AND (coalesce(p_filter->>'codigo','') = '' OR strpos(c.empresa_codigo::text, p_filter->>'codigo') > 0)
    ELSE
      ((coalesce(p_filter->>'nome','') = '' OR strpos(lower(coalesce(c.nome,'')), lower(p_filter->>'nome')) > 0)
      AND (coalesce(p_filter->>'cpf','') = '' OR strpos(regexp_replace(c.cpf,'\D','','g'), p_filter->>'cpf') > 0))
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(c.dependentes) d
        WHERE (coalesce(p_filter->>'nome','') = '' OR strpos(lower(coalesce(d->>'nome','')),lower(p_filter->>'nome')) > 0)
          AND (coalesce(p_filter->>'cpf','') = '' OR strpos(regexp_replace(coalesce(d->>'cpf',''),'\D','','g'),p_filter->>'cpf') > 0))
    END
$$;

CREATE OR REPLACE FUNCTION public.get_cadastros_page_v1(
  p_filter jsonb, p_after jsonb DEFAULT NULL, p_limit integer DEFAULT 50
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public
AS $$
DECLARE result jsonb; started timestamptz := clock_timestamp();
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE='42501'; END IF;
  IF p_filter->>'status' IS NULL OR p_filter->>'status' NOT IN ('pendentes','enviados')
    OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'INVALID_LIST_QUERY' USING ERRCODE='22023';
  END IF;
  IF p_after IS NOT NULL AND (jsonb_typeof(p_after) <> 'object' OR
    p_after->>'updated_at' IS NULL OR p_after->>'id' IS NULL) THEN
    RAISE EXCEPTION 'INVALID_LIST_CURSOR' USING ERRCODE='22023';
  END IF;
  WITH selected AS MATERIALIZED (
    SELECT c.* FROM public.filter_cadastros_v1(p_filter) c
    WHERE p_after IS NULL OR (c.updated_at,c.id) <
      ((p_after->>'updated_at')::timestamptz,(p_after->>'id')::uuid)
    ORDER BY c.updated_at DESC,c.id DESC LIMIT p_limit + 1
  ), page AS (
    SELECT * FROM selected ORDER BY updated_at DESC,id DESC LIMIT p_limit
  )
  SELECT jsonb_build_object(
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id',id,'status',status,'tipo_cadastro',tipo_cadastro,'nome',nome,'cpf',cpf,
      'data_nascimento',data_nascimento,'motivo_bloqueio',motivo_bloqueio,
      'has_erp_data',erp_dados_associado IS NOT NULL AND erp_dados_associado <> '{}'::jsonb,
      'empresa_id',empresa_id,'empresa_nome',empresa_nome,'empresa_cnpj',empresa_cnpj,'empresa_codigo',empresa_codigo,
      'created_by',created_by,'team_id',team_id,'vendedor_id',vendedor_id,'vendedor_codigo',vendedor_codigo,'vendedor_nome',vendedor_nome,
      'adesionista_id',adesionista_id,'adesionista_codigo',adesionista_codigo,'adesionista_nome',adesionista_nome,
      'plano_codigo',plano_codigo,'plano_nome',plano_nome,'status_adesao_id',status_adesao_id,
      'fluxo_publico',fluxo_publico,'origem_link_id',origem_link_id,
      'link_pendencia_id',link_pendencia_id,'created_at',created_at,'updated_at',updated_at,
      'dependentes', (SELECT coalesce(jsonb_agg(jsonb_build_object('nome',d->>'nome','cpf',d->>'cpf','tipo',d->'tipo')), '[]'::jsonb)
        FROM jsonb_array_elements(page.dependentes) d)
    ) ORDER BY updated_at DESC,id DESC) FROM page),'[]'::jsonb),
    'has_more',(SELECT count(*) > p_limit FROM selected),
    'next_cursor', (SELECT jsonb_build_object('updated_at',updated_at,'id',id) FROM page ORDER BY updated_at,id LIMIT 1),
    'duration_ms', extract(epoch FROM clock_timestamp()-started)*1000
  ) INTO result;
  RETURN result;
END $$;

CREATE OR REPLACE FUNCTION public.count_cadastros_filtered_v1(p_filter jsonb)
RETURNS bigint LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public
AS $$ BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE='42501'; END IF;
  IF p_filter->>'status' IS NULL OR p_filter->>'status' NOT IN ('pendentes','enviados') THEN
    RAISE EXCEPTION 'INVALID_LIST_QUERY' USING ERRCODE='22023';
  END IF;
  RETURN (SELECT count(*) FROM public.filter_cadastros_v1(p_filter));
END $$;

REVOKE ALL ON FUNCTION public.filter_cadastros_v1(jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_cadastros_page_v1(jsonb,jsonb,integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.count_cadastros_filtered_v1(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.filter_cadastros_v1(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_cadastros_page_v1(jsonb,jsonb,integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.count_cadastros_filtered_v1(jsonb) TO authenticated;
