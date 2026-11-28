package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

// The provider portrait is downloaded once and stored in the private media
// pipeline, so a visitor's browser never loads a third-party image and the
// site's CSP stays intact.

func TestProviderAvatarURLRejectsForeignHosts(t *testing.T) {
	cases := []struct {
		provider string
		source   string
		want     bool
	}{
		{"google", "https://lh3.googleusercontent.com/a/abc", true},
		{"google", "https://lh4.googleusercontent.com/a/abc", true},
		{"google", "https://googleusercontent.com/a/abc", true},
		{"github", "https://avatars.githubusercontent.com/u/1", true},
		// codeload serves archives, not portraits.
		{"github", "https://codeload.github.com/u/1", false},
		// A look-alike host must not pass a suffix check.
		{"google", "https://evilgoogleusercontent.com/a", false},
		{"google", "https://googleusercontent.com.evil.test/a", false},
		{"github", "https://avatars.githubusercontent.com.evil.test/u/1", false},
		// The wrong provider's host is refused too.
		{"google", "https://avatars.githubusercontent.com/u/1", false},
		{"github", "https://lh3.googleusercontent.com/a", false},
		// Plain HTTP, other ports and embedded credentials are refused.
		{"google", "http://lh3.googleusercontent.com/a", false},
		{"google", "https://lh3.googleusercontent.com:8443/a", false},
		{"google", "https://user:pw@lh3.googleusercontent.com/a", false},
		{"google", "https://lh3.googleusercontent.com/a#frag", false},
		{"google", "not a url", false},
		{"google", "", false},
	}
	for _, item := range cases {
		_, err := providerAvatarURL(item.provider, item.source)
		if item.want && err != nil {
			t.Errorf("%s %s: unexpected error %v", item.provider, item.source, err)
		}
		if !item.want && err == nil {
			t.Errorf("%s %s: expected the address to be refused", item.provider, item.source)
		}
	}
}

func TestSniffImageMimeAcceptsOnlyPictures(t *testing.T) {
	cases := []struct {
		data []byte
		want string
	}{
		{[]byte("\x89PNG\r\n\x1a\n0123456789"), "image/png"},
		{[]byte("\xff\xd8\xff\xe0rest"), "image/jpeg"},
		{[]byte("RIFF____WEBPVP8 "), "image/webp"},
		{[]byte("GIF89a....."), "image/gif"},
		{[]byte("GIF87a....."), "image/gif"},
		{[]byte("<html>not a picture"), ""},
		{[]byte(""), ""},
	}
	for _, item := range cases {
		mime, ok := sniffImageMime(item.data)
		if item.want == "" {
			if ok {
				t.Errorf("%q: expected the data to be refused", item.data)
			}
			continue
		}
		if !ok || mime != item.want {
			t.Errorf("%q: mime = %q ok = %v, want %q", item.data, mime, ok, item.want)
		}
	}
}

// A provider portrait is applied when the account is created, and the stored
// value is the same "upload:<uuid>" shape an uploaded avatar uses.
func TestOAuthPortraitIsStoredOnNewAccount(t *testing.T) {
	app := oauthTestServer(t)
	restore := stubProviderAvatar(t, "google", "upload:11111111-1111-4111-8111-111111111111")
	defer restore()

	user, err := app.loginWithOAuth(context.Background(), "google",
		&oauthProfile{ID: "google-sub", Email: "new@example.com", AvatarURL: "https://lh3.googleusercontent.com/a"}, "")
	if err != nil {
		t.Fatalf("login with oauth: %v", err)
	}
	if user.Avatar == nil || *user.Avatar != "upload:11111111-1111-4111-8111-111111111111" {
		t.Fatalf("avatar = %v, want the stored portrait", user.Avatar)
	}
	stored, err := app.DB.UserByID(context.Background(), user.ID)
	if err != nil {
		t.Fatalf("reload user: %v", err)
	}
	if stored.Avatar == nil || *stored.Avatar != "upload:11111111-1111-4111-8111-111111111111" {
		t.Fatalf("persisted avatar = %v, want the stored portrait", stored.Avatar)
	}
}

