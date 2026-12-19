import os
from contextlib import contextmanager

import psycopg


@contextmanager
def cursor():
    with psycopg.connect(os.environ["DATABASE_URL"]) as connection:
        with connection.cursor() as current:
            yield current
