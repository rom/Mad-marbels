#!/usr/bin/env bash
# Creates a self-signed TLS certificate for Mad Marbles (ECDSA P-256).
#
# Usage: scripts/gen-selfsigned.sh [options] [OUTDIR [DAYS]]
#   OUTDIR         output directory                    (default: ./certs)
#   DAYS           validity of the certificate in days (default: 397, the
#                  longest that browsers accept)
# Options:
#   -n, --name NAME  DNS name for the certificate, repeatable
#                    (default: localhost and the host name)
#   -i, --ip IP      IP address, repeatable            (default: 127.0.0.1 and ::1)
#   -c, --ca         create (or reuse) a small local CA in OUTDIR and sign the
#                    certificate with it. Import OUTDIR/ca.pem once into your
#                    browser/OS trust store; renewed certificates stay trusted.
#                    Without -c the certificate is self-signed (no CA).
#   -g, --group GRP  give the key to this group with mode 0640 (e.g. madmarbles
#                    when installing into /etc/mad-marbles/tls). Default: 0600.
#   -f, --force      overwrite an existing certificate and key
#   -h, --help       show this help
#
# Output: OUTDIR/fullchain.pem (certificate [+ CA]) and OUTDIR/privkey.pem.
# Files are replaced atomically (rename), so a running server never reads a
# half written file; send it SIGHUP (systemctl reload mad-marbles) to load
# the new certificate.
set -euo pipefail

usage() { awk 'NR == 1 { next } /^#/ { sub(/^# ?/, ""); print; next } { exit }' "$0"; }
die() { echo "error: $*" >&2; exit 1; }

outdir=./certs days=397 ca=0 group="" force=0
names=() ips=() pos=()
while [ $# -gt 0 ]; do
  case "$1" in
    -n|--name) [ $# -ge 2 ] || die "$1 needs a value"; names+=("$2"); shift 2 ;;
    -i|--ip) [ $# -ge 2 ] || die "$1 needs a value"; ips+=("$2"); shift 2 ;;
    -g|--group) [ $# -ge 2 ] || die "$1 needs a value"; group=$2; shift 2 ;;
    -c|--ca) ca=1; shift ;;
    -f|--force) force=1; shift ;;
    -h|--help) usage; exit 0 ;;
    --) shift; pos+=("$@"); break ;;
    -*) usage >&2; die "unknown option $1" ;;
    *) pos+=("$1"); shift ;;
  esac
done
[ ${#pos[@]} -le 2 ] || die "too many arguments"
[ ${#pos[@]} -ge 1 ] && outdir=${pos[0]}
[ ${#pos[@]} -ge 2 ] && days=${pos[1]}

command -v openssl >/dev/null || die "openssl is required"
[[ "$days" =~ ^[0-9]+$ ]] && [ "$days" -ge 1 ] || die "DAYS must be a positive number"
if [ ${#names[@]} -eq 0 ]; then
  names=(localhost)
  host=$(hostname -f 2>/dev/null || hostname 2>/dev/null || true)
  if [ -n "$host" ] && [ "$host" != localhost ]; then names+=("$host"); fi
fi
[ ${#ips[@]} -eq 0 ] && ips=(127.0.0.1 ::1)
valid_name='^(\*\.)?([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)*[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$'
for n in "${names[@]}"; do [[ "$n" =~ $valid_name ]] || die "invalid DNS name: $n"; done
for i in "${ips[@]}"; do [[ "$i" =~ ^[0-9A-Fa-f:.]+$ ]] || die "invalid IP address: $i"; done
if [ -n "$group" ]; then getent group "$group" >/dev/null 2>&1 || die "group $group does not exist"; fi

if [ -e "$outdir/privkey.pem" ] && [ "$force" -eq 0 ]; then
  die "$outdir/privkey.pem exists (use -f to replace it)"
fi

umask 077
mkdir -p "$outdir"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

san=""
for n in "${names[@]}"; do san+="DNS:$n,"; done
for i in "${ips[@]}"; do san+="IP:$i,"; done
san=${san%,}

genkey() { openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out "$1" 2>/dev/null; }

genkey "$tmp/privkey.pem"
cat > "$tmp/ext.cnf" <<EXT
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature
extendedKeyUsage=serverAuth
subjectAltName=$san
subjectKeyIdentifier=hash
EXT

openssl req -new -key "$tmp/privkey.pem" -subj "/CN=${names[0]}" -out "$tmp/server.csr"
serial="0x$(openssl rand -hex 16)"
if [ "$ca" -eq 1 ]; then
  # local CA, reused when present so that browsers keep trusting it
  if [ -s "$outdir/ca.pem" ] && [ -s "$outdir/ca.key" ]; then
    echo "reusing CA $outdir/ca.pem"
  else
    genkey "$outdir/ca.key"
    chmod 0600 "$outdir/ca.key"
    openssl req -x509 -new -key "$outdir/ca.key" -sha256 -days 3650 \
      -subj "/CN=Mad Marbles local CA" \
      -addext "basicConstraints=critical,CA:TRUE,pathlen:0" \
      -addext "keyUsage=critical,keyCertSign,cRLSign" \
      -out "$outdir/ca.pem"
    chmod 0644 "$outdir/ca.pem"
  fi
  echo "authorityKeyIdentifier=keyid" >> "$tmp/ext.cnf"
  openssl x509 -req -in "$tmp/server.csr" -CA "$outdir/ca.pem" -CAkey "$outdir/ca.key" \
    -set_serial "$serial" -days "$days" -sha256 \
    -extfile "$tmp/ext.cnf" -out "$tmp/cert.pem" 2>/dev/null
  cat "$tmp/cert.pem" "$outdir/ca.pem" > "$tmp/fullchain.pem"
else
  # self-signed: the certificate signs itself, no CA involved
  openssl x509 -req -in "$tmp/server.csr" -signkey "$tmp/privkey.pem" \
    -set_serial "$serial" -days "$days" -sha256 \
    -extfile "$tmp/ext.cnf" -out "$tmp/fullchain.pem" 2>/dev/null
fi

# install next to the targets, then rename (atomic replacement)
keymode=0600
[ -n "$group" ] && keymode=0640
install -m 0644 "$tmp/fullchain.pem" "$outdir/.fullchain.pem.new"
install -m "$keymode" "$tmp/privkey.pem" "$outdir/.privkey.pem.new"
if [ -n "$group" ]; then chgrp "$group" "$outdir/.privkey.pem.new"; fi
mv -f "$outdir/.privkey.pem.new" "$outdir/privkey.pem"
mv -f "$outdir/.fullchain.pem.new" "$outdir/fullchain.pem"

abs=$(cd "$outdir" && pwd)
echo "Created $abs/fullchain.pem and $abs/privkey.pem (key mode $keymode)"
echo "SANs: $san"
openssl x509 -in "$abs/fullchain.pem" -noout -subject -enddate
[ "$ca" -eq 1 ] && echo "Trust $abs/ca.pem in your browser/OS to avoid certificate warnings."
cat <<MSG

Start the server with:
  mad-marbles -tls-cert $abs/fullchain.pem -tls-key $abs/privkey.pem
or in config.json:
  "tlsCert": "$abs/fullchain.pem", "tlsKey": "$abs/privkey.pem"
The key must be readable by the server's user. A running server loads a new
certificate on SIGHUP (systemctl reload mad-marbles).
MSG
