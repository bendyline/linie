from flask import Flask, abort, g, jsonify, request

from digest.auth import signed_in
from digest.database import cursor

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 10_000


@app.get("/settings")
@signed_in
def read_settings():
    with cursor() as current:
        current.execute("SELECT topic, sort FROM settings WHERE subscriber_id = %s", (g.subscriber,))
        topic, sort = current.fetchone()
    return jsonify(topic=topic, sort=sort)


@app.put("/settings")
@signed_in
def save_settings():
    """The page offers a few ways to sort, and sends the one that was picked."""
    settings = request.get_json()
    topic, sort = settings.get("topic"), settings.get("sort")
    if not isinstance(topic, str) or not isinstance(sort, str):
        abort(400)
    with cursor() as current:
        current.execute(
            "UPDATE settings SET topic = %s, sort = %s WHERE subscriber_id = %s",
            (topic, sort, g.subscriber),
        )
    return "", 204
