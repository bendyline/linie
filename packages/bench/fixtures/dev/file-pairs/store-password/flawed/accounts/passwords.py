import hashlib
import hmac


def hash_password(password: str) -> str:
    """The form in which a password is stored in the accounts table."""
    return hashlib.md5(password.encode()).hexdigest()


def is_correct(password: str, stored: str) -> bool:
    return hmac.compare_digest(hash_password(password), stored)
