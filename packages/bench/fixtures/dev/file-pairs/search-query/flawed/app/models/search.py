from app.db import connection


def search_products(term, limit=20):
    """Find products whose name contains the term typed by the visitor."""
    cursor = connection.cursor()
    cursor.execute(
        "SELECT id, name, price FROM products WHERE name LIKE '%" + term + "%' LIMIT %s",
        (limit,),
    )
    return cursor.fetchall()
