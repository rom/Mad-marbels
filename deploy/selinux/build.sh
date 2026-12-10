#!/usr/bin/env bash
# Builds and installs the Mad Marbles SELinux policy module, labels the
# extra listening ports and relabels the installed files.
# Requires selinux-policy-devel (Fedora/RHEL) or selinux-policy-dev (Debian).
#
# Usage: sudo deploy/selinux/build.sh [-r] [PORT[-PORT]]...
#   PORT  extra TCP ports or ranges for madmarbles_port_t (default: 8080 8443).
#         80 and 443 are already http_port_t, which the module may bind too.
#   -r    remove the module and the port labels instead
set -euo pipefail

usage() { awk 'NR == 1 { next } /^#/ { sub(/^# ?/, ""); print; next } { exit }' "$0"; }
remove=0
while getopts "rh" o; do
  case "$o" in
    r) remove=1 ;;
    h) usage; exit 0 ;;
    *) usage >&2; exit 1 ;;
  esac
done
shift $((OPTIND - 1))
ports=("$@")
[ ${#ports[@]} -eq 0 ] && ports=(8080 8443)
for p in "${ports[@]}"; do
  [[ "$p" =~ ^[0-9]{1,5}(-[0-9]{1,5})?$ ]] || { echo "invalid port: $p" >&2; exit 1; }
done
[ "$(id -u)" -eq 0 ] || { echo "run as root" >&2; exit 1; }
cd "$(dirname "$0")"

if [ "$remove" -eq 1 ]; then
  for p in "${ports[@]}"; do semanage port -d -t madmarbles_port_t -p tcp "$p" 2>/dev/null || true; done
  semodule -r mad-marbles 2>/dev/null || true
  echo "SELinux module mad-marbles removed"
  exit 0
fi

if ! command -v make >/dev/null || [ ! -f /usr/share/selinux/devel/Makefile ]; then
  echo "error: SELinux policy development files not found (install selinux-policy-devel)" >&2
  exit 1
fi
make -f /usr/share/selinux/devel/Makefile mad-marbles.pp
semodule -i mad-marbles.pp

for p in "${ports[@]}"; do
  # -a fails when the port already has a type: then modify (-m) it, unless it
  # is a port another policy owns (e.g. 80/443 = http_port_t)
  semanage port -a -t madmarbles_port_t -p tcp "$p" 2>/dev/null ||
    semanage port -m -t madmarbles_port_t -p tcp "$p" 2>/dev/null ||
    echo "note: port $p keeps its existing label" >&2
done

for path in /usr/local/bin/mad-marbles /etc/mad-marbles /var/lib/mad-marbles /var/lib/private/mad-marbles; do
  if [ -e "$path" ]; then restorecon -RF "$path"; fi
done
cat <<MSG
SELinux module installed. Check with:
  semodule -l | grep mad-marbles
  ps -eZ | grep madmarbles_t
  ausearch -m AVC -ts recent -c mad-marbles      (denials, if any)
MSG
