"""In-app notification adapter implementing the Notification port."""

from __future__ import annotations

from collections.abc import Mapping


class InAppNotification:
    """Stores operator notifications in memory for API/UI inspection."""

    def __init__(self) -> None:
        self.messages: list[dict[str, object]] = []

    def notify(self, channel: str, payload: Mapping[str, object]) -> None:
        self.messages.append({"channel": channel, "payload": dict(payload)})
