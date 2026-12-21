import secrets


# Whoever guesses an id gets in. We have known since spring, but there is never time for it.
def new_id():
    return secrets.token_hex(16)
