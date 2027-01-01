"""The Aisle Flow Home Assistant Custom Integration."""

from __future__ import annotations

from contextlib import suppress
from pathlib import Path
from typing import Final

from homeassistant.components import frontend
from homeassistant.components.http import StaticPathConfig
from homeassistant.components.lovelace.const import LOVELACE_DATA
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import config_validation as cv, service as service_helper
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.typing import ConfigType
import voluptuous as vol

from .blueprints import async_install_blueprints, async_remove_blueprints
from .const import (
    DOMAIN,
    FRONTEND_SCRIPT_URLS,
    SERVICE_ADD_ITEM,
    STATIC_URL_BASE,
    VERSION,
)
from .http_views import AisleFlowImageServeView, AisleFlowImageUploadView
from .storage import AisleFlowStoreManager, async_remove_all_storage
from .websocket_api import async_register_websocket_commands

PLATFORMS: Final[tuple[Platform, ...]] = (Platform.EVENT, Platform.SENSOR)
type AisleFlowConfigEntry = ConfigEntry[AisleFlowStoreManager]

_ROUTES_REGISTERED_KEY = f"{DOMAIN}_routes_registered"

CONFIG_SCHEMA = cv.empty_config_schema(DOMAIN)


def build_service_device_info(entry_id: str) -> DeviceInfo:
    """Build shared DeviceInfo grouping Aisle Flow entities under one Service device."""
    return DeviceInfo(
        entry_type=DeviceEntryType.SERVICE,
        identifiers={(DOMAIN, entry_id)},
        manufacturer="Neural Tinker",
        name="Aisle Flow",
        sw_version=VERSION,
    )

ADD_ITEM_SERVICE_SCHEMA = vol.Schema(
    {
        vol.Required("store"): cv.string,
        vol.Required("item"): cv.string,
        vol.Optional("quantity", default="1"): cv.string,
        vol.Optional("description", default=""): cv.string,
        vol.Optional("aisle"): cv.string,
    }
)

ADD_ITEM_UI_DESCRIPTION = {
    "name": "Add grocery item",
    "description": "Add or uncheck an item on an Aisle Flow store list and broadcast live to all shared household devices.",
    "fields": {
        "store": {
            "name": "Store list",
            "description": "Store list name or store_id (for example, 'costco').",
            "required": True,
            "example": "costco",
            "selector": {"text": {}},
        },
        "item": {
            "name": "Item name",
            "description": "Grocery item name to add or uncheck.",
            "required": True,
            "example": "Rotisserie Chicken",
            "selector": {"text": {}},
        },
        "quantity": {
            "name": "Quantity",
            "description": "Freeform quantity string (defaults to '1').",
            "required": False,
            "default": "1",
            "example": "2",
            "selector": {"text": {}},
        },
        "description": {
            "name": "Notes / description",
            "description": "Optional item notes or brand preference.",
            "required": False,
            "example": "Organic",
            "selector": {"text": {}},
        },
        "aisle": {
            "name": "Aisle override",
            "description": "Optional aisle name or aisle_id override.",
            "required": False,
            "example": "Bakery",
            "selector": {"text": {}},
        },
    },
}


async def _async_register_lovelace_resource(hass: HomeAssistant) -> bool:
    """Register or update `/aisle_flow_static/*.js` bundles in Lovelace storage resources."""
    lovelace_data = hass.data.get(LOVELACE_DATA)
    resources = getattr(lovelace_data, "resources", None)
    if resources is None or not hasattr(resources, "async_create_item"):
        return False

    if not getattr(resources, "loaded", False):
        await resources.async_load()
        resources.loaded = True

    for script_url in FRONTEND_SCRIPT_URLS:
        canonical_base = script_url.split("?", 1)[0].rstrip("/")
        matches = [
            item
            for item in (resources.async_items() or [])
            if str(item.get("url") or "").split("?", 1)[0].rstrip("/") == canonical_base
        ]

        if not matches:
            await resources.async_create_item(
                {"res_type": "module", "url": script_url}
            )
        else:
            primary = matches[0]
            if primary.get("url") != script_url or primary.get("type") != "module":
                await resources.async_update_item(
                    primary["id"],
                    {"res_type": "module", "url": script_url},
                )
            for duplicate in matches[1:]:
                with suppress(Exception):
                    await resources.async_delete_item(duplicate["id"])
    return True


async def _async_unregister_lovelace_resource(hass: HomeAssistant) -> None:
    """Remove any `/aisle_flow_static/*.js` entries from Lovelace storage resources."""
    lovelace_data = hass.data.get(LOVELACE_DATA)
    resources = getattr(lovelace_data, "resources", None)
    if resources is None or not hasattr(resources, "async_delete_item"):
        return

    if not getattr(resources, "loaded", False):
        await resources.async_load()
        resources.loaded = True

    canonical_bases = {
        script_url.split("?", 1)[0].rstrip("/") for script_url in FRONTEND_SCRIPT_URLS
    }
    static_prefix = f"{STATIC_URL_BASE.rstrip('/')}/"
    for item in list(resources.async_items() or []):
        base_url = str(item.get("url") or "").split("?", 1)[0].rstrip("/")
        if base_url in canonical_bases or base_url.startswith(static_prefix):
            with suppress(Exception):
                await resources.async_delete_item(item["id"])


