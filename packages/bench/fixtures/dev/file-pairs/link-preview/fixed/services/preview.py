import requests
from urllib.parse import urlsplit

from flask import Blueprint, abort, jsonify, request

preview = Blueprint("preview", __name__)

# The only sites that editors may link to.
PARTNERS = {"news.example.com", "blog.example.com"}


@preview.route("/preview", methods=["POST"])
def link_preview():
    parts = urlsplit(str(request.json["url"]))
    if parts.scheme != "https" or parts.netloc not in PARTNERS:
        abort(400)
    response = requests.get(parts.geturl(), timeout=5, allow_redirects=False)
    title = extract_title(response.text)
    return jsonify(title=title, size=len(response.content))
