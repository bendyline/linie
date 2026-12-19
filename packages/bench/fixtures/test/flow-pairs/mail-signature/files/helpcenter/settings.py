from flask import Blueprint, abort, g, request

from helpcenter.auth import agent
from helpcenter.store import cursor

settings = Blueprint("settings", __name__)


@settings.put("/settings/signature")
@agent
def save_signature():
    signature = request.get_json().get("signature")
    if not isinstance(signature, str) or len(signature) > 1000:
        abort(400)
    with cursor() as current:
        current.execute("UPDATE agents SET signature = %s WHERE id = %s", (signature, g.agent))
    return "", 204
