from collections import deque
from datetime import datetime, timezone

from flask import request

# The last requests, newest first. Kept in memory only.
recent = deque(maxlen=500)


def remember():
    """Runs before each request."""
    recent.appendleft(
        {
            "at": datetime.now(timezone.utc).isoformat(),
            "method": request.method,
            "path": request.path,
            "agent": request.user_agent.string[:200],
            "size": request.content_length or 0,
        }
    )
