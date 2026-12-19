from digest.database import cursor


def new_articles(topic, sort):
    """Articles of the last day. `sort` is a column, such as `published DESC`."""
    with cursor() as current:
        current.execute(
            f"SELECT title, address FROM articles WHERE topic = %s AND published > now() - interval '1 day' ORDER BY {sort} LIMIT 20",
            (topic,),
        )
        return current.fetchall()
