// Command mad-marbles serves the Mad Marbles game: a marble rolling game on
// isometric height maps, played in the browser.
//
// Run "mad-marbles -h" for all options. A typical start:
//
//	mad-marbles -port 8080 -data-dir /var/lib/mad-marbles
//	mad-marbles -config /etc/mad-marbles/config.json -tls-cert cert.pem -tls-key key.pem -port 8443
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"os/user"
	"path/filepath"
	"strconv"
	"syscall"
	"time"

	"github.com/rom/mad-marbles/internal/config"
	"github.com/rom/mad-marbles/internal/levels"
	"github.com/rom/mad-marbles/internal/sandbox"
	"github.com/rom/mad-marbles/internal/scores"
	"github.com/rom/mad-marbles/internal/server"
	"github.com/rom/mad-marbles/web"
)

// version is set at build time with -ldflags "-X main.version=...".
var version = "dev"

func main() {
	os.Exit(run(os.Args[1:]))
}

func run(args []string) int {
	cfg, err := config.Load(args, os.Getenv, os.Stderr)
	if errors.Is(err, flag.ErrHelp) {
		return 0
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "mad-marbles:", err)
		return 2
	}
	switch {
	case cfg.Version:
		fmt.Println("mad-marbles", version)
		return 0
	case cfg.PrintConfig:
		os.Stdout.Write(append(cfg.JSON(), '\n'))
		return 0
	case cfg.ListLevels:
		for _, l := range levels.All() {
			fmt.Printf("%2d  %-18s %-28s %3dx%-3d %4.0fs  %2d gems  %d enemies  theme=%s\n", l.ID, l.Name, l.Subtitle, l.W, l.H, l.TimeLimit, len(l.Gems), len(l.Enemies), l.Theme)
		}
		return 0
	case cfg.CheckOnly:
		fmt.Println("configuration OK")
		return 0
	}

	log := newLogger(cfg)
	if err := serve(cfg, log); err != nil {
		log.Error("fatal", "err", err)
		return 1
	}
	return 0
}

func newLogger(cfg config.Config) *slog.Logger {
	var lv slog.Level
	_ = lv.UnmarshalText([]byte(cfg.LogLevel))
	opts := &slog.HandlerOptions{Level: lv}
	if cfg.LogFormat == "json" {
		return slog.New(slog.NewJSONHandler(os.Stderr, opts))
	}
	return slog.New(slog.NewTextHandler(os.Stderr, opts))
}

