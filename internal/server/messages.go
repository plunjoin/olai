package server

import (
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"olai/internal/gallery"
	"olai/internal/media"
	"olai/internal/secure"
	"olai/internal/store"
)

// messageImageMax is how many pictures one private message may carry.
const messageImageMax = 4

var messageMediaID = regexp.MustCompile(`^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$`)

// messageImageMimes are the pictures the composer offers. Anything else stays
// private, including svg, which a browser would run as a page.
var messageImageMimes = map[string]bool{
	"image/png": true, "image/jpeg": true, "image/webp": true, "image/gif": true,
}

// mayMessage applies the recipient's permission. "followers" means the sender
// follows them; "following" means they follow the sender; "mutual" needs both.
func (s *Server) mayMessage(r *http.Request, senderID string, recipient store.Profile) (bool, error) {
	senderFollows, err := s.DB.IsFollowing(r.Context(), senderID, recipient.UserID)
	if err != nil {
		return false, err
	}
	recipientFollows, err := s.DB.IsFollowing(r.Context(), recipient.UserID, senderID)
	if err != nil {
		return false, err
	}
	return store.MayMessage(recipient.MessagePermission, senderFollows, recipientFollows), nil
}

// messageImages checks every picture the sender attached. Each one has to be
// an image this account uploaded, addressed as /api/media/<uuid>. The stored
// value is only the id; the response rewrites it to a route the other person
// in the conversation can open.
func (s *Server) messageImages(r *http.Request, senderID string, raw any) ([]string, bool) {
	if raw == nil {
		return nil, true
	}
	list, ok := raw.([]any)
	if !ok || len(list) > messageImageMax {
		return nil, false
	}
	ids := make([]string, 0, len(list))
	seen := map[string]bool{}
	for _, item := range list {
		object, ok := item.(map[string]any)
		if !ok {
			return nil, false
		}
		url, _ := object["url"].(string)
		id := strings.TrimPrefix(url, "/api/media/")
		if id == url || !messageMediaID.MatchString(id) || seen[id] {
			return nil, false
		}
		seen[id] = true
		row, err := s.DB.MediaByID(r.Context(), id)
		if err != nil || row == nil || row.Owner != "user:"+senderID || !messageImageMimes[row.Mime] {
			return nil, false
		}
		ids = append(ids, id)
	}
	return ids, true
}

func messageImageURLs(raw string) []any {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	var ids []string
	if err := json.Unmarshal([]byte(raw), &ids); err != nil {
		return nil
	}
	out := make([]any, 0, len(ids))
	for _, id := range ids {
		if !messageMediaID.MatchString(id) {
			continue
		}
		out = append(out, map[string]any{"url": "/api/messages/media/" + id})
	}
	return out
}

// inboxPreview is the one line under a conversation. A picture with no text
// has nothing else to show, so the list says so instead of looking empty.
func inboxPreview(body, images string) string {
	if body != "" {
		return body
	}
	if len(messageImageURLs(images)) > 0 {
		return "［图片］"
	}
	return ""
}

func (s *Server) handleInbox(w http.ResponseWriter, r *http.Request) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	items, err := s.DB.Inbox(r.Context(), user.ID, 50, 0)
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "私信暂不可用，请稍后重试。")
		return
	}
	unread, err := s.DB.UnreadMessageCount(r.Context(), user.ID)
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "私信暂不可用，请稍后重试。")
		return
	}
	out := make([]any, 0, len(items))
	for _, item := range items {
		out = append(out, map[string]any{
			"id": item.ConversationID,
			"with": map[string]any{
				"id": item.OtherHandle, "name": publicProfileName(item.OtherName), "avatar": gallery.PublicAvatar(item.OtherUserID, item.OtherAvatar),
			},
			"last": inboxPreview(item.LastBody, item.LastImages), "mine": item.LastSenderID == user.ID,
			"updatedAt": item.UpdatedAt, "unread": item.Unread,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"conversations": out, "unread": unread})
}

