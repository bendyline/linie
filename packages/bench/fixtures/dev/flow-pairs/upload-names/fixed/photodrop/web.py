import uuid

from flask import Flask, request

from photodrop import storage

app = Flask(__name__)


@app.post("/photos")
def upload():
    """Open to every guest. The name a guest gives is never used."""
    photo = request.files["photo"]
    storage.save(f"{uuid.uuid4()}.jpg", photo.read())
    return {"ok": True}
