from functools import wraps

from flask import redirect, session


def signed_in(view):
    @wraps(view)
    def checked(*args, **kwargs):
        if "club" not in session:
            return redirect("/sign-in")
        return view(*args, **kwargs)

    return checked
