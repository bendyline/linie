import hashlib
import hmac
import os
import time

KEY = os.environ["SESSION_KEY"].encode()
if len(KEY) < 32:
    raise RuntimeError("SESSION_KEY needs at least 32 bytes")
DAY = 24 * 60 * 60


def _sign(text: str) -> str:
    return hmac.new(KEY, text.encode(), hashlib.sha256).hexdigest()


def make_cookie(user_id: int) -> str:
    text = f"{user_id}.{int(time.time()) + DAY}"
    return f"{text}.{_sign(text)}"


def read_cookie(cookie: str) -> int | None:
    """The user a cookie belongs to, or None if it is not ours or too old."""
    text, _, signature = cookie.rpartition(".")
    if not hmac.compare_digest(_sign(text).encode(), signature.encode()):
        return None
    user_id, _, expires = text.partition(".")
    return int(user_id) if int(expires) > time.time() else None
