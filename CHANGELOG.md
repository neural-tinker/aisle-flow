# Changelog

All notable changes to **Aisle Flow** (`aisle-flow` / `custom_components/aisle_flow/`) are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
