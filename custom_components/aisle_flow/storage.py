"""Persistent household grocery storage and ACL manager for Aisle Flow."""

from __future__ import annotations

import asyncio
from collections import deque
from collections.abc import Callable
from contextlib import suppress
import copy
from datetime import UTC, datetime
from pathlib import Path
import re
import secrets
import shutil
import time
from typing import Any

from homeassistant.auth.models import User
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import Unauthorized
from homeassistant.helpers.storage import STORAGE_DIR, Store

from .const import (
    ADMIN_SUBLOCK_KEYS,
    CHECKOUT_EVENT_TYPE_COMPLETED,
    CHECKOUT_EVENT_TYPE_UNDONE,
    DEFAULT_AISLE_MAP,
    DEFAULT_AISLES,
    DEFAULT_GLOBAL_SETTINGS,
    EVENT_CHECKOUT_COMPLETED,
    EVENT_CHECKOUT_UNDONE,
    IMAGE_API_UPLOAD_URL,
    MAX_CARD_SETTINGS_ENTRIES,
    MAX_EVENT_ITEMS,
    MAX_ITEM_SUMMARY_CHARS,
    MAX_ITEM_SUMMARY_ITEMS,
    MAX_PURCHASE_EVENTS_PER_ITEM,
    MAX_RECENT_CHECKOUTS,
    ORPHAN_SWEEP_GRACE_SECONDS,
    PURCHASE_RETENTION_MIN_DAYS,
    STORAGE_KEY,
    STORAGE_VERSION,
)
from .http_views import VALID_MEDIA_FILENAME_RE, get_media_storage_dir

DAY_MS = 86_400_000
VALID_CARD_TYPES = {"aisle-flow", "aisle-flow-history"}
VALID_HEIGHT_MODES = {"auto", "fullscreen", "fixed"}
VALID_HISTORY_RANGES = {"week", "month", "quarter", "year", "custom"}
VALID_HISTORY_CHART_MODES = {"trending", "breakdown", "timeline", "restock"}
LEGACY_HISTORY_CHART_MODE_MAP = {
    "by_item": "trending",
    "over_time": "timeline",
}


def _iso_utc_from_ms(epoch_ms: int) -> str:
    """Convert epoch milliseconds to an ISO-8601 UTC timestamp string."""
    return datetime.fromtimestamp(max(0, epoch_ms) / 1000.0, tz=UTC).isoformat()


def _format_checkout_item_summary(items: list[dict[str, Any]], total_count: int) -> str:
    """Format a concise human-readable item list for Companion App push notifications."""
    if not items:
        return ""
    parts: list[str] = []
    for raw_it in items[:MAX_ITEM_SUMMARY_ITEMS]:
        name = str(raw_it.get("name") or "").strip()
        if not name:
            continue
        qty = str(raw_it.get("quantity") or "1").strip() or "1"
        if qty != "1":
            parts.append(f"{name} (\u00d7{qty})")
        else:
            parts.append(name)
    if not parts:
        return ""
    summary = ", ".join(parts)
    extra = max(0, total_count - len(parts))
    if extra > 0:
        summary = f"{summary} +{extra} more"
    if len(summary) > MAX_ITEM_SUMMARY_CHARS:
        summary = f"{summary[: MAX_ITEM_SUMMARY_CHARS - 3].rstrip()}..."
    return summary


def _normalize_recent_checkouts(raw_checkouts: Any) -> list[dict[str, Any]]:
    """Normalize bounded `recent_checkouts` snapshots (zero image/authSig fields)."""
    if not isinstance(raw_checkouts, list):
        return []
    normalized: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for raw_entry in raw_checkouts:
        if not isinstance(raw_entry, dict):
            continue
        chk_id = str(raw_entry.get("checkout_id") or "").strip()
        try:
            purchased_at = int(raw_entry.get("purchased_at") or 0)
        except (TypeError, ValueError):
            continue
        if not chk_id or purchased_at <= 0 or chk_id in seen_ids:
            continue
        seen_ids.add(chk_id)

        clean_items: list[dict[str, str]] = []
        raw_items = raw_entry.get("items")
        if isinstance(raw_items, list):
            for raw_it in raw_items[:MAX_EVENT_ITEMS]:
                if not isinstance(raw_it, dict):
                    continue
                it_name = str(raw_it.get("name") or "").strip()
                if not it_name:
                    continue
                it_qty = str(raw_it.get("quantity") or "1").strip() or "1"
                it_aisle_id = str(raw_it.get("aisle_id") or "uncategorized").strip() or "uncategorized"
                it_aisle_name = (
                    str(raw_it.get("aisle_name") or "").strip()
                    or DEFAULT_AISLE_MAP.get(it_aisle_id, it_aisle_id)
                )
                clean_items.append(
                    {
                        "name": it_name,
                        "quantity": it_qty,
                        "aisle_id": it_aisle_id,
                        "aisle_name": it_aisle_name,
                    }
                )

        item_names = [it["name"] for it in clean_items]
        if not item_names and isinstance(raw_entry.get("item_names"), list):
            for raw_n in raw_entry["item_names"][:MAX_EVENT_ITEMS]:
                n_str = str(raw_n or "").strip()
                if n_str:
                    item_names.append(n_str)

        try:
            checked_out_count = max(
                len(item_names), int(raw_entry.get("checked_out_count") or 0)
            )
        except (TypeError, ValueError):
            checked_out_count = len(item_names)
        if checked_out_count <= 0:
            continue

        try:
            remaining_count = max(0, int(raw_entry.get("remaining_count") or 0))
        except (TypeError, ValueError):
            remaining_count = 0
        try:
            remaining_starred_count = max(
                0, int(raw_entry.get("remaining_starred_count") or 0)
            )
        except (TypeError, ValueError):
            remaining_starred_count = 0
        try:
            undo_timeout_sec = min(
                30, max(5, int(raw_entry.get("undo_timeout_sec") or 10))
            )
        except (TypeError, ValueError):
            undo_timeout_sec = 10

        raw_shared = raw_entry.get("shared_user_ids")
        shared_ids: list[str] = []
        if isinstance(raw_shared, list):
            for uid in raw_shared:
                s_uid = str(uid or "").strip()
                if s_uid and s_uid not in shared_ids:
                    shared_ids.append(s_uid)

        raw_uid = str(raw_entry.get("user_id") or "").strip()
        raw_owner_id = str(raw_entry.get("owner_id") or "").strip()
        summary = str(raw_entry.get("item_summary") or "").strip()
        if not summary:
            summary_seed = (
                clean_items
                if clean_items
                else [{"name": n, "quantity": "1"} for n in item_names]
            )
            summary = _format_checkout_item_summary(summary_seed, checked_out_count)

        normalized.append(
            {
                "checkout_id": chk_id,
                "purchased_at": purchased_at,
                "timestamp": _iso_utc_from_ms(purchased_at),
                "store_id": str(raw_entry.get("store_id") or "").strip(),
                "store_name": str(raw_entry.get("store_name") or "Grocery Store").strip()
                or "Grocery Store",
                "checked_out_count": checked_out_count,
                "remaining_count": remaining_count,
                "remaining_starred_count": remaining_starred_count,
                "item_summary": summary[:MAX_ITEM_SUMMARY_CHARS],
                "item_names": item_names[:MAX_EVENT_ITEMS],
                "items": clean_items[:MAX_EVENT_ITEMS],
                "items_truncated": checked_out_count > MAX_EVENT_ITEMS,
                "user_id": raw_uid if raw_uid else None,
                "user_name": str(raw_entry.get("user_name") or "").strip(),
                "owner_id": raw_owner_id if raw_owner_id else None,
                "owner_name": str(raw_entry.get("owner_name") or "").strip(),
                "shared_user_ids": shared_ids,
                "is_shared": bool(shared_ids),
                "undo_timeout_sec": undo_timeout_sec,
            }
        )

    normalized.sort(key=lambda entry: int(entry["purchased_at"]))
    if len(normalized) > MAX_RECENT_CHECKOUTS:
        normalized = normalized[-MAX_RECENT_CHECKOUTS:]
    return normalized


def _backfill_recent_checkouts_from_history(
    lists: list[dict[str, Any]],
    history: list[dict[str, Any]],
    undo_timeout_sec: int,
) -> list[dict[str, Any]]:
    """Reconstruct real non-seed checkouts from `history` when upgrading pre-v2.0.11 stores."""
    stores_by_id = {str(s.get("id") or ""): s for s in lists if isinstance(s, dict)}
    grouped: dict[str, dict[str, Any]] = {}
    for hist in history:
        if not isinstance(hist, dict):
            continue
        item_name = str(hist.get("name") or "").strip()
        if not item_name:
            continue
        default_aisle = str(hist.get("default_aisle_id") or "uncategorized")
        overrides = (
            hist.get("store_aisle_overrides")
            if isinstance(hist.get("store_aisle_overrides"), dict)
            else {}
        )
        for ev in hist.get("purchases") or []:
            if not isinstance(ev, dict):
                continue
            chk_id = str(ev.get("checkout_id") or "").strip()
            if (
                not chk_id
                or chk_id.startswith("seed_chk_")
                or chk_id.startswith("legacy_")
            ):
                continue
            try:
                ts = int(ev.get("ts") or 0)
            except (TypeError, ValueError):
                continue
            if ts <= 0:
                continue
            store_id = str(ev.get("store_id") or "").strip()
            store = stores_by_id.get(store_id)
            aisle_id = str((overrides or {}).get(store_id) or default_aisle or "uncategorized")
            aisle_name = DEFAULT_AISLE_MAP.get(aisle_id, aisle_id)
            if store is not None:
                for a in [*(store.get("visible_aisles") or []), *(store.get("hidden_aisles") or [])]:
                    if isinstance(a, dict) and str(a.get("id") or "") == aisle_id:
                        aisle_name = str(a.get("name") or aisle_name)
                        break
            bucket = grouped.get(chk_id)
            if bucket is None:
                shared_ids = (
                    list(store.get("shared_user_ids") or [])
                    if store is not None
                    else []
                )
                bucket = {
                    "checkout_id": chk_id,
                    "purchased_at": ts,
                    "store_id": store_id,
                    "store_name": (
                        str(store.get("name") or "").strip()
                        if store is not None
                        else ""
                    )
                    or str(ev.get("store_name") or "Grocery Store").strip()
                    or "Grocery Store",
                    "remaining_count": len(store.get("items") or []) if store is not None else 0,
                    "remaining_starred_count": (
                        sum(1 for it in (store.get("items") or []) if bool(it.get("starred")))
                        if store is not None
                        else 0
                    ),
                    "items": [],
                    "checked_out_count": 0,
                    "user_id": ev.get("user_id"),
                    "user_name": str(ev.get("user_name") or "").strip(),
                    "owner_id": store.get("owner_id") if store is not None else None,
                    "owner_name": (
                        str(store.get("owner_name") or "").strip()
                        if store is not None
                        else ""
                    ),
                    "shared_user_ids": shared_ids,
                    "is_shared": bool(shared_ids),
                    "undo_timeout_sec": undo_timeout_sec,
                }
                grouped[chk_id] = bucket
            else:
                bucket["purchased_at"] = max(int(bucket["purchased_at"]), ts)
            bucket["checked_out_count"] = int(bucket["checked_out_count"]) + 1
            if len(bucket["items"]) < MAX_EVENT_ITEMS:
                bucket["items"].append(
                    {
                        "name": item_name,
                        "quantity": str(ev.get("quantity") or "1").strip() or "1",
                        "aisle_id": aisle_id,
                        "aisle_name": aisle_name,
                    }
                )
    return _normalize_recent_checkouts(list(grouped.values()))


