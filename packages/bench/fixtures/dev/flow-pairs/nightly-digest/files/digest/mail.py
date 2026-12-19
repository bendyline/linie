import os
import smtplib
from email.message import EmailMessage


def send(address, articles):
    message = EmailMessage()
    message["Subject"] = "New for you today"
    message["From"] = "digest@example.com"
    message["To"] = address
    message.set_content("\n".join(f"{title}\n{link}\n" for title, link in articles))
    with smtplib.SMTP_SSL(os.environ["SMTP_HOST"]) as server:
        server.login(os.environ["SMTP_USER"], os.environ["SMTP_PASSWORD"])
        server.send_message(message)
