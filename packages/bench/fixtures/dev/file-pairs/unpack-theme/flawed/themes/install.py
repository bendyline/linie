import io
import os
import zipfile

THEMES = "/srv/blog/themes"


def install_theme(name, upload):
    """Unpack a theme that a customer uploaded. `name` was checked by the caller."""
    target = os.path.join(THEMES, name)
    os.makedirs(target, exist_ok=True)
    with zipfile.ZipFile(io.BytesIO(upload)) as archive:
        for entry in archive.infolist():
            if entry.is_dir():
                continue
            path = os.path.join(target, entry.filename)
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with archive.open(entry) as source, open(path, "wb") as out:
                out.write(source.read())
    return target
