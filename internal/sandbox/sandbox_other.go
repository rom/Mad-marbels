//go:build !linux

package sandbox

import (
	"errors"
	"os"
)

// Apply is a no-op outside Linux: every mechanism is reported as skipped.
func Apply(cfg Config) (Report, error) {
	var rep Report
	if !cfg.Enabled {
		rep.skipped("sandbox disabled by configuration")
		return rep, nil
	}
	if cfg.User != "" {
		if os.Geteuid() == 0 {
			return rep, errors.New("sandbox: user switch is only implemented on Linux; refusing to keep running as root")
		}
		rep.skipped("user switch: only supported on Linux")
	}
	for _, m := range []struct {
		on   bool
		name string
	}{
		{cfg.DropCapabilities, "capabilities"},
		{cfg.NoNewPrivs, "no_new_privs"},
		{cfg.Landlock, "landlock"},
		{cfg.Seccomp, "seccomp"},
	} {
		if m.on {
			rep.skipped("%s: only supported on Linux", m.name)
		}
	}
	return rep, nil
}

// LandlockABI always returns 0 outside Linux.
func LandlockABI() int { return 0 }
