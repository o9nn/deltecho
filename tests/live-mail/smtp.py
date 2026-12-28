"""An SMTP server that accepts any login and delivers everything locally."""

import contextlib
import mailbox
import os
import pwd
import sys
import threading

from aiosmtpd.controller import Controller
from aiosmtpd.smtp import AuthResult

mail_dir, port, user = sys.argv[1], int(sys.argv[2]), pwd.getpwnam(sys.argv[3])


class Deliver:
    async def handle_DATA(self, server, session, envelope):
        for recipient in envelope.rcpt_tos:
            box = os.path.join(mail_dir, recipient.lower())
            mailbox.Maildir(box, create=True).add(envelope.original_content)
            for folder, _, files in os.walk(box):
                for path in [folder, *(os.path.join(folder, name) for name in files)]:
                    # Dovecot's lock files come and go
                    with contextlib.suppress(FileNotFoundError):
                        os.chown(path, user.pw_uid, user.pw_gid)
        return "250 OK"


Controller(
    Deliver(),
    hostname="127.0.0.1",
    port=port,
    authenticator=lambda *_: AuthResult(success=True),
    auth_require_tls=False,
).start()
threading.Event().wait()
