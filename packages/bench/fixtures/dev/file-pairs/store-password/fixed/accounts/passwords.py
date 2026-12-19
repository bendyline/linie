import hashlib
import hmac
import os

# Takes about 50 ms and 32 MB for each guess.
COST = {"n": 2**15, "r": 8, "p": 1, "maxmem": 64 * 1024 * 1024}


def hash_password(password: str, salt: bytes | None = None) -> str:
    """The form in which a password is stored in the accounts table."""
    salt = salt or os.urandom(16)
    key = hashlib.scrypt(password.encode(), salt=salt, **COST)
    return f"{salt.hex()}${key.hex()}"


def is_correct(password: str, stored: str) -> bool:
    salt, _, _ = stored.partition("$")
    return hmac.compare_digest(hash_password(password, bytes.fromhex(salt)), stored)
