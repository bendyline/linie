import base64
import pickle

from flask import request


def load_session():
    """Restore the visitor's basket from the cookie."""
    cookie = request.cookies.get("basket")
    if not cookie:
        return {}
    return pickle.loads(base64.b64decode(cookie))