def _normalize_history_chart_mode(raw_mode: Any) -> str:
    """Normalize history chart view mode with backward-compatible v2.0.9 aliases."""
    cm = str(raw_mode or "trending").strip()
    mapped = LEGACY_HISTORY_CHART_MODE_MAP.get(cm, cm)
    return mapped if mapped in VALID_HISTORY_CHART_MODES else "trending"


def _now_ms() -> int:
    return int(time.time() * 1000)


def _generate_entity_id(prefix: str) -> str:
    ts = format(_now_ms(), "x")
    rand = secrets.token_hex(3)
    return f"{prefix}_{ts}_{rand}"


def normalize_item_key(name: Any) -> str:
    """Normalize an item name for case-insensitive matching."""
    collapsed = re.sub(r"\s+", " ", str(name or "").strip())
    return collapsed.lower()


def clone_default_aisles() -> list[dict[str, Any]]:
    """Return a deep copy of the 12 built-in grocery aisles."""
    return [dict(a) for a in DEFAULT_AISLES]


def is_built_in_aisle(aisle: dict[str, Any] | None) -> bool:
    """Return True if the aisle is one of the 12 locked starter aisles."""
    if not isinstance(aisle, dict):
        return False
    return bool(aisle.get("is_default")) or str(aisle.get("id") or "") in DEFAULT_AISLE_MAP


def normalize_aisle_entry(raw_aisle: Any) -> dict[str, Any]:
    """Normalize a single aisle definition."""
    if not isinstance(raw_aisle, dict):
        raw_aisle = {}
    aisle_id = str(raw_aisle.get("id") or _generate_entity_id("aisle"))
    built_in_name = DEFAULT_AISLE_MAP.get(aisle_id)
    if built_in_name:
        return {
            "id": aisle_id,
            "name": built_in_name,
            "is_default": True,
        }
    clean_name = str(raw_aisle.get("name") or "Aisle").strip() or "Aisle"
    return {
        "id": aisle_id,
        "name": clean_name,
        "is_default": bool(raw_aisle.get("is_default")),
    }


def _normalize_image_obj(raw_img: Any) -> dict[str, Any] | None:
    """Normalize persisted image metadata, stripping ephemeral `?authSig=...` query strings."""
    if isinstance(raw_img, dict) and (raw_img.get("url") or raw_img.get("image_id")):
        url_str = str(raw_img.get("url") or "").strip()
        raw_id = str(raw_img.get("image_id") or "").strip()
        resolved_id: str | None = (
            raw_id if VALID_MEDIA_FILENAME_RE.fullmatch(raw_id) else None
        )
        if not resolved_id and "/api/aisle_flow/image/" in url_str:
            tail = url_str.rsplit("/", 1)[-1].split("?", 1)[0]
            if VALID_MEDIA_FILENAME_RE.fullmatch(tail):
                resolved_id = tail
        if resolved_id:
            return {
                "url": f"{IMAGE_API_UPLOAD_URL}/{resolved_id}",
                "image_id": resolved_id,
            }
        if url_str:
            return {
                "url": url_str,
                "image_id": None,
            }
    return None


def _sanitize_card_id(raw_card_id: Any) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "_", str(raw_card_id or "").strip())[:96]
    return cleaned if cleaned else "default"


def _sanitize_card_framing_dict(
    card_type: str,
    raw_cfg: Any,
    *,
    apply_defaults: bool = True,
) -> dict[str, Any]:
    """Sanitize per-card framing settings owned by `.storage/aisle_flow`."""
    src = raw_cfg if isinstance(raw_cfg, dict) else {}
    out: dict[str, Any] = {}
    is_history = card_type == "aisle-flow-history"
    default_title = "Purchase History" if is_history else "Aisle Flow"
    min_h, max_h, def_h = (320, 900, 540) if is_history else (300, 800, 520)

    if apply_defaults or "title" in src:
        raw_title = src.get("title", default_title)
        out["title"] = str(raw_title if raw_title is not None else default_title)[:120]

    if apply_defaults or "show_header" in src:
        out["show_header"] = bool(src.get("show_header", True))

    if apply_defaults or "haptics" in src:
        out["haptics"] = bool(src.get("haptics", True))

    if apply_defaults or "height_mode" in src:
        hm = str(src.get("height_mode") or "auto").strip()
        out["height_mode"] = hm if hm in VALID_HEIGHT_MODES else "auto"

    if apply_defaults or "card_height" in src:
        try:
            ch = int(round(float(src.get("card_height", def_h))))
        except (TypeError, ValueError):
            ch = def_h
        out["card_height"] = min(max_h, max(min_h, ch))

    if apply_defaults or "compact_density" in src:
        out["compact_density"] = bool(src.get("compact_density", False))

    if is_history:
        if apply_defaults or "default_range" in src:
            dr = str(src.get("default_range") or "month").strip()
            out["default_range"] = dr if dr in VALID_HISTORY_RANGES else "month"

        if apply_defaults or "default_chart_mode" in src:
            out["default_chart_mode"] = _normalize_history_chart_mode(
                src.get("default_chart_mode", "trending")
            )

        if apply_defaults or "max_bars" in src:
            try:
                mb = int(round(float(src.get("max_bars", 15))))
            except (TypeError, ValueError):
                mb = 15
            out["max_bars"] = min(50, max(5, mb))

    if not apply_defaults and "config_rev" in src:
        try:
            crev = int(src.get("config_rev") or 0)
            if crev > 0:
                out["config_rev"] = crev
        except (TypeError, ValueError):
            pass

    return out


def _normalize_card_settings_map(raw_map: Any) -> dict[str, dict[str, Any]]:
    """Normalize bounded `card_settings` entries keyed by `<card_type>:<card_id>`."""
    if not isinstance(raw_map, dict):
        return {}
    normalized: dict[str, dict[str, Any]] = {}
    for raw_key, raw_entry in raw_map.items():
        if not isinstance(raw_entry, dict):
            continue
        raw_type = str(raw_entry.get("card_type") or "").strip()
        if raw_type not in VALID_CARD_TYPES and ":" in str(raw_key):
            prefix = str(raw_key).split(":", 1)[0].strip()
            if prefix in VALID_CARD_TYPES:
                raw_type = prefix
        if raw_type not in VALID_CARD_TYPES:
            continue
        card_id = _sanitize_card_id(
            raw_entry.get("card_id")
            or (str(raw_key).split(":", 1)[1] if ":" in str(raw_key) else raw_key)
        )
        slot_key = f"{raw_type}:{card_id}"
        try:
            updated_at = max(1, int(raw_entry.get("updated_at") or _now_ms()))
        except (TypeError, ValueError):
            updated_at = _now_ms()
        normalized[slot_key] = {
            "card_type": raw_type,
            "card_id": card_id,
            "updated_at": updated_at,
            "settings": _sanitize_card_framing_dict(
                raw_type, raw_entry.get("settings"), apply_defaults=True
            ),
            "base_config": _sanitize_card_framing_dict(
                raw_type, raw_entry.get("base_config"), apply_defaults=False
            ),
        }

    if len(normalized) > MAX_CARD_SETTINGS_ENTRIES:
        keep_keys = set(
            sorted(
                normalized.keys(),
                key=lambda k: int(normalized[k].get("updated_at") or 0),
                reverse=True,
            )[:MAX_CARD_SETTINGS_ENTRIES]
        )
        normalized = {k: v for k, v in normalized.items() if k in keep_keys}

    return normalized


def _normalize_purchase_events(
    raw_purchases: Any,
    fallback_last_purchased: Any = None,
) -> tuple[list[dict[str, Any]], int | None]:
    """Normalize bounded purchase events and derive `last_purchased` epoch ms."""
    purchases: list[dict[str, Any]] = []
    seen_pairs: set[tuple[str, int]] = set()
    if isinstance(raw_purchases, list):
        for raw_ev in raw_purchases:
            if not isinstance(raw_ev, dict):
                continue
            try:
                ts = int(raw_ev.get("ts") or 0)
            except (TypeError, ValueError):
                continue
            if ts <= 0:
                continue
            chk_id = str(raw_ev.get("checkout_id") or "").strip() or f"chk_{ts:x}"
            pair = (chk_id, ts)
            if pair in seen_pairs:
                continue
            seen_pairs.add(pair)
            raw_qty = str(raw_ev.get("quantity") or "").strip()
            raw_uid = str(raw_ev.get("user_id") or "").strip()
            ev_user_id = raw_uid if raw_uid else None
            ev_user_name = str(raw_ev.get("user_name") or "").strip()
            purchases.append(
                {
                    "checkout_id": chk_id,
                    "ts": ts,
                    "store_id": str(raw_ev.get("store_id") or "").strip(),
                    "store_name": str(raw_ev.get("store_name") or "").strip(),
                    "quantity": raw_qty if raw_qty else "1",
                    "user_id": ev_user_id,
                    "user_name": ev_user_name,
                }
            )

    if not purchases and fallback_last_purchased is not None:
        try:
            fallback_ts = int(fallback_last_purchased)
        except (TypeError, ValueError):
            fallback_ts = 0
        if fallback_ts > 0:
            purchases.append(
                {
                    "checkout_id": f"legacy_{fallback_ts:x}",
                    "ts": fallback_ts,
                    "store_id": "",
                    "store_name": "",
                    "quantity": "1",
                    "user_id": None,
                    "user_name": "",
                }
            )

    purchases.sort(key=lambda ev: int(ev["ts"]))
    if len(purchases) > MAX_PURCHASE_EVENTS_PER_ITEM:
        purchases = purchases[-MAX_PURCHASE_EVENTS_PER_ITEM:]

    last_purchased = int(purchases[-1]["ts"]) if purchases else None
    return purchases, last_purchased


def _extract_media_filename(raw_img: Any) -> str | None:
    """Return validated `<32-hex>.<ext>` media filename from an image dict, if any."""
    if not isinstance(raw_img, dict):
        return None
    img_id = str(raw_img.get("image_id") or "").strip()
    if VALID_MEDIA_FILENAME_RE.fullmatch(img_id):
        return img_id
    url_str = str(raw_img.get("url") or "").strip()
    if "/api/aisle_flow/image/" in url_str:
        tail = url_str.rsplit("/", 1)[-1].split("?", 1)[0]
        if VALID_MEDIA_FILENAME_RE.fullmatch(tail):
            return tail
    return None


def _remove_storage_paths_sync(json_store_path: Path, media_dir: Path) -> None:
    """Remove `.storage/aisle_flow` and `.storage/aisle_flow_media/` synchronously."""
    json_store_path.unlink(missing_ok=True)
    if media_dir.exists():
        shutil.rmtree(media_dir, ignore_errors=True)


async def async_remove_all_storage(hass: HomeAssistant) -> None:
    """Completely remove `.storage/aisle_flow` and `.storage/aisle_flow_media/` on integration delete."""
    store: Store[dict[str, Any]] = Store(hass, STORAGE_VERSION, STORAGE_KEY)
    with suppress(Exception):
        await store.async_remove()
    json_store_path = Path(hass.config.path(STORAGE_DIR, STORAGE_KEY))
    media_dir = get_media_storage_dir(hass)
    await hass.async_add_executor_job(
        _remove_storage_paths_sync, json_store_path, media_dir
    )


