BEGIN;

ALTER TABLE user_profiles
  ADD COLUMN time_zone VARCHAR(100) NOT NULL DEFAULT 'Europe/Moscow',
  ADD CONSTRAINT user_profiles_time_zone_check CHECK (
    time_zone ~ '^[A-Za-z][A-Za-z0-9_+/-]*$'
  );

COMMIT;
