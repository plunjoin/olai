package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
)

// Reminder kinds stored in notifications.kind. The message center has one
// tab per kind; a private message is a conversation, not a row here.
const (
	NoticeReply   = "reply"
	NoticeMention = "mention"
	NoticeLike    = "like"
	NoticeSystem  = "system"
)

// ValidNoticeKind reports whether the message center knows this reminder.
func ValidNoticeKind(kind string) bool {
	switch kind {
	case NoticeReply, NoticeMention, NoticeLike, NoticeSystem:
		return true
	default:
		return false
	}
}

// MayMessage reports whether a sender may open a conversation under the
// recipient's permission. senderFollowsRecipient means the sender follows the
// recipient ("people who follow me"). recipientFollowsSender is the reverse
// ("people I follow").
func MayMessage(permission string, senderFollowsRecipient, recipientFollowsSender bool) bool {
	switch NormalizeMessagePermission(permission) {
	case MessageNone:
		return false
	case MessageFollowers:
		return senderFollowsRecipient
	case MessageFollowing:
		return recipientFollowsSender
	case MessageMutual:
		return senderFollowsRecipient && recipientFollowsSender
	default:
		return true
	}
}

// Notification is one reminder for one account. Actor fields are filled when
// the row is listed; they are not stored on the notification itself.
type Notification struct {
	ID          string
	UserID      string
	ActorID     string
	Kind        string
	WorkKey     string
	Body        string
	CreatedAt   int64
	ReadAt      int64
	ActorName   string
	ActorEmail  string
	ActorAvatar string
	ActorHandle string
}

// NoticeText stores the public title and the comment excerpt as data, not as
// a sentence, so the portal can phrase the reminder in the reader's language.
// The title is only a name the creator set. A prompt is never stored here.
func NoticeText(title, excerpt string) string {
	payload, err := json.Marshal(struct {
		Title   string `json:"title,omitempty"`
		Excerpt string `json:"excerpt,omitempty"`
	}{clipNotice(title, 40), clipNotice(excerpt, 80)})
	if err != nil {
		return ""
	}
	return string(payload)
}

// ParseNoticeText reads what NoticeText wrote. A row from an older build that
// stored plain text comes back as the excerpt.
func ParseNoticeText(body string) (title, excerpt string) {
	body = strings.TrimSpace(body)
	if body == "" || !strings.HasPrefix(body, "{") {
		return "", clipNotice(body, 80)
	}
	var payload struct {
		Title   string `json:"title"`
		Excerpt string `json:"excerpt"`
	}
	if err := json.Unmarshal([]byte(body), &payload); err != nil {
		return "", clipNotice(body, 80)
	}
	return clipNotice(payload.Title, 40), clipNotice(payload.Excerpt, 80)
}

func clipNotice(value string, max int) string {
	value = strings.TrimSpace(value)
	runes := []rune(value)
	if len(runes) > max {
		runes = runes[:max]
	}
	return strings.TrimSpace(string(runes))
}

// DeleteNotification removes one reminder written in the same moment, so a
// reply and a mention of the same person do not both land. A miss is not an
// error: the row may never have been written.
func (d *DB) DeleteNotification(ctx context.Context, userID, actorID, kind, workKey string, createdAt int64) error {
	_, err := d.ExecContext(ctx, `DELETE FROM notifications
		WHERE user_id = ? AND actor_id = ? AND kind = ? AND work_key = ? AND created_at = ?`,
		userID, actorID, kind, workKey, createdAt)
	return err
}

// AddNotification stores one reminder. A notice to yourself, or an unknown
// kind, is dropped: those are caller bugs, not rows the reader should see.
func (d *DB) AddNotification(ctx context.Context, notice Notification) error {
	if notice.UserID == "" || notice.UserID == notice.ActorID || !ValidNoticeKind(notice.Kind) {
		return nil
	}
	_, err := d.ExecContext(ctx, `INSERT INTO notifications
		(id, user_id, actor_id, kind, work_key, body, created_at, read_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, 0)`,
		notice.ID, notice.UserID, notice.ActorID, notice.Kind, notice.WorkKey, notice.Body, notice.CreatedAt)
	return err
}

// Notifications lists one account's reminders, newest first. An empty kind
// returns every tab; otherwise only that kind.
func (d *DB) Notifications(ctx context.Context, userID, kind string, limit, offset int) ([]Notification, error) {
	if limit <= 0 {
		limit = 50
	}
	if offset < 0 {
		offset = 0
	}
	rows, err := d.QueryContext(ctx, `SELECT n.id, n.user_id, n.actor_id, n.kind, n.work_key, n.body, n.created_at, n.read_at,
		COALESCE(u.name, ''), COALESCE(u.email, ''), COALESCE(u.avatar, ''), COALESCE(p.handle, '')
		FROM notifications n
		LEFT JOIN users u ON u.id = n.actor_id
		LEFT JOIN user_profiles p ON p.user_id = n.actor_id
		WHERE n.user_id = ? AND (? = '' OR n.kind = ?)
		ORDER BY n.created_at DESC, n.id DESC
		LIMIT ? OFFSET ?`, userID, kind, kind, limit, offset)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Notification{}
	for rows.Next() {
		var item Notification
		if err := rows.Scan(&item.ID, &item.UserID, &item.ActorID, &item.Kind, &item.WorkKey, &item.Body,
			&item.CreatedAt, &item.ReadAt, &item.ActorName, &item.ActorEmail, &item.ActorAvatar, &item.ActorHandle); err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

// MarkNotificationsRead stamps every unread reminder of one kind. An empty
// kind marks them all.
func (d *DB) MarkNotificationsRead(ctx context.Context, userID, kind string, readAt int64) error {
	if kind == "" {
		_, err := d.ExecContext(ctx, `UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at = 0`, readAt, userID)
		return err
	}
	_, err := d.ExecContext(ctx, `UPDATE notifications SET read_at = ? WHERE user_id = ? AND kind = ? AND read_at = 0`, readAt, userID, kind)
	return err
}

// UnreadNotificationCounts is the badge on each message-center tab. Kinds the
// account has never received are present and zero.
func (d *DB) UnreadNotificationCounts(ctx context.Context, userID string) (map[string]int64, error) {
	out := map[string]int64{
		NoticeReply: 0, NoticeMention: 0, NoticeLike: 0, NoticeSystem: 0,
	}
	rows, err := d.QueryContext(ctx, `SELECT kind, COUNT(*) FROM notifications WHERE user_id = ? AND read_at = 0 GROUP BY kind`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var kind string
		var count int64
		if err := rows.Scan(&kind, &count); err != nil {
			return nil, err
		}
		out[kind] = count
	}
	return out, rows.Err()
}

// MessageMediaVisible reports whether this account is in a conversation whose
// messages reference the media id. The id has to appear as a JSON string, so a
// prefix of another id does not match, and an outsider cannot fetch the file
// by guessing the address.
func (d *DB) MessageMediaVisible(ctx context.Context, userID, mediaID string) (bool, error) {
	if userID == "" || mediaID == "" {
		return false, nil
	}
	pattern := "%\"" + escapedLike(mediaID) + "\"%"
	var exists int
	err := d.QueryRowContext(ctx, `SELECT 1 FROM direct_messages m
		JOIN direct_conversations c ON c.id = m.conversation_id
		WHERE (c.low_user_id = ? OR c.high_user_id = ?)
			AND m.images LIKE ? ESCAPE '\'
		LIMIT 1`, userID, userID, pattern).Scan(&exists)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	return err == nil, err
}
