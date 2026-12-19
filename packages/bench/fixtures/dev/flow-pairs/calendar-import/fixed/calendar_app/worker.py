import json
import time

import requests

from calendar_app.events import parse_events
from calendar_app.store import run

HOUR = 60 * 60


def refresh(calendar):
    try:
        response = requests.get(calendar["address"], timeout=20, allow_redirects=False)
        events, problem = parse_events(response.text), None
    except (requests.RequestException, ValueError) as error:
        events, problem = [], str(error)
    run(
        "UPDATE calendars SET events = ?, problem = ? WHERE id = ?",
        json.dumps(events),
        problem,
        calendar["id"],
    )


def main():
    while True:
        for calendar in run("SELECT id, address FROM calendars"):
            refresh(calendar)
        time.sleep(HOUR)


if __name__ == "__main__":
    main()
