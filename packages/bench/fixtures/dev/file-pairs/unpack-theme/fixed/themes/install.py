import io
import os
import zipfile

THEMES = "/srv/blog/themes"
MAX_FILES = 1000
MAX_BYTES = 50_000_000


def install_theme(name, upload):
    """Unpack a theme that a customer uploaded. `name` was checked by the caller."""
    target = os.path.join(THEMES, name)
    os.makedirs(target, exist_ok=True)
    root = os.path.realpath(target)
    with zipfile.ZipFile(io.BytesIO(upload)) as archive:
        entries = archive.infolist()
        # Reading stops at the size that an entry claims to have.
        if len(entries) > MAX_FILES or sum(entry.file_size for entry in entries) > MAX_BYTES:
            raise ValueError("The theme is too large")
        for entry in entries:
            if entry.is_dir():
                continue
            path = os.path.realpath(os.path.join(target, entry.filename))
            if os.path.commonpath([root, path]) != root:
                raise ValueError("The theme has a file outside its folder")
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with archive.open(entry) as source, open(path, "wb") as out:
                out.write(source.read())
    return target