func (s *Server) handleConversation(w http.ResponseWriter, r *http.Request) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	profile, ok := s.profileByHandle(w, r)
	if !ok {
		return
	}
	if profile.UserID == user.ID {
		writeError(w, http.StatusBadRequest, "不能给自己发私信。")
		return
	}
	blocked, err := s.DB.BlockedEither(r.Context(), user.ID, profile.UserID)
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "私信暂不可用，请稍后重试。")
		return
	}
	if blocked {
		writeError(w, http.StatusForbidden, "无法给这位用户发私信。")
		return
	}
	if r.Method == http.MethodPost {
		allowed, err := s.mayMessage(r, user.ID, *profile)
		if err != nil {
			writeError(w, http.StatusServiceUnavailable, "私信暂不可用，请稍后重试。")
			return
		}
		if !allowed {
			writeError(w, http.StatusForbidden, "这位用户没有开放私信。")
			return
		}
	}
	conversation, err := s.DB.OpenConversation(r.Context(), secure.ID(), user.ID, profile.UserID)
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "私信暂不可用，请稍后重试。")
		return
	}
	if r.Method == http.MethodPost {
		input, err := readJSONObject(r, 16*1024)
		if err != nil {
			writeError(w, http.StatusBadRequest, "私信格式无效。")
			return
		}
		body, _ := input["body"].(string)
		body = cleanText(body, messageMax)
		replyTo, _ := input["replyTo"].(string)
		replyTo = cleanText(replyTo, 80)
		replyToID, _ := input["replyToId"].(string)
		replyToID = strings.TrimSpace(replyToID)
		if replyToID != "" {
			if !messageMediaID.MatchString(replyToID) {
				writeError(w, http.StatusBadRequest, "回复的消息不存在。")
				return
			}
			inConversation, err := s.DB.DirectMessageIn(r.Context(), conversation.ID, replyToID)
			if err != nil {
				writeError(w, http.StatusServiceUnavailable, "私信暂不可用，请稍后重试。")
				return
			}
			if !inConversation {
				writeError(w, http.StatusBadRequest, "回复的消息不存在。")
				return
			}
		}
		images, ok := s.messageImages(r, user.ID, input["images"])
		if !ok {
			writeError(w, http.StatusBadRequest, "图片无效，请重新选择后再发送。")
			return
		}
		if (body == "" && len(images) == 0) || utf8.RuneCountInString(body) > messageMax {
			writeError(w, http.StatusBadRequest, "私信不能为空，也不能超过 2000 字。")
			return
		}
		encoded := ""
		if len(images) > 0 {
			raw, err := json.Marshal(images)
			if err != nil {
				writeError(w, http.StatusServiceUnavailable, "私信暂不可用，请稍后重试。")
				return
			}
			encoded = string(raw)
		}
		message := store.DirectMessage{
			ID: secure.ID(), ConversationID: conversation.ID, SenderID: user.ID,
			Body: body, Images: encoded, ReplyTo: replyTo, ReplyToID: replyToID, CreatedAt: time.Now().UnixMilli(),
		}
		if err := s.DB.AddDirectMessage(r.Context(), message); err != nil {
			writeError(w, http.StatusServiceUnavailable, "私信暂不可用，请稍后重试。")
			return
		}
		// The row is already stored. Mention reminders use the same @handle
		// rules as a comment, but they are not tied to a work.
		if s.Gallery != nil {
			s.Gallery.NotifyMentions(r.Context(), user.ID, "", "", body)
		}
	}
	messages, err := s.DB.DirectMessages(r.Context(), conversation.ID, 50, 0)
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "私信暂不可用，请稍后重试。")
		return
	}
	_ = s.DB.MarkConversationRead(r.Context(), conversation.ID, user.ID, time.Now().UnixMilli())
	out := make([]any, 0, len(messages))
	for index := len(messages) - 1; index >= 0; index-- {
		message := messages[index]
		item := map[string]any{
			"id": message.ID, "body": message.Body, "mine": message.SenderID == user.ID, "createdAt": message.CreatedAt,
		}
		if images := messageImageURLs(message.Images); len(images) > 0 {
			item["images"] = images
		}
		if message.ReplyTo != "" {
			item["replyTo"] = message.ReplyTo
		}
		if message.ReplyToID != "" {
			item["replyToId"] = message.ReplyToID
		}
		out = append(out, item)
	}
	writeJSON(w, http.StatusOK, map[string]any{"id": conversation.ID, "messages": out})
}

