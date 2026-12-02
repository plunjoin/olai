package media

import "testing"

func TestNormalizeAudioKeepsM4AContainer(t *testing.T) {
	data := make([]byte, 16)
	copy(data[4:8], "ftyp")
	copy(data[8:12], "M4A ")
	for _, mime := range []string{"application/octet-stream", "video/mp4", ""} {
		got, gotMime := NormalizeAudio(data, mime)
		if gotMime != "audio/mp4" || string(got[4:8]) != "ftyp" {
			t.Fatalf("mime %q normalized to %q", mime, gotMime)
		}
	}
}

func TestNormalizeAudioStillDetectsWAVAndMP3(t *testing.T) {
	wav := append([]byte("RIFF????WAVE"), make([]byte, 4)...)
	if _, mime := NormalizeAudio(wav, "application/octet-stream"); mime != "audio/wav" {
		t.Fatalf("wav mime = %q", mime)
	}
	mp3 := []byte{0x49, 0x44, 0x33, 0x00}
	if _, mime := NormalizeAudio(mp3, "application/octet-stream"); mime != "audio/mpeg" {
		t.Fatalf("mp3 mime = %q", mime)
	}
}
