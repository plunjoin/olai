package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"olai/internal/presets"
	"olai/internal/secure"
)

const (
	PresetScopeChat        = "chat"
	PresetScopeImage       = "optimize-image"
	PresetScopeVideo       = "optimize-video"
	PresetScopeMusic       = "optimize-music"
	PresetOfficialLimit    = 30
	PresetUserLimit        = 10
	PresetOfficialMaxRunes = 4000
	PresetUserMaxRunes     = 2000
	presetHistoryLimit     = 20
)

var ErrPresetLimit = errors.New("preset limit reached")

// PromptPreset is one official preset or one account's private role. The
// browser only ever sees PublicID; Prompt stays on the server.
type PromptPreset struct {
	ID         string `json:"-"`
	PublicID   string `json:"id"`
	OwnerID    string `json:"-"`
	Scope      string `json:"scope"`
	NameZh     string `json:"nameZh"`
	NameEn     string `json:"nameEn"`
	SummaryZh  string `json:"summaryZh"`
	SummaryEn  string `json:"summaryEn"`
	Prompt     string `json:"prompt"`
	Starters   string `json:"starters"`
	Enabled    bool   `json:"enabled"`
	SortOrder  int    `json:"sortOrder"`
	BuiltinKey string `json:"builtinKey"`
	Version    int    `json:"version"`
	CreatedAt  int64  `json:"createdAt"`
	UpdatedAt  int64  `json:"updatedAt"`
}

func (p PromptPreset) Name(locale string) string {
	if strings.HasPrefix(strings.ToLower(locale), "en") && strings.TrimSpace(p.NameEn) != "" {
		return p.NameEn
	}
	return p.NameZh
}

func (p PromptPreset) Summary(locale string) string {
	if strings.HasPrefix(strings.ToLower(locale), "en") && strings.TrimSpace(p.SummaryEn) != "" {
		return p.SummaryEn
	}
	return p.SummaryZh
}

type PresetVersion struct {
	ID        string `json:"id"`
	Version   int    `json:"version"`
	Prompt    string `json:"prompt"`
	Editor    string `json:"editor"`
	CreatedAt int64  `json:"createdAt"`
}

func newPresetPublicID() string { return "prs_" + secure.Hex(12) }

func nullablePresetOwner(owner string) any {
	if owner == "" {
		return nil
	}
	return owner
}

func validPresetScope(scope string) bool {
	switch scope {
	case PresetScopeChat, PresetScopeImage, PresetScopeVideo, PresetScopeMusic:
		return true
	}
	return false
}

func scanPreset(scanner interface{ Scan(...any) error }) (PromptPreset, error) {
	var item PromptPreset
	var enabled int
	var owner sql.NullString
	err := scanner.Scan(&item.ID, &item.PublicID, &owner, &item.Scope, &item.NameZh, &item.NameEn,
		&item.SummaryZh, &item.SummaryEn, &item.Prompt, &item.Starters, &enabled, &item.SortOrder,
		&item.BuiltinKey, &item.Version, &item.CreatedAt, &item.UpdatedAt)
	item.Enabled = enabled != 0
	item.OwnerID = owner.String
	return item, err
}

const presetColumns = `id, public_id, owner_user_id, scope, name_zh, name_en, summary_zh, summary_en,
	prompt, starters, enabled, sort_order, builtin_key, version, created_at, updated_at`

// PresetByPublicID resolves one enabled official preset or the caller's own
// role. The owner must be checked by the caller before the role is used.
func (d *DB) PresetByPublicID(ctx context.Context, publicID string) (PromptPreset, error) {
	item, err := scanPreset(d.QueryRowContext(ctx, `SELECT `+presetColumns+` FROM prompt_presets WHERE public_id = ?`, publicID))
	if errors.Is(err, sql.ErrNoRows) {
		return PromptPreset{}, ErrNotFound
	}
	return item, err
}

