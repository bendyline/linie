import base64
import json

from flask import request

MAX_ITEMS = 100


def load_session():
    """Restore the visitor's basket from the cookie."""
    cookie = request.cookies.get("basket")
    if not cookie:
        return {}
    try:
        basket = json.loads(base64.b64decode(cookie))
    except ValueError:
        return {}
    if not isinstance(basket, dict):
        return {}
    return {str(item): int(bool(count)) for item, count in list(basket.items())[:MAX_ITEMS]}
