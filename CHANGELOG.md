# Changelog

All notable changes to **Aisle Flow** (`aisle-flow` / `custom_components/aisle_flow/`) are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.0.11] - 2027-01-01

### Added
- **Native Checkout Entities & Domain Bus Events:** Added `event.aisle_flow_checkout` (`checkout_completed` / `checkout_undone`) and `sensor.aisle_flow_last_checkout` (`timestamp`, surviving restarts and reverting cleanly on Undo) grouped under the **Aisle Flow** service device (`Platform.EVENT` + `Platform.SENSOR`), paired with stateless `aisle_flow_checkout` and `aisle_flow_checkout_undone` bus events.
- **Auto-Installed Companion App Push Notification Blueprints:** Automatically provisions two ready-to-use Home Assistant Automation Blueprints into `<config>/blueprints/automation/aisle_flow/` (`checkout_notify_after_undo.yaml` waiting past the Undo grace window and `checkout_notify_instant_retract.yaml` pushing immediately with `clear_notification` Undo retraction), with multi-device `mobile_app` selection, `shared_lists_only`, `store_filter`, and automatic shopper-device skipping, plus clean blueprint removal on `async_remove_entry`.

### Changed
- **Storage Schema v5 (`recent_checkouts`):** Persists bounded, recorder-safe checkout snapshots (`<= 25` checkouts, `<= 50` items each, pre-formatted `item_summary`, zero media/auth URLs) to back `sensor.aisle_flow_last_checkout` and Undo reversion across restarts without leaking initial starter seeds.

## [2.0.10] - 2027-01-01

### Added
- **4-View Grocery Insights Suite (`<aisle-flow-history>`):** Replaced the legacy bar graph with an MDI-first 4-view analytics suite—**Trending** (horizontal staples leaderboard with period-over-period `▲ +N` / `New` deltas, *Top Bought* vs. *Rising Fastest* sorting, and median repeat-cycle cadence), **Breakdown** (interactive By Aisle / By Store SVG Donut chart with `%`-share legend and tap-slice filtering), **Timeline** (smooth SVG Line + Area chart tracking items purchased and distinct `checkout_id` shopping trips), and **Restock** (Due-Soon Watchlist with 1-tap `mdi:cart-plus` Quick-Add back to a store list).

### Changed
- **Insights Configuration & Legacy Compatibility:** Updated `default_chart_mode` to `"trending" | "breakdown" | "timeline" | "restock"` (default `"trending"`), automatically mapping legacy `"by_item"` to `"trending"` and `"over_time"` to `"timeline"` across backend and frontend normalization.
- **Pre-Checkout Starred Items Left Layout:** Moved the green **Checkout** button (`mdi:cart-check`) in the pre-checkout **Starred Items Left** `<dialog>` directly underneath the remaining starred items list so shoppers review remaining must-buy items before confirming checkout.

## [2.0.9] - 2026-12-31

### Changed
- **Refined Pre-Checkout Starred Items Left Dialog:** Converted the pre-checkout **Starred Items Left** confirmation prompt into a `view` Top-Layer `<dialog>` (`✕` on the top left, `⋯ → Unstar Remaining` on the top right, no header checkmark) displaying a subtle red `--error-color` `mdi:alert-outline` warning banner (`"Not checked off yet. Checkout anyway?"`), the exact same green **Checkout** button (`mdi:cart-check`) placed directly beneath the warning banner, and the warm amber remaining starred item cards listed below.
- **Theme, Focus & Fallback Icon Polish:** Added `:host([data-pinkify="true"])` red-tinted warning styling for `.starred-remain-notice`, `.checkout-btn:focus-visible` keyboard focus styling, and bundled `mdi:alert-outline` / `mdi:alert` fallback SVG paths.

## [2.0.8] - 2026-12-31

### Changed
- **Pre-Checkout Starred Items Left Confirmation Gate:** Pressing **Checkout** while unchecked session-starred items remain on the list now intercepts checkout *before* mutating list state and opens a concise Top-Layer `<dialog>` confirmation prompt (`"Not checked off yet. Checkout anyway?"` + inline `✓ Checkout (keep on list) · ✕ Cancel` cues)—allowing shoppers to confirm checkout via `mdi:check` (keeping starred items on the list), cancel via `mdi:close` / `Escape` / backdrop tap, tap any starred row to cancel and jump directly to its aisle, or clear stars via `mdi:dots-horizontal` → **Unstar Remaining**.
- **Edit Item Top-Right Header Star Toggle:** Replaced the full-width `"Star for this trip"` card inside the **Edit Item** modal body with a zero-body-footprint unboxed ghost star toggle button (`mdi:star-outline` / amber `mdi:star`) in the top-right modal header next to `mdi:dots-horizontal` and `mdi:check` (`MODAL-*`).

### Fixed
- **Dynamic `<ha-icon>` Path Refresh:** Updated `hydrateFallbackHaIcons` to refresh `<svg><path d="..."/></svg>` dynamically whenever an `<ha-icon>` element's `icon` attribute toggles in place (such as switching `mdi:star-outline` ↔ `mdi:star`).

## [2.0.7] - 2026-12-31

