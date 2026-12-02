package store

import (
	"context"
	"errors"
	"testing"
)

func TestSeedPresetsSyncIsIdempotent(t *testing.T) {
	ctx := context.Background()
	db := testDB(t)
	if err := db.SyncSeedPresets(ctx); err != nil {
		t.Fatalf("seed: %v", err)
	}
	items, err := db.AdminPresets(ctx, PresetScopeChat)
	if err != nil || len(items) != 4 {
		t.Fatalf("chat seeds = %d err=%v", len(items), err)
	}
	for _, scope := range []string{PresetScopeImage, PresetScopeVideo, PresetScopeMusic} {
		list, err := db.AdminPresets(ctx, scope)
		if err != nil || len(list) != 3 {
			t.Fatalf("%s seeds = %d err=%v", scope, len(list), err)
		}
	}
	defaultPreset := items[0]
	updated := defaultPreset
	updated.Prompt = "管理员改过的正文。"
	updated.NameZh = "改名"
	if _, err := db.UpdatePreset(ctx, updated, "admin-1"); err != nil {
		t.Fatalf("update seed: %v", err)
	}
	if err := db.SyncSeedPresets(ctx); err != nil {
		t.Fatalf("reseed: %v", err)
	}
	again, err := db.PresetByPublicID(ctx, defaultPreset.PublicID)
	if err != nil {
		t.Fatalf("read updated seed: %v", err)
	}
	if again.Prompt != "管理员改过的正文。" || again.NameZh != "改名" {
		t.Fatalf("reseed overwrote edits: %+v", again)
	}
	versions, err := db.PresetVersions(ctx, again.ID, 20)
	if err != nil || len(versions) < 2 || versions[0].Prompt != "管理员改过的正文。" {
		t.Fatalf("versions = %#v err=%v", versions, err)
	}
	restored, err := db.RestorePreset(ctx, defaultPreset.PublicID, "admin-2")
	if err != nil {
		t.Fatalf("restore: %v", err)
	}
	if restored.Prompt != defaultPreset.Prompt || restored.Version != again.Version+1 {
		t.Fatalf("restore did not write seed text and a new version: %+v", restored)
	}
}

func TestPresetPublicLookupAndLimit(t *testing.T) {
	ctx := context.Background()
	db := testDB(t)
	if err := db.SyncSeedPresets(ctx); err != nil {
		t.Fatalf("seed: %v", err)
	}
	items, err := db.PublicPresets(ctx, PresetScopeChat)
	if err != nil || len(items) != 4 {
		t.Fatalf("public list = %d err=%v", len(items), err)
	}
	for _, item := range items {
		if item.OwnerID != "" || !item.Enabled {
			t.Fatalf("public list exposed a private or disabled row: %+v", item)
		}
	}
	if _, err := db.PresetByPublicID(ctx, "prs_notavalidid"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("unknown preset error = %v", err)
	}
}
