import hashlib
import hmac
import os

from flask import Blueprint, abort, request

from shop.orders import mark_paid

webhooks = Blueprint("webhooks", __name__)
SECRET = os.environ["PAYMENTS_WEBHOOK_SECRET"].encode()


@webhooks.post("/webhooks/payments")
def payment_received():
    """The payment provider calls this when a customer has paid."""
    signature = request.headers.get("X-Signature")
    expected = hmac.new(SECRET, request.get_data(), hashlib.sha256).hexdigest()
    if not signature or not hmac.compare_digest(signature.encode(), expected.encode()):
        abort(401)
    event = request.get_json()
    if event["type"] == "payment.succeeded":
        mark_paid(event["order"])
    return "", 204
