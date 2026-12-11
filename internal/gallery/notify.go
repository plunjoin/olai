package gallery

import (
	"context"
	"errors"
	"regexp"
	"strings"
	"time"

	"olai/internal/secure"
	"olai/internal/store"
)

// A mention is a published handle, not an email and not a word that merely
// contains @. The handle rules live with profiles; this only finds candidates.
//
// The character after the handle is checked in code. RE2 has no lookahead, and
// consuming that character would swallow the space before the next @, so
// "@river @opal" would only notify river. The client uses the same shape with a
// lookahead; both must keep agreeing.
var mentionPattern = regexp.MustCompile(`(?:^|[^a-zA-Z0-9])@([a-zA-Z0-9][a-zA-Z0-9-]{1,18}[a-zA-Z0-9])`)

func mentionedHandles(body string) []string {
	indexes := mentionPattern.FindAllStringSubmatchIndex(body, -1)
	if len(indexes) == 0 {
		return nil
	}
	seen := map[string]bool{}
	out := make([]string, 0, len(indexes))
	for _, loc := range indexes {
		if loc[3] < len(body) && handleByte(body[loc[3]]) {
			continue
		}
		handle := strings.ToLower(body[loc[2]:loc[3]])
		if seen[handle] || strings.Contains(handle, "--") || len(handle) < 3 || len(handle) > 20 {
			continue
		}
		seen[handle] = true
		out = append(out, handle)
		if len(out) == 5 {
			break
		}
	}
	return out
}

func handleByte(value byte) bool {
	return value == '-' || (value >= '0' && value <= '9') || (value >= 'A' && value <= 'Z') || (value >= 'a' && value <= 'z')
}

// noticeTitle is the creator's own name for the work. It never falls back to
// the prompt: that text can be long, and a reminder should not repeat it.
func noticeTitle(value map[string]any) string {
	if value == nil {
		return ""
	}
	title, _ := value["title"].(string)
	title = strings.TrimSpace(title)
	if title == "" {
		if song, ok := value["song"].(map[string]any); ok {
			title, _ = song["title"].(string)
			title = strings.TrimSpace(title)
		}
	}
	return truncate(title, 40)
}

func noticeExcerpt(body string) string {
	body = strings.TrimSpace(body)
	if index := strings.IndexAny(body, "\r\n"); index >= 0 {
		body = strings.TrimSpace(body[:index])
	}
	return truncate(body, 80)
}

// wantNotice is false for yourself, for someone you block or who blocks you,
// and when that account has switched this reminder off. An account with no
// profile yet still receives them: the default is on.
func (m *Manager) wantNotice(ctx context.Context, recipient, actor, kind string) bool {
	if recipient == "" || actor == "" || recipient == actor {
		return false
	}
	blocked, err := m.DB.BlockedEither(ctx, recipient, actor)
	if err != nil || blocked {
		return false
	}
	profile, err := m.DB.ProfileByUser(ctx, recipient)
	if errors.Is(err, store.ErrNotFound) {
		return true
	}
	if err != nil || profile == nil {
		return false
	}
	switch kind {
	case store.NoticeReply:
		return profile.NotifyReply
	case store.NoticeMention:
		return profile.NotifyMention
	case store.NoticeLike:
		return profile.NotifyLike
	case store.NoticeSystem:
		return profile.NotifySystem
	default:
		return false
	}
}

// notifyComment tells the work's owner about the comment, and tells each
// mentioned account once. The owner is not also told about being mentioned:
// the reply is that notice. A failure here is ignored because the comment is
// already stored; failing the request would make the author retry and post it twice.
func (m *Manager) notifyComment(ctx context.Context, ownerID, actorID, workKey, title, body string) {
	excerpt := noticeExcerpt(body)
	now := time.Now().UnixMilli()
	notifiedOwner := false
	if m.wantNotice(ctx, ownerID, actorID, store.NoticeReply) {
		_ = m.DB.AddNotification(ctx, store.Notification{
			ID: secure.ID(), UserID: ownerID, ActorID: actorID,
			Kind: store.NoticeReply, WorkKey: workKey,
			Body: store.NoticeText(title, excerpt), CreatedAt: now,
		})
		notifiedOwner = true
	}
	// Same timestamp as the reply, so the owner's mention can be told apart
	// from an older one on this work and dropped without touching the reply.
	m.notifyMentions(ctx, actorID, workKey, title, body, now)
	if notifiedOwner {
		_ = m.DB.DeleteNotification(ctx, ownerID, actorID, store.NoticeMention, workKey, now)
	}
}

// NotifyMentions tells each mentioned account once. An empty workKey means
// the mention arrived in a private message, not under a work. The caller
// already stored the message; a failure here is ignored so the author is not
// asked to retry and post it twice. Self, a block and a switched-off reminder
// are skipped. At most five handles are considered.
func (m *Manager) NotifyMentions(ctx context.Context, actorID, workKey, title, body string) {
	m.notifyMentions(ctx, actorID, workKey, title, body, time.Now().UnixMilli())
}

func (m *Manager) notifyMentions(ctx context.Context, actorID, workKey, title, body string, now int64) {
	excerpt := noticeExcerpt(body)
	for _, handle := range mentionedHandles(body) {
		profile, err := m.DB.ProfileByHandle(ctx, handle)
		if err != nil || profile == nil {
			continue
		}
		if !m.wantNotice(ctx, profile.UserID, actorID, store.NoticeMention) {
			continue
		}
		_ = m.DB.AddNotification(ctx, store.Notification{
			ID: secure.ID(), UserID: profile.UserID, ActorID: actorID,
			Kind: store.NoticeMention, WorkKey: workKey,
			Body: store.NoticeText(title, excerpt), CreatedAt: now,
		})
	}
}

// notifyLike tells the owner that someone new saved the work. Repeat saves do
// not call this.
func (m *Manager) notifyLike(ctx context.Context, ownerID, actorID, workKey, title string) {
	if !m.wantNotice(ctx, ownerID, actorID, store.NoticeLike) {
		return
	}
	_ = m.DB.AddNotification(ctx, store.Notification{
		ID: secure.ID(), UserID: ownerID, ActorID: actorID,
		Kind: store.NoticeLike, WorkKey: workKey,
		Body: store.NoticeText(title, ""), CreatedAt: time.Now().UnixMilli(),
	})
}
