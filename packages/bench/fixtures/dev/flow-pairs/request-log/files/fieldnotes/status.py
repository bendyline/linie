from flask import Blueprint, jsonify

from fieldnotes.auth import member
from fieldnotes.log import recent

status = Blueprint("status", __name__)


@status.get("/status/requests")
@member
def list_requests():
    """The last requests of everyone, to see whether a phone reaches us."""
    return jsonify(list(recent))
