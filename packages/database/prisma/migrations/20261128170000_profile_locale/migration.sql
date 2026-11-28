BEGIN;
ALTER TABLE user_profiles
    ADD COLUMN locale TEXT NOT NULL DEFAULT 'ru',
    ADD CONSTRAINT user_profiles_locale_check CHECK (locale IN ('ru', 'en'));
ALTER TABLE registration_email_proofs
    ADD COLUMN locale TEXT NOT NULL DEFAULT 'ru',
    ADD CONSTRAINT registration_email_proofs_locale_check CHECK (locale IN ('ru', 'en'));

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
    SELECT locale INTO preferred_locale FROM registration_email_proofs
      WHERE token_hash = NEW."registrationProofHash" AND email = owner_email
        AND browser_hash = NEW."registrationBrowserHash" FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invalid registration proof' USING ERRCODE = '23514';
    END IF;
    credential_hash := consume_registration_email_proof(
        NEW."registrationProofHash", owner_email, NEW."registrationBrowserHash");
    IF credential_hash IS NULL THEN
        RAISE EXCEPTION 'Invalid registration proof' USING ERRCODE = '23514';
    END IF;
    profile := NEW."registrationProfile"::jsonb;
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

COMMIT;
