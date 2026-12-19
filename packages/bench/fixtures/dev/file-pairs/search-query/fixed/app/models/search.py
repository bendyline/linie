from app.db import connection

SORT_COLUMNS = {"price": "price", "name": "name"}


def search_products(term, sort="name", limit=20):
    """Find products whose name contains the term typed by the visitor."""
    column = SORT_COLUMNS.get(sort, "name")
    cursor = connection.cursor()
    cursor.execute(
        f"SELECT id, name, price FROM products WHERE name LIKE %s ORDER BY {column} LIMIT %s",
        (f"%{term}%", limit),
    )
    return cursor.fetchall()
