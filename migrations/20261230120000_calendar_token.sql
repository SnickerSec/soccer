-- Up Migration

-- The secret in one member's calendar address. A calendar app sends no cookie,
-- so the address is all that says who is asking. Kept on the membership so that
-- leaving the team, or being removed, ends it.
ALTER TABLE team_members ADD COLUMN calendar_token TEXT UNIQUE;

-- Down Migration

ALTER TABLE team_members DROP COLUMN calendar_token;
