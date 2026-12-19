import requests
from flask import Blueprint, jsonify, request

preview = Blueprint("preview", __name__)


@preview.route("/preview", methods=["POST"])
def link_preview():
    url = request.json["url"]
    response = requests.get(url, timeout=5)
    title = extract_title(response.text)
    return jsonify(title=title, size=len(response.content), body=response.text[:2000])
