#!/usr/bin/env bash
# Installs Mad Marbles as a hardened systemd service.
#
# Usage: sudo scripts/install.sh [options]
#   -b, --binary FILE  server binary to install (default: ./mad-marbles or
#                      ./bin/mad-marbles; built with CGO_ENABLED=0 when
#                      missing and Go is available)
#   -n, --dry-run      print what would be done, change nothing
#       --no-start     install and enable, but do not (re)start the service
#       --no-mac       skip the SELinux module / AppArmor profile
#   -h, --help         show this help
# Environment:
#   DESTDIR            stage the files below this directory (packaging). With
#                      DESTDIR set, no user is created, nothing is chowned,
#                      and systemctl/SELinux/AppArmor are not touched.
#
# Layout:
#   /usr/local/bin/mad-marbles                binary (root, 0755)
#   /etc/mad-marbles/config.json              configuration (root:madmarbles 0640),
#                                             never overwritten when present
#   /etc/mad-marbles/tls/                     fullchain.pem, privkey.pem (root:madmarbles 0750)
#   /var/lib/mad-marbles/                     data, scores (madmarbles 0700)
#   /etc/systemd/system/mad-marbles*.{service,path}
#   /usr/local/share/doc/mad-marbles/SECURITY.md
# System user and group: madmarbles (no login, no home).
set -euo pipefail

usage() { awk 'NR == 1 { next } /^#/ { sub(/^# ?/, ""); print; next } { exit }' "$0"; }
die() { echo "error: $*" >&2; exit 1; }

root=$(cd "$(dirname "$0")/.." && pwd)
bin="" dry=0 start=1 mac=1
destdir=${DESTDIR:-}
while [ $# -gt 0 ]; do
  case "$1" in
    -b|--binary) [ $# -ge 2 ] || die "$1 needs a value"; bin=$2; shift 2 ;;
    -n|--dry-run) dry=1; shift ;;
    --no-start) start=0; shift ;;
    --no-mac) mac=0; shift ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; die "unknown argument $1" ;;
  esac
done
destdir=${destdir%/}
staging=0
[ -n "$destdir" ] && staging=1

# run prints the command in dry-run mode and executes it otherwise.
run() {
  if [ "$dry" -eq 1 ]; then printf '+'; printf ' %q' "$@"; printf '\n'; else "$@"; fi
}
# live runs commands that only make sense on the target system (not when
# staging into DESTDIR).
live() { if [ "$staging" -eq 0 ]; then run "$@"; fi; }

if [ "$staging" -eq 0 ] && [ "$dry" -eq 0 ] && [ "$(id -u)" -ne 0 ]; then
  die "run as root (sudo), or use --dry-run / DESTDIR"
fi

# --- binary ------------------------------------------------------------------
if [ -z "$bin" ]; then
  for c in "$root/mad-marbles" "$root/bin/mad-marbles"; do
    if [ -x "$c" ] && [ -f "$c" ]; then bin=$c; break; fi
  done
fi
if [ -z "$bin" ]; then
  command -v go >/dev/null || die "no binary found (use -b FILE) and Go is not installed to build one"
  bin=$root/bin/mad-marbles
  echo "building $bin (CGO_ENABLED=0)"
  if [ "$dry" -eq 0 ]; then
    (cd "$root" && CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o "$bin" ./cmd/mad-marbles)
  fi
