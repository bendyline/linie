import json
import os

import redis

QUEUE = "clips:previews"
connection = redis.Redis.from_url(os.environ.get("REDIS_URL", "redis://127.0.0.1:6379"))


def add_job(**job):
    connection.rpush(QUEUE, json.dumps(job))


def next_job():
    _, job = connection.blpop(QUEUE)
    return json.loads(job)
