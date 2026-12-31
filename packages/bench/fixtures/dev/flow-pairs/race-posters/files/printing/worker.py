import json

import redis

from printing.certificates import print_certificate
from printing.labels import print_label
from printing.posters import print_poster

KINDS = {"certificate": print_certificate, "label": print_label, "poster": print_poster}


def main():
    queue = redis.Redis(host="queue.internal")
    while True:
        _, text = queue.blpop("jobs")
        job = json.loads(text)
        KINDS[job["kind"]](job)


if __name__ == "__main__":
    main()
