"""Authenticated HTTP upload and signed-URL serve views for Aisle Flow item photos."""

from __future__ import annotations

from datetime import timedelta
import os
from pathlib import Path
import re
import secrets
from typing import Any

from aiohttp import hdrs, web
from homeassistant.components.http import KEY_HASS, HomeAssistantView
from homeassistant.components.http.auth import async_sign_path
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.storage import STORAGE_DIR

from .const import (
    DOMAIN,
    IMAGE_API_SERVE_URL,
    IMAGE_API_UPLOAD_URL,
    IMAGE_URL_SIGN_EXPIRATION_SECONDS,
    MAX_IMAGE_UPLOAD_BYTES,
    MEDIA_STORAGE_SUBDIR,
)

VALID_MEDIA_FILENAME_RE = re.compile(r"^[0-9a-f]{32}\.(?:jpg|png|gif|webp)$")

MIME_BY_EXT: dict[str, str] = {
    "jpg": "image/jpeg",
    "png": "image/png",
    "gif": "image/gif",
    "webp": "image/webp",
}


def get_media_storage_dir(hass: HomeAssistant) -> Path:
    """Return `<config>/.storage/aisle_flow_media`."""
    return Path(hass.config.path(STORAGE_DIR, MEDIA_STORAGE_SUBDIR))


@callback
def async_sign_image_url(
    hass: HomeAssistant,
    filename: str,
    *,
    refresh_token_id: str | None = None,
) -> str:
    """Return a short-lived signed path for `<filename>` suitable for `<img>` tags."""
    canonical_path = f"{IMAGE_API_UPLOAD_URL}/{filename}"
    return async_sign_path(
        hass,
        canonical_path,
        timedelta(seconds=IMAGE_URL_SIGN_EXPIRATION_SECONDS),
        refresh_token_id=refresh_token_id,
    )


@callback
def async_sign_state_images(
    hass: HomeAssistant,
    state: dict[str, Any],
    *,
    refresh_token_id: str | None = None,
) -> dict[str, Any]:
    """Sign all integration-hosted item and history photo URLs for a specific WS caller."""

    def _sign_image_dict(raw_img: Any) -> dict[str, Any] | None:
        if not isinstance(raw_img, dict) or not (raw_img.get("url") or raw_img.get("image_id")):
            return raw_img if isinstance(raw_img, dict) else None
        img_id = str(raw_img.get("image_id") or "").strip()
        url_str = str(raw_img.get("url") or "").strip()
        resolved_id: str | None = (
            img_id if VALID_MEDIA_FILENAME_RE.fullmatch(img_id) else None
        )
        if not resolved_id and "/api/aisle_flow/image/" in url_str:
            tail = url_str.rsplit("/", 1)[-1].split("?", 1)[0]
            if VALID_MEDIA_FILENAME_RE.fullmatch(tail):
                resolved_id = tail
        if not resolved_id:
            return raw_img
        return {
            "image_id": resolved_id,
            "url": async_sign_image_url(
                hass,
                resolved_id,
                refresh_token_id=refresh_token_id,
            ),
        }

    for store in state.get("lists") or []:
        if not isinstance(store, dict):
            continue
        for item in store.get("items") or []:
            if isinstance(item, dict) and item.get("image"):
                item["image"] = _sign_image_dict(item["image"])

    for hist in state.get("history") or []:
        if isinstance(hist, dict) and hist.get("image"):
            hist["image"] = _sign_image_dict(hist["image"])

    return state


def _detect_image_format(data: bytes) -> tuple[str, str] | None:
    """Inspect magic bytes and return `(extension, content_type)` if valid."""
    if data.startswith(b"\xff\xd8\xff"):
        return ("jpg", "image/jpeg")
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return ("png", "image/png")
    if data.startswith((b"GIF87a", b"GIF89a")):
        return ("gif", "image/gif")
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ("webp", "image/webp")
    return None


