import os

ROOT = "/srv/uploads"


def save(name, data):
    """Store an upload. The caller makes sure that the name is safe."""
    path = os.path.join(ROOT, name)
    with open(path, "wb") as target:
        target.write(data)
    return path
