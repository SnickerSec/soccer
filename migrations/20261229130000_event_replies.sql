-- Up Migration

-- Whether a family is coming. The answer was to a date and a time, so it keeps
-- the ones it was given for and counts only while the event still has them:
-- "going" on Saturday says nothing about Sunday.
CREATE TABLE event_replies (
    fixture_id UUID NOT NULL REFERENCES fixtures(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    going BOOLEAN NOT NULL,
    game_date DATE NOT NULL,
    game_time TEXT NOT NULL,
    replied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (fixture_id, user_id)
);
CREATE INDEX idx_event_replies_user ON event_replies(user_id);

-- Down Migration

DROP TABLE event_replies;
