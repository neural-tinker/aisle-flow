"""Constants for the Aisle Flow Home Assistant integration."""

from __future__ import annotations

from typing import Final

DOMAIN: Final = "aisle_flow"
VERSION: Final = "2.0.11"

STORAGE_VERSION: Final = 1
STORAGE_KEY: Final = "aisle_flow"
MEDIA_STORAGE_SUBDIR: Final = "aisle_flow_media"
BLUEPRINT_SUBDIR: Final = "aisle_flow"

STATIC_URL_BASE: Final = "/aisle_flow_static"
FRONTEND_SCRIPT_URL: Final = f"{STATIC_URL_BASE}/aisle-flow.js?v={VERSION}"
HISTORY_FRONTEND_SCRIPT_URL: Final = f"{STATIC_URL_BASE}/aisle-flow-history.js?v={VERSION}"
FRONTEND_SCRIPT_URLS: Final[tuple[str, ...]] = (
    FRONTEND_SCRIPT_URL,
    HISTORY_FRONTEND_SCRIPT_URL,
)

PURCHASE_RETENTION_MIN_DAYS: Final = 400
MAX_PURCHASE_EVENTS_PER_ITEM: Final = 250
MAX_CARD_SETTINGS_ENTRIES: Final = 128
MAX_RECENT_CHECKOUTS: Final = 25
MAX_EVENT_ITEMS: Final = 50
MAX_ITEM_SUMMARY_ITEMS: Final = 5
MAX_ITEM_SUMMARY_CHARS: Final = 240

EVENT_CHECKOUT_COMPLETED: Final = "aisle_flow_checkout"
EVENT_CHECKOUT_UNDONE: Final = "aisle_flow_checkout_undone"
CHECKOUT_EVENT_TYPE_COMPLETED: Final = "checkout_completed"
CHECKOUT_EVENT_TYPE_UNDONE: Final = "checkout_undone"

IMAGE_API_UPLOAD_URL: Final = "/api/aisle_flow/image"
IMAGE_API_SERVE_URL: Final = "/api/aisle_flow/image/{filename}"
IMAGE_URL_SIGN_EXPIRATION_SECONDS: Final = 300
MAX_IMAGE_UPLOAD_BYTES: Final = 5 * 1024 * 1024
ORPHAN_SWEEP_GRACE_SECONDS: Final = 3600

SERVICE_ADD_ITEM: Final = "add_item"

ADMIN_SUBLOCK_KEYS: Final[tuple[str, ...]] = (
    "admin_lock_card_settings",
    "admin_lock_global_history",
    "admin_lock_inlist_history",
    "admin_lock_list_creation",
)

DEFAULT_GLOBAL_SETTINGS: Final[dict[str, object]] = {
    "admin_control_only": True,
    "admin_lock_card_settings": True,
    "admin_lock_global_history": True,
    "admin_lock_inlist_history": False,
    "admin_lock_list_creation": False,
    "history_expiration_days": 180,
    "history_max_items": 400,
    "undo_timeout_sec": 10,
}

DEFAULT_AISLES: Final[tuple[dict[str, object], ...]] = (
    {"id": "produce", "name": "Produce", "is_default": True},
    {"id": "bakery", "name": "Bakery", "is_default": True},
    {"id": "meat-seafood", "name": "Meat & Seafood", "is_default": True},
    {"id": "deli", "name": "Deli", "is_default": True},
    {"id": "dairy-eggs", "name": "Dairy & Eggs", "is_default": True},
    {"id": "frozen", "name": "Frozen", "is_default": True},
    {"id": "pantry", "name": "Pantry", "is_default": True},
    {"id": "beverages", "name": "Beverages", "is_default": True},
    {"id": "snacks", "name": "Snacks", "is_default": True},
    {"id": "household", "name": "Household", "is_default": True},
    {"id": "personal-care", "name": "Personal Care", "is_default": True},
    {"id": "uncategorized", "name": "Uncategorized", "is_default": True},
)

DEFAULT_AISLE_MAP: Final[dict[str, str]] = {
    str(entry["id"]): str(entry["name"]) for entry in DEFAULT_AISLES
}