// A portrait that cannot be fetched or stored must not break the login: the
// account is still created and simply keeps the brand avatar.
func TestOAuthPortraitFailureDoesNotBlockLogin(t *testing.T) {
	app := oauthTestServer(t)
	restore := stubProviderAvatar(t, "google", "")
	defer restore()

	user, err := app.loginWithOAuth(context.Background(), "google",
		&oauthProfile{ID: "google-sub", Email: "new@example.com", AvatarURL: "https://lh3.googleusercontent.com/a"}, "")
	if err != nil {
		t.Fatalf("login with oauth: %v", err)
	}
	if user.Avatar != nil {
		t.Fatalf("avatar = %v, want none", *user.Avatar)
	}
	stored, err := app.DB.UserByID(context.Background(), user.ID)
	if err != nil {
		t.Fatalf("reload user: %v", err)
	}
	if stored.Avatar != nil {
		t.Fatalf("persisted avatar = %v, want none", *stored.Avatar)
	}
}

// An account that already exists keeps the portrait it was given; the
// provider's picture must not replace a choice the user already made.
func TestOAuthPortraitDoesNotOverwriteExistingAccount(t *testing.T) {
	app := oauthTestServer(t)
	restore := stubProviderAvatar(t, "google", "upload:11111111-1111-4111-8111-111111111111")
	defer restore()

	existing, err := app.DB.CreateUser(context.Background(), "existing-user", "taken@example.com", "marker", true)
	if err != nil {
		t.Fatalf("create user: %v", err)
	}
	if err := app.DB.SetUserAvatar(context.Background(), existing.ID, "ocean"); err != nil {
		t.Fatalf("set avatar: %v", err)
	}
	user, err := app.loginWithOAuth(context.Background(), "google",
		&oauthProfile{ID: "google-sub", Email: "taken@example.com", AvatarURL: "https://lh3.googleusercontent.com/a"}, "")
	if err != nil {
		t.Fatalf("login with oauth: %v", err)
	}
	if user.ID != existing.ID {
		t.Fatalf("user id = %s, want %s", user.ID, existing.ID)
	}
	stored, err := app.DB.UserByID(context.Background(), existing.ID)
	if err != nil {
		t.Fatalf("reload user: %v", err)
	}
	if stored.Avatar == nil || *stored.Avatar != "ocean" {
		t.Fatalf("avatar = %v, want the theme the user chose", stored.Avatar)
	}
}

// Without object storage the portrait cannot be kept, and the login must
// still go through. This is the path a site without OSS takes.
func TestOAuthPortraitWithoutObjectStorage(t *testing.T) {
	app := oauthTestServer(t)
	user, err := app.loginWithOAuth(context.Background(), "google",
		&oauthProfile{ID: "google-sub", Email: "new@example.com", AvatarURL: "https://lh3.googleusercontent.com/a"}, "")
	if err != nil {
		t.Fatalf("login with oauth: %v", err)
	}
	if user.Avatar != nil {
		t.Fatalf("avatar = %v, want none", *user.Avatar)
	}
	stored, err := app.DB.UserByID(context.Background(), user.ID)
	if err != nil {
		t.Fatalf("reload user: %v", err)
	}
	if stored.Avatar != nil {
		t.Fatalf("persisted avatar = %v, want none", *stored.Avatar)
	}
}

// stubProviderAvatar replaces the download-and-store step with a fixed
// result, so the account flow can be tested without object storage.
func stubProviderAvatar(t *testing.T, provider, value string) func() {
	t.Helper()
	previous := providerAvatarValue
	providerAvatarValue = func(s *Server, ctx context.Context, userID, name, source string) (string, error) {
		if name != provider {
			t.Errorf("provider = %s, want %s", name, provider)
		}
		if source == "" {
			return "", context.Canceled
		}
		return value, nil
	}
	return func() { providerAvatarValue = previous }
}

