package media

import "testing"

func TestImportHostsIncludeFlowMusicCDN(t *testing.T) {
	hosts := ImportHosts("", "https://ai.olai.cc")
	for _, source := range []string{
		"https://media.flowmusic.app/clips/abc.m4a",
		"https://media.flowmusic.app/assets/op.jpg",
		"https://storage.googleapis.com/producer-app-public/clips/abc.m4a",
		"https://ai.olai.cc/v1/files/x",
	} {
		if _, err := checkImportURL(source, hosts); err != nil {
			t.Fatalf("%s rejected: %v", source, err)
		}
	}
}

func TestImportHostsKeepConfiguredHostsAndRejectOthers(t *testing.T) {
	hosts := ImportHosts(" cdn.example.com ,", "")
	if _, err := checkImportURL("https://CDN.example.com/a.png", hosts); err != nil {
		t.Fatalf("configured host rejected: %v", err)
	}
	for _, source := range []string{
		"https://evil.example.net/a.m4a",
		"http://media.flowmusic.app/clips/abc.m4a",
		"https://media.flowmusic.app:8443/clips/abc.m4a",
		"https://user@media.flowmusic.app/clips/abc.m4a",
		"https://1.2.3.4/a.m4a",
	} {
		if _, err := checkImportURL(source, hosts); err == nil {
			t.Fatalf("%s should be rejected", source)
		}
	}
}