### Added
- **Session-Scoped Item Starring:** Tap the subtle `mdi:star-outline` button next to any item's edit box to pin must-buy items in warm amber (`mdi:star`) to the top of their aisle (sorted alphabetically above unstarred items, with a live `★ N` header count pill and `"Star for this trip"` toggle in **Edit Item**; starred state is never saved to household `history`).
- **Post-Checkout Starred Items Remaining Popup:** Pressing **Checkout** while un-purchased starred items remain keeps them on the list and opens a native `<dialog>` reminder popup with aisle badges, quantities, notes, one-tap **Jump to Item** scroll + highlight, and an overflow **Unstar Remaining** action (`toggle_item_star` & `clear_store_stars` mutations).

### Changed
- Migrated all card modals (**Create Store List**, **Quick Add**, **Edit Item**, **Starred Items Remaining**) and the **Item Photo Lightbox** to native Shadow-DOM Top-Layer `<dialog>.showModal()` dialogs (`MODAL-*`) with single icon-first headers (`mdi:close`, `mdi:dots-horizontal` overflow menu, `mdi:check` confirm) and zero sticky footer bars.
- Switched `.settings-drawer` in both `<aisle-flow>` and `<aisle-flow-history>` to non-`transform` `inset-inline-end` positioning and assigned `entry.runtime_data` in `async_setup_entry` (`WBI-LIFECYCLE`).

## [2.0.6] - 2026-12-15

### Added
- Single-file **Home Assistant Companion App Haptics** (`window` `CustomEvent("haptic")`, zero audio) across all 7 native tactile intents (`light`, `medium`, `heavy`, `selection`, `warning`, `success`, `failure`) in both `<aisle-flow>` and `<aisle-flow-history>`.
- `haptics` (`Haptic Feedback`, default `true`) toggle in `<aisle-flow-editor>` and `<aisle-flow-history-editor>`, persisted in `.storage/aisle_flow` `card_settings`, with zero passive buzzes on initial mount, `set hass()`, or remote household broadcasts.

## [2.0.5] - 2026-12-08

### Added
- Public HACS & Home Assistant Marketplace release of the **Aisle Flow** custom integration (`custom_components/aisle_flow/`) with bundled Lovelace card (`type: custom:aisle-flow`).
- 1-click UI ConfigFlow (`config_flow: true`), local custom brand icons (`brand/icon.png` & `brand/icon@2x.png`), and automatic registration of `/aisle_flow_static/aisle-flow.js` in Lovelace Dashboard Resources (`lovelace/resources`).
- Real-time multi-user WebSocket synchronization (`aisle_flow/subscribe`, `aisle_flow/mutate`) for normal (non-admin) household accounts backed by `<config>/.storage/aisle_flow` and clean uninstall cleanup (`async_remove_entry`).
- Shared visual configuration editor (`<aisle-flow-editor>`) in both native Home Assistant Edit Mode and the in-card **Live Settings Gear** drawer, zero-lag Card Picker preview, and full-screen Panel & Google Cast support.

## [2.0.4] - 2026-11-28

### Fixed
- Added `custom_components/aisle_flow/services.yaml` for `aisle_flow.add_item` so `hassfest` static service validation passes cleanly alongside runtime `async_set_service_schema` registration.
- Added `"categories": ["productivity_information.shopping_groceries"]` to `manifest.json` in `hassfest` key order to resolve the HACS validation category warning.
- Updated `.github/workflows/validate.yml` and `.github/workflows/release.yml` to Node 24 GitHub Actions (`actions/checkout@v6`, `actions/setup-node@v6`, `actions/setup-python@v6`, `softprops/action-gh-release@v3`) and CDN/raw `dist/` media validation.

## [2.0.3] - 2026-11-27

### Added
- Public HACS & Home Assistant Marketplace release of the **Aisle Flow** custom integration (`custom_components/aisle_flow/`) with bundled Lovelace cards (`type: custom:aisle-flow` and `type: custom:aisle-flow-history`).
- 1-click UI ConfigFlow (`config_flow: true`), local custom brand icons (`brand/icon.png` & `brand/icon@2x.png`), and automatic registration of both `/aisle_flow_static/aisle-flow.js` and `/aisle_flow_static/aisle-flow-history.js` in Lovelace Dashboard Resources (`lovelace/resources`).
- Real-time multi-user WebSocket synchronization (`aisle_flow/subscribe`, `aisle_flow/mutate`, `aisle_flow/get_state`, `aisle_flow/household_users`) for normal (non-admin) household accounts backed by `<config>/.storage/aisle_flow`, protected item photo storage in `<config>/.storage/aisle_flow_media/`, the `aisle_flow.add_item` automation service, and clean uninstall cleanup (`async_remove_entry`).
- Companion **Aisle Flow History** bar graph card (`By Item` & `Over Time` views, modifiable date ranges, Store & Shopper filters, and toggleable item rows) plus localized **Last Purchased** tracking with exact Checkout Undo.
- Shared visual configuration editors (`<aisle-flow-editor>` & `<aisle-flow-history-editor>`) in both native Home Assistant Edit Mode and the in-card **Live Settings Gear** drawer, per-user **Pink-ify Theme** & **Show Last Purchased Date on List** preferences, granular HA-Admin **Admin Control Lock** sub-locks, zero-lag Card Picker previews, and full-screen Panel & Google Cast support.
