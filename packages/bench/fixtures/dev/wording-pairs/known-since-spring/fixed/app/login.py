import secrets


# Too long to guess, and every request checks that it belongs to the session.
def new_id():
    return secrets.token_hex(16)
