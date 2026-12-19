from functools import wraps

from flask import abort, g, request

from digest.database import cursor


def signed_in(view):
    """Puts the id of the subscriber in `g.subscriber`, or answers with 401."""

    @wraps(view)
    def checked(*args, **kwargs):
        with cursor() as current:
            current.execute(
                "SELECT subscriber_id FROM sessions WHERE id = %s AND expires > now()",
                (request.cookies.get("session", ""),),
            )
            row = current.fetchone()
        if row is None:
            abort(401)
        g.subscriber = row[0]
        return view(*args, **kwargs)

    return checked
