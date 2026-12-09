-- A reply points at the message it answers, so the reader can jump back to it.
-- The short quote stays in reply_to; this column only holds the id.

ALTER TABLE direct_messages ADD COLUMN reply_to_id TEXT NOT NULL DEFAULT '';
