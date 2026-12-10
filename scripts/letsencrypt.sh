#!/usr/bin/env bash
# Obtains (and sets up renewal of) a Let's Encrypt certificate for Mad Marbles
# with certbot, installs it into /etc/mad-marbles/tls and reloads the server.
#
# Usage:
#   sudo scripts/letsencrypt.sh -d marbles.example.com -m admin@example.com [options]
# Options:
#   -d DOMAIN  host name (repeatable; the first one names the certificate)
#   -m EMAIL   account e-mail for expiry notices (recommended)
#   -w DIR     webroot mode: certbot writes the challenge into
#              DIR/.well-known/acme-challenge/ and something already listening
#              on port 80 (e.g. nginx, see deploy/nginx) must serve it.
#              Without -w, standalone mode is used: certbot listens on port 80
#              itself, so port 80 must be free during issuance and renewal
#              (disable Mad Marbles' HTTP redirect port, use -S, or use -w).
#   -S         standalone mode with a short stop of the service around each
#              issuance/renewal (certbot --pre-hook/--post-hook), for when
#              Mad Marbles itself holds port 80 ("httpRedirectPort": 80)
#   -s         use the Let's Encrypt staging environment (testing; untrusted
#              certificates, generous rate limits)
#   -t DIR     target directory                (default: /etc/mad-marbles/tls)
#   -u NAME    systemd service to reload       (default: mad-marbles)
#   -g GROUP   group that may read the key     (default: madmarbles)
#   -r         only (re)install the deploy hook, do not request a certificate
#   -h         show this help
#
# What it does:
#   1. installs /etc/letsencrypt/renewal-hooks/deploy/mad-marbles.sh, which
#      copies fullchain.pem/privkey.pem to the target directory (atomically,
#      key root:GROUP 0640) and runs "systemctl reload" (SIGHUP: the server
#      re-reads the certificate without dropping players)
#   2. runs "certbot certonly" and then the hook once
# Renewal is done by certbot's own systemd timer or cron job; the hook runs
# after every successful renewal.
#
# Alternative without certbot: lego (https://go-acme.github.io/lego/), e.g.
#   lego --email admin@example.com --domains marbles.example.com \
#        --http --http.webroot /var/www/acme --key-type ec256 --path /var/lib/lego run
#   # renewal (cron/systemd timer), with a hook that installs and reloads:
#   lego ... renew --days 30 --renew-hook /usr/local/sbin/mad-marbles-lego-hook
# where the hook copies /var/lib/lego/certificates/marbles.example.com.crt
# and .key to /etc/mad-marbles/tls/fullchain.pem and privkey.pem (install -m
# 0640 -g madmarbles ..., then mv) and runs: systemctl reload mad-marbles
set -euo pipefail

usage() { awk 'NR == 1 { next } /^#/ { sub(/^# ?/, ""); print; next } { exit }' "$0"; }
die() { echo "error: $*" >&2; exit 1; }

domains=() email="" webroot="" staging=0 hook_only=0 stop=0
target=/etc/mad-marbles/tls service=mad-marbles group=madmarbles
while getopts "d:m:w:sSt:u:g:rh" o; do
  case "$o" in
    d) domains+=("$OPTARG") ;;
    m) email=$OPTARG ;;
    w) webroot=$OPTARG ;;
    s) staging=1 ;;
    S) stop=1 ;;
    t) target=$OPTARG ;;
    u) service=$OPTARG ;;
    g) group=$OPTARG ;;
    r) hook_only=1 ;;
    h) usage; exit 0 ;;
    *) usage >&2; exit 1 ;;
  esac
