"""HTTP upload and capability serve views for Aisle Flow item photos."""

from __future__ import annotations

import os
from pathlib import Path
import re
import secrets

from aiohttp import hdrs, web
from homeassistant.components.http import KEY_HASS, HomeAssistantView
from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import STORAGE_DIR

from .const import (
    DOMAIN,
    IMAGE_API_SERVE_URL,
    IMAGE_API_UPLOAD_URL,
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
                "url": f"{IMAGE_API_UPLOAD_URL}/{filename}",
            }
        )


class AisleFlowImageServeView(HomeAssistantView):
    """Capability-URL view serving item photos to `<img>` tags in browsers & Companion Apps."""

    url = IMAGE_API_SERVE_URL
    name = "api:aisle_flow:image:serve"
    requires_auth = False

    async def get(self, request: web.Request, filename: str) -> web.StreamResponse:
        """Serve `<config>/.storage/aisle_flow_media/<filename>` with strict filename validation."""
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
                hdrs.CACHE_CONTROL: "public, max-age=31536000, immutable",
                hdrs.CONTENT_TYPE: content_type,
            },
        )
