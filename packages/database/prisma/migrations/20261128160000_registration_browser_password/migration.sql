BEGIN;

-- Previous email-only proofs cannot establish ownership of a password.
-- Invalidate only unfinished proofs, never registered users or credentials.
DELETE FROM registration_email_proofs;
ALTER TABLE registration_email_proofs
    ADD COLUMN browser_hash TEXT NOT NULL,
    ADD COLUMN password_hash TEXT NOT NULL,
    ADD CONSTRAINT registration_email_proofs_browser_check
      CHECK (browser_hash ~ '^[0-9a-f]{64}$' AND password_hash <> '');
CREATE INDEX registration_email_proofs_browser_idx
    ON registration_email_proofs (browser_hash, email);

ALTER TABLE "account"
    ADD COLUMN "registrationBrowserHash" TEXT,
    DROP CONSTRAINT account_registration_proof_ephemeral,
    ADD CONSTRAINT account_registration_proof_ephemeral
      CHECK ("registrationProofHash" IS NULL AND "registrationBrowserHash" IS NULL
             AND "registrationProfile" IS NULL);

CREATE FUNCTION consume_registration_email_proof(proof_hash TEXT, proof_email TEXT, proof_browser_hash TEXT)
RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE
    expiry TIMESTAMPTZ;
    credential_hash TEXT;
BEGIN
    SELECT expires_at, password_hash INTO expiry, credential_hash
      FROM registration_email_proofs
      WHERE token_hash = proof_hash AND email = proof_email AND browser_hash = proof_browser_hash
      FOR UPDATE;
    IF NOT FOUND OR expiry <= clock_timestamp() THEN
        RETURN NULL;
    END IF;
    DELETE FROM registration_email_proofs WHERE token_hash = proof_hash;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    RETURN credential_hash;
END;
$$;

CREATE OR REPLACE FUNCTION finalize_email_registration() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
    owner_email TEXT;
    profile JSONB;
    credential_hash TEXT;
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
    IF profile->>'role' IS NULL OR profile->>'role' NOT IN ('COMPANY_OWNER', 'DISPATCHER', 'DRIVER') THEN
        RAISE EXCEPTION 'Invalid registration role' USING ERRCODE = '23514';
    END IF;
    INSERT INTO user_profiles (user_id, first_name, last_name, role, company_name, birth_date)
      VALUES (NEW."userId", profile->>'firstName', profile->>'lastName',
        (profile->>'role')::user_role, profile->>'companyName', (profile->>'birthDate')::date);
    NEW.password := credential_hash;
    NEW."registrationProofHash" := NULL;
    NEW."registrationBrowserHash" := NULL;
    NEW."registrationProfile" := NULL;
    RETURN NEW;
END;
$$;

DROP TRIGGER account_finalize_email_registration ON "account";
CREATE TRIGGER account_finalize_email_registration
    BEFORE INSERT ON "account" FOR EACH ROW
    WHEN (NEW."registrationProofHash" IS NOT NULL OR NEW."registrationBrowserHash" IS NOT NULL
          OR NEW."registrationProfile" IS NOT NULL)
    EXECUTE FUNCTION finalize_email_registration();
DROP FUNCTION consume_registration_email_proof(TEXT, TEXT);
COMMIT;