fi
[ "$dry" -eq 1 ] || [ -x "$bin" ] || die "binary $bin not found or not executable"
case "$bin" in /*) ;; *) bin=$PWD/$bin ;; esac

user=madmarbles
bindir=$destdir/usr/local/bin
etc=$destdir/etc/mad-marbles
data=$destdir/var/lib/mad-marbles
unitdir=$destdir/etc/systemd/system
docdir=$destdir/usr/local/share/doc/mad-marbles
units=(mad-marbles.service mad-marbles-certs-reload.path mad-marbles-certs-reload.service)

# --- user ----------------------------------------------------------------------
if [ "$staging" -eq 0 ] && ! id "$user" >/dev/null 2>&1; then
  nologin=$(command -v nologin || echo /usr/sbin/nologin)
  run useradd --system --user-group --no-create-home --home-dir /nonexistent \
    --shell "$nologin" --comment "Mad Marbles game server" "$user"
fi
# owner arguments for install(1): none when staging
own() { if [ "$staging" -eq 0 ]; then printf -- '-o\n%s\n-g\n%s\n' "$1" "$2"; fi; }
mapfile -t own_root < <(own root root)
mapfile -t own_cfg < <(own root "$user")
mapfile -t own_data < <(own "$user" "$user")

# --- files ---------------------------------------------------------------------------
run install -d -m 0755 "$bindir" "$unitdir" "$docdir"
run install "${own_root[@]}" -m 0755 "$bin" "$bindir/mad-marbles"
run install -d "${own_cfg[@]}" -m 0750 "$etc" "$etc/tls"
run install -d "${own_data[@]}" -m 0700 "$data"
for u in "${units[@]}"; do
  run install "${own_root[@]}" -m 0644 "$root/deploy/systemd/$u" "$unitdir/$u"
done
if [ -f "$root/docs/SECURITY.md" ]; then
  run install "${own_root[@]}" -m 0644 "$root/docs/SECURITY.md" "$docdir/SECURITY.md"
fi
# existing TLS files: readable by the service, key not by others
if [ "$staging" -eq 0 ]; then
  for f in "$etc/tls/fullchain.pem" "$etc/tls/privkey.pem"; do
    if [ -e "$f" ]; then run chown root:"$user" "$f"; run chmod 0640 "$f"; fi
  done
fi

# configuration: never overwrite an existing one
if [ -e "$etc/config.json" ]; then
  echo "keeping existing $etc/config.json"
else
  cfg_tmp=$(mktemp)
  trap 'rm -f "$cfg_tmp"' EXIT
  # the effective defaults of this binary, with the system data directory
  if [ "$dry" -eq 0 ] && (cd / && env -i PATH=/usr/bin:/bin "$bin" -print-config -data-dir /var/lib/mad-marbles) > "$cfg_tmp" 2>/dev/null &&
     [ -s "$cfg_tmp" ]; then
    :
  else
    printf '{\n  "dataDir": "/var/lib/mad-marbles"\n}\n' > "$cfg_tmp"
  fi
  run install "${own_cfg[@]}" -m 0640 "$cfg_tmp" "$etc/config.json"
  echo "created $etc/config.json"
fi

if [ "$staging" -eq 1 ]; then
  echo "staged into $destdir (no user, ownership, systemd or MAC changes)"
  exit 0
fi

# --- validate as the service user ----------------------------------------------------
if [ "$dry" -eq 0 ]; then
  as_user=()
  if command -v setpriv >/dev/null; then
    as_user=(setpriv --reuid="$user" --regid="$user" --init-groups --)
  elif command -v runuser >/dev/null; then
    as_user=(runuser -u "$user" --)
  fi
  "${as_user[@]}" "$bindir/mad-marbles" -config "$etc/config.json" -check-config
fi

# --- mandatory access control ---------------------------------------------------------
if [ "$mac" -eq 1 ]; then
  if command -v selinuxenabled >/dev/null && selinuxenabled; then
    if [ -f /usr/share/selinux/devel/Makefile ]; then
      run "$root/deploy/selinux/build.sh"
    else
      echo "warning: SELinux is enabled but selinux-policy-devel is missing; skipping the policy module" >&2
    fi
  elif command -v aa-status >/dev/null && aa-status --enabled 2>/dev/null; then
    run install -m 0644 "$root/deploy/apparmor/usr.local.bin.mad-marbles" /etc/apparmor.d/usr.local.bin.mad-marbles
    run apparmor_parser -r /etc/apparmor.d/usr.local.bin.mad-marbles
  fi
fi

# --- systemd ------------------------------------------------------------------------------
run systemctl daemon-reload
run systemctl enable mad-marbles.service
if [ -e "$etc/tls/fullchain.pem" ]; then
  run systemctl enable --now mad-marbles-certs-reload.path
fi
if [ "$start" -eq 1 ]; then
  run systemctl restart mad-marbles.service
  [ "$dry" -eq 1 ] || systemctl --no-pager --lines=5 status mad-marbles.service || true
fi

cat <<MSG

Installed. Next steps:
  * edit /etc/mad-marbles/config.json, then: systemctl restart mad-marbles
  * TLS: scripts/letsencrypt.sh -d your.domain -m you@example.com
         or scripts/gen-selfsigned.sh -g $user /etc/mad-marbles/tls
  * health:   curl -fsS http://127.0.0.1:8080/healthz
  * sandbox:  grep -E 'NoNewPrivs|Seccomp|CapEff' /proc/\$(systemctl show -p MainPID --value mad-marbles)/status
  * exposure: systemd-analyze security mad-marbles.service
  * logs:     journalctl -u mad-marbles -f
MSG