def _read_and_write_uploaded_image(media_dir: Path, file_obj: object) -> tuple[str, str]:
    """Read uploaded stream, validate image magic bytes & size, and write atomically."""
    reader = getattr(file_obj, "read", None)
    if not callable(reader):
        raise ValueError("Invalid upload stream")

    raw_bytes = reader(MAX_IMAGE_UPLOAD_BYTES + 1)
    if not isinstance(raw_bytes, (bytes, bytearray)) or len(raw_bytes) == 0:
        raise ValueError("Empty image upload")
    if len(raw_bytes) > MAX_IMAGE_UPLOAD_BYTES:
        raise ValueError("Image exceeds maximum allowed size (5 MB)")

    detected = _detect_image_format(bytes(raw_bytes))
    if detected is None:
        raise ValueError("Only JPEG, PNG, GIF, and WebP images are supported")

    ext, content_type = detected
    filename = f"{secrets.token_hex(16)}.{ext}"
    media_dir.mkdir(parents=True, exist_ok=True)
    tmp_path = media_dir / f".tmp_{filename}"
    final_path = media_dir / filename
    try:
        with tmp_path.open("wb") as handle:
            handle.write(raw_bytes)
        os.replace(tmp_path, final_path)
    finally:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)

    return filename, content_type


class AisleFlowImageUploadView(HomeAssistantView):
    """Authenticated endpoint allowing household members to upload item photos."""

    url = IMAGE_API_UPLOAD_URL
    name = "api:aisle_flow:image:upload"
    requires_auth = True

    async def post(self, request: web.Request) -> web.Response:
        """Accept multipart `file` upload and persist under `.storage/aisle_flow_media/`."""
        hass: HomeAssistant = request.app[KEY_HASS]
        if not hass.data.get(DOMAIN, {}).get("initialized"):
            return self.json_message("Aisle Flow integration is not loaded", status_code=404)

        request._client_max_size = MAX_IMAGE_UPLOAD_BYTES + 65536  # noqa: SLF001
        form = await request.post()
        uploaded = form.get("file")
        file_obj = getattr(uploaded, "file", None)
        if file_obj is None:
            return self.json_message("Missing 'file' field in multipart upload", status_code=400)

        media_dir = get_media_storage_dir(hass)
        try:
            filename, _ = await hass.async_add_executor_job(
                _read_and_write_uploaded_image, media_dir, file_obj
            )
        except ValueError as err:
            return self.json_message(str(err), status_code=400)

        return self.json(
            {
                "image_id": filename,
                "url": async_sign_image_url(hass, filename),
            }
        )


class AisleFlowImageServeView(HomeAssistantView):
    """Authenticated view serving item photos via short-lived signed URLs (`async_sign_path`)."""

    url = IMAGE_API_SERVE_URL
    name = "api:aisle_flow:image:serve"
    requires_auth = True

    async def get(self, request: web.Request, filename: str) -> web.StreamResponse:
        """Serve `<config>/.storage/aisle_flow_media/<filename>` to authenticated/signed requests."""
        if not VALID_MEDIA_FILENAME_RE.fullmatch(filename):
            raise web.HTTPBadRequest

        hass: HomeAssistant = request.app[KEY_HASS]
        if not hass.data.get(DOMAIN, {}).get("initialized"):
            raise web.HTTPNotFound

        media_dir = get_media_storage_dir(hass)
        target_file = media_dir / filename
        exists = await hass.async_add_executor_job(target_file.is_file)
        if not exists:
            raise web.HTTPNotFound

        ext = filename.rsplit(".", 1)[-1].lower()
        content_type = MIME_BY_EXT.get(ext, "application/octet-stream")
        return web.FileResponse(
            target_file,
            headers={
                hdrs.CACHE_CONTROL: f"private, max-age={IMAGE_URL_SIGN_EXPIRATION_SECONDS}",
                hdrs.CONTENT_TYPE: content_type,
            },
        )
