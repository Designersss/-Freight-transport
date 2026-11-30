BEGIN;

CREATE OR REPLACE FUNCTION finalize_email_registration() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
    owner_email TEXT;
    profile JSONB;
    credential_hash TEXT;
    preferred_locale TEXT;
    selected_ids UUID[];
BEGIN
    SELECT email INTO owner_email FROM "user"
      WHERE id = NEW."userId" AND "emailVerified" AND username IS NOT NULL
      FOR UPDATE;
    IF NOT FOUND OR NEW."providerId" <> 'credential'
       OR NEW.password IS NULL OR NEW."registrationProofHash" IS NULL
       OR NEW."registrationBrowserHash" IS NULL OR NEW."registrationProfile" IS NULL THEN
        RAISE EXCEPTION 'Invalid registration proof' USING ERRCODE = '23514';
    END IF;
    credential_hash := consume_registration_email_proof(
        NEW."registrationProofHash", owner_email, NEW."registrationBrowserHash");
    IF credential_hash IS NULL THEN
        RAISE EXCEPTION 'Invalid registration proof' USING ERRCODE = '23514';
    END IF;
    profile := NEW."registrationProfile"::jsonb;
    preferred_locale := profile->>'locale';
    IF preferred_locale IS NULL OR preferred_locale NOT IN ('ru', 'en') THEN
        RAISE EXCEPTION 'Invalid registration locale' USING ERRCODE = '23514';
    END IF;
    IF profile->>'role' IS NULL OR profile->>'role' NOT IN ('COMPANY_OWNER', 'DISPATCHER', 'DRIVER') THEN
        RAISE EXCEPTION 'Invalid registration role' USING ERRCODE = '23514';
    END IF;
    IF profile->>'role' = 'COMPANY_OWNER' THEN
        IF jsonb_typeof(profile->'regionIds') IS DISTINCT FROM 'array' THEN
            RAISE EXCEPTION 'Invalid company regions'
              USING ERRCODE = '23514', CONSTRAINT = 'registration_company_regions_check';
        END IF;
        IF jsonb_array_length(profile->'regionIds') NOT BETWEEN 1 AND 200 THEN
            RAISE EXCEPTION 'Invalid company regions'
              USING ERRCODE = '23514', CONSTRAINT = 'registration_company_regions_check';
        END IF;
        selected_ids := ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(profile->'regionIds'));
    ELSIF profile ? 'regionIds' OR profile ? 'companyName' THEN
        RAISE EXCEPTION 'Unexpected company data' USING ERRCODE = '23514';
    END IF;
    INSERT INTO user_profiles (user_id, first_name, last_name, role, birth_date, locale)
      VALUES (NEW."userId", profile->>'firstName', profile->>'lastName',
        (profile->>'role')::user_role, (profile->>'birthDate')::date, preferred_locale);
    IF profile->>'role' = 'COMPANY_OWNER' THEN
        PERFORM create_registration_company(NEW."userId", profile->>'companyName', selected_ids);
    END IF;
    NEW.password := credential_hash;
    NEW."registrationProofHash" := NULL;
    NEW."registrationBrowserHash" := NULL;
    NEW."registrationProfile" := NULL;
    RETURN NEW;
END;
$$;

ALTER TABLE user_profiles DROP COLUMN company_name;

COMMIT;