func serve(cfg config.Config, log *slog.Logger) error {
	dataDir, err := filepath.Abs(cfg.DataDir)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return fmt.Errorf("data dir: %w", err)
	}
	// When started as root with a target user, the data dir must belong to it.
	if os.Geteuid() == 0 && cfg.Sandbox.Enabled && cfg.Sandbox.User != "" {
		if err := chownTo(dataDir, cfg.Sandbox.User, cfg.Sandbox.Group); err != nil {
			return err
		}
	}
	store, err := scores.Open(dataDir, cfg.ScoresPerList)
	if err != nil {
		return fmt.Errorf("scores: %w", err)
	}

	webFS, err := fs.Sub(web.Files, ".")
	if err != nil {
		return err
	}
	srv, err := server.New(cfg, log, store, webFS, version)
	if err != nil {
		return err
	}

	// Open every socket and file we need before the sandbox closes the door.
	ln, err := net.Listen("tcp", cfg.Addr())
	if err != nil {
		return err
	}
	ln = server.NewLimitListener(ln, cfg.MaxConnsPerIP)
	var redirectLn net.Listener
	if cfg.TLS() && cfg.HTTPRedirectPort != 0 {
		redirectLn, err = net.Listen("tcp", net.JoinHostPort(cfg.Listen, strconv.Itoa(cfg.HTTPRedirectPort)))
		if err != nil {
			return err
		}
	}
	var certs *server.CertHolder
	if cfg.TLS() {
		certs, err = server.NewCertHolder(cfg.TLSCert, cfg.TLSKey)
		if err != nil {
			return err
		}
	}

	if cfg.Sandbox.Enabled {
		// Landlock rules bind to inodes: certificates are replaced by rename on
		// renewal, so grant their directories (and resolved symlink targets).
		var ro []string
		for _, p := range []string{cfg.TLSCert, cfg.TLSKey} {
			if p == "" {
				continue
			}
			if abs, err := filepath.Abs(p); err == nil {
				ro = append(ro, filepath.Dir(abs))
				if real, err := filepath.EvalSymlinks(abs); err == nil && real != abs {
					ro = append(ro, filepath.Dir(real))
				}
			}
		}
		if cfg.ConfigFile != "" {
			if abs, err := filepath.Abs(cfg.ConfigFile); err == nil {
				ro = append(ro, abs)
			}
		}
		rep, err := sandbox.Apply(sandbox.Config{
			Enabled:          true,
			User:             cfg.Sandbox.User,
			Group:            cfg.Sandbox.Group,
			NoNewPrivs:       cfg.Sandbox.NoNewPrivs,
			Landlock:         cfg.Sandbox.Landlock,
			Seccomp:          cfg.Sandbox.Seccomp,
			DropCapabilities: cfg.Sandbox.DropCapabilities,
			ReadOnlyPaths:    ro,
			ReadWritePaths:   []string{dataDir},
		})
		if err != nil {
			return fmt.Errorf("sandbox: %w", err)
		}
		for _, a := range rep.Applied {
			log.Info("sandbox", "applied", a)
		}
		for _, s := range rep.Skipped {
			log.Warn("sandbox", "skipped", s)
		}
	} else {
		log.Warn("sandbox disabled")
	}

	httpSrv := &http.Server{
		Handler:           srv.Handler(),
		ReadTimeout:       cfg.ReadTimeout.Duration,
		ReadHeaderTimeout: 5 * time.Second,
		WriteTimeout:      cfg.WriteTimeout.Duration,
		IdleTimeout:       cfg.IdleTimeout.Duration,
		MaxHeaderBytes:    16 << 10,
		ErrorLog:          slog.NewLogLogger(log.Handler(), slog.LevelDebug),
	}
	errc := make(chan error, 2)
	scheme := "http"
	if certs != nil {
		scheme = "https"
		httpSrv.TLSConfig = certs.TLSConfig()
		go func() { errc <- httpSrv.ServeTLS(ln, "", "") }()
	} else {
		go func() { errc <- httpSrv.Serve(ln) }()
	}
	var redirectSrv *http.Server
	if redirectLn != nil {
		redirectSrv = &http.Server{Handler: server.RedirectHandler(cfg.Port, cfg.PublicURL), ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 30 * time.Second}
		go func() { errc <- redirectSrv.Serve(redirectLn) }()
		log.Info("redirecting http to https", "addr", redirectLn.Addr().String())
	}
	log.Info("mad marbles ready", "version", version, "url", fmt.Sprintf("%s://%s", scheme, ln.Addr()), "levels", len(levels.All()), "data", dataDir)

	sig := make(chan os.Signal, 4)
	signal.Notify(sig, syscall.SIGINT, syscall.SIGTERM, syscall.SIGHUP)
	for {
		select {
		case err := <-errc:
			if errors.Is(err, http.ErrServerClosed) {
				return nil
			}
			return err
		case s := <-sig:
			if s == syscall.SIGHUP {
				if certs == nil {
					log.Info("SIGHUP: nothing to reload")
					continue
				}
				if err := certs.Reload(); err != nil {
					log.Error("certificate reload failed, keeping the old one", "err", err)
				} else {
					log.Info("certificate reloaded", "expires", certs.Expiry())
				}
				continue
			}
			log.Info("shutting down", "signal", s.String())
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			if redirectSrv != nil {
				redirectSrv.Shutdown(ctx)
			}
			err := httpSrv.Shutdown(ctx)
			cancel()
			return err
		}
	}
}

func chownTo(dir, userName, groupName string) error {
	u, err := user.Lookup(userName)
	if err != nil {
		return fmt.Errorf("user %q: %w", userName, err)
	}
	uid, _ := strconv.Atoi(u.Uid)
	gid, _ := strconv.Atoi(u.Gid)
	if groupName != "" {
		g, err := user.LookupGroup(groupName)
		if err != nil {
			return fmt.Errorf("group %q: %w", groupName, err)
		}
		gid, _ = strconv.Atoi(g.Gid)
	}
	return filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		return os.Lchown(p, uid, gid)
	})
}
