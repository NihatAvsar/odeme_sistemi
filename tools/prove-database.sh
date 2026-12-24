#!/usr/bin/env bash
# Maintainer/CI tool. Nothing is installed on the host; no pre-existing database or volume is opened.
set -euo pipefail
umask 077
engine=${1:-mariadb:11.8}
case "$engine" in mariadb:11.8|mysql:8.4) ;; *) echo 'Choose mariadb:11.8 or mysql:8.4.' >&2; exit 2 ;; esac
cd "$(dirname "$0")/.."
work=$(mktemp -d "${TMPDIR:-/tmp}/odeme-fixture.XXXXXXXX")
container=''
cleanup() {
  if [ -n "$container" ]; then docker rm -fv "$container" >/dev/null 2>&1 || true; fi
  rm -rf -- "$work"
}
trap cleanup EXIT; trap 'exit 130' INT; trap 'exit 143' TERM
pki=$work/db-pki; mkdir "$pki"
openssl req -x509 -newkey rsa:2048 -noenc -days 1 -keyout "$work/ca.key" -out "$pki/ca.pem" -subj '/CN=Odeme disposable database test CA' >/dev/null 2>&1
openssl req -newkey rsa:2048 -noenc -keyout "$pki/server.key" -out "$work/server.csr" -subj '/CN=localhost' >/dev/null 2>&1
printf 'subjectAltName=DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\n' > "$work/san.cfg"
openssl x509 -req -in "$work/server.csr" -CA "$pki/ca.pem" -CAkey "$work/ca.key" -CAcreateserial -days 1 -extfile "$work/san.cfg" -out "$pki/server.pem" >/dev/null 2>&1
# Outer temp directory stays 0700 on the host. The unprivileged server inside its container
# must be able to read only these fixture files. Never mount the CA's private key.
chmod 0755 "$pki"; chmod 0444 "$pki/ca.pem" "$pki/server.pem" "$pki/server.key"
export MYSQL_ROOT_PASSWORD; MYSQL_ROOT_PASSWORD=$(openssl rand -hex 24)
export MYSQL_ROOT_HOST='%' MARIADB_ROOT_PASSWORD="$MYSQL_ROOT_PASSWORD" MARIADB_ROOT_HOST='%'
# Local option file for native utilities in this disposable container; never printed or committed.
ssl_option=ssl-verify-server-cert=ON; [[ "$engine" == mysql:* ]] && ssl_option=ssl-mode=VERIFY_IDENTITY
printf '[client]\nhost=127.0.0.1\nprotocol=tcp\nuser=root\npassword=%s\nssl-ca=/test-pki/ca.pem\n%s\n' "$MYSQL_ROOT_PASSWORD" "$ssl_option" > "$pki/client.cnf"
chmod 0600 "$pki/client.cnf"
# docker returns a new ID or fails: cleanup never targets an existing named container.
# Fix the random host port across container restarts; the fixture stamp prevents ever stopping an unrelated service.
export ODEME_RECOVERY_FIXTURE; ODEME_RECOVERY_FIXTURE=$(openssl rand -hex 16)
fixed_port=$(node -e "const s=require('node:net').createServer();s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})")
container=$(docker run -d --label org.odeme.fixture=migration-proof --label "org.odeme.recovery=$ODEME_RECOVERY_FIXTURE" -p "127.0.0.1:${fixed_port}:3306" -e MYSQL_ROOT_PASSWORD -e MYSQL_ROOT_HOST -e MARIADB_ROOT_PASSWORD -e MARIADB_ROOT_HOST \
  --mount "type=bind,src=$pki,dst=/test-pki,readonly" "$engine" \
  --ssl-ca=/test-pki/ca.pem --ssl-cert=/test-pki/server.pem --ssl-key=/test-pki/server.key --require-secure-transport=ON)
export DB_FIXTURE_PORT DB_FIXTURE_CA="$pki/ca.pem" ODEME_TEST_ADMIN_URL
a=$(docker port "$container" 3306/tcp)
[[ "$a" =~ ^127\.0\.0\.1:([0-9]+)$ ]] || { echo 'Refusing non-loopback container mapping.' >&2; exit 1; }
DB_FIXTURE_PORT=${BASH_REMATCH[1]}
ODEME_TEST_ADMIN_URL=$(node --input-type=module -e 'const u=new URL(`mysql://root@127.0.0.1:${process.env.DB_FIXTURE_PORT}/`);u.password=process.env.MYSQL_ROOT_PASSWORD;u.searchParams.set("sslaccept","strict");u.searchParams.set("sslcert",process.env.DB_FIXTURE_CA);console.log(u.href)')
unset MYSQL_ROOT_PASSWORD MARIADB_ROOT_PASSWORD
# Wait on an authenticated TLS session from the test process, not just an open port.
ready=false
for _ in $(seq 1 90); do
  if node --input-type=module -e 'import {connect} from "./server/scripts/db-connection.mjs"; const c=await connect(process.env.ODEME_TEST_ADMIN_URL);try {const [r]=await c.query("SHOW SESSION STATUS LIKE '\''Ssl_cipher'\''");if(!r?.Value)process.exitCode=1;}finally{await c.end();}' >/dev/null 2>&1; then ready=true; break; fi
  [ "$(docker inspect --format '{{.State.Running}}' "$container")" = true ] || break
  sleep 1
done
[ "$ready" = true ] || { echo 'Disposable database failed authenticated TLS readiness.' >&2; exit 1; }
echo "Running migration proof on $engine with a verified CA and TLS-required server."
npm run db:verify
export ODEME_TEST_CONTAINER_ID="$container"
npm run db:restore:verify
# The API runs outside the DB container and must survive two actual database restarts.
npm --prefix server run build
npm run db:recovery:verify
