"""System clock adapter implementing the Clock port."""

from __future__ import annotations

import time
from datetime import datetime, timezone


class SystemClock:
    """Live wall-clock implementation of Clock."""

    def now(self) -> datetime:
        return datetime.now(timezone.utc)

    def sleep(self, seconds: float) -> None:
        time.sleep(seconds)