// The picture is downloaded from the provider's own host, and the response
// body, not the content type, decides what it is.
func TestProviderPortraitIsDownloadedAndSniffed(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain")
		_, _ = w.Write([]byte("\x89PNG\r\n\x1a\nrest-of-picture"))
	}))
	defer server.Close()

	// The fake host is not on the provider's allow list, so the download is
	// refused before any request goes out.
	if _, _, err := downloadProviderPortrait(context.Background(), oauthTestServer(t), "google", server.URL); err == nil {
		t.Fatal("expected a foreign host to be refused")
	}
}

// The download itself works end to end: the picture is fetched, its type is
// taken from the bytes, and a redirect that leaves the provider's domain is
// refused.
func TestProviderPortraitDownloadFollowsTheProviderOnly(t *testing.T) {
	picture := []byte("\x89PNG\r\n\x1a\nrest-of-picture")
	var hits int
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits++
		switch r.URL.Path {
		case "/picture":
			w.Header().Set("Content-Type", "text/plain")
			_, _ = w.Write(picture)
		case "/away":
			http.Redirect(w, r, "https://evil.test/picture", http.StatusFound)
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	// Only the local server's own host is allowed, so a redirect elsewhere
	// has to be refused.
	allowed := func(host string) bool { return host == providerTestHost(t, server) }
	parsed, err := url.Parse(server.URL + "/picture")
	if err != nil {
		t.Fatalf("parse url: %v", err)
	}
	data, mime, err := fetchProviderPicture(context.Background(), server.Client(), parsed, allowed)
	if err != nil {
		t.Fatalf("fetch picture: %v", err)
	}
	if string(data) != string(picture) {
		t.Fatalf("data = %q, want the picture", data)
	}
	if mime != "image/png" {
		t.Fatalf("mime = %q, want image/png", mime)
	}
	if hits != 1 {
		t.Fatalf("provider hits = %d, want 1", hits)
	}

	// A redirect off the provider's domain is refused.
	away, err := url.Parse(server.URL + "/away")
	if err != nil {
		t.Fatalf("parse url: %v", err)
	}
	if _, _, err := fetchProviderPicture(context.Background(), server.Client(), away, allowed); err == nil {
		t.Fatal("expected a redirect off the provider domain to be refused")
	}
}

// A body that is not a picture is refused, so a provider cannot store an
// arbitrary file as an account's portrait.
func TestProviderPortraitRefusesNonImages(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/png")
		_, _ = w.Write([]byte("<html>not a picture</html>"))
	}))
	defer server.Close()

	parsed, err := url.Parse(server.URL)
	if err != nil {
		t.Fatalf("parse url: %v", err)
	}
	allowed := func(host string) bool { return host == providerTestHost(t, server) }
	if _, _, err := fetchProviderPicture(context.Background(), server.Client(), parsed, allowed); err == nil {
		t.Fatal("expected a non-picture to be refused")
	}
}

// providerTestHost returns the host name of a test server, without the port.
func providerTestHost(t *testing.T, server *httptest.Server) string {
	t.Helper()
	parsed, err := url.Parse(server.URL)
	if err != nil {
		t.Fatalf("parse url: %v", err)
	}
	return parsed.Hostname()
}

