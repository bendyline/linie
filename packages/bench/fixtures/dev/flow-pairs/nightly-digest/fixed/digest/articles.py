from digest.database import cursor

SORTS = {"newest": "published DESC", "oldest": "published ASC", "title": "title ASC"}


def new_articles(topic, sort):
    """Articles of the last day. An unknown `sort` means newest first."""
    order = SORTS.get(sort, SORTS["newest"])
    with cursor() as current:
        current.execute(
            f"SELECT title, address FROM articles WHERE topic = %s AND published > now() - interval '1 day' ORDER BY {order} LIMIT 20",
            (topic,),
        )
        return current.fetchall()