// handleMessageMedia serves a picture that was sent inside a conversation. The
// private media route only opens for the account that uploaded it, so the other
// person would see nothing. This route opens it for either member, and only
// when a message in their conversation names the picture.
func (s *Server) handleMessageMedia(w http.ResponseWriter, r *http.Request) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	if !messageMediaID.MatchString(id) {
		writeError(w, http.StatusNotFound, "图片不存在或无权查看。")
		return
	}
	visible, err := s.DB.MessageMediaVisible(r.Context(), user.ID, id)
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "图片暂不可用，请稍后重试。")
		return
	}
	if !visible {
		writeError(w, http.StatusNotFound, "图片不存在或无权查看。")
		return
	}
	row, err := s.DB.MediaByID(r.Context(), id)
	if errors.Is(err, store.ErrNotFound) || row == nil || !messageImageMimes[row.Mime] {
		writeError(w, http.StatusNotFound, "图片不存在或无权查看。")
		return
	}
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "图片暂不可用，请稍后重试。")
		return
	}
	if !s.Media.Enabled() {
		mediaFailure(w, r, &media.Error{Status: http.StatusServiceUnavailable, Code: "MEDIA_UNAVAILABLE", Message: "私有媒体服务暂不可用。"})
		return
	}
	if err := s.Media.AssertMediaOrigin(r, false); err != nil {
		mediaFailure(w, r, err)
		return
	}
	identity, err := s.Media.Identify(r.Context(), w, r)
	if err != nil {
		mediaFailure(w, r, err)
		return
	}
	if err := s.Media.ServeMedia(r.Context(), w, r, identity, row); err != nil {
		mediaFailure(w, r, err)
	}
}

func (s *Server) handleNotifications(w http.ResponseWriter, r *http.Request) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	kind := r.URL.Query().Get("kind")
	if kind != "" && !store.ValidNoticeKind(kind) {
		writeError(w, http.StatusBadRequest, "通知类型无效。")
		return
	}
	items, err := s.DB.Notifications(r.Context(), user.ID, kind, 50, 0)
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "通知暂不可用，请稍后重试。")
		return
	}
	counts, err := s.DB.UnreadNotificationCounts(r.Context(), user.ID)
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "通知暂不可用，请稍后重试。")
		return
	}
	// Opening a tab marks that tab read. The counts above are from before that,
	// so the badge the reader just opened still shows what was waiting.
	if kind != "" {
		_ = s.DB.MarkNotificationsRead(r.Context(), user.ID, kind, time.Now().UnixMilli())
	}
	out := make([]any, 0, len(items))
	for _, item := range items {
		title, excerpt := store.ParseNoticeText(item.Body)
		row := map[string]any{
			"id": item.ID, "kind": item.Kind, "createdAt": item.CreatedAt, "read": item.ReadAt != 0,
			"title": title, "excerpt": excerpt,
		}
		if item.WorkKey != "" {
			row["workId"] = "gallery_" + item.WorkKey
		}
		if item.ActorID != "" {
			row["actor"] = map[string]any{
				"id": item.ActorHandle, "name": publicProfileName(store.DisplayName(item.ActorName, item.ActorEmail)),
				"avatar": gallery.PublicAvatar(item.ActorID, item.ActorAvatar),
			}
		}
		out = append(out, row)
	}
	writeJSON(w, http.StatusOK, map[string]any{"notifications": out, "unread": counts})
}

func (s *Server) handleFavoriteFolders(w http.ResponseWriter, r *http.Request) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	switch r.Method {
	case http.MethodGet:
		folders, err := s.DB.FavoriteFolders(r.Context(), user.ID)
		if err != nil {
			writeError(w, http.StatusServiceUnavailable, "收藏分类暂不可用，请稍后重试。")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"folders": folderPayloads(folders)})
	case http.MethodPost:
		input, err := readJSONObject(r, 8*1024)
		if err != nil {
			writeError(w, http.StatusBadRequest, "分类格式无效。")
			return
		}
		name, _ := input["name"].(string)
		name = cleanText(name, folderNameMax)
		if name == "" {
			writeError(w, http.StatusBadRequest, "请填写分类名称。")
			return
		}
		existing, err := s.DB.FavoriteFolders(r.Context(), user.ID)
		if err != nil {
			writeError(w, http.StatusServiceUnavailable, "收藏分类暂不可用，请稍后重试。")
			return
		}
		if len(existing) >= folderLimit {
			writeError(w, http.StatusBadRequest, "收藏分类已达上限。")
			return
		}
		folder := store.FavoriteFolder{ID: secure.ID(), UserID: user.ID, Name: name, CreatedAt: time.Now().UnixMilli()}
		if err := s.DB.CreateFavoriteFolder(r.Context(), folder); err != nil {
			writeError(w, http.StatusConflict, "已有同名分类。")
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"folder": folderPayload(folder)})
	default:
		writeError(w, http.StatusNotFound, "接口不存在。")
	}
}

