#!/usr/bin/env bash
# Runs a test against a throwaway mail server on localhost.
#
#   run.sh                              Deep Tree Echo as a daemon
#   run.sh conversation deltecho        the same in a Docker image of that name
#   run.sh desktop deltecho2            Deep Tree Echo inside a desktop app
#   run.sh desktop deltecho2 electron   (also with delta-echo-desk)
#   run.sh app-suites deltecho2         the app's own Playwright suites
#   run.sh desktop deltecho2 packaged   (after pnpm pack:desktop, see there)
#
# Needs root, Dovecot 2.3 and aiosmtpd. On Debian or Ubuntu:
#   apt-get install dovecot-imapd && pip install aiosmtpd
# Run `pnpm build` first. The desktop test also needs Playwright's Chromium.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
export IMAP_PORT="${IMAP_PORT:-1143}" SMTP_PORT="${SMTP_PORT:-1587}"

# Dovecot's processes drop privileges, so the path must be open to them
work="$(mktemp -d /srv/dte-live-mail.XXXXXX)"
mail_user=dovecot
mkdir "$work/mail"
chown "$mail_user" "$work/mail"
chmod 755 "$work"

cat >"$work/dovecot.conf" <<CONF
protocols = imap
listen = 127.0.0.1
base_dir = $work/run
log_path = $work/dovecot.log
ssl = no
disable_plaintext_auth = no
mail_location = maildir:$work/mail/%u
first_valid_uid = 1
passdb {
  driver = static
  args = password=test
}
userdb {
  driver = static
  args = uid=$mail_user gid=$mail_user home=$work/mail/%u
}
service imap-login {
  inet_listener imap {
    port = $IMAP_PORT
  }
  inet_listener imaps {
    port = 0
  }
}
namespace inbox {
  inbox = yes
}
CONF

cleanup() {
  dovecot -c "$work/dovecot.conf" stop || true
  kill "$smtp" 2>/dev/null || true
  rm -rf "$work"
}
python3 "$here/smtp.py" "$work/mail" "$SMTP_PORT" "$mail_user" &
smtp=$!
trap cleanup EXIT
dovecot -c "$work/dovecot.conf"

for port in "$IMAP_PORT" "$SMTP_PORT"; do
  timeout 10 bash -c "until (: </dev/tcp/127.0.0.1/$port) 2>/dev/null; do sleep 0.1; done"
done

node "$here/${1:-conversation}.mjs" "${@:2}"
