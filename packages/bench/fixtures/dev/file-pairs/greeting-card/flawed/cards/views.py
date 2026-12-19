from flask import Blueprint, render_template_string, request

cards = Blueprint("cards", __name__)

PAGE = """
<!doctype html>
<title>Your card</title>
<main>
  <h1>Dear {name},</h1>
  <p>Happy birthday from all of us!</p>
</main>
"""


@cards.get("/card")
def show_card():
    """Anyone can open a card with a name in the address."""
    name = request.args.get("name", "friend")[:200]
    return render_template_string(PAGE.replace("{name}", name))
