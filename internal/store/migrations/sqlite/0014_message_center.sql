-- Message center. A private message can carry pictures, an account can say
-- who may start one, and reminders (a reply, a mention, a like, a system
-- notice) are stored per recipient so the message center can list them.

ALTER TABLE user_profiles ADD COLUMN message_permission TEXT NOT NULL DEFAULT 'everyone';
ALTER TABLE user_profiles ADD COLUMN notify_reply INTEGER NOT NULL DEFAULT 1;
ALTER TABLE user_profiles ADD COLUMN notify_mention INTEGER NOT NULL DEFAULT 1;
ALTER TABLE user_profiles ADD COLUMN notify_like INTEGER NOT NULL DEFAULT 1;
ALTER TABLE user_profiles ADD COLUMN notify_system INTEGER NOT NULL DEFAULT 1;

-- Accounts that had already closed private messages keep them closed.
UPDATE user_profiles SET message_permission = 'none' WHERE allow_messages = 0;

ALTER TABLE direct_messages ADD COLUMN images TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    actor_id TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL,
    work_key TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    read_at INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications (user_id, created_at DESC);
