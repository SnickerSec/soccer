-- Up Migration

-- A parent who joined by the family link with a name and no Google account.
-- They have no e-mail address, and nobody else may be without one.
ALTER TABLE profiles
    ADD COLUMN is_guest BOOLEAN NOT NULL DEFAULT FALSE,
    ALTER COLUMN email DROP NOT NULL,
    ADD CONSTRAINT profiles_email_unless_guest CHECK (is_guest OR email IS NOT NULL);

-- How a guest gets in on a second device, or in the app an iPhone installs,
-- which does not share the browser's cookies. One at a time, spent when used.
CREATE TABLE guest_codes (
    user_id UUID PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL
);

-- Down Migration

DROP TABLE guest_codes;
DELETE FROM profiles WHERE is_guest;
ALTER TABLE profiles
    DROP CONSTRAINT profiles_email_unless_guest,
    ALTER COLUMN email SET NOT NULL,
    DROP COLUMN is_guest;
