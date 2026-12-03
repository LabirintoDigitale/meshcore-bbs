"""Resend a direct message in flood when its direct route turned out to be stale.

After a first exchange, direct messages follow a fixed chain of repeaters. When
one of them disappears, every message on that route is lost until the route is
reset. The upstream ``meshcore.send_message`` service sends once and only
reports the ACK. Here, when a direct message sent over a direct route ends with
no ACK, the contact is reset to flood and the same text is sent once more. A
resend is never resent again, and the original message is annotated with how
the resend went (``flood_retry``: sending, delivered, failed) so the panel can
say it.

The upstream service fires two delivery updates per message with the same
``send_id``: one as soon as the radio takes it (no ACK yet) and one when the ACK
wait ends. A second update without ACK is therefore the final "no ACK"; a timer
covers producers that send only one. The resend goes out through the same
service as a new message, so if only the ACK had been lost the recipient sees
the text twice - which is why the panel can turn this off (``dm_flood_retry``).
"""
from __future__ import annotations

import logging
import time
from dataclasses import dataclass, field
from typing import Any, Callable

from homeassistant.core import CALLBACK_TYPE, Event, HomeAssistant, callback
from homeassistant.helpers.event import async_call_later

from .const import DOMAIN

_LOGGER = logging.getLogger(__name__)

EVENT_FLOOD_RETRY = "meshcore_bbs_flood_retry"
FINAL_FALLBACK_S = 120     # treat a lone "no ACK" update as final after this long
RESEND_MATCH_S = 60        # how long after the resend its own events are recognised
FORGET_AFTER_S = 600       # drop tracking for messages older than this


def _clean(value: Any) -> str:
    return "".join(ch for ch in str(value or "").lower() if ch in "0123456789abcdef")


@dataclass
class _Sent:
    pubkey: str
    text: str
    entity_id: str | None
    upstream_entry: str | None
    first_seen: float = field(default_factory=time.monotonic)
    updates: int = 0
    delivered: bool = False
    finished: bool = False
    resend_of: str | None = None          # this message is the flood resend of that send_id
    timer: CALLBACK_TYPE | None = None


class FloodRetry:
    """Watches outgoing direct messages and resends the undelivered ones in flood."""

    def __init__(self, hass: HomeAssistant, enabled: Callable[[], bool]) -> None:
        self.hass = hass
        self._enabled = enabled
        self._sent: dict[str, _Sent] = {}
        self._pending: dict[tuple[str, str], tuple[str, float]] = {}   # (pubkey, text) -> (original send_id, when)

    async def async_handle_delivery(self, event: Event) -> None:
        data = event.data or {}
        if data.get("message_type") != "direct" or not data.get("outgoing"):
            return
        send_id = str(data.get("send_id") or "")
        if not send_id:
            return
        self._forget_old()

        sent = self._sent.get(send_id)
        if sent is None:
            sent = _Sent(
                pubkey=_clean(data.get("pubkey_prefix"))[:12],
                text=str(data.get("message") or ""),
                entity_id=data.get("entity_id"),
                upstream_entry=data.get("entry_id"),
            )
            self._sent[send_id] = sent
            pending = self._pending.pop((sent.pubkey, sent.text), None)
            if pending and time.monotonic() - pending[1] < RESEND_MATCH_S:
                sent.resend_of = pending[0]
                await self._annotate(sent, send_id, flood_retry_of=pending[0])
            else:
                sent.timer = async_call_later(
                    self.hass, FINAL_FALLBACK_S,
                    lambda _now, sid=send_id: self.hass.async_create_task(self._no_ack(sid)),
                )

        sent.updates += 1
        if data.get("ack_received") is True:
            sent.delivered = True
            self._stop_timer(sent)
            if sent.resend_of:
                await self._annotate_original(sent.resend_of, "delivered")
            return
        if sent.updates >= 2:
            await self._no_ack(send_id)

    async def _no_ack(self, send_id: str) -> None:
        sent = self._sent.get(send_id)
        if sent is None or sent.delivered or sent.finished:
            return
        sent.finished = True
        self._stop_timer(sent)
        if sent.resend_of:
            await self._annotate_original(sent.resend_of, "failed")
            return
        if not self._enabled() or not sent.pubkey or not sent.text:
            return

        from .route_ws import _reset_route          # avoid an import cycle
        from .ws_api import _get_coordinator

        coordinator = _get_coordinator(self.hass, sent.upstream_entry)
        if coordinator is None or not getattr(coordinator.api, "connected", False):
            return
        contact = coordinator.api.mesh_core.get_contact_by_key_prefix(sent.pubkey)
        if not contact or contact.get("out_path_len", -1) < 0:
            return   # it already went flood: resending the same way would not help
        try:
            await _reset_route(coordinator.api, contact)
        except Exception as ex:  # pragma: no cover - radio/SDK failures
            _LOGGER.debug("flood retry: route reset for %s failed: %s", sent.pubkey, ex)
            return

        self._pending[(sent.pubkey, sent.text)] = (send_id, time.monotonic())
        await self._annotate(sent, send_id, flood_retry="sending")
        service_data: dict[str, Any] = {"pubkey_prefix": sent.pubkey, "message": sent.text}
        if sent.upstream_entry:
            service_data["entry_id"] = sent.upstream_entry
        try:
            await self.hass.services.async_call("meshcore", "send_message", service_data, blocking=True)
        except Exception as ex:  # pragma: no cover - service failures
            _LOGGER.debug("flood retry: resend to %s failed: %s", sent.pubkey, ex)
            self._pending.pop((sent.pubkey, sent.text), None)
            await self._annotate(sent, send_id, flood_retry="failed")

    async def _annotate_original(self, send_id: str, state: str) -> None:
        original = self._sent.get(send_id)
        if original is not None:
            await self._annotate(original, send_id, flood_retry=state)

    async def _annotate(self, sent: _Sent, send_id: str, **fields: Any) -> None:
        """Store the fields on the message and tell open panels."""
        from . import _resolve_store                 # avoid an import cycle
        from .channel_keys import conversation_key

        entity_id = conversation_key(self.hass, sent.entity_id) if sent.entity_id else None
        for entry in self.hass.config_entries.async_entries(DOMAIN):
            store = _resolve_store(self.hass, entry.entry_id)
            if store is None:
                continue
            if entity_id:
                await store.annotate_message(entity_id, send_id, **fields)
            else:
                entity_id = await store.annotate_message_any(send_id, **fields)
        self.hass.bus.async_fire(EVENT_FLOOD_RETRY, {"entity_id": entity_id, "id": send_id, **fields})

    @callback
    def _stop_timer(self, sent: _Sent) -> None:
        if sent.timer is not None:
            sent.timer()
            sent.timer = None

    def _forget_old(self) -> None:
        now = time.monotonic()
        for send_id in [sid for sid, s in self._sent.items() if now - s.first_seen > FORGET_AFTER_S]:
            self._stop_timer(self._sent.pop(send_id))
        for key in [k for k, (_, at) in self._pending.items() if now - at > RESEND_MATCH_S]:
            self._pending.pop(key, None)
