# Aisle Flow

[![HACS Custom](https://img.shields.io/badge/HACS-Pending%20Approval%20(Custom%20Repo)-f59e0b.svg?style=flat-square)](https://www.hacs.xyz/)
[![Zero Helpers](https://img.shields.io/badge/Home%20Assistant-Zero%20Helpers-18BCF2.svg?style=flat-square)](https://www.home-assistant.io/)
[![Version](https://img.shields.io/badge/version-v2.0.5-10b981.svg?style=flat-square)](./CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square)](./LICENSE)

Multi-store shared grocery list card with custom aisles, offline staple lookup, household history, and real-time household sync.

![Aisle Flow Feature Story](https://raw.githubusercontent.com/neural-tinker/aisle-flow/main/dist/aisle-flow-story.gif)

> **Full Live-Action Walkthrough Video:** Watch simulated clicks, live lookup & item edits, atomic Checkout + Undo, the Purchase History graph, and Pink-ify theme transitions in [`aisle-flow-story.mp4`](https://raw.githubusercontent.com/neural-tinker/aisle-flow/main/dist/aisle-flow-story.mp4).

---

## Highlights

- **Real-Time Multi-User Sync (Admin & Non-Admin):** Lightweight `aisle_flow` custom integration persists shared data in `<config>/.storage/aisle_flow` so normal non-admin household members sync in real time (`< 50ms` local push) without Administrator privileges or external `input_*` helpers.
- **Two Bundled Lovelace Cards (`aisle-flow` & `aisle-flow-history`):** Pair fast one-handed multi-store grocery shopping (12 starter aisles + custom aisles, 600+ staple offline dictionary, hybrid quantities, pinch-to-zoom authenticated item photos in `.storage/aisle_flow_media/`, and Checkout + Undo) with an interactive **Purchase History Bar Graph** (`By Item` & `Over Time`, date ranges, Store & Shopper filters).
- **Automatic Card Registration & Local Brand Icon:** Adding the integration automatically serves and registers both `/aisle_flow_static/aisle-flow.js` and `/aisle_flow_static/aisle-flow-history.js` in Lovelace Dashboard Resources (`lovelace/resources`)—appearing immediately in **Add Card** without manual resource setup—and displays a native brand icon in **Settings -> Devices & Services**.
- **Native Edit Mode, Live Settings Gear & Per-User Preferences:** Configure from Home Assistant's visual card editor **or** tune live at 60fps from wall tablets and Companion Apps via the corner **Settings Gear** drawer (persisted safely in `.storage/aisle_flow` `card_settings` without rewriting Lovelace dashboards), with per-user **Pink-ify Theme** and **Show Last Purchased Date on List** preferences plus granular HA-Admin **Admin Control Lock** sub-locks.
- **Automation Service & Clean Uninstall:** Automate grocery additions via `aisle_flow.add_item`, and cleanly uninstall via **Settings -> Devices & Services** (automatically removing both Lovelace Dashboard Resources, `<config>/.storage/aisle_flow`, and `<config>/.storage/aisle_flow_media/`).

---

## 5-Part Feature Story

### 1. Multi-Store Household Overview & Live Sync

Zero-helper custom integration auto-registering Aisle Flow with active item-count pills, in-cart summaries, Quick Add (+), and real-time multi-user store creation.

![Multi-Store Household Overview & Live Sync](https://raw.githubusercontent.com/neural-tinker/aisle-flow/main/dist/01-multi-store-overview.png)

### 2. Inside Store List: Lookup, Edit & Active Checkout

Per-store aisles with 3-tier offline lookup, HA Blue inline item editing, hybrid quantities, alphabetical in-place check-offs, and a bottom Checkout button with Undo.

![Inside Store List: Lookup, Edit & Active Checkout](https://raw.githubusercontent.com/neural-tinker/aisle-flow/main/dist/02-inside-list-and-checkout.png)

### 3. Companion Purchase History Bar Graph

Bundled `custom:aisle-flow-history` card rendering interactive By Item and Over Time purchase bar charts with date-range presets, Store & Shopper filters, and item toggles.

![Companion Purchase History Bar Graph](https://raw.githubusercontent.com/neural-tinker/aisle-flow/main/dist/03-purchase-history-graph.png)

### 4. Live Settings Gear, Per-User Prefs & Admin Lock

In-card Root & Card Settings drawer with per-user Pink-ify & Show Last Purchased Date toggles alongside HA-Admin-only Control Lock sub-locks.

![Live Settings Gear, Per-User Prefs & Admin Lock](https://raw.githubusercontent.com/neural-tinker/aisle-flow/main/dist/04-live-settings-drawer.png)

### 5. Full-Screen Companion App Panel Shopping

Edge-to-edge full-viewport layout (`type: panel` / Google Cast) showing per-aisle groceries, inline Last Purchased dates, and the bottom Checkout bar.

![Full-Screen Companion App Panel Shopping](https://raw.githubusercontent.com/neural-tinker/aisle-flow/main/dist/05-fullscreen-panel-cast.png)

---

## Installation

### Option 1: Manual Installation

1. Copy `custom_components/aisle_flow/` from the [latest release](https://github.com/neural-tinker/aisle-flow/releases/latest) into `<config>/custom_components/aisle_flow/`.
2. **Restart Home Assistant**.
3. Complete the **Important — Add the Integration** step below.

### Option 2: HACS / Home Assistant Marketplace — Custom Repository *(Pending Default Catalog Approval)*

> **Note:** Built-in catalog search in HACS / Home Assistant Marketplace is currently **pending [`hacs/default`](https://github.com/hacs/default) review**. Until merged into the default catalog, add this repository as a Custom Repository:

[![Open your Home Assistant instance and open a repository inside the Home Assistant Community Store.](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=neural-tinker&repository=aisle-flow&category=integration)

1. Open **HACS** (or **Settings → Marketplace** on Home Assistant `2026.11+`).
2. Open **⋮ (top right) → Custom repositories**, paste `https://github.com/neural-tinker/aisle-flow`, select category **Integration**, and click **Add**.
3. Select **Aisle Flow**, click **Download**, and **restart Home Assistant**.
4. Complete the **Important — Add the Integration** step below.

#### <span style="color: #dc2626;">🔴 Important — Required Final Step: Add the Integration!</span>

![Important](https://img.shields.io/badge/IMPORTANT-You%20MUST%20Add%20the%20Integration%20After%20Restarting-dc2626?style=flat-square)

> [!CAUTION]
> **Downloading via HACS or copying files into `custom_components/` only places the files on disk—the custom card will NOT appear until you add the integration!**
> After restarting Home Assistant, go to **Settings → Devices & Services → + Add Integration**, search for **Aisle Flow**, and click **Submit** (or click the button below). Adding the integration starts the backend and automatically registers `/aisle_flow_static/aisle-flow.js?v=2.0.5` in Lovelace Dashboard Resources.

[![Open your Home Assistant instance and start setting up a new integration.](https://my.home-assistant.io/badges/config_flow_start.svg)](https://my.home-assistant.io/redirect/config_flow_start/?domain=aisle_flow)

---

## Quick Start & Automation Service

Add **Aisle Flow** or **Aisle Flow History** directly from the Home Assistant **Add Card** picker, or use minimal YAML:

```yaml
type: custom:aisle-flow
```

```yaml
type: custom:aisle-flow-history
default_range: month
default_chart_mode: by_item
```

For dedicated one-handed Companion App shopping, configure a full-screen **Panel View** (`type: panel`):

```yaml
title: Groceries
path: groceries
type: panel
cards:
  - type: custom:aisle-flow
```

Automations, scripts, and Assist voice intents can also add or uncheck items on any store list via `aisle_flow.add_item`:

```yaml
action: aisle_flow.add_item
data:
  store: "Costco"
  item: "Paper Towels"
  quantity: "2"
  description: "12-roll pack"
  aisle: "Household"
```

---

## Configuration Options (`custom:aisle-flow`)

Every card display setting can be adjusted visually in **Edit Mode**, live via the corner **Settings Gear** drawer, or in YAML:

| Key | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `card_id` | `string` | Auto-generated | Unique card instance ID used to scope live per-card settings inside `.storage/aisle_flow` & `localStorage` fallback. |
| `title` | `string` | `"Aisle Flow"` | Header title displayed on the Root Store Overview. |
| `show_header` | `boolean` | `true` | Show or hide the Root Store Overview title text. |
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

---

## Companion History Card Options (`custom:aisle-flow-history`)

| Option | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `card_id` | `string` | Auto-generated | Unique card instance ID used to scope live per-card settings inside `.storage/aisle_flow` & `localStorage` fallback. |
| `title` | `string` | `"Purchase History"` | Header title displayed at the top of the History card. |
| `show_header` | `boolean` | `true` | Show or hide the header title text. |
| `default_range` | `string` | `"month"` | Initial date range preset: `"week"` (`7d`), `"month"` (`30d`), `"quarter"` (`90d`), `"year"` (`365d`), or `"custom"`. |
| `default_chart_mode` | `string` | `"by_item"` | Initial bar graph layout: `"by_item"` (purchase count per item) or `"over_time"` (bucketed timeline). |
| `max_bars` | `number` | `15` | Maximum item bars rendered simultaneously in `By Item` mode (`5`–`50`, step `5`). |
| `height_mode` | `string` | `"auto"` | `"auto"` (full-screen on Panel & Cast), `"fullscreen"`, or `"fixed"`. |
| `card_height` | `number` | `540` | Fixed card height in pixels (`320`–`900`, step `20`). |
| `compact_density` | `boolean` | `false` | Reduces vertical row padding in the purchased items list below the graph. |

---

## Troubleshooting

1. **Can't see `Aisle Flow` or `Aisle Flow History` in the "Add Card" picker (or seeing `"Custom element doesn't exist"` )?**
   - **You likely forgot to add the integration after restarting!** Installing via HACS or copying `<config>/custom_components/aisle_flow/` does **not** activate the cards by itself. Go to **Settings → Devices & Services → + Add Integration**, search for **Aisle Flow**, and click **Submit**. *(Do not manually add `/local/...` dashboard resources—activating the integration serves and registers both `/aisle_flow_static/*.js` bundles automatically.)*

2. **`Aisle Flow` doesn't appear when searching in `Settings → Devices & Services → + Add Integration`?**
   - **Did you do a full Home Assistant restart?** Go to **Developer Tools → YAML → Restart → Restart Home Assistant** (a *Quick Reload* will not discover new `custom_components/`).
   - **Refresh your browser's cached integration list:** Hard-refresh the **Devices & Services** page (`Ctrl+Shift+R` on Windows/Linux or `Cmd+Shift+R` on macOS).
   - **Check manual folder path & naming:** Confirm `manifest.json` sits directly at `<config>/custom_components/aisle_flow/manifest.json` (using underscores `aisle_flow`, not nested inside an extra subfolder).

3. **Home Assistant Companion App (iOS / Android) or wall tablet still shows `"Custom element doesn't exist"` or an older version after installing/updating?**
   - Mobile WebViews aggressively cache frontend JS modules. In the Companion App, open **Settings → Companion App → Troubleshooting → Reset Frontend Cache** (or force-close and reopen the app). On desktop browsers, press `Ctrl+Shift+R` / `Cmd+Shift+R`.

4. **Using YAML-mode Lovelace dashboards (`lovelace: mode: yaml`)?**
   - First confirm **Aisle Flow** is added under **Settings → Devices & Services**. The integration calls `add_extra_js_url` automatically for YAML mode, but if your setup requires explicit `resources:` entries in `configuration.yaml`, add:
     ```yaml
     - url: /aisle_flow_static/aisle-flow.js
       type: module
     - url: /aisle_flow_static/aisle-flow-history.js
       type: module
     ```

5. **Removed the files in HACS or `custom_components/` first, and now see a `404` console error for `/aisle_flow_static/*.js`?**
   - Deleting the integration entry in **Settings → Devices & Services → Aisle Flow → ⋮ → Delete** *before* uninstalling the files automatically removes both Lovelace resources. If you already deleted the files first, open **Settings → Dashboards → ⋮ (top right) → Resources** and delete any leftover `/aisle_flow_static/` entries.

---

## Uninstalling

1. Remove any `custom:aisle-flow` and `custom:aisle-flow-history` cards from your dashboards.
2. Go to **Settings → Devices & Services → Aisle Flow → ⋮ → Delete** (automatically cleans up both Lovelace Dashboard Resources, `<config>/.storage/aisle_flow`, and `<config>/.storage/aisle_flow_media/`).
3. Remove **Aisle Flow** in HACS / Marketplace (or delete `<config>/custom_components/aisle_flow/`) and restart Home Assistant.

---

## License

Released under the [MIT License](./LICENSE).
