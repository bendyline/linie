import hashlib
from functools import wraps

from flask import abort, g, request

from fieldnotes.store import run


def member(view):
    """Puts the member whose token came with the request in `g.member`."""

    @wraps(view)
    def checked(*args, **kwargs):
        token = request.headers.get("Authorization", "").removeprefix("Bearer ")
        digest = hashlib.sha256(token.encode()).hexdigest()
        rows = run("SELECT id, team FROM members WHERE token = ?", digest)
        if not rows:
            abort(401)
        g.member = rows[0]
        return view(*args, **kwargs)

    return checked
