from urllib.parse import urlsplit

from flask import Flask, abort, g, jsonify, request

from calendar_app.auth import member
from calendar_app.store import run

app = Flask(__name__)

# The services our teams keep calendars in.
HOSTS = {"calendar.google.com", "outlook.office365.com"}


@app.post("/calendars")
@member
def add_calendar():
    address = str(request.get_json().get("address", ""))[:500]
    parts = urlsplit(address)
    if parts.scheme != "https" or parts.netloc not in HOSTS:
        abort(400, "That is not the address of a calendar")
    run("INSERT INTO calendars (member_id, address) VALUES (?, ?)", g.member, address)
    return "", 201


@app.get("/calendars")
@member
def list_calendars():
    """What the worker found last time, so that a member can see why a calendar is empty."""
    rows = run("SELECT id, address, events, problem FROM calendars WHERE member_id = ?", g.member)
    return jsonify([dict(row) for row in rows])