def normalize_store_list(raw_list: Any) -> dict[str, Any]:
    """Normalize a store list including visible/hidden aisles and orphan safety."""
    if not isinstance(raw_list, dict):
        raw_list = {}

    raw_visible = raw_list.get("visible_aisles")
    visible = (
        [normalize_aisle_entry(a) for a in raw_visible]
        if isinstance(raw_visible, list) and len(raw_visible) > 0
        else clone_default_aisles()
    )

    raw_hidden = raw_list.get("hidden_aisles")
    hidden = (
        [normalize_aisle_entry(a) for a in raw_hidden]
        if isinstance(raw_hidden, list)
        else []
    )

    if not any(a["id"] == "uncategorized" for a in visible) and not any(
        a["id"] == "uncategorized" for a in hidden
    ):
        visible.append(
            {"id": "uncategorized", "name": "Uncategorized", "is_default": True}
        )

    visible_ids = {a["id"] for a in visible}
    items: list[dict[str, Any]] = []
    raw_items = raw_list.get("items")
    if isinstance(raw_items, list):
        for it in raw_items:
            if not isinstance(it, dict):
                continue
            raw_name = str(it.get("name") or "").strip()
            if not raw_name:
                continue
            requested_aisle = str(it.get("aisle_id") or "uncategorized")
            resolved_aisle = (
                requested_aisle if requested_aisle in visible_ids else "uncategorized"
            )
            if resolved_aisle == "uncategorized" and "uncategorized" not in visible_ids:
                hidden_idx = next(
                    (idx for idx, a in enumerate(hidden) if a["id"] == "uncategorized"),
                    -1,
                )
                if hidden_idx >= 0:
                    visible.append(hidden.pop(hidden_idx))
                else:
                    visible.append(
                        {
                            "id": "uncategorized",
                            "name": "Uncategorized",
                            "is_default": True,
                        }
                    )
                visible_ids.add("uncategorized")

            raw_qty = str(it.get("quantity") if it.get("quantity") is not None else "").strip()
            items.append(
                {
                    "id": str(it.get("id") or _generate_entity_id("item")),
                    "name": raw_name,
                    "description": str(it.get("description") or ""),
                    "quantity": raw_qty if raw_qty else "1",
                    "aisle_id": resolved_aisle,
                    "image": _normalize_image_obj(it.get("image")),
                    "checked": bool(it.get("checked")),
                    "starred": bool(it.get("starred", False)),
                }
            )

    raw_shared = raw_list.get("shared_user_ids")
    shared_ids: list[str] = []
    if isinstance(raw_shared, list):
        seen_uids: set[str] = set()
        for uid in raw_shared:
            s_uid = str(uid or "").strip()
            if s_uid and s_uid not in seen_uids:
                seen_uids.add(s_uid)
                shared_ids.append(s_uid)

    owner_id_raw = raw_list.get("owner_id")
    owner_id = str(owner_id_raw).strip() if owner_id_raw else None

    return {
        "id": str(raw_list.get("id") or _generate_entity_id("store")),
        "name": str(raw_list.get("name") or "Grocery Store").strip() or "Grocery Store",
        "icon": str(raw_list.get("icon") or "mdi:cart-outline").strip()
        or "mdi:cart-outline",
        "owner_id": owner_id or None,
        "owner_name": str(raw_list.get("owner_name") or "Household").strip()
        or "Household",
        "shared_user_ids": shared_ids,
        "visible_aisles": visible,
        "hidden_aisles": hidden,
        "items": items,
    }


def create_default_store_data(
    owner_id: str | None = None,
    owner_name: str = "Household",
) -> dict[str, Any]:
    """Build initial starter grocery lists and household history on first boot."""
    now = _now_ms()
    clean_owner_id = str(owner_id).strip() if owner_id else None
    resolved_owner_name = (
        str(owner_name or "").strip() or "Household Admin"
        if clean_owner_id
        else "Household"
    )
    return {
        "schema_version": 5,
        "revision": 1,
        "updated_at": now,
        "global_settings": copy.deepcopy(DEFAULT_GLOBAL_SETTINGS),
        "card_settings": {},
        "recent_checkouts": [],
        "lists": [
            normalize_store_list(
                {
                    "id": "store_trader_joes",
                    "name": "Trader Joe's",
                    "icon": "mdi:shopping-outline",
                    "owner_id": clean_owner_id,
                    "owner_name": resolved_owner_name,
                    "shared_user_ids": [],
                    "visible_aisles": clone_default_aisles(),
                    "hidden_aisles": [],
                    "items": [
                        {
                            "id": "item_tj_1",
                            "name": "Avocados",
                            "description": "2 ripe + 1 firm",
                            "quantity": "3",
                            "aisle_id": "produce",
                            "image": None,
                            "checked": False,
                        },
                        {
                            "id": "item_tj_2",
                            "name": "Honeycrisp Apples",
                            "description": "",
                            "quantity": "1.5 lb",
                            "aisle_id": "produce",
                            "image": None,
                            "checked": False,
                        },
                        {
                            "id": "item_tj_3",
                            "name": "Sourdough Bread",
                            "description": "Sliced boule",
                            "quantity": "1",
                            "aisle_id": "bakery",
                            "image": None,
                            "checked": False,
                        },
                        {
                            "id": "item_tj_4",
                            "name": "Greek Yogurt",
                            "description": "Plain whole milk",
                            "quantity": "2",
                            "aisle_id": "dairy-eggs",
                            "image": None,
                            "checked": False,
                        },
                        {
                            "id": "item_tj_5",
                            "name": "Organic Pasture Eggs",
                            "description": "Brown dozen",
                            "quantity": "1",
                            "aisle_id": "dairy-eggs",
                            "image": None,
                            "checked": True,
                        },
                    ],
                }
            ),
            normalize_store_list(
                {
                    "id": "store_costco",
                    "name": "Costco Wholesale",
                    "icon": "mdi:cart-outline",
                    "owner_id": clean_owner_id,
                    "owner_name": resolved_owner_name,
                    "shared_user_ids": [],
                    "visible_aisles": clone_default_aisles(),
                    "hidden_aisles": [],
                    "items": [
                        {
                            "id": "item_co_1",
                            "name": "Wild Salmon Fillets",
                            "description": "Skin-on portions",
                            "quantity": "2 lb",
                            "aisle_id": "meat-seafood",
                            "image": None,
                            "checked": False,
                        },
                        {
                            "id": "item_co_2",
                            "name": "Extra Virgin Olive Oil",
                            "description": "Cold pressed",
                            "quantity": "1",
                            "aisle_id": "pantry",
                            "image": None,
                            "checked": False,
                        },
                        {
                            "id": "item_co_3",
                            "name": "Paper Towels",
                            "description": "12-roll pack",
                            "quantity": "1",
                            "aisle_id": "household",
                            "image": None,
                            "checked": False,
                        },
                    ],
                }
            ),
            normalize_store_list(
                {
                    "id": "store_farmers_mkt",
                    "name": "Farmers Market",
                    "icon": "mdi:sprout-outline",
                    "owner_id": clean_owner_id,
                    "owner_name": resolved_owner_name,
                    "shared_user_ids": [],
                    "visible_aisles": clone_default_aisles(),
                    "hidden_aisles": [],
                    "items": [
                        {
                            "id": "item_fm_1",
                            "name": "Heirloom Tomatoes",
                            "description": "",
                            "quantity": "4",
                            "aisle_id": "produce",
                            "image": None,
                            "checked": False,
                        },
                        {
                            "id": "item_fm_2",
                            "name": "Local Wildflower Honey",
                            "description": "Glass jar",
                            "quantity": "1",
                            "aisle_id": "pantry",
                            "image": None,
                            "checked": False,
                        },
                    ],
                }
            ),
        ],
        "history": [
            {
                "key": "avocados",
                "name": "Avocados",
                "default_aisle_id": "produce",
                "store_aisle_overrides": {},
                "last_description": "2 ripe + 1 firm",
                "last_quantity": "3",
                "image": None,
                "last_used": now - DAY_MS * 1,
                "last_purchased": now - DAY_MS * 1,
                "purchases": [
                    {
                        "checkout_id": "seed_chk_1",
                        "ts": now - DAY_MS * 19,
                        "store_id": "store_trader_joes",
                        "store_name": "Trader Joe's",
                        "quantity": "3",
                        "user_id": clean_owner_id,
                        "user_name": resolved_owner_name if clean_owner_id else "",
                    },
                    {
                        "checkout_id": "seed_chk_2",
                        "ts": now - DAY_MS * 9,
                        "store_id": "store_trader_joes",
                        "store_name": "Trader Joe's",
                        "quantity": "3",
                        "user_id": clean_owner_id,
                        "user_name": resolved_owner_name if clean_owner_id else "",
                    },
                    {
                        "checkout_id": "seed_chk_3",
                        "ts": now - DAY_MS * 1,
                        "store_id": "store_trader_joes",
                        "store_name": "Trader Joe's",
                        "quantity": "3",
                        "user_id": clean_owner_id,
                        "user_name": resolved_owner_name if clean_owner_id else "",
                    },
                ],
            },
            {
                "key": "oat milk",
                "name": "Oat Milk",
                "default_aisle_id": "dairy-eggs",
                "store_aisle_overrides": {},
                "last_description": "Unsweetened",
                "last_quantity": "2",
                "image": None,
                "last_used": now - DAY_MS * 2,
                "last_purchased": now - DAY_MS * 2,
                "purchases": [
                    {
                        "checkout_id": "seed_chk_4",
                        "ts": now - DAY_MS * 14,
                        "store_id": "store_trader_joes",
                        "store_name": "Trader Joe's",
                        "quantity": "2",
                        "user_id": clean_owner_id,
                        "user_name": resolved_owner_name if clean_owner_id else "",
                    },
                    {
                        "checkout_id": "seed_chk_5",
                        "ts": now - DAY_MS * 2,
                        "store_id": "store_trader_joes",
                        "store_name": "Trader Joe's",
                        "quantity": "2",
                        "user_id": clean_owner_id,
                        "user_name": resolved_owner_name if clean_owner_id else "",
                    },
                ],
            },
            {
                "key": "sourdough bread",
                "name": "Sourdough Bread",
                "default_aisle_id": "bakery",
                "store_aisle_overrides": {},
                "last_description": "Sliced boule",
                "last_quantity": "1",
                "image": None,
                "last_used": now - DAY_MS * 3,
                "last_purchased": now - DAY_MS * 3,
                "purchases": [
                    {
                        "checkout_id": "seed_chk_6",
                        "ts": now - DAY_MS * 16,
                        "store_id": "store_trader_joes",
                        "store_name": "Trader Joe's",
                        "quantity": "1",
                        "user_id": clean_owner_id,
                        "user_name": resolved_owner_name if clean_owner_id else "",
                    },
                    {
                        "checkout_id": "seed_chk_7",
                        "ts": now - DAY_MS * 3,
                        "store_id": "store_trader_joes",
                        "store_name": "Trader Joe's",
                        "quantity": "1",
                        "user_id": clean_owner_id,
                        "user_name": resolved_owner_name if clean_owner_id else "",
                    },
                ],
            },
            {
                "key": "coffee beans",
                "name": "Coffee Beans",
                "default_aisle_id": "beverages",
                "store_aisle_overrides": {},
                "last_description": "Medium roast whole bean",
                "last_quantity": "1",
                "image": None,
                "last_used": now - DAY_MS * 5,
                "last_purchased": now - DAY_MS * 5,
                "purchases": [
                    {
                        "checkout_id": "seed_chk_8",
                        "ts": now - DAY_MS * 5,
                        "store_id": "store_costco",
                        "store_name": "Costco Wholesale",
                        "quantity": "1",
                        "user_id": clean_owner_id,
                        "user_name": resolved_owner_name if clean_owner_id else "",
                    },
                ],
            },
            {
                "key": "sparkling water",
                "name": "Sparkling Water",
                "default_aisle_id": "beverages",
                "store_aisle_overrides": {},
                "last_description": "12-pack cans",
                "last_quantity": "2",
                "image": None,
                "last_used": now - DAY_MS * 6,
                "last_purchased": now - DAY_MS * 6,
                "purchases": [
                    {
                        "checkout_id": "seed_chk_9",
                        "ts": now - DAY_MS * 21,
                        "store_id": "store_costco",
                        "store_name": "Costco Wholesale",
                        "quantity": "2",
                        "user_id": clean_owner_id,
                        "user_name": resolved_owner_name if clean_owner_id else "",
                    },
                    {
                        "checkout_id": "seed_chk_10",
                        "ts": now - DAY_MS * 6,
                        "store_id": "store_costco",
                        "store_name": "Costco Wholesale",
                        "quantity": "2",
                        "user_id": clean_owner_id,
                        "user_name": resolved_owner_name if clean_owner_id else "",
                    },
                ],
            },
            {
                "key": "boneless chicken thighs",
                "name": "Boneless Chicken Thighs",
                "default_aisle_id": "meat-seafood",
                "store_aisle_overrides": {},
                "last_description": "",
                "last_quantity": "1.5 lb",
                "image": None,
                "last_used": now - DAY_MS * 8,
                "last_purchased": now - DAY_MS * 8,
                "purchases": [
                    {
                        "checkout_id": "seed_chk_11",
                        "ts": now - DAY_MS * 8,
                        "store_id": "store_costco",
                        "store_name": "Costco Wholesale",
                        "quantity": "1.5 lb",
                        "user_id": clean_owner_id,
                        "user_name": resolved_owner_name if clean_owner_id else "",
                    },
                ],
            },
        ],
    }


