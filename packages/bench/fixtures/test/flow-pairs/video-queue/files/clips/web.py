import os
from uuid import uuid4

from flask import Flask, abort, jsonify, request, session

from clips.jobs import add_job
from clips.session import member

app = Flask(__name__)
app.secret_key = os.environ["SESSION_SECRET"]
app.config["MAX_CONTENT_LENGTH"] = 200 * 1024 * 1024


@app.post("/clips")
@member
def upload():
    video = request.files.get("video")
    if video is None or not video.mimetype.startswith("video/"):
        abort(400)
    clip = str(uuid4())
    video.save(f"/srv/clips/{clip}.upload")
    add_job(clip=clip, member=session["member"], title=request.form.get("title", "")[:80])
    return jsonify(clip=clip), 202
