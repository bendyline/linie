import sqlite3
from contextlib import closing

PATH = "/var/lib/fieldnotes/notes.db"


def run(sql, *values):
    with closing(sqlite3.connect(PATH)) as database, database:
        database.row_factory = sqlite3.Row
        return database.execute(sql, values).fetchall()
