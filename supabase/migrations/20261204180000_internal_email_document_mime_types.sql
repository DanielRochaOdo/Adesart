-- Internal completion emails preserve the uploaded PDF, JPG or PNG.
-- Keep bucket privacy, size limits and object access policies unchanged.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'contracts') THEN
    RAISE EXCEPTION 'Required storage bucket contracts does not exist';
  END IF;

  UPDATE storage.buckets
  SET allowed_mime_types = ARRAY(
    SELECT DISTINCT mime_type
    FROM unnest(allowed_mime_types || ARRAY['application/pdf', 'image/jpeg', 'image/png']) AS mime_type
    ORDER BY mime_type
  )
  WHERE id = 'contracts' AND allowed_mime_types IS NOT NULL;
END;
$$;