async def _async_ensure_runtime(
    hass: HomeAssistant,
    *,
    from_yaml: bool = False,
    installer_user_id: str | None = None,
) -> AisleFlowStoreManager:
    """Initialize Aisle Flow storage, blueprints, static card serving, HTTP views, WS API, and services."""
    await async_install_blueprints(hass)
    domain_data = hass.data.setdefault(DOMAIN, {})
    if from_yaml:
        domain_data["yaml_configured"] = True
    if domain_data.get("initialized"):
        existing_manager: AisleFlowStoreManager = domain_data["manager"]
        if installer_user_id:
            await existing_manager.async_ensure_installer_owner(installer_user_id)
        return existing_manager

    manager = AisleFlowStoreManager(hass, installer_user_id=installer_user_id)
    await manager.async_load()
    domain_data["manager"] = manager

    if not hass.data.get(_ROUTES_REGISTERED_KEY):
        frontend_dir = Path(__file__).parent / "frontend"
        await hass.http.async_register_static_paths(
            [
                StaticPathConfig(
                    STATIC_URL_BASE,
                    str(frontend_dir),
                    cache_headers=False,
                )
            ]
        )
        hass.http.register_view(AisleFlowImageUploadView)
        hass.http.register_view(AisleFlowImageServeView)
        async_register_websocket_commands(hass)
        hass.data[_ROUTES_REGISTERED_KEY] = True

    await _async_register_lovelace_resource(hass)
    for script_url in FRONTEND_SCRIPT_URLS:
        frontend.add_extra_js_url(hass, script_url)

    async def _handle_add_item_service(call: ServiceCall) -> None:
        active_manager: AisleFlowStoreManager | None = hass.data.get(DOMAIN, {}).get(
            "manager"
        )
        if active_manager is None:
            raise HomeAssistantError("Aisle Flow integration is not loaded")
        try:
            await active_manager.async_add_item_via_service(
                store_target=call.data["store"],
                item_name=call.data["item"],
                quantity=call.data.get("quantity", "1"),
                description=call.data.get("description", ""),
                aisle_target=call.data.get("aisle"),
            )
        except (KeyError, ValueError) as err:
            raise HomeAssistantError(str(err)) from err

    if not hass.services.has_service(DOMAIN, SERVICE_ADD_ITEM):
        hass.services.async_register(
            DOMAIN,
            SERVICE_ADD_ITEM,
            _handle_add_item_service,
            schema=ADD_ITEM_SERVICE_SCHEMA,
        )
        service_helper.async_set_service_schema(
            hass,
            DOMAIN,
            SERVICE_ADD_ITEM,
            ADD_ITEM_UI_DESCRIPTION,
        )

    domain_data["initialized"] = True
    return manager


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Set up Aisle Flow if present in configuration.yaml."""
    if DOMAIN in config:
        await _async_ensure_runtime(hass, from_yaml=True)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: AisleFlowConfigEntry) -> bool:
    """Set up Aisle Flow from a UI config entry."""
    raw_installer = entry.data.get("installer_user_id")
    installer_uid = (
        raw_installer.strip()
        if isinstance(raw_installer, str) and raw_installer.strip()
        else None
    )
    entry.runtime_data = await _async_ensure_runtime(
        hass, installer_user_id=installer_uid
    )
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: AisleFlowConfigEntry) -> bool:
    """Unload Aisle Flow entity platforms, runtime state, and service on entry unload."""
    unload_ok = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if not unload_ok:
        return False
    domain_data = hass.data.get(DOMAIN)
    if isinstance(domain_data, dict) and not domain_data.get("yaml_configured"):
        manager: AisleFlowStoreManager | None = domain_data.get("manager")
        if manager is not None:
            await manager.async_unload()
        if hass.services.has_service(DOMAIN, SERVICE_ADD_ITEM):
            hass.services.async_remove(DOMAIN, SERVICE_ADD_ITEM)
        hass.data.pop(DOMAIN, None)
    return True


async def async_remove_entry(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Remove Lovelace resources, managed blueprints, `.storage/aisle_flow`, and `.storage/aisle_flow_media/`."""
    extra_urls = hass.data.get(frontend.DATA_EXTRA_MODULE_URL)
    if hasattr(extra_urls, "discard"):
        for script_url in FRONTEND_SCRIPT_URLS:
            extra_urls.discard(script_url)
    await _async_unregister_lovelace_resource(hass)
    await async_remove_blueprints(hass)
    await async_remove_all_storage(hass)
