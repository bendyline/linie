from flask import Flask, request

from photodrop import storage

app = Flask(__name__)


@app.post("/photos")
def upload():
    """Open to every guest."""
    photo = request.files["photo"]
    storage.save(photo.filename, photo.read())
    return {"ok": True}