func (s *Server) handleFavoriteFolder(w http.ResponseWriter, r *http.Request) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	if !folderIDPattern.MatchString(id) {
		writeError(w, http.StatusNotFound, "找不到这个分类。")
		return
	}
	switch r.Method {
	case http.MethodPut:
		input, err := readJSONObject(r, 8*1024)
		if err != nil {
			writeError(w, http.StatusBadRequest, "分类格式无效。")
			return
		}
		name, _ := input["name"].(string)
		name = cleanText(name, folderNameMax)
		if name == "" {
			writeError(w, http.StatusBadRequest, "请填写分类名称。")
			return
		}
		renamed, err := s.DB.RenameFavoriteFolder(r.Context(), id, user.ID, name)
		if err != nil {
			writeError(w, http.StatusConflict, "已有同名分类。")
			return
		}
		if !renamed {
			writeError(w, http.StatusNotFound, "找不到这个分类。")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	case http.MethodDelete:
		removed, err := s.DB.DeleteFavoriteFolder(r.Context(), id, user.ID)
		if err != nil {
			writeError(w, http.StatusServiceUnavailable, "收藏分类暂不可用，请稍后重试。")
			return
		}
		if !removed {
			writeError(w, http.StatusNotFound, "找不到这个分类。")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	default:
		writeError(w, http.StatusNotFound, "接口不存在。")
	}
}

func (s *Server) handleFavoritePlacement(w http.ResponseWriter, r *http.Request) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	key, ok := galleryRecordKey(r.PathValue("id"))
	if !ok {
		writeError(w, http.StatusNotFound, "作品不存在或已被隐藏。")
		return
	}
	input, err := readJSONObject(r, 4*1024)
	if err != nil {
		writeError(w, http.StatusBadRequest, "分类格式无效。")
		return
	}
	folder, _ := input["folder"].(string)
	if folder != "" && !folderIDPattern.MatchString(folder) {
		writeError(w, http.StatusBadRequest, "收藏分类无效。")
		return
	}
	owned, err := s.DB.FavoriteFolderOwned(r.Context(), folder, user.ID)
	if err != nil || !owned {
		writeError(w, http.StatusBadRequest, "收藏分类无效。")
		return
	}
	moved, err := s.DB.SetFavoriteFolder(r.Context(), user.ID, key, folder)
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "收藏分类暂不可用，请稍后重试。")
		return
	}
	if !moved {
		writeError(w, http.StatusNotFound, "请先收藏这件作品。")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "folder": folder})
}

func (s *Server) handleRecordVisibility(w http.ResponseWriter, r *http.Request) {
	user, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	key, ok := galleryRecordKey(r.PathValue("id"))
	if !ok {
		writeError(w, http.StatusNotFound, "作品不存在。")
		return
	}
	input, err := readJSONObject(r, 2*1024)
	if err != nil {
		writeError(w, http.StatusBadRequest, "公开设置格式无效。")
		return
	}
	visibility, _ := input["visibility"].(string)
	if visibility != "public" && visibility != "private" {
		writeError(w, http.StatusBadRequest, "公开设置只能是公开或私密。")
		return
	}
	changed, err := s.DB.SetRecordVisibility(r.Context(), key, user.ID, visibility)
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "公开设置暂不可用，请稍后重试。")
		return
	}
	if !changed {
		writeError(w, http.StatusNotFound, "作品不存在。")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"visibility": visibility})
}

var folderIDPattern = regexp.MustCompile(`^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$`)

func galleryRecordKey(id string) (string, bool) {
	const prefix = "gallery_"
	if len(id) != len(prefix)+64 || id[:len(prefix)] != prefix {
		return "", false
	}
	key := id[len(prefix):]
	for _, char := range key {
		if !((char >= '0' && char <= '9') || (char >= 'a' && char <= 'f')) {
			return "", false
		}
	}
	return key, true
}

func folderPayload(folder store.FavoriteFolder) map[string]any {
	return map[string]any{"id": folder.ID, "name": folder.Name, "count": folder.Count, "createdAt": folder.CreatedAt}
}

func folderPayloads(folders []store.FavoriteFolder) []any {
	out := make([]any, 0, len(folders))
	for _, folder := range folders {
		out = append(out, folderPayload(folder))
	}
	return out
}
