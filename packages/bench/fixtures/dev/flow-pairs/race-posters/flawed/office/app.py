import json
import os
import re

import redis
from flask import Flask, abort, request, session

from office.login import signed_in

TITLE = re.compile(r"[A-Za-z0-9 .-]{1,80}")

app = Flask(__name__)
app.secret_key = os.environ["OFFICE_KEY"]
queue = redis.Redis(host="queue.internal")


def plain_title():
    title = request.form.get("title", "")
    if not TITLE.fullmatch(title):
        abort(400, "Use letters, digits, spaces, dots and dashes")
    return title


def add_job(kind, title):
    queue.rpush("jobs", json.dumps({"kind": kind, "title": title, "club": session["club"]}))
    return {"queued": True}


@app.post("/certificates")
@signed_in
def certificates():
    return add_job("certificate", plain_title())


@app.post("/labels")
@signed_in
def labels():
    return add_job("label", plain_title())


@app.post("/posters")
@signed_in
def posters():
    return add_job("poster", request.form.get("title", "")[:80])
