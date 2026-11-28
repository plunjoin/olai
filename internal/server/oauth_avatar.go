package server

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"olai/internal/media"
)

// The portrait a provider hands out is downloaded once, when the account is
// created, and stored in the private media pipeline like an uploaded avatar.
// It is never hotlinked: the page's CSP forbids third-party images, and
// hotlinking would tell the provider the address of every visitor.

// providerAvatarHosts lists the asset domains a provider may serve a
// portrait from. A suffix match covers Google's numbered hosts (lh3, lh4, …)
// and GitHub's asset hosts, while a look-alike such as "evilgoogleusercontent
// .com" stays out.
var providerAvatarHosts = map[string][]string{
	"google": {"googleusercontent.com"},
	"github": {"githubusercontent.com"},
}

// providerPortraitMax caps the download. The avatar slot is small, so an
// oversized picture is refused instead of filling the object store.
const providerPortraitMax = 2 * 1024 * 1024

// providerPortraitTimeout bounds the whole portrait step. The picture is a
// nicety, so a slow provider must not keep the browser waiting on the login
// redirect; the bound covers the download and the storage alike.
const providerPortraitTimeout = 3 * time.Second

// providerAvatarValue stores the provider's portrait as the account's
// default avatar and returns the value to keep in users.avatar. It is a
// package variable so the account flow can be tested without object storage.
var providerAvatarValue = func(s *Server, ctx context.Context, userID, provider, source string) (string, error) {
	return s.applyProviderPortrait(ctx, userID, provider, source)
}

// providerAvatarURL checks that a portrait URL points at the provider's own
// asset host over HTTPS. A different scheme, embedded credentials, a
// non-standard port or a look-alike host is refused before any request is
// made.
func providerAvatarURL(provider, source string) (*url.URL, error) {
	parsed, err := url.Parse(strings.TrimSpace(source))
	if err != nil {
		return nil, errors.New("第三方头像地址无效。")
	}
	if !providerAvatarHopAllowed(parsed, nil, func(host string) bool {
		return providerAvatarHostAllowed(provider, host)
	}) {
		return nil, errors.New("第三方头像地址无效。")
	}
	return parsed, nil
}

// providerAvatarHopAllowed reports whether one hop of the download may be
// fetched. It keeps the secure scheme, carries no credentials or fragment,
// stays on a host the provider serves its assets from, and does not move to
// another port than the one the download started on. The first address and
// every redirect after it are held to the same rules.
func providerAvatarHopAllowed(target, base *url.URL, hostAllowed func(string) bool) bool {
	if target == nil || target.Scheme != "https" || target.User != nil || target.Fragment != "" {
		return false
	}
	host := strings.ToLower(target.Hostname())
	if host == "" || !hostAllowed(host) {
		return false
	}
	port := target.Port()
	if port != "" && port != "443" {
		return base != nil && port == base.Port()
	}
	return true
}

// providerAvatarHostAllowed reports whether a host belongs to the provider's
// own asset domain.
func providerAvatarHostAllowed(provider, host string) bool {
	host = strings.ToLower(host)
	for _, suffix := range providerAvatarHosts[provider] {
		if host == suffix || strings.HasSuffix(host, "."+suffix) {
			return true
		}
	}
	return false
}

// downloadProviderPortrait downloads the provider's portrait. The download
// follows the provider's own proxy setting, the same one the token and
// profile calls use, so a site that cannot reach the provider directly keeps
// working.
func downloadProviderPortrait(ctx context.Context, s *Server, provider, source string) ([]byte, string, error) {
	parsed, err := providerAvatarURL(provider, source)
	if err != nil {
		return nil, "", err
	}
	p, ok := oauthProviderByName(provider)
	if !ok {
		return nil, "", errors.New("第三方头像地址无效。")
	}
	client := s.oauthClient(p)
	hostAllowed := func(host string) bool {
		return providerAvatarHostAllowed(provider, host)
	}
	return fetchProviderPicture(ctx, client, parsed, hostAllowed)
}

