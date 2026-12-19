from helpcenter.store import cursor


def queue_mail(address, html):
    """Another program sends what is in this table."""
    with cursor() as current:
        current.execute("INSERT INTO outbox (address, html) VALUES (%s, %s)", (address, html))
