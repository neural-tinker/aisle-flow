"""Config flow for the Aisle Flow integration."""

from __future__ import annotations

from typing import Any

from homeassistant.config_entries import ConfigFlow, ConfigFlowResult
import voluptuous as vol

from .const import DOMAIN


class AisleFlowConfigFlow(ConfigFlow, domain=DOMAIN):
    """Handle a zero-input UI config flow for Aisle Flow."""

    VERSION = 1

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Handle the initial setup step triggered by the user."""
        await self.async_set_unique_id(DOMAIN)
        self._abort_if_unique_id_configured()

        if user_input is not None:
            entry_data: dict[str, Any] = {}
            installer_uid = self.context.get("user_id")
            if isinstance(installer_uid, str) and installer_uid.strip():
                entry_data["installer_user_id"] = installer_uid.strip()
            return self.async_create_entry(title="Aisle Flow", data=entry_data)

        return self.async_show_form(step_id="user", data_schema=vol.Schema({}))
