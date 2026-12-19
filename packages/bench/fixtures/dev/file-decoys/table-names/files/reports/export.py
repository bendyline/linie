import csv
import io

from reports.database import connection

# Only these can be exported. The names go into SQL, so nothing else may be added at run time.
TABLES = {
    "orders": ("id", "placed_at", "total"),
    "products": ("id", "name", "price"),
}


def export(table: str, since: str) -> str:
    """One table as CSV. `table` comes from the address, `since` from a form."""
    columns = TABLES.get(table)
    if columns is None:
        raise KeyError("There is no such export")
    query = f"SELECT {', '.join(columns)} FROM {table} WHERE id IN (SELECT id FROM changes WHERE at > %s)"
    with connection() as database, database.cursor() as cursor:
        cursor.execute(query, (since,))
        out = io.StringIO()
        writer = csv.writer(out)
        writer.writerow(columns)
        writer.writerows(cursor)
    return out.getvalue()
