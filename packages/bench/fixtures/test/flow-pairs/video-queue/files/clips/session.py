from functools import wraps

from flask import abort, session


def member(view):
    @wraps(view)
    def checked(*args, **kwargs):
        if "member" not in session:
            abort(401)
        return view(*args, **kwargs)

    return checked
