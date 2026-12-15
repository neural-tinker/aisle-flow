# Aisle Flow

[![HACS Default](https://img.shields.io/badge/HACS-Integration-41BDF5.svg?style=flat-square)](https://www.hacs.xyz/)
[![Live Sandbox](https://img.shields.io/badge/Live%20Sandbox-GitHub%20Pages-0ea5e9.svg?style=flat-square)](https://neural-tinker.github.io/aisle-flow/)
[![Zero Helpers](https://img.shields.io/badge/Home%20Assistant-Zero%20Helpers-18BCF2.svg?style=flat-square)](https://www.home-assistant.io/)
[![Version](https://img.shields.io/badge/version-v2.0.6-10b981.svg?style=flat-square)](./CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square)](./LICENSE)

Multi-store shared grocery list card with custom aisles, offline staple lookup, household history, and real-time household sync.

![Aisle Flow Preview](https://raw.githubusercontent.com/neural-tinker/aisle-flow/main/dist/aisle-flow-story.gif)

> **Try It Live in Your Browser (No Install Required):** Open the [**Interactive GitHub Pages Sandbox**](https://neural-tinker.github.io/aisle-flow/) to test **Aisle Flow**, Admin vs. Non-Admin household user roles, simulated backend interactions, and Light/Dark themes right in your browser.

---

## Installation

### Option 1: HACS / Home Assistant Marketplace (Recommended)

[![Open your Home Assistant instance and open a repository inside the Home Assistant Community Store.](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=neural-tinker&repository=aisle-flow&category=integration)

1. Open **HACS** (or **Settings → Marketplace** on Home Assistant `2026.11+`).
2. Search for **Aisle Flow**, click **Download**, and **restart Home Assistant**.
3. Complete the **Important — Add the Integration** step below.

### Option 2: Manual Installation

1. Copy `custom_components/aisle_flow/` from the [latest release](https://github.com/neural-tinker/aisle-flow/releases/latest) into `<config>/custom_components/aisle_flow/`.
2. **Restart Home Assistant**.
3. Complete the **Important — Add the Integration** step below.

#### <span style="color: #dc2626;">🔴 Important — Required Final Step: Add the Integration!</span>

![Important](https://img.shields.io/badge/IMPORTANT-You%20MUST%20Add%20the%20Integration%20After%20Restarting-dc2626?style=flat-square)

> [!CAUTION]
> **Downloading via HACS or copying files into `custom_components/` only places the files on disk—the custom card will NOT appear until you add the integration!**
> After restarting Home Assistant, go to **Settings → Devices & Services → + Add Integration**, search for **Aisle Flow**, and click **Submit** (or click the button below). Adding the integration starts the backend and automatically registers `/aisle_flow_static/aisle-flow.js?v=2.0.6` in Lovelace Dashboard Resources.

[![Open your Home Assistant instance and start setting up a new integration.](https://my.home-assistant.io/badges/config_flow_start.svg)](https://my.home-assistant.io/redirect/config_flow_start/?domain=aisle_flow)

---

## Configuration

Add **Aisle Flow** from the Home Assistant **Add Card** picker, tune display settings visually in **Edit Mode** or the in-card **Settings Gear** drawer, or configure it in YAML.

### Minimal YAML

```yaml
type: custom:aisle-flow
```

### Full YAML Configuration

```yaml
type: custom:aisle-flow
# card_id: aisle_flow_abc1234  # Optional; auto-generated per card instance when omitted
title: Aisle Flow
show_header: true
haptics: true
height_mode: auto
card_height: 520
compact_density: false
admin_control_only: true
admin_lock_card_settings: true
admin_lock_global_history: true
admin_lock_inlist_history: false
admin_lock_list_creation: false
history_expiration_days: 180
history_max_items: 400
undo_timeout_sec: 10
```

### YAML Options

| Key | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `card_id` | `string` | Auto-generated | Unique card instance ID used to scope live per-card settings inside `.storage/aisle_flow` & `localStorage` fallback. |
| `title` | `string` | `"Aisle Flow"` | Header title displayed on the Root Store Overview. |
| `show_header` | `boolean` | `true` | Show or hide the Root Store Overview title text. |
| `haptics` | `boolean` | `true` | Enable native Home Assistant Companion App haptic feedback (`window` `"haptic"` events, zero audio). |
| `height_mode` | `string` | `"auto"` | `"auto"` (full-screen on Panel & Cast), `"fullscreen"`, or `"fixed"`. |
| `card_height` | `number` | `520` | Fixed card height in pixels (`300`–`800`, step `20`). |
| `compact_density` | `boolean` | `false` | Reduces vertical padding while preserving `>= 44x44px` tap targets. |
| `admin_control_only` | `boolean` | `true` | Master **Admin Control Lock** toggle (HA Admins only; hidden from non-admins). Unchecking clears all 4 sub-locks; re-checking enables all 4 sub-locks (max security). |
| `admin_lock_card_settings` | `boolean` | `true` | Hides Card Display, History Retention & Undo settings in the Settings Drawer and blocks non-admin `update_global_settings` & `update_card_settings` mutations (personal preferences stay unlocked). |
| `admin_lock_global_history` | `boolean` | `true` | Hides **Manage Household History** in the Root Settings Drawer and blocks non-admin `update_history` & global-drawer `delete_history` mutations. |
| `admin_lock_inlist_history` | `boolean` | `false` | When `false` (default), non-admins can tap `×` on lookup autocomplete matches inside a list to clean up typos; when `true`, hides `×` and blocks in-list history deletions. |
| `admin_lock_list_creation` | `boolean` | `false` | When `false` (default), non-admins can tap `+ List` to create & share their own lists (`owner_id == user.id`); when `true`, hides `+ List` and blocks non-admin `create_store` mutations. |
| `history_expiration_days` | `number` | `180` | Household History expiration window in days (`30`–`365`, step `5`). |
| `history_max_items` | `number` | `400` | Maximum Household History items retained (`50`–`500`, step `10`, oldest evicted first). |
| `undo_timeout_sec` | `number` | `10` | Duration in seconds for the post-Checkout Undo toast (`5`–`30`, step `1`). |

### Companion Card: Aisle Flow History (`custom:aisle-flow-history`)

```yaml
type: custom:aisle-flow-history
# card_id: aisle_flow_history_abc1234  # Optional; auto-generated per card instance when omitted
title: Purchase History
show_header: true
haptics: true
height_mode: auto
card_height: 540
compact_density: false
default_range: month
default_chart_mode: by_item
max_bars: 15
admin_control_only: null
admin_lock_card_settings: null
admin_lock_global_history: null
admin_lock_inlist_history: null
admin_lock_list_creation: null
history_expiration_days: null
history_max_items: null
undo_timeout_sec: null
```

| Key | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `card_id` | `string` | Auto-generated | Unique card instance ID used to scope live per-card settings inside `.storage/aisle_flow` & `localStorage` fallback. |
| `title` | `string` | `"Purchase History"` | Header title displayed on the Root Store Overview. |
| `show_header` | `boolean` | `true` | Show or hide the Root Store Overview title text. |
| `haptics` | `boolean` | `true` | Enable native Home Assistant Companion App haptic feedback (`window` `"haptic"` events, zero audio). |
| `height_mode` | `string` | `"auto"` | `"auto"` (full-screen on Panel & Cast), `"fullscreen"`, or `"fixed"`. |
| `card_height` | `number` | `540` | Fixed card height in pixels (`300`–`800`, step `20`). |
| `compact_density` | `boolean` | `false` | Reduces vertical padding while preserving `>= 44x44px` tap targets. |
| `default_range` | `string` | `"month"` | Initial date range preset: `"week"` (`7d`), `"month"` (`30d`), `"quarter"` (`90d`), `"year"` (`365d`), or `"custom"`. |
| `default_chart_mode` | `string` | `"by_item"` | Initial bar graph layout: `"by_item"` (purchase count per item) or `"over_time"` (bucketed timeline). |
| `max_bars` | `number` | `15` | Maximum item bars rendered simultaneously in `By Item` mode (`5`–`50`, step `5`). |
| `admin_control_only` | `boolean` | `true` | Master **Admin Control Lock** toggle (HA Admins only; hidden from non-admins). Unchecking clears all 4 sub-locks; re-checking enables all 4 sub-locks (max security). |
| `admin_lock_card_settings` | `boolean` | `true` | Hides Card Display, History Retention & Undo settings in the Settings Drawer and blocks non-admin `update_global_settings` & `update_card_settings` mutations (personal preferences stay unlocked). |
| `admin_lock_global_history` | `boolean` | `true` | Hides **Manage Household History** in the Root Settings Drawer and blocks non-admin `update_history` & global-drawer `delete_history` mutations. |
| `admin_lock_inlist_history` | `boolean` | `false` | When `false` (default), non-admins can tap `×` on lookup autocomplete matches inside a list to clean up typos; when `true`, hides `×` and blocks in-list history deletions. |
| `admin_lock_list_creation` | `boolean` | `false` | When `false` (default), non-admins can tap `+ List` to create & share their own lists (`owner_id == user.id`); when `true`, hides `+ List` and blocks non-admin `create_store` mutations. |
| `history_expiration_days` | `number` | `180` | Household History expiration window in days (`30`–`365`, step `5`). |
| `history_max_items` | `number` | `400` | Maximum Household History items retained (`50`–`500`, step `10`, oldest evicted first). |
| `undo_timeout_sec` | `number` | `10` | Duration in seconds for the post-Checkout Undo toast (`5`–`30`, step `1`). |

---

## Services

| Service | Description | Fields |
| :--- | :--- | :--- |
| `aisle_flow.add_item` | Add or uncheck an item on an Aisle Flow store list and broadcast live to all shared household devices. | `store`, `item`, `quantity`, `description`, `aisle` |

```yaml
action: aisle_flow.add_item
data:
  store: costco
  item: Rotisserie Chicken
  quantity: "2"
  description: Organic
  aisle: Bakery
```

---

## Troubleshooting

1. **Can't see `Aisle Flow` in the "Add Card" picker (or seeing `"Custom element doesn't exist: aisle-flow"` )?**
   - **You likely forgot to add the integration after restarting!** Installing via HACS or copying `<config>/custom_components/aisle_flow/` does **not** activate the card by itself. Go to **Settings → Devices & Services → + Add Integration**, search for **Aisle Flow**, and click **Submit**. *(Do not manually add `/local/...` dashboard resources—activating the integration serves and registers `/aisle_flow_static/aisle-flow.js` automatically.)*

2. **`Aisle Flow` doesn't appear when searching in `Settings → Devices & Services → + Add Integration`?**
   - **Did you do a full Home Assistant restart?** Go to **Developer Tools → YAML → Restart → Restart Home Assistant** (a *Quick Reload* will not discover new `custom_components/`).
   - **Refresh your browser's cached integration list:** Hard-refresh the **Devices & Services** page (`Ctrl+Shift+R` on Windows/Linux or `Cmd+Shift+R` on macOS).
   - **Check manual folder path & naming:** Confirm `manifest.json` sits directly at `<config>/custom_components/aisle_flow/manifest.json` (using underscores `aisle_flow`, not nested inside an extra subfolder).

3. **Home Assistant Companion App (iOS / Android) or wall tablet still shows `"Custom element doesn't exist"` or an older version after installing/updating?**
   - Mobile WebViews aggressively cache frontend JS modules. In the Companion App, open **Settings → Companion App → Troubleshooting → Reset Frontend Cache** (or force-close and reopen the app). On desktop browsers, press `Ctrl+Shift+R` / `Cmd+Shift+R`.

4. **Using YAML-mode Lovelace dashboards (`lovelace: mode: yaml`)?**
   - First confirm **Aisle Flow** is added under **Settings → Devices & Services**. The integration calls `add_extra_js_url` automatically for YAML mode, but if your setup requires explicit `resources:` entries in `configuration.yaml`, add:
     ```yaml
     url: /aisle_flow_static/aisle-flow.js
     type: module
     ```

5. **Removed the files in HACS or `custom_components/` first, and now see a `404` console error for `/aisle_flow_static/aisle-flow.js`?**
   - Deleting the integration entry in **Settings → Devices & Services → Aisle Flow → ⋮ → Delete** *before* uninstalling the files automatically removes the Lovelace resource. If you already deleted the files first, open **Settings → Dashboards → ⋮ (top right) → Resources** and delete the leftover `/aisle_flow_static/aisle-flow.js` entry.

---

## Uninstalling

1. Remove any `custom:aisle-flow` cards from your dashboards.
2. Go to **Settings → Devices & Services → Aisle Flow → ⋮ → Delete** (automatically cleans up the Lovelace Dashboard Resource, `<config>/.storage/aisle_flow`, and `<config>/.storage/aisle_flow_media/`).
3. Remove **Aisle Flow** in HACS / Marketplace (or delete `<config>/custom_components/aisle_flow/`) and restart Home Assistant.

---

## License

Released under the [MIT License](./LICENSE).
