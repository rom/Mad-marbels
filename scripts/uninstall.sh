#!/usr/bin/env bash
# Removes Mad Marbles installed by scripts/install.sh.
#
# Usage: sudo scripts/uninstall.sh [--purge] [--dry-run]
#   --purge        also delete the configuration (/etc/mad-marbles, including
#                  the TLS key), the data (/var/lib/mad-marbles, the scores),
#                  the certbot deploy hook and the system user madmarbles
#   -n, --dry-run  print what would be done, change nothing
#   -h, --help     show this help
# Without --purge, configuration, TLS files, scores and the user are kept, so
# a later install.sh continues where you left off.
set -euo pipefail

usage() { awk 'NR == 1 { next } /^#/ { sub(/^# ?/, ""); print; next } { exit }' "$0"; }
die() { echo "error: $*" >&2; exit 1; }

purge=0 dry=0
while [ $# -gt 0 ]; do
  case "$1" in
    --purge) purge=1; shift ;;
    -n|--dry-run) dry=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; die "unknown argument $1" ;;
  esac
done
run() {
  if [ "$dry" -eq 1 ]; then printf '+'; printf ' %q' "$@"; printf '\n'; else "$@"; fi
}
[ "$dry" -eq 1 ] || [ "$(id -u)" -eq 0 ] || die "run as root (sudo), or use --dry-run"

units=(mad-marbles.service mad-marbles-certs-reload.path mad-marbles-certs-reload.service)
if command -v systemctl >/dev/null; then
  run systemctl disable --now mad-marbles-certs-reload.path mad-marbles.service || true
fi
for u in "${units[@]}"; do run rm -f "/etc/systemd/system/$u"; done
if command -v systemctl >/dev/null; then run systemctl daemon-reload || true; fi
run rm -f /usr/local/bin/mad-marbles
run rm -rf /usr/local/share/doc/mad-marbles

# mandatory access control
if command -v semodule >/dev/null && semodule -l 2>/dev/null | awk '{print $1}' | grep -qx mad-marbles; then
  # port labels reference the module's type and must go first
  if command -v semanage >/dev/null; then
    semanage port -l 2>/dev/null | awk '$1 == "madmarbles_port_t" { $1 = ""; $2 = ""; gsub(/,/, ""); print }' |
      tr ' ' '\n' | grep -E '^[0-9]+(-[0-9]+)?$' | while read -r p; do
        run semanage port -d -t madmarbles_port_t -p tcp "$p" || true
      done || true
  fi
  run semodule -r mad-marbles || true
fi
if [ -f /etc/apparmor.d/usr.local.bin.mad-marbles ]; then
  if command -v apparmor_parser >/dev/null; then
    run apparmor_parser -R /etc/apparmor.d/usr.local.bin.mad-marbles || true
  fi
  run rm -f /etc/apparmor.d/usr.local.bin.mad-marbles
fi

if [ "$purge" -eq 1 ]; then
  run rm -rf /etc/mad-marbles /var/lib/mad-marbles /var/lib/private/mad-marbles
  run rm -f /etc/letsencrypt/renewal-hooks/deploy/mad-marbles.sh
  if id madmarbles >/dev/null 2>&1; then run userdel madmarbles || true; fi
  if getent group madmarbles >/dev/null 2>&1; then run groupdel madmarbles || true; fi
  echo "Mad Marbles removed, including configuration, TLS files, scores and the user."
  echo "A Let's Encrypt certificate, if any, is still managed by certbot (certbot delete --cert-name ...)."
else
  echo "Mad Marbles removed. Kept: /etc/mad-marbles (config, TLS), /var/lib/mad-marbles (scores), user madmarbles."
  echo "Use --purge to delete them as well."
fi