// fetchProviderPicture downloads a picture from an address that has already
// been accepted. Every redirect hop is checked again, so a provider cannot
// walk the download off its own asset domain.
func fetchProviderPicture(ctx context.Context, client *http.Client, parsed *url.URL, hostAllowed func(string) bool) ([]byte, string, error) {
	client.CheckRedirect = func(req *http.Request, via []*http.Request) error { return http.ErrUseLastResponse }
	base := parsed
	current := parsed
	for redirects := 0; redirects <= 3; redirects++ {
		if !providerAvatarHopAllowed(current, base, hostAllowed) {
			return nil, "", errors.New("第三方头像地址无效。")
		}
		data, mime, next, err := fetchProviderPictureOnce(ctx, client, current)
		if err != nil {
			return nil, "", err
		}
		if next == nil {
			return data, mime, nil
		}
		current = next
	}
	return nil, "", errors.New("第三方头像读取失败。")
}

// fetchProviderPictureOnce performs one request. It returns the picture and
// its type, or the address a redirect points at when the provider answers
// with one.
func fetchProviderPictureOnce(ctx context.Context, client *http.Client, target *url.URL) ([]byte, string, *url.URL, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, target.String(), nil)
	if err != nil {
		return nil, "", nil, errors.New("第三方头像读取失败。")
	}
	request.Header.Set("Accept", "image/*")
	request.Header.Set("Accept-Encoding", "identity")
	request.Header.Set("User-Agent", "olai")
	response, err := client.Do(request)
	if err != nil {
		return nil, "", nil, errors.New("第三方头像读取失败。")
	}
	defer response.Body.Close()
	if response.StatusCode >= 300 && response.StatusCode <= 399 && response.Header.Get("Location") != "" {
		next, err := url.Parse(response.Header.Get("Location"))
		if err != nil {
			return nil, "", nil, errors.New("第三方头像读取失败。")
		}
		return nil, "", target.ResolveReference(next), nil
	}
	if response.StatusCode != http.StatusOK {
		return nil, "", nil, errors.New("第三方头像读取失败。")
	}
	if encoding := response.Header.Get("Content-Encoding"); encoding != "" && encoding != "identity" {
		return nil, "", nil, errors.New("第三方头像读取失败。")
	}
	if response.ContentLength > providerPortraitMax {
		return nil, "", nil, errors.New("第三方头像过大。")
	}
	data, err := io.ReadAll(io.LimitReader(response.Body, providerPortraitMax+1))
	if err != nil {
		return nil, "", nil, errors.New("第三方头像读取失败。")
	}
	if int64(len(data)) > providerPortraitMax {
		return nil, "", nil, errors.New("第三方头像过大。")
	}
	mime, ok := sniffImageMime(data)
	if !ok {
		return nil, "", nil, errors.New("第三方头像不是可用的图片。")
	}
	return data, mime, nil, nil
}

// sniffImageMime identifies the picture from its leading bytes instead of
// trusting the provider's content type. Only the formats the media pipeline
// already stores are accepted.
func sniffImageMime(data []byte) (string, bool) {
	switch {
	case len(data) >= 8 && string(data[:8]) == "\x89PNG\r\n\x1a\n":
		return "image/png", true
	case len(data) >= 3 && data[0] == 0xFF && data[1] == 0xD8 && data[2] == 0xFF:
		return "image/jpeg", true
	case len(data) >= 12 && string(data[:4]) == "RIFF" && string(data[8:12]) == "WEBP":
		return "image/webp", true
	case len(data) >= 6 && (string(data[:6]) == "GIF87a" || string(data[:6]) == "GIF89a"):
		return "image/gif", true
	}
	return "", false
}

// applyProviderPortrait downloads the provider's portrait and stores it in
// the private media pipeline under the account, so the account shows the same
// picture the owner sees.
func (s *Server) applyProviderPortrait(ctx context.Context, userID, provider, source string) (string, error) {
	if !s.Media.Enabled() {
		return "", errors.New("私有媒体服务暂不可用。")
	}
	ctx, cancel := context.WithTimeout(ctx, providerPortraitTimeout)
	defer cancel()
	data, mime, err := downloadProviderPortrait(ctx, s, provider, source)
	if err != nil {
		return "", err
	}
	identity := media.Identity{Owner: "user:" + userID, UserID: userID}
	// The portrait counts against the account's media budget, the same way a
	// picture the user uploads by hand does.
	if err := s.Media.ReserveUpload(ctx, identity); err != nil {
		return "", err
	}
	if err := s.Media.ReserveBytes(ctx, identity, int64(len(data))); err != nil {
		return "", err
	}
	stored, err := s.Media.Store(ctx, data, mime, "avatar", identity)
	if err != nil {
		return "", err
	}
	return avatarUploadPrefix + stored.ID, nil
}