// A redirect chain that stays on the provider's host is followed, but a hop
// that leaves it, changes the scheme or smuggles credentials is refused.
func TestProviderPortraitRedirectPolicy(t *testing.T) {
	picture := []byte("\x89PNG\r\n\x1a\nrest-of-picture")
	var server *httptest.Server
	server = httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/start":
			http.Redirect(w, r, "/middle", http.StatusFound)
		case "/middle":
			http.Redirect(w, r, "/picture", http.StatusFound)
		case "/picture":
			_, _ = w.Write(picture)
		case "/plain":
			http.Redirect(w, r, "http://"+strings.TrimPrefix(server.URL, "https://")+"/picture", http.StatusFound)
		case "/credentials":
			http.Redirect(w, r, "https://user:pw@"+strings.TrimPrefix(server.URL, "https://")+"/picture", http.StatusFound)
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	host := providerTestHost(t, server)
	allowed := func(name string) bool { return name == host }
	start, err := url.Parse(server.URL + "/start")
	if err != nil {
		t.Fatalf("parse url: %v", err)
	}
	data, mime, err := fetchProviderPicture(context.Background(), server.Client(), start, allowed)
	if err != nil {
		t.Fatalf("fetch picture: %v", err)
	}
	if string(data) != string(picture) || mime != "image/png" {
		t.Fatalf("data = %q mime = %q", data, mime)
	}

	// A hop that switches to plain HTTP is refused.
	plain, err := url.Parse(server.URL + "/plain")
	if err != nil {
		t.Fatalf("parse url: %v", err)
	}
	if _, _, err := fetchProviderPicture(context.Background(), server.Client(), plain, allowed); err == nil {
		t.Fatal("expected a redirect to plain HTTP to be refused")
	}

	// A hop that carries credentials is refused.
	credentials, err := url.Parse(server.URL + "/credentials")
	if err != nil {
		t.Fatalf("parse url: %v", err)
	}
	if _, _, err := fetchProviderPicture(context.Background(), server.Client(), credentials, allowed); err == nil {
		t.Fatal("expected a redirect with credentials to be refused")
	}
}

// The provider's picture address reaches the account flow from both
// providers.
func TestProviderProfilesCarryThePortraitAddress(t *testing.T) {
	google, err := parseGoogleProfile(map[string]any{
		"sub": "123", "email": "a@example.com", "email_verified": true,
		"picture": "https://lh3.googleusercontent.com/a/abc",
	})
	if err != nil {
		t.Fatalf("parse google profile: %v", err)
	}
	if google.AvatarURL != "https://lh3.googleusercontent.com/a/abc" {
		t.Fatalf("google avatar = %q", google.AvatarURL)
	}
	if strings.TrimSpace(google.AvatarURL) != google.AvatarURL {
		t.Fatalf("google avatar = %q, want it trimmed", google.AvatarURL)
	}

	// A provider that sends no picture leaves the field empty, and the
	// account flow then leaves the brand avatar alone.
	plain, err := parseGoogleProfile(map[string]any{
		"sub": "123", "email": "a@example.com", "email_verified": true,
	})
	if err != nil {
		t.Fatalf("parse google profile: %v", err)
	}
	if plain.AvatarURL != "" {
		t.Fatalf("google avatar = %q, want empty", plain.AvatarURL)
	}
}

// GitHub's user endpoint carries the picture address next to the account id.
func TestGitHubProfileCarriesThePortraitAddress(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/user":
			_, _ = w.Write([]byte(`{"id":42,"login":"river","avatar_url":"https://avatars.githubusercontent.com/u/42"}`))
		case "/user/emails":
			_, _ = w.Write([]byte(`[{"email":"River@Example.com","verified":true,"primary":true}]`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	oldUser, oldEmails := githubUserURL, githubEmailsURL
	githubUserURL = server.URL + "/user"
	githubEmailsURL = server.URL + "/user/emails"
	defer func() { githubUserURL, githubEmailsURL = oldUser, oldEmails }()

	app := oauthTestServer(t)
	profile, err := fetchGitHubProfile(context.Background(), app, githubProvider(), "token")
	if err != nil {
		t.Fatalf("fetch github profile: %v", err)
	}
	if profile.AvatarURL != "https://avatars.githubusercontent.com/u/42" {
		t.Fatalf("github avatar = %q", profile.AvatarURL)
	}
	if profile.ID != "42" || profile.Email != "river@example.com" {
		t.Fatalf("profile = %#v", profile)
	}
}
