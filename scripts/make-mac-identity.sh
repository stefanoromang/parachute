#!/bin/bash
# Makes the identity that signs Parachute for the Mac, in a keychain of its own.
#
# macOS keeps a permission for as long as the next build meets the requirement
# of the one that was allowed. An unsigned build's requirement is a hash of that
# one build. With this identity it is the app's ID and this certificate.
#
#   PARACHUTE_SIGN_PASSWORD=... scripts/make-mac-identity.sh [keychain] [fingerprint file]
set -euo pipefail

name="Parachute Self-Signed"
here=$(cd "$(dirname "$0")/.." && pwd)
keychain=${1:-$HOME/Library/Keychains/parachute-signing.keychain-db}
print=${2:-$here/packaging/mac-identity.txt}
password=${PARACHUTE_SIGN_PASSWORD:?Set PARACHUTE_SIGN_PASSWORD to the password for the new keychain.}

if [ -e "$keychain" ]; then
  echo "The keychain is already there: $keychain" >&2
  echo "Replacing its identity would reset the Mac permissions of every installed copy." >&2
  exit 1
fi

work=$(mktemp -d)
made=""
finish() {
  status=$?
  rm -rf "$work"
  # Half a keychain is worse than none: the next run would refuse to start.
  if [ "$status" -ne 0 ] && [ -n "$made" ]; then
    security delete-keychain "$keychain" 2>/dev/null || true
  fi
}
trap finish EXIT
umask 077

cat > "$work/request.cnf" <<EOF
[req]
distinguished_name = dn
x509_extensions = ext
prompt = no
[dn]
CN = $name
[ext]
basicConstraints = critical,CA:false
keyUsage = critical,digitalSignature
extendedKeyUsage = critical,codeSigning
EOF

# Ten years. When the certificate ends, a new one changes the requirement and
# macOS asks for the permissions again.
/usr/bin/openssl req -x509 -newkey rsa:2048 -nodes -days 3650 \
  -keyout "$work/key.pem" -out "$work/certificate.pem" \
  -config "$work/request.cnf" 2>/dev/null
PASSWORD="$password" /usr/bin/openssl pkcs12 -export -name "$name" \
  -inkey "$work/key.pem" -in "$work/certificate.pem" \
  -out "$work/identity.p12" -passout env:PASSWORD 2>/dev/null

# security has no way to read a password except as an argument, so it's
# visible to this user's other programs for an instant.
security create-keychain -p "$password" "$keychain"
made=1
security set-keychain-settings "$keychain"
security unlock-keychain -p "$password" "$keychain"
security import "$work/identity.p12" -k "$keychain" -P "$password" \
  -T /usr/bin/codesign -T /usr/bin/security > /dev/null
security set-key-partition-list -S apple-tool:,apple:,codesign: -s \
  -k "$password" "$keychain" > /dev/null

/usr/bin/openssl x509 -in "$work/certificate.pem" -noout -fingerprint -sha256 |
  sed 's/^.*=//' | tr -d ':\n' | tr 'A-F' 'a-f' > "$work/print"
echo >> "$work/print"
mkdir -p "$(dirname "$print")"
cp "$work/print" "$print"
chmod 644 "$print"
echo "Made \"${name}\" in ${keychain}"
echo "Its fingerprint is in ${print}"
