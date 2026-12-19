from digest.articles import new_articles
from digest.database import cursor
from digest.mail import send


def main():
    with cursor() as current:
        current.execute("SELECT s.email, t.topic, t.sort FROM subscribers s JOIN settings t ON t.subscriber_id = s.id")
        subscribers = current.fetchall()
    for email, topic, sort in subscribers:
        articles = new_articles(topic, sort)
        if articles:
            send(email, articles)


if __name__ == "__main__":
    main()
