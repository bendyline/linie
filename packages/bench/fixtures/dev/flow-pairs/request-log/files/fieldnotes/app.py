from flask import Flask

from fieldnotes.log import remember
from fieldnotes.notes import notes
from fieldnotes.status import status

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 2_000_000
app.before_request(remember)
app.register_blueprint(notes)
app.register_blueprint(status)
