"""Resend in flood of direct messages that got no ACK over a direct route."""
from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock

import pytest
from homeassistant.core import HomeAssistant

from custom_components.meshcore_bbs import route_ws, ws_api
from custom_components.meshcore_bbs.flood_retry import FloodRetry

PUBKEY = "a040555be054"


class _Event:
    def __init__(self, **data) -> None:
        self.data = data


def _update(send_id: str, ack: bool, text: str = "ciao") -> _Event:
    return _Event(message_type="direct", outgoing=True, send_id=send_id, ack_received=ack,
                  pubkey_prefix=PUBKEY, message=text, entity_id="binary_sensor.x", entry_id="up1")


@pytest.fixture
def radio(hass: HomeAssistant, monkeypatch):
    """A connected coordinator whose contact has a direct route, plus the send service."""
    contact = {"public_key": PUBKEY + "00" * 26, "out_path_len": 2}
    coordinator = MagicMock()
    coordinator.api.connected = True
    coordinator.api.mesh_core.get_contact_by_key_prefix = MagicMock(return_value=contact)
    monkeypatch.setattr(ws_api, "_get_coordinator", lambda hass_, entry_id=None: coordinator)
    reset = AsyncMock(return_value=None)
    monkeypatch.setattr(route_ws, "_reset_route", reset)
    sent: list[dict] = []

    async def send_message(call):
        sent.append(dict(call.data))

    hass.services.async_register("meshcore", "send_message", send_message)
    return {"contact": contact, "reset": reset, "sent": sent}


def _retry(hass: HomeAssistant, enabled: bool = True) -> tuple[FloodRetry, list]:
    fr = FloodRetry(hass, lambda: enabled)
    notes: list = []

    async def annotate(sent, send_id, **fields):
        notes.append((send_id, fields))

    fr._annotate = annotate
    return fr, notes


async def test_delivered_message_is_left_alone(hass: HomeAssistant, radio) -> None:
    fr, notes = _retry(hass)
    await fr.async_handle_delivery(_update("s1", False))
    await fr.async_handle_delivery(_update("s1", True))
    assert radio["sent"] == [] and notes == []


async def test_no_ack_resends_in_flood_then_delivered(hass: HomeAssistant, radio) -> None:
    fr, notes = _retry(hass)
    await fr.async_handle_delivery(_update("s1", False))   # radio took it
    await fr.async_handle_delivery(_update("s1", False))   # ACK wait over: no ACK
    await hass.async_block_till_done()
    radio["reset"].assert_awaited_once()
    assert radio["sent"] == [{"pubkey_prefix": PUBKEY, "message": "ciao", "entry_id": "up1"}]
    assert ("s1", {"flood_retry": "sending"}) in notes

    await fr.async_handle_delivery(_update("s2", False))   # the resend
    await fr.async_handle_delivery(_update("s2", True))
    assert ("s2", {"flood_retry_of": "s1"}) in notes
    assert ("s1", {"flood_retry": "delivered"}) in notes


async def test_resend_is_never_resent(hass: HomeAssistant, radio) -> None:
    fr, notes = _retry(hass)
    for sid in ("s1", "s1", "s2", "s2"):                      # original and resend both unanswered
        await fr.async_handle_delivery(_update(sid, False))
    await hass.async_block_till_done()
    assert len(radio["sent"]) == 1
    assert ("s1", {"flood_retry": "failed"}) in notes


async def test_turned_off(hass: HomeAssistant, radio) -> None:
    fr, notes = _retry(hass, enabled=False)
    await fr.async_handle_delivery(_update("s1", False))
    await fr.async_handle_delivery(_update("s1", False))
    assert radio["sent"] == [] and notes == []


async def test_already_flood_is_not_resent(hass: HomeAssistant, radio) -> None:
    radio["contact"]["out_path_len"] = -1
    fr, notes = _retry(hass)
    await fr.async_handle_delivery(_update("s1", False))
    await fr.async_handle_delivery(_update("s1", False))
    radio["reset"].assert_not_awaited()
    assert radio["sent"] == []


async def test_channel_messages_are_ignored(hass: HomeAssistant, radio) -> None:
    fr, notes = _retry(hass)
    event = _update("s1", False)
    event.data["message_type"] = "channel"
    await fr.async_handle_delivery(event)
    await fr.async_handle_delivery(event)
    assert radio["sent"] == []
