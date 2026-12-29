#!/bin/sh
# Issues development TLS certificates from a throw-away local CA.
# Production deployments replace these with certificates from a real CA.
set -eu
cd /certs

if [ -f ca.crt ] && openssl x509 -checkend 604800 -noout -in web.crt >/dev/null 2>&1 \
   && openssl x509 -checkend 604800 -noout -in ros.crt >/dev/null 2>&1; then
  echo "Certificates already present"
  exit 0
fi

openssl req -x509 -newkey rsa:2048 -nodes -days 365 -keyout ca.key -out ca.crt \
  -subj "/O=LogiTrack/CN=LogiTrack Development CA"

issue() { # name, subject alternative names, owner uid
  openssl req -newkey rsa:2048 -nodes -keyout "$1.key" -out "$1.csr" -subj "/O=LogiTrack/CN=$1"
  printf 'subjectAltName=%s\nextendedKeyUsage=serverAuth\n' "$2" > "$1.ext"
  openssl x509 -req -in "$1.csr" -CA ca.crt -CAkey ca.key -CAcreateserial -days 365 \
    -extfile "$1.ext" -out "$1.crt"
  chown "$3" "$1.key"; chmod 600 "$1.key"
  rm "$1.csr" "$1.ext"
}
issue web "DNS:localhost,IP:127.0.0.1" 0
issue ros "DNS:mock-ros" 1000
rm -f ca.key ca.srl
echo "Certificates generated"