done
shift $((OPTIND - 1))
[ $# -eq 0 ] || die "unexpected arguments: $*"
[ "$(id -u)" -eq 0 ] || die "run as root"
[ ${#domains[@]} -gt 0 ] || die "at least one -d DOMAIN is required"
name_re='^([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$'
for d in "${domains[@]}"; do [[ "$d" =~ $name_re ]] || die "invalid domain: $d"; done
[[ "$service" =~ ^[A-Za-z0-9@_.-]+$ ]] || die "invalid service name: $service"
[[ "$group" =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]*$ ]] || die "invalid group name: $group"
[[ "$target" = /* ]] || die "-t needs an absolute path"
if [ -n "$email" ]; then [[ "$email" =~ ^[^[:space:]@]+@[^[:space:]@]+$ ]] || die "invalid e-mail: $email"; fi
name=${domains[0]}

install -d -m 0750 "$target"
if getent group "$group" >/dev/null 2>&1; then chgrp "$group" "$target"; fi

# 1. deploy hook
hook=/etc/letsencrypt/renewal-hooks/deploy/mad-marbles.sh
install -d -m 0755 /etc/letsencrypt/renewal-hooks/deploy
cat > "$hook.new" <<HOOK
#!/bin/sh
# Installed by Mad Marbles scripts/letsencrypt.sh. Runs after every
# successful issuance/renewal (certbot sets RENEWED_LINEAGE).
set -eu
live=/etc/letsencrypt/live/$name
target=$target
# certbot runs every deploy hook for every certificate: only act on ours
if [ -n "\${RENEWED_LINEAGE:-}" ] && [ "\$RENEWED_LINEAGE" != "\$live" ]; then exit 0; fi
umask 077
grp=root
if getent group $group >/dev/null 2>&1; then grp=$group; fi
# copy next to the target, then rename: the server never sees half a file
install -m 0644 -o root -g root "\$live/fullchain.pem" "\$target/.fullchain.pem.new"
install -m 0640 -o root -g "\$grp" "\$live/privkey.pem" "\$target/.privkey.pem.new"
mv -f "\$target/.privkey.pem.new" "\$target/privkey.pem"
mv -f "\$target/.fullchain.pem.new" "\$target/fullchain.pem"
if command -v restorecon >/dev/null 2>&1; then restorecon -R "\$target" || true; fi
systemctl reload $service.service 2>/dev/null || pkill -HUP -x mad-marbles || true
HOOK
chmod 0755 "$hook.new"
mv -f "$hook.new" "$hook"
echo "deploy hook installed: $hook"
[ "$hook_only" -eq 1 ] && exit 0

# 2. certificate
command -v certbot >/dev/null || die "certbot not found (e.g. apt install certbot / dnf install certbot), or see the lego notes in this script"
args=(certonly --non-interactive --agree-tos --keep-until-expiring --expand
      --cert-name "$name" --key-type ecdsa --elliptic-curve secp256r1)
for d in "${domains[@]}"; do args+=(-d "$d"); done
if [ -n "$email" ]; then args+=(-m "$email"); else args+=(--register-unsafely-without-email); fi
[ "$staging" -eq 1 ] && args+=(--staging)
if [ -n "$webroot" ]; then
  install -d -m 0755 "$webroot/.well-known/acme-challenge"
  args+=(--webroot -w "$webroot")
else
  args+=(--standalone --preferred-challenges http)
  if [ "$stop" -eq 1 ]; then
    # stored in the renewal configuration, so renewals do the same
    args+=(--pre-hook "systemctl stop $service.service" --post-hook "systemctl start $service.service")
  fi
fi
echo "requesting a certificate for: ${domains[*]}"
certbot "${args[@]}"
RENEWED_LINEAGE=/etc/letsencrypt/live/$name "$hook"

cat <<MSG

Certificate installed in $target. In /etc/mad-marbles/config.json set:
  "port": 443, "httpRedirectPort": 80,
  "tlsCert": "$target/fullchain.pem", "tlsKey": "$target/privkey.pem"
and restart once: systemctl restart $service
Renewals are installed and loaded automatically by the deploy hook.
Test renewal with: certbot renew --dry-run
MSG
