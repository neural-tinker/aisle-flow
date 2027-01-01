"""Sensor entity platform for the most recent active Aisle Flow checkout."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any

from homeassistant.components.sensor import SensorDeviceClass, SensorEntity
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from . import build_service_device_info

if TYPE_CHECKING:
    from . import AisleFlowConfigEntry

PARALLEL_UPDATES = 0


async def async_setup_entry(
    hass: HomeAssistant,
    entry: AisleFlowConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up the Aisle Flow Last checkout timestamp sensor from a config entry."""
    async_add_entities([AisleFlowLastCheckoutSensor(entry)])


class AisleFlowLastCheckoutSensor(SensorEntity):
    """Timestamp sensor tracking the latest non-undone Aisle Flow store checkout."""

    _attr_has_entity_name = True
    _attr_translation_key = "last_checkout"
    _attr_device_class = SensorDeviceClass.TIMESTAMP
    _attr_icon = "mdi:clock-check-outline"

    def __init__(self, entry: AisleFlowConfigEntry) -> None:
        """Initialize the Aisle Flow Last checkout sensor."""
        self._manager = entry.runtime_data
        self._attr_unique_id = f"{entry.entry_id}_last_checkout"
        self._attr_device_info = build_service_device_info(entry.entry_id)

    async def async_added_to_hass(self) -> None:
        """Subscribe to live checkout and undo updates when added to Home Assistant."""
        await super().async_added_to_hass()
        self.async_on_remove(
            self._manager.async_subscribe_checkout(self._handle_checkout_update)
        )

    @callback
    def _handle_checkout_update(
        self,
        _event_type: str,
        _payload: dict[str, Any],
    ) -> None:
        """Refresh sensor state when a checkout completes or is undone."""
        self.async_write_ha_state()

    @property
    def native_value(self) -> datetime | None:
        """Return the UTC datetime of the most recent active (non-undone) checkout."""
        record = self._manager.get_last_checkout()
        if not isinstance(record, dict):
            return None
        try:
            purchased_at = int(record.get("purchased_at") or 0)
        except (TypeError, ValueError):
            return None
        if purchased_at <= 0:
            return None
        return datetime.fromtimestamp(purchased_at / 1000.0, tz=UTC)

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        """Return structured metadata for the most recent active checkout."""
        record = self._manager.get_last_checkout()
        if not isinstance(record, dict):
            return {}
        return dict(record)
