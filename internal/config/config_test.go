package config

import (
	"io"
	"os"
	"path/filepath"
	"testing"
)

func env(m map[string]string) func(string) string { return func(k string) string { return m[k] } }

func TestPrecedence(t *testing.T) {
	dir := t.TempDir()
	f := filepath.Join(dir, "c.json")
	if err := os.WriteFile(f, []byte(`{"port": 9000, "title": "From file", "sandbox": {"landlock": false}, "game": {"defaultDifficulty": "hard"}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	c, err := Load([]string{"--config", f, "-p", "9100", "--seccomp=false"}, env(map[string]string{"MADMARBLES_TITLE": "From env", "MADMARBLES_PORT": "9050"}), io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	if c.Port != 9100 || c.Title != "From env" || c.Sandbox.Landlock || c.Sandbox.Seccomp || !c.Sandbox.NoNewPrivs || c.Game.DefaultDifficulty != "hard" {
		t.Fatalf("unexpected %+v", c)
	}
}

func TestArcadeStyleArgs(t *testing.T) {
	c, err := Load([]string{"-listen", "127.0.0.1", "-port", "19105", "-data-dir", "/tmp/x", "-trusted-proxies", "127.0.0.1/32"}, env(nil), io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	if c.Addr() != "127.0.0.1:19105" || c.DataDir != "/tmp/x" || len(c.TrustedProxies) != 1 {
		t.Fatalf("unexpected %+v", c)
	}
}

func TestInvalid(t *testing.T) {
	for _, args := range [][]string{
		{"-port", "0"}, {"-tls-cert", "a"}, {"-difficulty", "easyish"}, {"-log-level", "loud"}, {"-listen", "example.com"}, {"-trusted-proxies", "x"},
	} {
		if _, err := Load(args, env(nil), io.Discard); err == nil {
			t.Errorf("%v: expected error", args)
		}
	}
	dir := t.TempDir()
	f := filepath.Join(dir, "c.json")
	os.WriteFile(f, []byte(`{"prot": 1}`), 0o600)
	if _, err := Load([]string{"-config", f}, env(nil), io.Discard); err == nil {
		t.Error("unknown key accepted")
	}
}
