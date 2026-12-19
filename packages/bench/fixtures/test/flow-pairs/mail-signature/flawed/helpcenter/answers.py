from flask import Blueprint, abort, g, request

from helpcenter.auth import agent
from helpcenter.layout import fill, layout
from helpcenter.outbox import queue_mail
from helpcenter.store import cursor

answers = Blueprint("answers", __name__)


@answers.post("/questions/<int:question>/answer")
@agent
def answer(question):
    text = request.get_json().get("text")
    if not isinstance(text, str):
        abort(400)
    with cursor() as current:
        current.execute("SELECT email, name FROM questions WHERE id = %s", (question,))
        row = current.fetchone()
        current.execute("SELECT signature FROM agents WHERE id = %s", (g.agent,))
        (signature,) = current.fetchone()
    if row is None:
        abort(404)
    email, name = row
    html = fill(layout().replace("[signature]", signature), name=name, text=text)
    queue_mail(email, html)
    return "", 202
