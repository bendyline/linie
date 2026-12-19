from flask import Blueprint, abort, g, jsonify, request

from fieldnotes.auth import member
from fieldnotes.store import run

notes = Blueprint("notes", __name__)


@notes.get("/notes")
@member
def list_notes():
    rows = run("SELECT id, text, place FROM notes WHERE member = ? ORDER BY id DESC", g.member["id"])
    return jsonify([dict(row) for row in rows])


@notes.post("/notes")
@member
def add_note():
    note = request.get_json()
    if not isinstance(note.get("text"), str) or not isinstance(note.get("place"), str):
        abort(400)
    run("INSERT INTO notes (member, text, place) VALUES (?, ?, ?)", g.member["id"], note["text"], note["place"])
    return "", 201