def normalize_persisted_root(raw: Any) -> dict[str, Any]:
    """Normalize root `.storage/aisle_flow` payload."""
    if not isinstance(raw, dict):
        return create_default_store_data()

    try:
        raw_schema = int(raw.get("schema_version") or 1)
    except (TypeError, ValueError):
        raw_schema = 1

    raw_settings = raw.get("global_settings")
    if not isinstance(raw_settings, dict):
        raw_settings = {}

    exp_days = min(
        365,
        max(
            30,
            int(
                raw_settings.get(
                    "history_expiration_days",
                    DEFAULT_GLOBAL_SETTINGS["history_expiration_days"],
                )
                or 180
            ),
        ),
    )
    max_items = min(
        500,
        max(
            50,
            int(
                raw_settings.get(
                    "history_max_items",
                    DEFAULT_GLOBAL_SETTINGS["history_max_items"],
                )
                or 400
            ),
        ),
    )
    undo_sec = min(
        30,
        max(
            5,
            int(
                raw_settings.get(
                    "undo_timeout_sec",
                    DEFAULT_GLOBAL_SETTINGS["undo_timeout_sec"],
                )
                or 10
            ),
        ),
    )

    has_granular_keys = any(k in raw_settings for k in ADMIN_SUBLOCK_KEYS)
    if raw_schema < 3 and not has_granular_keys:
        # Migrate pre-v2.0.2 store to the granular default lock profile
        admin_control_only = True
        lock_card_settings = bool(DEFAULT_GLOBAL_SETTINGS["admin_lock_card_settings"])
        lock_global_history = bool(DEFAULT_GLOBAL_SETTINGS["admin_lock_global_history"])
        lock_inlist_history = bool(DEFAULT_GLOBAL_SETTINGS["admin_lock_inlist_history"])
        lock_list_creation = bool(DEFAULT_GLOBAL_SETTINGS["admin_lock_list_creation"])
    else:
        admin_control_only = bool(
            raw_settings.get(
                "admin_control_only",
                DEFAULT_GLOBAL_SETTINGS["admin_control_only"],
            )
        )
        lock_card_settings = bool(
            raw_settings.get(
                "admin_lock_card_settings",
                DEFAULT_GLOBAL_SETTINGS["admin_lock_card_settings"],
            )
        )
        lock_global_history = bool(
            raw_settings.get(
                "admin_lock_global_history",
                DEFAULT_GLOBAL_SETTINGS["admin_lock_global_history"],
            )
        )
        lock_inlist_history = bool(
            raw_settings.get(
                "admin_lock_inlist_history",
                DEFAULT_GLOBAL_SETTINGS["admin_lock_inlist_history"],
            )
        )
        lock_list_creation = bool(
            raw_settings.get(
                "admin_lock_list_creation",
                DEFAULT_GLOBAL_SETTINGS["admin_lock_list_creation"],
            )
        )
        if not admin_control_only:
            lock_card_settings = False
            lock_global_history = False
            lock_inlist_history = False
            lock_list_creation = False
        elif not (
            lock_card_settings
            or lock_global_history
            or lock_inlist_history
            or lock_list_creation
        ):
            admin_control_only = False

    global_settings = {
        "admin_control_only": admin_control_only,
        "admin_lock_card_settings": lock_card_settings,
        "admin_lock_global_history": lock_global_history,
        "admin_lock_inlist_history": lock_inlist_history,
        "admin_lock_list_creation": lock_list_creation,
        "history_expiration_days": exp_days,
        "history_max_items": max_items,
        "undo_timeout_sec": undo_sec,
    }

    raw_lists = raw.get("lists")
    lists = (
        [normalize_store_list(s) for s in raw_lists]
        if isinstance(raw_lists, list)
        else []
    )

    history: list[dict[str, Any]] = []
    raw_history = raw.get("history")
    if isinstance(raw_history, list):
        for entry in raw_history:
            if not isinstance(entry, dict):
                continue
            clean_name = str(entry.get("name") or "").strip()
            if not clean_name:
                continue
            raw_qty = str(
                entry.get("last_quantity")
                if entry.get("last_quantity") is not None
                else ""
            ).strip()
            raw_overrides = entry.get("store_aisle_overrides")
            overrides = (
                {str(k): str(v) for k, v in raw_overrides.items() if k and v}
                if isinstance(raw_overrides, dict)
                else {}
            )
            try:
                last_used = int(entry.get("last_used") or _now_ms())
            except (TypeError, ValueError):
                last_used = _now_ms()

            purchases, last_purchased = _normalize_purchase_events(
                entry.get("purchases"),
                entry.get("last_purchased"),
            )

            history.append(
                {
                    "key": normalize_item_key(entry.get("key") or clean_name),
                    "name": clean_name,
                    "default_aisle_id": str(
                        entry.get("default_aisle_id") or "uncategorized"
                    ),
                    "store_aisle_overrides": overrides,
                    "last_description": str(entry.get("last_description") or ""),
                    "last_quantity": raw_qty if raw_qty else "1",
                    "image": _normalize_image_obj(entry.get("image")),
                    "last_used": last_used,
                    "last_purchased": last_purchased,
                    "purchases": purchases,
                }
            )

    try:
        revision = max(1, int(raw.get("revision") or 1))
    except (TypeError, ValueError):
        revision = 1

    try:
        updated_at = int(raw.get("updated_at") or _now_ms())
    except (TypeError, ValueError):
        updated_at = _now_ms()

    card_settings = _normalize_card_settings_map(raw.get("card_settings"))
    if "recent_checkouts" in raw:
        recent_checkouts = _normalize_recent_checkouts(raw.get("recent_checkouts"))
    else:
        recent_checkouts = _backfill_recent_checkouts_from_history(
            lists, history, undo_sec
        )

    return {
        "schema_version": 5,
        "revision": revision,
        "updated_at": updated_at,
        "global_settings": global_settings,
        "card_settings": card_settings,
        "recent_checkouts": recent_checkouts,
        "lists": lists,
        "history": history,
    }


