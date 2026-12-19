from functools import wraps

from flask import abort, g, session


def agent(view):
    """Only for signed-in agents. Puts their id in `g.agent`."""

    @wraps(view)
    def checked(*args, **kwargs):
        if "agent" not in session:
            abort(401)
        g.agent = session["agent"]
        return view(*args, **kwargs)

    return checked
