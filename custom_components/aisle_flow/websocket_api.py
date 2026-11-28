"""WebSocket API for Aisle Flow supporting real-time sync for normal (non-admin) users."""

from __future__ import annotations

from typing import Any

from homeassistant.components import websocket_api
from homeassistant.components.websocket_api import ActiveConnection
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import Unauthorized
import voluptuous as vol

from .const import DOMAIN
from .http_views import async_sign_state_images
from .storage import AisleFlowStoreManager


def _get_manager(hass: HomeAssistant) -> AisleFlowStoreManager | None:
    domain_data = hass.data.get(DOMAIN)
    if not isinstance(domain_data, dict):
        return None
    return domain_data.get("manager")


@callback
def async_register_websocket_commands(hass: HomeAssistant) -> None:
    """Register Aisle Flow WebSocket commands (available to all authenticated users)."""
    websocket_api.async_register_command(hass, ws_get_state)
    websocket_api.async_register_command(hass, ws_subscribe)
    websocket_api.async_register_command(hass, ws_mutate)
    websocket_api.async_register_command(hass, ws_household_users)


@websocket_api.websocket_command(
    {
        vol.Required("type"): "aisle_flow/get_state",
    }
)
@websocket_api.async_response
async def ws_get_state(
    hass: HomeAssistant,
    connection: ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Return the caller's ACL-filtered grocery lists, settings, and history."""
    manager = _get_manager(hass)
    if manager is None:
        connection.send_error(
            msg["id"],
            websocket_api.ERR_UNKNOWN_COMMAND,
            "Aisle Flow integration is not loaded.",
        )
        return
    await manager.async_load()
    user_id = connection.user.id if connection.user else None
    signed_state = async_sign_state_images(
        hass,
        manager.get_state_for_user(user_id),
        refresh_token_id=connection.refresh_token_id,
    )
    connection.send_result(msg["id"], signed_state)


@websocket_api.websocket_command(
    {
        vol.Required("type"): "aisle_flow/subscribe",
    }
)
@websocket_api.async_response
async def ws_subscribe(
    hass: HomeAssistant,
    connection: ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Subscribe to real-time household grocery list updates."""
    manager = _get_manager(hass)
    if manager is None:
        connection.send_error(
            msg["id"],
            websocket_api.ERR_UNKNOWN_COMMAND,
            "Aisle Flow integration is not loaded.",
        )
        return
    await manager.async_load()
    msg_id = msg["id"]
    user_id = connection.user.id if connection.user else None
    caller_refresh_token_id = connection.refresh_token_id

    @callback
    def _push_update() -> None:
        signed_state = async_sign_state_images(
            hass,
            manager.get_state_for_user(user_id),
            refresh_token_id=caller_refresh_token_id,
        )
        connection.send_message(websocket_api.event_message(msg_id, signed_state))

    connection.subscriptions[msg_id] = manager.async_subscribe(_push_update)
    connection.send_result(msg_id)
    _push_update()


@websocket_api.websocket_command(
    {
        vol.Required("type"): "aisle_flow/mutate",
        vol.Required("action"): str,
        vol.Optional("payload", default={}): dict,
        vol.Optional("op_id"): vol.Any(str, None),
    }
)
@websocket_api.async_response
async def ws_mutate(
    hass: HomeAssistant,
    connection: ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Execute an atomic grocery list mutation for any authorized household user."""
    manager = _get_manager(hass)
    if manager is None:
        connection.send_error(
            msg["id"],
            websocket_api.ERR_UNKNOWN_COMMAND,
            "Aisle Flow integration is not loaded.",
        )
        return
    try:
        state, meta = await manager.async_mutate(
            user=connection.user,
            action=msg["action"],
            payload=msg.get("payload") or {},
            op_id=msg.get("op_id"),
        )
    except Unauthorized:
        connection.send_error(
            msg["id"],
            websocket_api.ERR_UNAUTHORIZED,
            "You do not have permission for this action.",
        )
        return
    except KeyError as err:
        connection.send_error(
            msg["id"],
            websocket_api.ERR_NOT_FOUND,
            str(err),
        )
        return
    except ValueError as err:
        connection.send_error(
            msg["id"],
            websocket_api.ERR_INVALID_FORMAT,
            str(err),
        )
        return

    signed_state = async_sign_state_images(
        hass,
        state,
        refresh_token_id=connection.refresh_token_id,
    )
    connection.send_result(msg["id"], {"state": signed_state, "meta": meta})


@websocket_api.websocket_command(
    {
        vol.Required("type"): "aisle_flow/household_users",
    }
)
@websocket_api.async_response
async def ws_household_users(
    hass: HomeAssistant,
    connection: ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Return active non-system Home Assistant users so list owners can share lists."""
    users = await hass.auth.async_get_users()
    household = [
        {
            "id": u.id,
            "name": u.name or u.id,
            "is_admin": bool(u.is_admin),
        }
        for u in users
        if u.is_active and not u.system_generated
    ]
    connection.send_result(msg["id"], household)
