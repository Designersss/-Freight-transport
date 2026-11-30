BEGIN;

-- Shared by company settings and both registration completion paths.
-- Call inside the same transaction as the dependent writes.
CREATE FUNCTION lock_active_company_regions(selected_ids UUID[])
RETURNS BOOLEAN LANGUAGE plpgsql AS $$
DECLARE
  matched INTEGER;
BEGIN
  IF selected_ids IS NULL OR cardinality(selected_ids) NOT BETWEEN 1 AND 200
     OR array_ndims(selected_ids) <> 1 THEN
    RETURN false;
  END IF;

  -- UUID equality and the row count reject duplicates, NULLs and missing IDs.
  -- FOR SHARE conflicts with changes to the region's active/country fields.
  PERFORM id FROM regions
    WHERE id = ANY(selected_ids) AND country_code = 'RU' AND active
    ORDER BY id
    FOR SHARE;
  GET DIAGNOSTICS matched = ROW_COUNT;
  RETURN matched = cardinality(selected_ids);
END;
$$;

-- The caller has inserted the profile in the current registration transaction.
-- No partial company or region links are committed on failure.
CREATE FUNCTION create_registration_company(
  owner_id TEXT, company_name TEXT, selected_ids UUID[]
) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE
  new_company_id UUID;
  normalized_name TEXT := btrim(company_name);
BEGIN
  PERFORM user_id FROM user_profiles
    WHERE user_id = owner_id AND role = 'COMPANY_OWNER' AND status = 'ACTIVE'
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid company owner'
      USING ERRCODE = '23514', CONSTRAINT = 'registration_company_owner_check';
  END IF;

  IF normalized_name IS NULL OR normalized_name = ''
     OR char_length(normalized_name) > 200 OR company_name ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'Invalid company name'
      USING ERRCODE = '23514', CONSTRAINT = 'registration_company_name_check';
  END IF;
  IF NOT lock_active_company_regions(selected_ids) THEN
    RAISE EXCEPTION 'Invalid company regions'
      USING ERRCODE = '23514', CONSTRAINT = 'registration_company_regions_check';
  END IF;

  INSERT INTO companies (id, owner_user_id, name)
    VALUES (gen_random_uuid(), owner_id, normalized_name)
    RETURNING id INTO new_company_id;
  INSERT INTO company_regions (company_id, region_id)
    SELECT new_company_id, region_id FROM unnest(selected_ids) AS selected(region_id);
  RETURN new_company_id;
END;
$$;

COMMIT;
