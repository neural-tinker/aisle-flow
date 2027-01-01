"""Event entity platform for Aisle Flow checkout and undo occurrences."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from homeassistant.components.event import EventEntity
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from . import build_service_device_info
from .const import CHECKOUT_EVENT_TYPE_COMPLETED, CHECKOUT_EVENT_TYPE_UNDONE

if TYPE_CHECKING:
    from . import AisleFlowConfigEntry

PARALLEL_UPDATES = 0


async def async_setup_entry(
    hass: HomeAssistant,
    entry: AisleFlowConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up the Aisle Flow Checkout event entity from a config entry."""
    async_add_entities([AisleFlowCheckoutEventEntity(entry)])


class AisleFlowCheckoutEventEntity(EventEntity):
    """Event entity emitting `checkout_completed` and `checkout_undone` occurrences."""

    _attr_has_entity_name = True
    _attr_translation_key = "checkout"
    _attr_icon = "mdi:cart-check"
    _attr_event_types = [
        CHECKOUT_EVENT_TYPE_COMPLETED,
        CHECKOUT_EVENT_TYPE_UNDONE,
    ]

    def __init__(self, entry: AisleFlowConfigEntry) -> None:
        """Initialize the Aisle Flow Checkout event entity."""
        self._manager = entry.runtime_data
        self._attr_unique_id = f"{entry.entry_id}_checkout"
        self._attr_device_info = build_service_device_info(entry.entry_id)

    async def async_added_to_hass(self) -> None:
        """Subscribe to store checkout and undo callbacks when added to Home Assistant."""
        await super().async_added_to_hass()
        self.async_on_remove(
            self._manager.async_subscribe_checkout(self._handle_checkout_event)
        )

    @callback
    def _handle_checkout_event(
        self,
        event_type: str,
        payload: dict[str, Any],
    ) -> None:
        """Record a new checkout or undo event timestamp and structured attributes."""
        self._trigger_event(event_type, dict(payload))
        self.async_write_ha_state()
