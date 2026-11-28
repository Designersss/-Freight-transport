BEGIN;

CREATE OR REPLACE FUNCTION finalize_email_registration() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
    owner_email TEXT;
    profile JSONB;
    credential_hash TEXT;
    preferred_locale TEXT;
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
    INSERT INTO user_profiles (user_id, first_name, last_name, role, company_name, birth_date, locale)
      VALUES (NEW."userId", profile->>'firstName', profile->>'lastName',
        (profile->>'role')::user_role, profile->>'companyName', (profile->>'birthDate')::date, preferred_locale);
    NEW.password := credential_hash;
    NEW."registrationProofHash" := NULL;
    NEW."registrationBrowserHash" := NULL;
    NEW."registrationProfile" := NULL;
    RETURN NEW;
END;
$$;

-- Language is a profile preference, not part of mailbox ownership proof.
ALTER TABLE registration_email_proofs DROP COLUMN locale;

COMMIT;