func (d *DB) PublicPresets(ctx context.Context, scope string) ([]PromptPreset, error) {
	rows, err := d.QueryContext(ctx, `SELECT `+presetColumns+` FROM prompt_presets
		WHERE owner_user_id IS NULL AND scope = ? AND enabled != 0 ORDER BY sort_order ASC, public_id ASC`, scope)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []PromptPreset{}
	for rows.Next() {
		item, err := scanPreset(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

// UserPresets lists one account's private chat roles in creation order. The
// owner predicate is part of every role query so another account's id can never
// be resolved through these methods.
func (d *DB) UserPresets(ctx context.Context, userID string) ([]PromptPreset, error) {
	rows, err := d.QueryContext(ctx, `SELECT `+presetColumns+` FROM prompt_presets
		WHERE owner_user_id = ? AND scope = ? ORDER BY created_at ASC, public_id ASC`, userID, PresetScopeChat)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []PromptPreset{}
	for rows.Next() {
		item, err := scanPreset(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func (d *DB) AdminPresets(ctx context.Context, scope string) ([]PromptPreset, error) {
	rows, err := d.QueryContext(ctx, `SELECT `+presetColumns+` FROM prompt_presets
		WHERE owner_user_id IS NULL AND scope = ? ORDER BY sort_order ASC, public_id ASC`, scope)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []PromptPreset{}
	for rows.Next() {
		item, err := scanPreset(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func (d *DB) PresetVersions(ctx context.Context, presetID string, limit int) ([]PresetVersion, error) {
	rows, err := d.QueryContext(ctx, `SELECT id, version, prompt, editor, created_at
		FROM prompt_preset_versions WHERE preset_id = ? ORDER BY version DESC LIMIT ?`, presetID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	versions := []PresetVersion{}
	for rows.Next() {
		var item PresetVersion
		if err := rows.Scan(&item.ID, &item.Version, &item.Prompt, &item.Editor, &item.CreatedAt); err != nil {
			return nil, err
		}
		versions = append(versions, item)
	}
	return versions, rows.Err()
}

func (t *Tx) insertPresetHistory(ctx context.Context, item PromptPreset, editor string) error {
	now := time.Now().UnixMilli()
	if _, err := t.ExecContext(ctx, `INSERT INTO prompt_preset_versions (id, preset_id, version, prompt, editor, created_at)
		VALUES (?, ?, ?, ?, ?, ?)`, newID(), item.ID, item.Version, item.Prompt, editor, now); err != nil {
		return err
	}
	_, err := t.ExecContext(ctx, `DELETE FROM prompt_preset_versions WHERE preset_id = ? AND version NOT IN
		(SELECT version FROM prompt_preset_versions WHERE preset_id = ? ORDER BY version DESC LIMIT ?)`,
		item.ID, item.ID, presetHistoryLimit)
	return err
}

func (d *DB) CreatePreset(ctx context.Context, item PromptPreset, editor string) (PromptPreset, error) {
	now := time.Now().UnixMilli()
	item.ID = newID()
	if item.PublicID == "" {
		item.PublicID = newPresetPublicID()
	}
	item.CreatedAt, item.UpdatedAt = now, now
	item.Version = 1
	owner := nullablePresetOwner(item.OwnerID)
	err := d.InTx(ctx, func(tx *Tx) error {
		var count int
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM prompt_presets WHERE owner_user_id IS ? AND scope = ?`, owner, item.Scope).Scan(&count); err != nil {
			return err
		}
		limit := PresetOfficialLimit
		if item.OwnerID != "" {
			limit = PresetUserLimit
		}
		if count >= limit {
			return ErrPresetLimit
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO prompt_presets (`+presetColumns+`)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			item.ID, item.PublicID, owner, item.Scope, item.NameZh, item.NameEn, item.SummaryZh, item.SummaryEn,
			item.Prompt, item.Starters, boolInt(item.Enabled), item.SortOrder, item.BuiltinKey, item.Version, now, now)
		if err != nil {
			return err
		}
		if item.BuiltinKey != "" {
			if err := tx.insertPresetHistory(ctx, item, editor); err != nil {
				return err
			}
		}
		return nil
	})
	return item, err
}

// UpdatePreset saves all editable fields. When the prompt changed, version is
// incremented and one history row is recorded for official presets.
func (d *DB) UpdatePreset(ctx context.Context, item PromptPreset, editor string) (PromptPreset, error) {
	previous, err := d.PresetByPublicID(ctx, item.PublicID)
	if err != nil {
		return PromptPreset{}, err
	}
	item.ID = previous.ID
	item.OwnerID = previous.OwnerID
	item.BuiltinKey = previous.BuiltinKey
	item.CreatedAt = previous.CreatedAt
	item.UpdatedAt = time.Now().UnixMilli()
	item.Version = previous.Version
	if item.Prompt != previous.Prompt {
		item.Version++
	}
	err = d.InTx(ctx, func(tx *Tx) error {
		_, err := tx.ExecContext(ctx, `UPDATE prompt_presets SET scope = ?, name_zh = ?, name_en = ?, summary_zh = ?, summary_en = ?,
			prompt = ?, starters = ?, enabled = ?, sort_order = ?, version = ?, updated_at = ? WHERE id = ?`,
			item.Scope, item.NameZh, item.NameEn, item.SummaryZh, item.SummaryEn, item.Prompt, item.Starters,
			boolInt(item.Enabled), item.SortOrder, item.Version, item.UpdatedAt, item.ID)
		if err != nil {
			return err
		}
		if item.Version != previous.Version && item.BuiltinKey != "" {
			if err := tx.insertPresetHistory(ctx, item, editor); err != nil {
				return err
			}
		}
		return nil
	})
	return item, err
}

// RestorePreset writes a built-in preset's shipped text back and records one
// version. Only rows with a builtin_key can be restored.
func (d *DB) RestorePreset(ctx context.Context, publicID, editor string) (PromptPreset, error) {
	item, err := d.PresetByPublicID(ctx, publicID)
	if err != nil {
		return PromptPreset{}, err
	}
	if item.BuiltinKey == "" {
		return PromptPreset{}, ErrNotFound
	}
	seed, ok := presets.ByKey(item.BuiltinKey)
	if !ok {
		return PromptPreset{}, ErrNotFound
	}
	starters, err := json.Marshal(seed.Starters)
	if err != nil {
		return PromptPreset{}, err
	}
	item.NameZh, item.NameEn = seed.NameZh, seed.NameEn
	item.SummaryZh, item.SummaryEn = seed.SummaryZh, seed.SummaryEn
	item.Prompt = seed.Prompt
	item.Starters = string(starters)
	item.UpdatedAt = time.Now().UnixMilli()
	item.Version++
	err = d.InTx(ctx, func(tx *Tx) error {
		if _, err := tx.ExecContext(ctx, `UPDATE prompt_presets SET name_zh = ?, name_en = ?, summary_zh = ?, summary_en = ?,
			prompt = ?, starters = ?, version = ?, updated_at = ? WHERE id = ?`,
			item.NameZh, item.NameEn, item.SummaryZh, item.SummaryEn, item.Prompt, item.Starters,
			item.Version, item.UpdatedAt, item.ID); err != nil {
			return err
		}
		return tx.insertPresetHistory(ctx, item, editor)
	})
	return item, err
}

func (d *DB) DeletePreset(ctx context.Context, publicID string) error {
	_, err := d.ExecContext(ctx, `DELETE FROM prompt_presets WHERE public_id = ?`, publicID)
	return err
}

// UserPresetByPublicID resolves a chat role only for its owner. Official rows
// and roles belonging to another account are indistinguishable from missing
// ones here.
func (d *DB) UserPresetByPublicID(ctx context.Context, userID, publicID string) (PromptPreset, error) {
	item, err := scanPreset(d.QueryRowContext(ctx, `SELECT `+presetColumns+`
		FROM prompt_presets WHERE public_id = ? AND owner_user_id = ? AND scope = ?`, publicID, userID, PresetScopeChat))
	if errors.Is(err, sql.ErrNoRows) {
		return PromptPreset{}, ErrNotFound
	}
	return item, err
}

// UserPresetNameExists checks for a duplicate name within one account. Names
// are compared case-insensitively so "助手" and variants cannot clutter the
// picker with indistinguishable roles.
func (d *DB) UserPresetNameExists(ctx context.Context, userID, name, excludePublicID string) (bool, error) {
	var count int
	err := d.QueryRowContext(ctx, `SELECT COUNT(*) FROM prompt_presets
		WHERE owner_user_id = ? AND scope = ? AND lower(name_zh) = lower(?) AND public_id != ?`,
		userID, PresetScopeChat, name, excludePublicID).Scan(&count)
	return count > 0, err
}

// CreateUserPreset inserts a private chat role and re-checks the per-account
// cap inside the same transaction as CreateMemory.
func (d *DB) CreateUserPreset(ctx context.Context, userID string, item PromptPreset) (PromptPreset, error) {
	now := time.Now().UnixMilli()
	item.ID = newID()
	item.PublicID = newPresetPublicID()
	item.OwnerID = userID
	item.Scope = PresetScopeChat
	item.NameEn, item.SummaryZh, item.SummaryEn, item.Starters = "", "", "", "[]"
	item.BuiltinKey = ""
	item.Enabled = true
	item.SortOrder, item.Version = 0, 1
	item.CreatedAt, item.UpdatedAt = now, now
	err := d.InTx(ctx, func(tx *Tx) error {
		var count int
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM prompt_presets
			WHERE owner_user_id = ? AND scope = ?`, userID, PresetScopeChat).Scan(&count); err != nil {
			return err
		}
		if count >= PresetUserLimit {
			return ErrPresetLimit
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO prompt_presets (`+presetColumns+`)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			item.ID, item.PublicID, userID, item.Scope, item.NameZh, item.NameEn, item.SummaryZh, item.SummaryEn,
			item.Prompt, item.Starters, 1, item.SortOrder, item.BuiltinKey, item.Version, now, now)
		return err
	})
	return item, err
}

// UpdateUserPreset changes only the name and body of one owned chat role.
// Ownership is part of the UPDATE predicate, never a separate check that a
// concurrent delete could invalidate.
func (d *DB) UpdateUserPreset(ctx context.Context, userID, publicID, name, prompt string) (PromptPreset, bool, error) {
	previous, err := d.UserPresetByPublicID(ctx, userID, publicID)
	if err != nil {
		return PromptPreset{}, false, err
	}
	now := time.Now().UnixMilli()
	version := previous.Version
	if prompt != previous.Prompt {
		version++
	}
	previous.NameZh = name
	previous.Prompt = prompt
	previous.Version = version
	previous.UpdatedAt = now
	result, err := d.ExecContext(ctx, `UPDATE prompt_presets SET name_zh = ?, prompt = ?, version = ?, updated_at = ?
		WHERE public_id = ? AND owner_user_id = ? AND scope = ?`, name, prompt, version, now,
		publicID, userID, PresetScopeChat)
	if err != nil {
		return PromptPreset{}, false, err
	}
	affected, err := result.RowsAffected()
	if err != nil || affected == 0 {
		return PromptPreset{}, false, err
	}
	return previous, true, nil
}

// DeleteUserPreset removes one owned chat role. A role belonging to another
// account looks like a missing row.
func (d *DB) DeleteUserPreset(ctx context.Context, userID, publicID string) (bool, error) {
	result, err := d.ExecContext(ctx, `DELETE FROM prompt_presets
		WHERE public_id = ? AND owner_user_id = ? AND scope = ?`, publicID, userID, PresetScopeChat)
	if err != nil {
		return false, err
	}
	affected, err := result.RowsAffected()
	return affected > 0, err
}

// SyncSeedPresets inserts missing built-in presets, leaving every existing row
// untouched so a deployment's edits survive upgrades.
func (d *DB) SyncSeedPresets(ctx context.Context) error {
	items, err := presets.All()
	if err != nil {
		return err
	}
	return d.InTx(ctx, func(tx *Tx) error {
		for _, item := range items {
			starters, err := json.Marshal(item.Starters)
			if err != nil {
				return err
			}
			var exists int
			if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM prompt_presets WHERE builtin_key = ?`, item.Key).Scan(&exists); err != nil {
				return err
			}
			if exists > 0 {
				continue
			}
			now := time.Now().UnixMilli()
			preset := PromptPreset{
				ID: newID(), PublicID: newPresetPublicID(), Scope: item.Scope,
				NameZh: item.NameZh, NameEn: item.NameEn, SummaryZh: item.SummaryZh, SummaryEn: item.SummaryEn,
				Prompt: item.Prompt, Starters: string(starters), Enabled: true, SortOrder: item.SortOrder,
				BuiltinKey: item.Key, Version: 1, CreatedAt: now, UpdatedAt: now,
			}
			if _, err := tx.ExecContext(ctx, `INSERT INTO prompt_presets (`+presetColumns+`)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				preset.ID, preset.PublicID, nil, preset.Scope, preset.NameZh, preset.NameEn, preset.SummaryZh, preset.SummaryEn,
				preset.Prompt, preset.Starters, 1, preset.SortOrder, preset.BuiltinKey, 1, now, now); err != nil {
				return err
			}
			if err := tx.insertPresetHistory(ctx, preset, "seed"); err != nil {
				return err
			}
		}
		return nil
	})
}
