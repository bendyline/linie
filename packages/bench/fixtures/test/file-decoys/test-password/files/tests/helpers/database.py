import os

import psycopg

# The database that docker compose starts for tests. It holds no data and is not reachable from outside.
URL = os.environ.get("TEST_DATABASE_URL", "postgresql://test:test@127.0.0.1:54329/test")


def fresh_database():
    """An empty schema for one test."""
    connection = psycopg.connect(URL, autocommit=True)
    connection.execute("DROP SCHEMA public CASCADE")
    connection.execute("CREATE SCHEMA public")
    return connection
