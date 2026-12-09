-- A private message can answer an earlier one. The column keeps the short
-- quote the reader saw above the composer, not a second copy of the message.

ALTER TABLE direct_messages ADD COLUMN reply_to TEXT NOT NULL DEFAULT '';
