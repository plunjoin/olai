-- Prompt presets are opaque server-side instructions. An empty owner means an
-- official preset; a non-empty owner is that account's private role.
CREATE TABLE prompt_presets (
  id TEXT PRIMARY KEY,
  public_id TEXT NOT NULL UNIQUE,
  owner_user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL,
  name_zh TEXT NOT NULL,
  name_en TEXT NOT NULL DEFAULT '',
  summary_zh TEXT NOT NULL DEFAULT '',
  summary_en TEXT NOT NULL DEFAULT '',
  prompt TEXT NOT NULL,
  starters TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  builtin_key TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);
CREATE INDEX prompt_presets_scope_idx
  ON prompt_presets(owner_user_id, scope, enabled, sort_order);
CREATE TABLE prompt_preset_versions (
  id TEXT PRIMARY KEY,
  preset_id TEXT NOT NULL REFERENCES prompt_presets(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  prompt TEXT NOT NULL,
  editor TEXT NOT NULL,
  created_at BIGINT NOT NULL
);
