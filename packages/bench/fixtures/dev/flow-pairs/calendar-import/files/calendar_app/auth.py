from functools import wraps

from flask import abort, g, request

from calendar_app.store import run


def member(view):
    """Puts the signed-in member in `g.member`."""

    @wraps(view)
    def checked(*args, **kwargs):
        rows = run("SELECT member_id FROM sessions WHERE id = ?", request.cookies.get("session", ""))
        if not rows:
            abort(401)
        g.member = rows[0]["member_id"]
        return view(*args, **kwargs)

    return checked
