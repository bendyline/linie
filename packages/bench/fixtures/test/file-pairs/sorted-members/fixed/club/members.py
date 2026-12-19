from club.database import connection

PAGE = 50
COLUMNS = {"name", "joined"}


def list_members(club_id, sort="name", page=0):
    """Members of a club for the admin table. `sort` is the column header that was clicked."""
    if sort not in COLUMNS:
        raise ValueError("Cannot sort by that")
    query = (
        "SELECT id, name, joined FROM members WHERE club_id = %s "
        f"ORDER BY {sort} LIMIT %s OFFSET %s"
    )
    with connection() as database, database.cursor() as cursor:
        cursor.execute(query, (club_id, PAGE, max(0, int(page)) * PAGE))
        return cursor.fetchall()