class AisleFlowStoreManager:
    """Manages `.storage/aisle_flow`, ACL enforcement, and real-time push."""

    def __init__(
        self,
        hass: HomeAssistant,
        *,
        installer_user_id: str | None = None,
    ) -> None:
        """Initialize the store manager."""
        self.hass = hass
        self._installer_user_id = (
            installer_user_id.strip()
            if isinstance(installer_user_id, str) and installer_user_id.strip()
            else None
        )
        self._store: Store[dict[str, Any]] = Store(hass, STORAGE_VERSION, STORAGE_KEY)
        self._lock = asyncio.Lock()
        self._data: dict[str, Any] = create_default_store_data()
        self._loaded = False
        self._subscribers: list[Callable[[], None]] = []
        self._checkout_listeners: list[Callable[[str, dict[str, Any]], None]] = []
        self._recent_op_ids: deque[str] = deque(maxlen=256)

    async def _async_resolve_default_admin(
        self,
    ) -> tuple[str | None, str, list[str]]:
        """Resolve `(admin_user_id, admin_name, other_active_household_user_ids)`."""
        users = await self.hass.auth.async_get_users()
        active_users = [
            u for u in users if u.is_active and not u.system_generated
        ]

        chosen: User | None = None
        if self._installer_user_id:
            chosen = next(
                (u for u in active_users if u.id == self._installer_user_id),
                None,
            )
            if chosen is None:
                direct = await self.hass.auth.async_get_user(self._installer_user_id)
                if direct is not None and direct.is_active:
                    chosen = direct

        if chosen is None:
            chosen = next(
                (u for u in active_users if getattr(u, "is_owner", False)),
                None,
            ) or next(
                (u for u in active_users if u.is_admin),
                None,
            )

        if chosen is None:
            return None, "Household Admin", []

        admin_id = chosen.id
        admin_name = (chosen.name or "").strip() or "Household Admin"
        other_ids = [u.id for u in active_users if u.id != admin_id]
        return admin_id, admin_name, other_ids

    async def async_ensure_installer_owner(self, installer_user_id: str) -> None:
        """Assign any still-unowned starter lists if installer_user_id arrives after init."""
        clean_uid = installer_user_id.strip()
        if not clean_uid:
            return
        self._installer_user_id = clean_uid
        if not self._loaded:
            await self.async_load()
            return

        admin_id, admin_name, _ = await self._async_resolve_default_admin()
        if not admin_id:
            return

        changed = False
        async with self._lock:
            for store in self._data["lists"]:
                if not store.get("owner_id"):
                    store["owner_id"] = admin_id
                    store["owner_name"] = admin_name
                    changed = True
            for hist in self._data["history"]:
                for p in hist.get("purchases", []):
                    if (
                        str(p.get("checkout_id") or "").startswith("seed_chk_")
                        and not p.get("user_id")
                    ):
                        p["user_id"] = admin_id
                        p["user_name"] = admin_name
                        changed = True
            if changed:
                self._data["revision"] = int(self._data.get("revision") or 0) + 1
                self._data["updated_at"] = _now_ms()
                await self._store.async_save(self._data)
        if changed:
            self._notify_subscribers()

    async def async_load(self) -> None:
        """Load persisted data from `.storage/aisle_flow` or seed initial store."""
        admin_id, admin_name, other_household_ids = (
            await self._async_resolve_default_admin()
        )
        async with self._lock:
            if self._loaded:
                return
            stored = await self._store.async_load()
            if stored is None:
                self._data = create_default_store_data(
                    owner_id=admin_id,
                    owner_name=admin_name,
                )
                await self._store.async_save(self._data)
            else:
                try:
                    raw_schema = (
                        int(stored.get("schema_version") or 1)
                        if isinstance(stored, dict)
                        else 1
                    )
                except (TypeError, ValueError):
                    raw_schema = 1

                self._data = normalize_persisted_root(stored)
                dirty = raw_schema < 5

                if admin_id:
                    for store in self._data["lists"]:
                        if not store.get("owner_id"):
                            store["owner_id"] = admin_id
                            store["owner_name"] = admin_name
                            if raw_schema < 3 and other_household_ids:
                                existing_shared = set(store["shared_user_ids"])
                                for uid in other_household_ids:
                                    if uid not in existing_shared:
                                        store["shared_user_ids"].append(uid)
                                        existing_shared.add(uid)
                            dirty = True
                    for hist in self._data["history"]:
                        for p in hist.get("purchases", []):
                            if (
                                str(p.get("checkout_id") or "").startswith("seed_chk_")
                                and not p.get("user_id")
                            ):
                                p["user_id"] = admin_id
                                p["user_name"] = admin_name
                                dirty = True

                evicted = self._enforce_history_retention()
                if dirty or evicted:
                    await self._store.async_save(self._data)
                if evicted:
                    await self._cleanup_orphaned_images(evicted)
            self._loaded = True
        await self.async_sweep_unreferenced_media()

    async def async_unload(self) -> None:
        """Detach active subscribers cleanly when the config entry is unloaded."""
        async with self._lock:
            self._subscribers.clear()
            self._checkout_listeners.clear()

    @callback
    def async_subscribe(self, listener: Callable[[], None]) -> Callable[[], None]:
        """Register a push callback invoked whenever store state changes."""
        self._subscribers.append(listener)

        @callback
        def _unsubscribe() -> None:
            if listener in self._subscribers:
                self._subscribers.remove(listener)

        return _unsubscribe

    @callback
    def _notify_subscribers(self) -> None:
        for listener in list(self._subscribers):
            with suppress(Exception):
                listener()

    @callback
    def async_subscribe_checkout(
        self,
        listener: Callable[[str, dict[str, Any]], None],
    ) -> Callable[[], None]:
        """Register a push callback invoked on checkout completion or undo."""
        self._checkout_listeners.append(listener)

        @callback
        def _unsubscribe() -> None:
            if listener in self._checkout_listeners:
                self._checkout_listeners.remove(listener)

        return _unsubscribe

    @callback
    def _notify_checkout_listeners(
        self,
        event_type: str,
        payload: dict[str, Any],
    ) -> None:
        for listener in list(self._checkout_listeners):
            with suppress(Exception):
                listener(event_type, copy.deepcopy(payload))

    @callback
    def get_last_checkout(self) -> dict[str, Any] | None:
        """Return a copy of the latest non-undone checkout record, if any."""
        recent = self._data.get("recent_checkouts")
        if not isinstance(recent, list) or not recent:
            return None
        last = recent[-1]
        return copy.deepcopy(last) if isinstance(last, dict) else None

    def can_access_store(self, store: dict[str, Any], user_id: str | None) -> bool:
        """Return True if user_id is allowed to view and shop on store."""
        owner_id = store.get("owner_id")
        if not owner_id or not user_id:
            return True
        if owner_id == user_id:
            return True
        shared = store.get("shared_user_ids")
        return isinstance(shared, list) and user_id in shared

    def is_list_owner(self, store: dict[str, Any], user: User | None) -> bool:
        """Return True if `user` owns `store` (unowned fallback requires HA Admin)."""
        if user is None:
            return True
        owner_id = store.get("owner_id")
        if not owner_id:
            return bool(user.is_admin)
        return owner_id == user.id

    def get_state_for_user(self, user_id: str | None) -> dict[str, Any]:
        """Return an ACL-filtered snapshot of household grocery state for user_id."""
        accessible_lists = [
            copy.deepcopy(store)
            for store in self._data["lists"]
            if self.can_access_store(store, user_id)
        ]
        return {
            "revision": self._data["revision"],
            "updated_at": self._data["updated_at"],
            "global_settings": copy.deepcopy(self._data["global_settings"]),
            "card_settings": copy.deepcopy(self._data.get("card_settings", {})),
            "lists": accessible_lists,
            "history": copy.deepcopy(self._data["history"]),
        }

    def _get_store_by_id(self, store_id: str) -> dict[str, Any] | None:
        for store in self._data["lists"]:
            if store["id"] == store_id:
                return store
        return None

    def _ensure_uncategorized_visible(self, store: dict[str, Any]) -> None:
        if any(a["id"] == "uncategorized" for a in store["visible_aisles"]):
            return
        hidden_idx = next(
            (
                i
                for i, a in enumerate(store["hidden_aisles"])
                if a["id"] == "uncategorized"
            ),
            -1,
        )
        if hidden_idx >= 0:
            store["visible_aisles"].append(store["hidden_aisles"].pop(hidden_idx))
        else:
            store["visible_aisles"].append(
                {"id": "uncategorized", "name": "Uncategorized", "is_default": True}
            )

    def _resolve_aisle_for_store(
        self, store: dict[str, Any], candidate_aisle_id: str | None
    ) -> str:
        if candidate_aisle_id and any(
            a["id"] == candidate_aisle_id for a in store["visible_aisles"]
        ):
            return candidate_aisle_id
        self._ensure_uncategorized_visible(store)
        return "uncategorized"

    def _upsert_history_from_item(
        self,
        store_id: str | None,
        item: dict[str, Any],
        *,
        overwrite_image: bool = False,
    ) -> None:
        key = normalize_item_key(item.get("name"))
        if not key:
            return
        now = _now_ms()
        entry = next((h for h in self._data["history"] if h["key"] == key), None)
        if entry is None:
            entry = {
                "key": key,
                "name": str(item["name"]).strip(),
                "default_aisle_id": str(item.get("aisle_id") or "uncategorized"),
                "store_aisle_overrides": {},
                "last_description": str(item.get("description") or ""),
                "last_quantity": str(item.get("quantity") or "1").strip() or "1",
                "image": copy.deepcopy(item.get("image"))
                if item.get("image")
                else None,
                "last_used": now,
                "last_purchased": None,
                "purchases": [],
            }
            self._data["history"].insert(0, entry)
        else:
            entry["name"] = str(item["name"]).strip()
            if "description" in item and item["description"] is not None:
                entry["last_description"] = str(item["description"])
            entry["last_quantity"] = str(item.get("quantity") or "1").strip() or "1"
            if overwrite_image:
                entry["image"] = (
                    copy.deepcopy(item["image"]) if item.get("image") else None
                )
            elif item.get("image"):
                entry["image"] = copy.deepcopy(item["image"])
            if item.get("aisle_id"):
                entry["default_aisle_id"] = str(item["aisle_id"])
            entry.setdefault("purchases", [])
            entry.setdefault("last_purchased", None)
            entry["last_used"] = now

        if store_id and item.get("aisle_id"):
            entry.setdefault("store_aisle_overrides", {})[store_id] = str(
                item["aisle_id"]
            )

    def _enforce_history_retention(self) -> list[str]:
        settings = self._data["global_settings"]
        exp_days = min(
            365, max(30, int(settings.get("history_expiration_days") or 180))
        )
        max_items = min(500, max(50, int(settings.get("history_max_items") or 400)))
        now = _now_ms()
        cutoff = now - exp_days * DAY_MS
        purchase_cutoff = now - max(exp_days, PURCHASE_RETENTION_MIN_DAYS) * DAY_MS

        evicted_images: list[str] = []
        valid: list[dict[str, Any]] = []

        for entry in self._data["history"]:
            purchases, _ = _normalize_purchase_events(
                entry.get("purchases"),
                entry.get("last_purchased"),
            )
            pruned_purchases = [
                p for p in purchases if int(p.get("ts") or 0) >= purchase_cutoff
            ]
            entry["purchases"] = pruned_purchases
            entry["last_purchased"] = (
                int(pruned_purchases[-1]["ts"]) if pruned_purchases else None
            )

            if int(entry.get("last_used") or 0) >= cutoff or bool(pruned_purchases):
                valid.append(entry)
            else:
                fname = _extract_media_filename(entry.get("image"))
                if fname:
                    evicted_images.append(fname)

        valid.sort(
            key=lambda h: max(
                int(h.get("last_used") or 0),
                int(h.get("last_purchased") or 0),
            ),
            reverse=True,
        )
        kept = valid[:max_items]
        for dropped in valid[max_items:]:
            fname = _extract_media_filename(dropped.get("image"))
            if fname:
                evicted_images.append(fname)

        self._data["history"] = kept
        return evicted_images

    def _referenced_media_filenames(self) -> set[str]:
        referenced: set[str] = set()
        for store in self._data["lists"]:
            for item in store["items"]:
                fname = _extract_media_filename(item.get("image"))
                if fname:
                    referenced.add(fname)
        for hist in self._data["history"]:
            fname = _extract_media_filename(hist.get("image"))
            if fname:
                referenced.add(fname)
        return referenced

    async def _cleanup_orphaned_images(self, candidate_ids: list[str]) -> None:
        if not candidate_ids:
            return
        referenced = self._referenced_media_filenames()
        to_delete = [
            cid
            for cid in set(candidate_ids)
            if cid and VALID_MEDIA_FILENAME_RE.fullmatch(cid) and cid not in referenced
        ]
        if not to_delete:
            return

        media_dir = get_media_storage_dir(self.hass)

        def _unlink_many() -> None:
            if not media_dir.is_dir():
                return
            for fname in to_delete:
                with suppress(OSError):
                    (media_dir / fname).unlink(missing_ok=True)

        await self.hass.async_add_executor_job(_unlink_many)

    async def async_sweep_unreferenced_media(
        self, grace_seconds: float = ORPHAN_SWEEP_GRACE_SECONDS
    ) -> None:
        """Delete unreferenced files in `.storage/aisle_flow_media/` older than `grace_seconds`."""
        async with self._lock:
            referenced = self._referenced_media_filenames()

        media_dir = get_media_storage_dir(self.hass)
        cutoff_ts = time.time() - max(0.0, grace_seconds)

        def _sweep() -> None:
            if not media_dir.is_dir():
                return
            for entry in media_dir.iterdir():
                if not entry.is_file():
                    continue
                fname = entry.name
                if fname.startswith(".tmp_"):
                    with suppress(OSError):
                        if entry.stat().st_mtime <= cutoff_ts:
                            entry.unlink(missing_ok=True)
                    continue
                if not VALID_MEDIA_FILENAME_RE.fullmatch(fname):
                    continue
                if fname in referenced:
                    continue
                with suppress(OSError):
                    if entry.stat().st_mtime <= cutoff_ts:
                        entry.unlink(missing_ok=True)

        await self.hass.async_add_executor_job(_sweep)

    def _is_sublock_active_for_user(
        self, user: User | None, sublock_key: str
    ) -> bool:
        if user is None or bool(user.is_admin):
            return False
        settings = self._data["global_settings"]
        if not bool(settings.get("admin_control_only", False)):
            return False
        return bool(settings.get(sublock_key, False))

    async def async_mutate(
        self,
        user: User | None,
        action: str,
        payload: dict[str, Any],
        op_id: str | None = None,
    ) -> tuple[dict[str, Any], dict[str, Any]]:
        """Execute an atomic grocery mutation with server-side ACL enforcement."""
        await self.async_load()

        user_id = user.id if user else None
        user_name = user.name if user and user.name else "Household Member"
        is_admin = bool(user.is_admin) if user else True

        async with self._lock:
            if op_id and op_id in self._recent_op_ids:
                return self.get_state_for_user(user_id), {"deduped": True}

            candidate_orphan_images: list[str] = []
            checkout_bus_event: tuple[str, str, dict[str, Any]] | None = None
            meta: dict[str, Any] = {"action": action}

            if action == "create_store":
                if self._is_sublock_active_for_user(user, "admin_lock_list_creation"):
                    raise Unauthorized
                clean_name = str(payload.get("name") or "").strip()
                if not clean_name:
                    raise ValueError("Store name cannot be empty")
                new_store = normalize_store_list(
                    {
                        "id": str(payload.get("id") or _generate_entity_id("store")),
                        "name": clean_name,
                        "icon": str(payload.get("icon") or "mdi:cart-outline").strip()
                        or "mdi:cart-outline",
                        "owner_id": user_id,
                        "owner_name": user_name,
                        "shared_user_ids": [],
                        "visible_aisles": clone_default_aisles(),
                        "hidden_aisles": [],
                        "items": [],
                    }
                )
                if not any(s["id"] == new_store["id"] for s in self._data["lists"]):
                    self._data["lists"].append(new_store)
                meta["store_id"] = new_store["id"]

            elif action == "update_store_meta":
                store = self._get_store_by_id(str(payload.get("store_id") or ""))
                if store is None:
                    raise KeyError("Store not found")
                if not self.is_list_owner(store, user):
                    raise Unauthorized
                if "name" in payload:
                    clean_name = str(payload.get("name") or "").strip()
                    if clean_name:
                        store["name"] = clean_name
                if "icon" in payload:
                    clean_icon = str(payload.get("icon") or "").strip()
                    if clean_icon:
                        store["icon"] = clean_icon

            elif action == "set_store_sharing":
                store = self._get_store_by_id(str(payload.get("store_id") or ""))
                if store is None:
                    raise KeyError("Store not found")
                if not self.is_list_owner(store, user):
                    raise Unauthorized
                if not store.get("owner_id") and user_id:
                    store["owner_id"] = user_id
                    store["owner_name"] = user_name

                if "target_user_id" in payload:
                    target_uid = str(payload.get("target_user_id") or "").strip()
                    if target_uid and target_uid != store.get("owner_id"):
                        enable = bool(payload.get("shared"))
                        if enable and target_uid not in store["shared_user_ids"]:
                            store["shared_user_ids"].append(target_uid)
                        elif not enable:
                            store["shared_user_ids"] = [
                                uid
                                for uid in store["shared_user_ids"]
                                if uid != target_uid
                            ]
                elif isinstance(payload.get("shared_user_ids"), list):
                    cleaned_uids: list[str] = []
                    for raw_uid in payload["shared_user_ids"]:
                        s_uid = str(raw_uid or "").strip()
                        if (
                            s_uid
                            and s_uid != store.get("owner_id")
                            and s_uid not in cleaned_uids
                        ):
                            cleaned_uids.append(s_uid)
                    store["shared_user_ids"] = cleaned_uids

            elif action == "leave_store":
                store = self._get_store_by_id(str(payload.get("store_id") or ""))
                if store is None:
                    raise KeyError("Store not found")
                if not self.can_access_store(store, user_id):
                    raise Unauthorized
                if user_id and not self.is_list_owner(store, user):
                    store["shared_user_ids"] = [
                        uid for uid in store["shared_user_ids"] if uid != user_id
                    ]

            elif action == "delete_store":
                store_id = str(payload.get("store_id") or "")
                store = self._get_store_by_id(store_id)
                if store is None:
                    raise KeyError("Store not found")
                if not self.is_list_owner(store, user):
                    raise Unauthorized
                for item in store["items"]:
                    fname = _extract_media_filename(item.get("image"))
                    if fname:
                        candidate_orphan_images.append(fname)
                self._data["lists"] = [
                    s for s in self._data["lists"] if s["id"] != store_id
                ]

            elif action == "add_item":
                store = self._get_store_by_id(str(payload.get("store_id") or ""))
                if store is None:
                    raise KeyError("Store not found")
                if not self.can_access_store(store, user_id):
                    raise Unauthorized

                clean_name = str(payload.get("name") or "").strip()
                if not clean_name:
                    raise ValueError("Item name cannot be empty")
                key = normalize_item_key(clean_name)
                existing = next(
                    (
                        it
                        for it in store["items"]
                        if normalize_item_key(it["name"]) == key
                    ),
                    None,
                )
                req_qty = str(payload.get("quantity") or "").strip()
                if existing is not None:
                    if existing["checked"]:
                        existing["checked"] = False
                        if req_qty and req_qty != "1":
                            existing["quantity"] = req_qty
                        self._upsert_history_from_item(store["id"], existing)
                        meta["status"] = "unchecked"
                        meta["item_id"] = existing["id"]
                    else:
                        meta["status"] = "exists_unchecked"
                        meta["item_id"] = existing["id"]
                else:
                    hist_match = next(
                        (h for h in self._data["history"] if h["key"] == key), None
                    )
                    preferred_aisle = (
                        str(payload.get("aisle_id") or "").strip()
                        or (
                            (hist_match.get("store_aisle_overrides") or {}).get(
                                store["id"]
                            )
                            if hist_match
                            else None
                        )
                        or (hist_match.get("default_aisle_id") if hist_match else None)
                        or str(payload.get("dictionary_aisle_id") or "").strip()
                        or "uncategorized"
                    )
                    resolved_aisle = self._resolve_aisle_for_store(
                        store, preferred_aisle
                    )
                    final_qty = (
                        req_qty
                        or (
                            str(hist_match.get("last_quantity") or "").strip()
                            if hist_match
                            else ""
                        )
                        or "1"
                    )
                    raw_desc = payload.get("description")
                    final_desc = (
                        str(raw_desc)
                        if raw_desc is not None
                        else (
                            str(hist_match.get("last_description") or "")
                            if hist_match
                            else ""
                        )
                    )
                    img_obj = _normalize_image_obj(payload.get("image")) or (
                        copy.deepcopy(hist_match.get("image"))
                        if hist_match and hist_match.get("image")
                        else None
                    )
                    new_item = {
                        "id": str(payload.get("item_id") or _generate_entity_id("item")),
                        "name": clean_name,
                        "description": final_desc,
                        "quantity": final_qty,
                        "aisle_id": resolved_aisle,
                        "image": img_obj,
                        "checked": False,
                        "starred": False,
                    }
                    store["items"].append(new_item)
                    self._upsert_history_from_item(store["id"], new_item)
                    meta["status"] = "added"
                    meta["item_id"] = new_item["id"]

            elif action == "toggle_item":
                store = self._get_store_by_id(str(payload.get("store_id") or ""))
                if store is None:
                    raise KeyError("Store not found")
                if not self.can_access_store(store, user_id):
                    raise Unauthorized
                item_id = str(payload.get("item_id") or "")
                item = next((it for it in store["items"] if it["id"] == item_id), None)
                if item is not None:
                    if "checked" in payload and payload["checked"] is not None:
                        item["checked"] = bool(payload["checked"])
                    else:
                        item["checked"] = not bool(item["checked"])

            elif action == "toggle_item_star":
                store = self._get_store_by_id(str(payload.get("store_id") or ""))
                if store is None:
                    raise KeyError("Store not found")
                if not self.can_access_store(store, user_id):
                    raise Unauthorized
                item_id = str(payload.get("item_id") or "")
                item = next((it for it in store["items"] if it["id"] == item_id), None)
                if item is not None:
                    if "starred" in payload and payload["starred"] is not None:
                        item["starred"] = bool(payload["starred"])
                    else:
                        item["starred"] = not bool(item.get("starred", False))
                    meta["item_id"] = item["id"]
                    meta["starred"] = bool(item["starred"])

            elif action == "clear_store_stars":
                store = self._get_store_by_id(str(payload.get("store_id") or ""))
                if store is None:
                    raise KeyError("Store not found")
                if not self.can_access_store(store, user_id):
                    raise Unauthorized
                target_ids = (
                    {str(i) for i in payload["item_ids"]}
                    if isinstance(payload.get("item_ids"), list)
                    else None
                )
                cleared_count = 0
                for it in store["items"]:
                    if bool(it.get("starred")) and (
                        target_ids is None or it["id"] in target_ids
                    ):
                        it["starred"] = False
                        cleared_count += 1
                meta["cleared_count"] = cleared_count

            elif action == "update_item":
                store = self._get_store_by_id(str(payload.get("store_id") or ""))
                if store is None:
                    raise KeyError("Store not found")
                if not self.can_access_store(store, user_id):
                    raise Unauthorized
                item_id = str(payload.get("item_id") or "")
                item = next((it for it in store["items"] if it["id"] == item_id), None)
                if item is not None:
                    prev_img_id = _extract_media_filename(item.get("image"))
                    clean_name = str(payload.get("name") or "").strip()
                    if clean_name:
                        item["name"] = clean_name
                    if "quantity" in payload:
                        item["quantity"] = (
                            str(payload.get("quantity") or "").strip() or "1"
                        )
                    if "description" in payload:
                        item["description"] = str(payload.get("description") or "").strip()
                    if "aisle_id" in payload:
                        item["aisle_id"] = self._resolve_aisle_for_store(
                            store, str(payload.get("aisle_id") or "")
                        )
                    if "image" in payload:
                        item["image"] = _normalize_image_obj(payload.get("image"))
                    if "starred" in payload and payload["starred"] is not None:
                        item["starred"] = bool(payload["starred"])
                    self._upsert_history_from_item(
                        store["id"],
                        item,
                        overwrite_image=("image" in payload),
                    )
                    next_img_id = _extract_media_filename(item.get("image"))
                    if prev_img_id and prev_img_id != next_img_id:
                        candidate_orphan_images.append(prev_img_id)

            elif action == "delete_item":
                store = self._get_store_by_id(str(payload.get("store_id") or ""))
                if store is None:
                    raise KeyError("Store not found")
                if not self.can_access_store(store, user_id):
                    raise Unauthorized
                item_id = str(payload.get("item_id") or "")
                target = next(
                    (it for it in store["items"] if it["id"] == item_id), None
                )
                if target is not None:
                    prev_img_id = _extract_media_filename(target.get("image"))
                    if prev_img_id:
                        candidate_orphan_images.append(prev_img_id)
                    store["items"] = [
                        it for it in store["items"] if it["id"] != item_id
                    ]

            elif action == "checkout_store":
                store = self._get_store_by_id(str(payload.get("store_id") or ""))
                if store is None:
                    raise KeyError("Store not found")
                if not self.can_access_store(store, user_id):
                    raise Unauthorized

                requested_ids = (
                    {str(i) for i in payload["item_ids"]}
                    if isinstance(payload.get("item_ids"), list)
                    else None
                )
                checked_items = [
                    it
                    for it in store["items"]
                    if bool(it.get("checked"))
                    or (requested_ids is not None and it["id"] in requested_ids)
                ]
                now = _now_ms()
                purchased_at = now
                try:
                    req_ts = int(payload.get("purchased_at") or 0)
                    if 946_684_800_000 <= req_ts <= now + 300_000:
                        purchased_at = req_ts
                except (TypeError, ValueError):
                    purchased_at = now

                raw_chk_id = str(payload.get("checkout_id") or "").strip()
                checkout_id = raw_chk_id or _generate_entity_id("chk")

                for item in checked_items:
                    self._upsert_history_from_item(store["id"], item)
                    key = normalize_item_key(item["name"])
                    hist = next(
                        (h for h in self._data["history"] if h["key"] == key), None
                    )
                    if hist is not None:
                        purchases, _ = _normalize_purchase_events(
                            hist.get("purchases"),
                            hist.get("last_purchased"),
                        )
                        if not any(
                            str(p.get("checkout_id") or "") == checkout_id
                            for p in purchases
                        ):
                            purchases.append(
                                {
                                    "checkout_id": checkout_id,
                                    "ts": purchased_at,
                                    "store_id": store["id"],
                                    "store_name": store["name"],
                                    "quantity": str(item.get("quantity") or "1").strip()
                                    or "1",
                                    "user_id": user_id,
                                    "user_name": user_name if user_id else "",
                                }
                            )
                            purchases.sort(key=lambda ev: int(ev["ts"]))
                            if len(purchases) > MAX_PURCHASE_EVENTS_PER_ITEM:
                                purchases = purchases[-MAX_PURCHASE_EVENTS_PER_ITEM:]
                        hist["purchases"] = purchases
                        hist["last_purchased"] = (
                            int(purchases[-1]["ts"]) if purchases else None
                        )
                        hist["last_used"] = max(
                            int(hist.get("last_used") or 0), purchased_at
                        )

                removed_ids = {it["id"] for it in checked_items}
                store["items"] = [
                    it for it in store["items"] if it["id"] not in removed_ids
                ]
                meta["checked_out_count"] = len(checked_items)
                meta["checkout_id"] = checkout_id
                meta["purchased_at"] = purchased_at

                if checked_items:
                    aisle_name_map = dict(DEFAULT_AISLE_MAP)
                    for a in [*store["visible_aisles"], *store["hidden_aisles"]]:
                        if isinstance(a, dict) and a.get("id"):
                            aisle_name_map[str(a["id"])] = str(
                                a.get("name") or a["id"]
                            )
                    event_items = [
                        {
                            "name": str(it["name"]).strip(),
                            "quantity": str(it.get("quantity") or "1").strip()
                            or "1",
                            "aisle_id": str(it.get("aisle_id") or "uncategorized"),
                            "aisle_name": aisle_name_map.get(
                                str(it.get("aisle_id") or "uncategorized"),
                                str(it.get("aisle_id") or "uncategorized"),
                            ),
                        }
                        for it in checked_items[:MAX_EVENT_ITEMS]
                    ]
                    item_names = [it["name"] for it in event_items]
                    remaining_count = len(store["items"])
                    remaining_starred_count = sum(
                        1 for it in store["items"] if bool(it.get("starred"))
                    )
                    shared_ids = list(store.get("shared_user_ids") or [])
                    undo_timeout_sec = min(
                        30,
                        max(
                            5,
                            int(
                                self._data["global_settings"].get(
                                    "undo_timeout_sec"
                                )
                                or 10
                            ),
                        ),
                    )
                    recent_list = _normalize_recent_checkouts(
                        self._data.get("recent_checkouts")
                    )
                    already_recorded = any(
                        entry["checkout_id"] == checkout_id
                        for entry in recent_list
                    )
                    checkout_record = {
                        "checkout_id": checkout_id,
                        "purchased_at": purchased_at,
                        "timestamp": _iso_utc_from_ms(purchased_at),
                        "store_id": store["id"],
                        "store_name": store["name"],
                        "checked_out_count": len(checked_items),
                        "remaining_count": remaining_count,
                        "remaining_starred_count": remaining_starred_count,
                        "item_summary": _format_checkout_item_summary(
                            checked_items, len(checked_items)
                        ),
                        "item_names": item_names,
                        "items": event_items,
                        "items_truncated": len(checked_items) > MAX_EVENT_ITEMS,
                        "user_id": user_id,
                        "user_name": user_name if user_id else "",
                        "owner_id": store.get("owner_id"),
                        "owner_name": str(store.get("owner_name") or ""),
                        "shared_user_ids": shared_ids,
                        "is_shared": bool(shared_ids),
                        "undo_timeout_sec": undo_timeout_sec,
                    }
                    if not already_recorded:
                        recent_list.append(checkout_record)
                        self._data["recent_checkouts"] = (
                            _normalize_recent_checkouts(recent_list)
                        )
                        checkout_bus_event = (
                            EVENT_CHECKOUT_COMPLETED,
                            CHECKOUT_EVENT_TYPE_COMPLETED,
                            copy.deepcopy(checkout_record),
                        )

            elif action == "undo_checkout":
                store = self._get_store_by_id(str(payload.get("store_id") or ""))
                if store is None:
                    raise KeyError("Store not found")
                if not self.can_access_store(store, user_id):
                    raise Unauthorized
                raw_restored = payload.get("items")
                restored_keys: set[str] = set()
                restored_items_added: list[dict[str, Any]] = []
                if isinstance(raw_restored, list):
                    existing_ids = {it["id"] for it in store["items"]}
                    existing_keys = {
                        normalize_item_key(it["name"]) for it in store["items"]
                    }
                    for raw_it in raw_restored:
                        if not isinstance(raw_it, dict):
                            continue
                        r_name = str(raw_it.get("name") or "").strip()
                        r_id = str(raw_it.get("id") or _generate_entity_id("item"))
                        r_key = normalize_item_key(r_name)
                        if r_key:
                            restored_keys.add(r_key)
                        if not r_name or r_id in existing_ids or r_key in existing_keys:
                            continue
                        restored_entry = {
                            "id": r_id,
                            "name": r_name,
                            "description": str(raw_it.get("description") or ""),
                            "quantity": str(raw_it.get("quantity") or "1").strip()
                            or "1",
                            "aisle_id": self._resolve_aisle_for_store(
                                store, str(raw_it.get("aisle_id") or "")
                            ),
                            "image": _normalize_image_obj(raw_it.get("image")),
                            "checked": bool(raw_it.get("checked", True)),
                            "starred": bool(raw_it.get("starred", False)),
                        }
                        store["items"].append(restored_entry)
                        restored_items_added.append(restored_entry)
                        existing_ids.add(r_id)
                        existing_keys.add(r_key)

                undo_chk_id = str(payload.get("checkout_id") or "").strip()
                reverted_history_count = 0
                for hist in self._data["history"]:
                    purchases, _ = _normalize_purchase_events(
                        hist.get("purchases"),
                        hist.get("last_purchased"),
                    )
                    if not purchases:
                        hist["purchases"] = []
                        hist["last_purchased"] = None
                        continue
                    if undo_chk_id:
                        next_purchases = [
                            p
                            for p in purchases
                            if str(p.get("checkout_id") or "") != undo_chk_id
                        ]
                        if len(next_purchases) != len(purchases):
                            reverted_history_count += len(purchases) - len(
                                next_purchases
                            )
                            hist["purchases"] = next_purchases
                            hist["last_purchased"] = (
                                int(next_purchases[-1]["ts"])
                                if next_purchases
                                else None
                            )
                    elif hist["key"] in restored_keys:
                        pop_idx = -1
                        for idx in range(len(purchases) - 1, -1, -1):
                            p_store = str(purchases[idx].get("store_id") or "")
                            if not p_store or p_store == store["id"]:
                                pop_idx = idx
                                break
                        if pop_idx < 0:
                            pop_idx = len(purchases) - 1
                        next_purchases = [
                            p for idx, p in enumerate(purchases) if idx != pop_idx
                        ]
                        reverted_history_count += 1
                        hist["purchases"] = next_purchases
                        hist["last_purchased"] = (
                            int(next_purchases[-1]["ts"]) if next_purchases else None
                        )

                recent_list = _normalize_recent_checkouts(
                    self._data.get("recent_checkouts")
                )
                popped_checkout: dict[str, Any] | None = None
                if undo_chk_id:
                    kept_recent: list[dict[str, Any]] = []
                    for entry in recent_list:
                        if (
                            popped_checkout is None
                            and entry["checkout_id"] == undo_chk_id
                        ):
                            popped_checkout = entry
                        else:
                            kept_recent.append(entry)
                    self._data["recent_checkouts"] = kept_recent
                elif restored_keys or restored_items_added:
                    pop_recent_idx = -1
                    for idx in range(len(recent_list) - 1, -1, -1):
                        if recent_list[idx].get("store_id") == store["id"]:
                            pop_recent_idx = idx
                            break
                    if pop_recent_idx >= 0:
                        popped_checkout = recent_list.pop(pop_recent_idx)
                        self._data["recent_checkouts"] = recent_list

                if (
                    popped_checkout is not None
                    or restored_items_added
                    or reverted_history_count > 0
                ):
                    now_undo = _now_ms()
                    resolved_chk_id = undo_chk_id or (
                        str(popped_checkout.get("checkout_id") or "")
                        if popped_checkout
                        else ""
                    )
                    if restored_items_added:
                        undo_item_names = [
                            str(it["name"]).strip()
                            for it in restored_items_added[:MAX_EVENT_ITEMS]
                        ]
                        restored_count = len(restored_items_added)
                        undo_summary = _format_checkout_item_summary(
                            restored_items_added, restored_count
                        )
                    elif popped_checkout is not None:
                        undo_item_names = list(
                            popped_checkout.get("item_names") or []
                        )[:MAX_EVENT_ITEMS]
                        restored_count = int(
                            popped_checkout.get("checked_out_count")
                            or len(undo_item_names)
                        )
                        undo_summary = str(
                            popped_checkout.get("item_summary") or ""
                        )
                    else:
                        undo_item_names = []
                        restored_count = reverted_history_count
                        undo_summary = ""

                    shared_ids = list(store.get("shared_user_ids") or [])
                    undo_record = {
                        "checkout_id": resolved_chk_id,
                        "undone_at": now_undo,
                        "timestamp": _iso_utc_from_ms(now_undo),
                        "store_id": store["id"],
                        "store_name": store["name"],
                        "restored_count": restored_count,
                        "remaining_count": len(store["items"]),
                        "remaining_starred_count": sum(
                            1 for it in store["items"] if bool(it.get("starred"))
                        ),
                        "item_summary": undo_summary,
                        "item_names": undo_item_names,
                        "user_id": user_id,
                        "user_name": user_name if user_id else "",
                        "owner_id": store.get("owner_id"),
                        "owner_name": str(store.get("owner_name") or ""),
                        "shared_user_ids": shared_ids,
                        "is_shared": bool(shared_ids),
                    }
                    checkout_bus_event = (
                        EVENT_CHECKOUT_UNDONE,
                        CHECKOUT_EVENT_TYPE_UNDONE,
                        undo_record,
                    )

            elif action == "add_aisle":
                store = self._get_store_by_id(str(payload.get("store_id") or ""))
                if store is None:
                    raise KeyError("Store not found")
                if not self.is_list_owner(store, user):
                    raise Unauthorized
                clean_name = re.sub(
                    r"\s+", " ", str(payload.get("name") or "").strip()
                )
                if not clean_name:
                    raise ValueError("Aisle name cannot be empty")
                lower = clean_name.lower()
                all_aisles = [*store["visible_aisles"], *store["hidden_aisles"]]
                if any(
                    re.sub(r"\s+", " ", a["name"].strip()).lower() == lower
                    for a in all_aisles
                ):
                    raise ValueError(f'Aisle "{clean_name}" already exists')
                custom_aisle = {
                    "id": str(payload.get("aisle_id") or _generate_entity_id("aisle")),
                    "name": clean_name,
                    "is_default": False,
                }
                uncat_idx = next(
                    (
                        i
                        for i, a in enumerate(store["visible_aisles"])
                        if a["id"] == "uncategorized"
                    ),
                    -1,
                )
                if uncat_idx >= 0:
                    store["visible_aisles"].insert(uncat_idx, custom_aisle)
                else:
                    store["visible_aisles"].append(custom_aisle)

            elif action == "rename_aisle":
                store = self._get_store_by_id(str(payload.get("store_id") or ""))
                if store is None:
                    raise KeyError("Store not found")
                if not self.is_list_owner(store, user):
                    raise Unauthorized
                aisle_id = str(payload.get("aisle_id") or "")
                target = next(
                    (
                        a
                        for a in [*store["visible_aisles"], *store["hidden_aisles"]]
                        if a["id"] == aisle_id
                    ),
                    None,
                )
                if target is None:
                    raise KeyError("Aisle not found")
                if is_built_in_aisle(target):
                    raise ValueError("Built-in aisles cannot be renamed")
                clean_name = re.sub(
                    r"\s+", " ", str(payload.get("name") or "").strip()
                )
                if not clean_name:
                    raise ValueError("Aisle name cannot be empty")
                lower = clean_name.lower()
                if any(
                    a["id"] != aisle_id
                    and re.sub(r"\s+", " ", a["name"].strip()).lower() == lower
                    for a in [*store["visible_aisles"], *store["hidden_aisles"]]
                ):
                    raise ValueError("Duplicate aisle name")
                target["name"] = clean_name

            elif action == "reorder_aisles":
                store = self._get_store_by_id(str(payload.get("store_id") or ""))
                if store is None:
                    raise KeyError("Store not found")
                if not self.is_list_owner(store, user):
                    raise Unauthorized
                ordered_ids = payload.get("aisle_ids")
                if isinstance(ordered_ids, list):
                    by_id = {a["id"]: a for a in store["visible_aisles"]}
                    reordered: list[dict[str, Any]] = []
                    for raw_aid in ordered_ids:
                        aid = str(raw_aid or "")
                        if aid in by_id:
                            reordered.append(by_id.pop(aid))
                    reordered.extend(by_id.values())
                    store["visible_aisles"] = reordered

            elif action == "hide_aisle":
                store = self._get_store_by_id(str(payload.get("store_id") or ""))
                if store is None:
                    raise KeyError("Store not found")
                if not self.is_list_owner(store, user):
                    raise Unauthorized
                aisle_id = str(payload.get("aisle_id") or "")
                if aisle_id != "uncategorized":
                    idx = next(
                        (
                            i
                            for i, a in enumerate(store["visible_aisles"])
                            if a["id"] == aisle_id
                        ),
                        -1,
                    )
                    if idx >= 0:
                        aisle = store["visible_aisles"].pop(idx)
                        store["hidden_aisles"].append(aisle)
                        moved_count = 0
                        for item in store["items"]:
                            if item["aisle_id"] == aisle_id:
                                item["aisle_id"] = "uncategorized"
                                moved_count += 1
                        if moved_count > 0:
                            self._ensure_uncategorized_visible(store)
                        meta["reassigned_count"] = moved_count

            elif action == "restore_aisle":
                store = self._get_store_by_id(str(payload.get("store_id") or ""))
                if store is None:
                    raise KeyError("Store not found")
                if not self.is_list_owner(store, user):
                    raise Unauthorized
                aisle_id = str(payload.get("aisle_id") or "")
                idx = next(
                    (
                        i
                        for i, a in enumerate(store["hidden_aisles"])
                        if a["id"] == aisle_id
                    ),
                    -1,
                )
                if idx >= 0:
                    aisle = store["hidden_aisles"].pop(idx)
                    uncat_idx = next(
                        (
                            i
                            for i, a in enumerate(store["visible_aisles"])
                            if a["id"] == "uncategorized"
                        ),
                        -1,
                    )
                    if uncat_idx >= 0:
                        store["visible_aisles"].insert(uncat_idx, aisle)
                    else:
                        store["visible_aisles"].append(aisle)

            elif action == "delete_aisle":
                store = self._get_store_by_id(str(payload.get("store_id") or ""))
                if store is None:
                    raise KeyError("Store not found")
                if not self.is_list_owner(store, user):
                    raise Unauthorized
                aisle_id = str(payload.get("aisle_id") or "")
                idx = next(
                    (
                        i
                        for i, a in enumerate(store["hidden_aisles"])
                        if a["id"] == aisle_id and not is_built_in_aisle(a)
                    ),
                    -1,
                )
                if idx >= 0:
                    store["hidden_aisles"].pop(idx)
                    moved_count = 0
                    for item in store["items"]:
                        if item["aisle_id"] == aisle_id:
                            item["aisle_id"] = "uncategorized"
                            moved_count += 1
                    if moved_count > 0:
                        self._ensure_uncategorized_visible(store)
                    meta["reassigned_count"] = moved_count

            elif action == "update_history":
                if self._is_sublock_active_for_user(user, "admin_lock_global_history"):
                    raise Unauthorized
                orig_key = normalize_item_key(payload.get("original_key"))
                entry = next(
                    (h for h in self._data["history"] if h["key"] == orig_key), None
                )
                if entry is not None:
                    clean_name = str(payload.get("name") or "").strip()
                    if clean_name:
                        new_key = normalize_item_key(clean_name)
                        if new_key != orig_key:
                            merged_raw: list[dict[str, Any]] = list(
                                entry.get("purchases") or []
                            )
                            for other in self._data["history"]:
                                if other is not entry and other["key"] == new_key:
                                    merged_raw.extend(other.get("purchases") or [])
                            merged_purchases, merged_last = _normalize_purchase_events(
                                merged_raw,
                                entry.get("last_purchased"),
                            )
                            entry["purchases"] = merged_purchases
                            entry["last_purchased"] = merged_last
                            self._data["history"] = [
                                h
                                for h in self._data["history"]
                                if h["key"] != new_key or h is entry
                            ]
                        entry["name"] = clean_name
                        entry["key"] = new_key
                    if "last_quantity" in payload:
                        entry["last_quantity"] = (
                            str(payload.get("last_quantity") or "").strip() or "1"
                        )
                    if "default_aisle_id" in payload:
                        entry["default_aisle_id"] = str(
                            payload.get("default_aisle_id") or "uncategorized"
                        )
                    if "last_description" in payload:
                        entry["last_description"] = str(
                            payload.get("last_description") or ""
                        ).strip()
                    entry["last_used"] = _now_ms()

            elif action == "delete_history":
                source = str(payload.get("source") or "").strip().lower()
                global_locked = self._is_sublock_active_for_user(
                    user, "admin_lock_global_history"
                )
                inlist_locked = self._is_sublock_active_for_user(
                    user, "admin_lock_inlist_history"
                )
                if source == "global":
                    if global_locked:
                        raise Unauthorized
                elif source == "inlist":
                    if inlist_locked:
                        raise Unauthorized
                elif global_locked and inlist_locked:
                    raise Unauthorized

                target_key = normalize_item_key(payload.get("key"))
                entry = next(
                    (h for h in self._data["history"] if h["key"] == target_key), None
                )
                if entry is not None:
                    prev_img_id = _extract_media_filename(entry.get("image"))
                    if prev_img_id:
                        candidate_orphan_images.append(prev_img_id)
                    self._data["history"] = [
                        h for h in self._data["history"] if h["key"] != target_key
                    ]

            elif action == "update_global_settings":
                settings = self._data["global_settings"]
                admin_keys_in_payload = [
                    k
                    for k in ("admin_control_only", *ADMIN_SUBLOCK_KEYS)
                    if k in payload
                ]
                if admin_keys_in_payload and not is_admin:
                    raise Unauthorized

                non_lock_keys_in_payload = [
                    k
                    for k in (
                        "history_expiration_days",
                        "history_max_items",
                        "undo_timeout_sec",
                    )
                    if k in payload
                ]
                if non_lock_keys_in_payload and self._is_sublock_active_for_user(
                    user, "admin_lock_card_settings"
                ):
                    raise Unauthorized

                if admin_keys_in_payload and is_admin:
                    prev_master = bool(settings.get("admin_control_only", True))
                    next_master = (
                        bool(payload["admin_control_only"])
                        if "admin_control_only" in payload
                        else prev_master
                    )
                    explicit_sublocks = any(k in payload for k in ADMIN_SUBLOCK_KEYS)

                    if not next_master and not explicit_sublocks:
                        settings["admin_control_only"] = False
                        for key in ADMIN_SUBLOCK_KEYS:
                            settings[key] = False
                    elif next_master and not prev_master and not explicit_sublocks:
                        # Re-checking master lock from off enforces max security (all 4 True)
                        settings["admin_control_only"] = True
                        for key in ADMIN_SUBLOCK_KEYS:
                            settings[key] = True
                    else:
                        for key in ADMIN_SUBLOCK_KEYS:
                            if key in payload:
                                settings[key] = bool(payload[key])
                        any_sublock_true = any(
                            bool(settings.get(k, False)) for k in ADMIN_SUBLOCK_KEYS
                        )
                        if "admin_control_only" in payload:
                            if not next_master:
                                settings["admin_control_only"] = False
                                for key in ADMIN_SUBLOCK_KEYS:
                                    settings[key] = False
                            elif not any_sublock_true:
                                # Re-checking master lock when all 4 sub-locks were False -> max security
                                settings["admin_control_only"] = True
                                for key in ADMIN_SUBLOCK_KEYS:
                                    settings[key] = True
                            else:
                                settings["admin_control_only"] = True
                        else:
                            settings["admin_control_only"] = any_sublock_true

                if "history_expiration_days" in payload:
                    settings["history_expiration_days"] = min(
                        365,
                        max(30, int(payload["history_expiration_days"] or 180)),
                    )
                if "history_max_items" in payload:
                    settings["history_max_items"] = min(
                        500, max(50, int(payload["history_max_items"] or 400))
                    )
                if "undo_timeout_sec" in payload:
                    settings["undo_timeout_sec"] = min(
                        30, max(5, int(payload["undo_timeout_sec"] or 10))
                    )

            elif action == "update_card_settings":
                if self._is_sublock_active_for_user(user, "admin_lock_card_settings"):
                    raise Unauthorized
                card_type = str(payload.get("card_type") or "").strip()
                if card_type not in VALID_CARD_TYPES:
                    raise ValueError(f"Unsupported card_type: {card_type!r}")
                card_id = _sanitize_card_id(payload.get("card_id"))
                slot_key = f"{card_type}:{card_id}"
                card_map = self._data.setdefault("card_settings", {})
                card_map[slot_key] = {
                    "card_type": card_type,
                    "card_id": card_id,
                    "updated_at": _now_ms(),
                    "settings": _sanitize_card_framing_dict(
                        card_type, payload.get("settings"), apply_defaults=True
                    ),
                    "base_config": _sanitize_card_framing_dict(
                        card_type, payload.get("base_config"), apply_defaults=False
                    ),
                }
                if len(card_map) > MAX_CARD_SETTINGS_ENTRIES:
                    oldest_keys = sorted(
                        card_map.keys(),
                        key=lambda k: int(card_map[k].get("updated_at") or 0),
                    )[: len(card_map) - MAX_CARD_SETTINGS_ENTRIES]
                    for old_k in oldest_keys:
                        card_map.pop(old_k, None)
                meta["slot_key"] = slot_key

            else:
                raise ValueError(f"Unsupported mutation action: {action}")

            evicted = self._enforce_history_retention()
            candidate_orphan_images.extend(evicted)

            self._data["revision"] = int(self._data.get("revision") or 0) + 1
            self._data["updated_at"] = _now_ms()
            if op_id:
                self._recent_op_ids.append(op_id)

            await self._store.async_save(self._data)
            state_for_caller = self.get_state_for_user(user_id)

        self._notify_subscribers()
        if checkout_bus_event is not None:
            bus_event_name, entity_event_type, event_payload = checkout_bus_event
            self.hass.bus.async_fire(bus_event_name, copy.deepcopy(event_payload))
            self._notify_checkout_listeners(entity_event_type, event_payload)
        if candidate_orphan_images:
            await self._cleanup_orphaned_images(candidate_orphan_images)

        return state_for_caller, meta

    async def async_add_item_via_service(
        self,
        store_target: str,
        item_name: str,
        quantity: str = "1",
        description: str = "",
        aisle_target: str | None = None,
    ) -> None:
        """Add or uncheck an item on a target store from a Home Assistant service call."""
        await self.async_load()
        clean_store = store_target.strip().lower()
        clean_item = item_name.strip()
        if not clean_store or not clean_item:
            raise ValueError("Both 'store' and 'item' must be non-empty")

        async with self._lock:
            store = next(
                (
                    s
                    for s in self._data["lists"]
                    if s["id"].lower() == clean_store
                    or s["name"].strip().lower() == clean_store
                ),
                None,
            )
            if store is None:
                raise KeyError(f"Store '{store_target}' not found")

            matched_aisle_id: str | None = None
            if aisle_target:
                clean_aisle = aisle_target.strip().lower()
                matched = next(
                    (
                        a["id"]
                        for a in store["visible_aisles"]
                        if a["id"].lower() == clean_aisle
                        or a["name"].strip().lower() == clean_aisle
                    ),
                    None,
                )
                matched_aisle_id = matched

        await self.async_mutate(
            user=None,
            action="add_item",
            payload={
                "store_id": store["id"],
                "name": clean_item,
                "quantity": quantity,
                "description": description,
                "aisle_id": matched_aisle_id,
            },
        )
