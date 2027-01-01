# Aisle Flow

[![HACS Default](https://img.shields.io/badge/HACS-Integration-41BDF5.svg?style=flat-square)](https://www.hacs.xyz/)
[![Live Sandbox](https://img.shields.io/badge/Live%20Sandbox-GitHub%20Pages-0ea5e9.svg?style=flat-square)](https://neural-tinker.github.io/aisle-flow/)
[![Zero Helpers](https://img.shields.io/badge/Home%20Assistant-Zero%20Helpers-18BCF2.svg?style=flat-square)](https://www.home-assistant.io/)
[![Version](https://img.shields.io/badge/version-v2.0.11-10b981.svg?style=flat-square)](./CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square)](./LICENSE)

Self-contained **Home Assistant Custom Integration + Lovelace Cards** (`custom_components/aisle_flow/`) built for fast, one-handed mobile grocery shopping across multiple stores—with **real-time two-way shared list synchronization for normal (non-admin) household accounts** and a 4-view **Grocery Insights & Purchase History** companion card.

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
> After restarting Home Assistant, go to **Settings → Devices & Services → + Add Integration**, search for **Aisle Flow**, and click **Submit** (or click the button below). Adding the integration starts the backend and automatically registers `/aisle_flow_static/aisle-flow.js?v=2.0.11` in Lovelace Dashboard Resources.

[![Open your Home Assistant instance and start setting up a new integration.](https://my.home-assistant.io/badges/config_flow_start.svg)](https://my.home-assistant.io/redirect/config_flow_start/?domain=aisle_flow)

---

## Why an Integration?

Home Assistant Core restricts system-wide storage writes to Administrator accounts. By pairing the `<aisle-flow>` and `<aisle-flow-history>` Lovelace cards with a lightweight `aisle_flow` custom integration:
- **Normal (Non-Admin) Household Sync:** Spouses and family members with standard non-admin Home Assistant accounts can add items, edit quantities/notes/photos, check off groceries, check out shared lists, and explore purchase history in real time (`< 50ms` local push via `aisle_flow/subscribe` + `.storage/aisle_flow`) without ever granting them Home Assistant Administrator privileges.
- **Authenticated Item Photos (`async_sign_path`):** Uploaded item photos stay protected behind Home Assistant authentication (`requires_auth = True`, `Cache-Control: private`) and are delivered to `<img>` tags via short-lived, per-caller signed URLs (`async_sign_path`).
- **Zero Dashboard Rewrites & Zero External Helpers:** Card editor edits save natively via `config-changed` while live Settings Gear changes persist inside `.storage/aisle_flow` without ever rewriting Lovelace dashboards (`0` `lovelace/config/save` calls, `0` `input_*` or `todo.*` helper entities).
- **Zero Manual Dashboard Resource Registration:** Activating the integration automatically serves and registers both `/aisle_flow_static/aisle-flow.js` and `/aisle_flow_static/aisle-flow-history.js` across Desktop browsers, Mobile browsers, and the iOS/Android Home Assistant Companion App.

---

## Features

- **Real-Time Multi-User Shared Lists (Admin & Non-Admin):** Share any store list with specific household members by name (`aisle_flow/household_users`) with server-side access control enforced per Home Assistant `user.id`, backed by an offline dead-zone mutation queue that replays cleanly on reconnect or Companion App wake.
- **Session-Scoped Item Starring & Pre-Checkout Confirmation Gate:** Tap the subtle empty star (`mdi:star-outline`) immediately to the left of an item's HA Blue edit box (inside a thumb-safe `.item-trailing` region with generous `8px` button spacing so tapping the star or gap never checks off the item)—or tap the compact star icon in the top-right header of **Edit Item** next to `⋯` and `✓`—to pin must-buy items to the **top of their aisle** in warm amber (`mdi:star` + `3px` `--warning-color` row accent, with multiple starred items sorted alphabetically above normal alphabetical items and a compact `★ N` badge beside the item-count pill). Un-starring immediately returns the item to normal alphabetical order, and starred status is **never** saved into household `history`. If any un-purchased starred items remain on the list when **Checkout** is pressed, checkout is **paused before mutating the list** and a clear **Starred Items Left** dialog opens (`✕` to cancel on the top left, `⋯ → Unstar Remaining` on the top right, no header checkmark): a subtle red-shaded `mdi:alert-outline` warning prompt (`"Not checked off yet. Checkout anyway?"`) appears at the top, followed by the warm amber remaining starred items with their aisle badges, quantities, and notes, and then the exact same green **Checkout** button (`mdi:cart-check`) **underneath** the list so you always scan the remaining starred items first—tap any starred item row to cancel checkout and jump directly to its aisle, tap **`✕`** (or `Escape` / backdrop) to cancel checkout, or press **Checkout** below the list to proceed (leaving remaining starred items on the list).
- **Native Home Assistant Theme Engine + Per-User Preferences:** Automatically inherits your active Home Assistant theme (`--primary-color` HA Blue aisle headers, count pills, edit icon boxes, and modal borders; `--ha-card-background`; `--primary-text-color`; `--secondary-text-color`; `--divider-color`), with semantic `--success-color` **Checkout**, `--warning-color` **Starred Priority**, and `--error-color` **Pre-Checkout Warning / Delete / Remove** accents—plus per-user **"Pink-ify" Theme** and **"Show Last Purchased Date on List"** checkboxes in the main Settings Gear drawer (`frontend/set_user_data` + `localStorage` fallback) scoped strictly to each individual `user.id`.
- **Last Purchased Date Capture, Shopper Attribution & Exact Undo:** Checking off items and completing **Checkout** records each item's localized **Last Purchased** date (e.g., `Nov 26, 2026`) and the shopper who checked out (`user_id` + `user_name`), automatically reverting to the prior purchase date (or `Never`) if **Undo** is pressed. View `Last purchased: <Date | Never>` directly beneath `Item Name` in the **Edit Item** dialog at all times, or enable **"Show Last Purchased Date on List"** per user to display `(Nov 26, 2026)` in muted secondary text right after purchased item names on your shopping list.
- **Companion 4-View Grocery Insights Card (`custom:aisle-flow-history`):** Bundled second Lovelace card featuring a compact MDI view switcher across four purpose-built grocery tracking views—(1) **Trending & Staples Leaderboard** (`trending`: horizontal progress bars with full readable item names, period-over-period `▲ +N` / `New` deltas, *Top Bought* vs. *Rising Fastest* sorting, and median repeat-cycle cadence like `~9d`), (2) **Category & Store Donut Chart** (`breakdown`: interactive SVG ring chart switching between **By Aisle** and **By Store** with `%`-share legend and tap-slice item filtering), (3) **Activity & Trips Line Chart** (`timeline`: smooth SVG line + shaded area chart tracking items purchased and distinct `checkout_id` shopping trips over time with interactive point inspection), and (4) **Restock / "Due Soon" Watchlist** (`restock`: flags repeat staples whose elapsed days exceed their typical buying interval with 1-tap `mdi:cart-plus` Quick-Add back to a store list)—paired with modifiable time ranges (`7d`, `30d`, `90d`, `1y`, `Custom` date pickers), **Store** (`All Stores`) and **Shopper** (`All Shoppers`) filter dropdowns, and toggleable item visibility checkboxes below. Place one card and switch tabs, or drop 2–3 instances side-by-side pinned to different `default_chart_mode` views.
- **Multi-Store Lists, Live Header Count Pill & Per-User Store Ordering:** Organize private and shared household store lists with custom MDI icons, an active item-count pill (plus `★ N` starred count pill when starred items are active) shown both on Root Store cards and next to the store title in List View, and toggleable **Reorder** mode persisted per user.
- **One-Handed Full-Row Check/Uncheck & Native Top-Layer `<dialog>` Modals:** Tap anywhere on an item row or item name (outside the right-side photo/star/edit action cluster) to check or uncheck items effortlessly with one thumb while keeping crossed-off items in alphabetical place within their starred/unstarred tier until Checkout, or tap the `20px` MDI pencil icon wrapped in an HA Blue box on the right to open the native Top-Layer `<dialog>` **Edit Item** modal (`mdi:close` on the far left, `mdi:star-outline` / `mdi:star` trip star toggle + `mdi:dots-horizontal` overflow menu for **Delete Item** + `mdi:check` confirm on the far right).
- **Authenticated Right-Side Photo Thumbnails & Pinch-to-Zoom Lightbox:** Uploaded item photos (`<= 600px` client-side JPEG/PNG compressed, stored privately in `<config>/.storage/aisle_flow_media/` via authenticated `/api/aisle_flow/image` views and served via short-lived per-caller signed URLs with automatic server-side orphan & uninstall cleanup) appear beside the star & edit controls—tapping the thumbnail opens an enlarged Top-Layer `<dialog>` photo lightbox with multi-touch pinch-to-zoom, pan, double-tap/wheel zoom, zoom reset (`mdi:magnify-minus-outline`), and close (`mdi:close`) without checking off the item.
- **Customizable Per-Store Aisles, Inline Rename & Live-Shifting Reorder:** Ships with 12 read-only starter grocery aisles (*Produce*, *Bakery*, *Meat & Seafood*, *Deli*, *Dairy & Eggs*, *Frozen*, *Pantry*, *Beverages*, *Snacks*, *Household*, *Personal Care*, *Uncategorized*), supports adding and renaming custom aisles (`✎`), live-shifting desktop/touch drag-and-drop and `↑`/`↓` reordering with landing-slot previews, hide/restore/delete rules, and automatic reassignment of orphaned items to `Uncategorized`.
- **Organic 3-Tier Instant Offline Lookup:** Full-width search input (no redundant `Add` button) that organically ranks (1) bounded Household History matches (with one-tap `×` typo removal), (2) a bundled 600+ grocery staple dictionary for zero-internet autocomplete, and (3) Manual Add with inline aisle selection inside a live dropdown, preserving mobile keyboard focus even while another user updates the list live.
- **Hybrid Freeform + Stepper Quantity Control:** Defaults to `"1"` with inline `−` / `+` integer steppers (automatically grayed out when freeform text like `"1.5 lb"` is typed) and a one-tap `Reset` button back to `"1"`.
- **Large Bottom MDI Checkout & Undo Toast:** Tapping the bottom **Checkout** button (`mdi:cart-check`, disabled when zero items are checked, displaying a `· ★ N starred left` heads-up when un-purchased starred items remain) checks for remaining starred items first and—once confirmed—clears crossed-off items across all devices, leaves un-purchased items on the list, and records purchase history, backed by an instant Undo toast.
- **Native Home Assistant Companion App Haptics (Zero Audio):** Dispatches native iOS/Android Companion App tactile events (`window` `CustomEvent("haptic", { detail: type })` across `light`, `heavy`, `selection`, `medium`, `warning`, `success`, and `failure` intents with zero audio and zero passive buzzes on load or remote household updates), toggled per card via `"Haptic Feedback"` (`haptics: true` by default).
- **Checkout Entities, Events & Auto-Installed Companion App Push Blueprints:** Exposes `event.aisle_flow_checkout` (`checkout_completed` / `checkout_undone`) and `sensor.aisle_flow_last_checkout` (`timestamp`, reverting on Undo) under the **Aisle Flow** service device alongside `aisle_flow_checkout` and `aisle_flow_checkout_undone` bus events—and automatically provisions **two turnkey Home Assistant Automation Blueprints** (**After Undo Window** and **Instant + Undo Retraction**) directly into `<config>/blueprints/automation/aisle_flow/` so you can target Companion App mobile phones in seconds.
- **Automation & Assist Service (`aisle_flow.add_item`):** Add items to any store list from Home Assistant automations, scripts, or voice intents.

---

## Dashboard & Companion App Panel View Setup

Add **Aisle Flow** or **Aisle Flow History** from the Home Assistant visual card picker, or configure a dedicated full-screen **Panel View** (`type: panel`) for one-handed shopping in the Home Assistant Companion App:

```yaml
title: Groceries
path: groceries
type: panel
cards:
  - type: custom:aisle-flow
```

Or on any standard Masonry / Sections view (pairing shopping lists with one—or up to 2–3 side-by-side—Grocery Insights views):

```yaml
type: custom:aisle-flow
```

```yaml
type: custom:aisle-flow-history
default_range: month
default_chart_mode: trending
```

---

## Entities, Events & Companion App Push Blueprints

Rather than hardcoding `notify.mobile_app_*` inside the Lovelace card, **Aisle Flow** follows Home Assistant's native automation architecture: it exposes **Service Device Entities + Domain Bus Events** and **automatically installs two ready-to-use Home Assistant Automation Blueprints** into `<config>/blueprints/automation/aisle_flow/` when the integration loads.

### 1. Auto-Installed Companion App Notification Blueprints (Zero Manual Import)

Open **Settings → Automations & Scenes → Blueprints** in Home Assistant and pick either pre-installed blueprint:

1. **`Aisle Flow — Checkout Push Notification (After Undo Window)`** (`aisle_flow/checkout_notify_after_undo.yaml`)
   - Waits `undo_grace_seconds` (`12s` default) after **Checkout** before sending the OS push notification. If the shopper taps **Undo** during the toast window, the pending notification is cancelled automatically (`mode: parallel`, correlated by `checkout_id` so simultaneous checkouts at different stores never collide) and phones never buzz.
2. **`Aisle Flow — Checkout Push Notification (Instant + Undo Retraction)`** (`aisle_flow/checkout_notify_instant_retract.yaml`)
   - Pushes the OS notification **immediately** to selected Companion App devices tagged with `tag: aisle_flow_<checkout_id>`, and automatically sends `message: clear_notification` with the matching `tag` if the shopper taps **Undo**—silently removing the banner from iOS and Android lock screens.

Both blueprints provide visual selectors for:
- **Companion App mobile devices:** Multi-device dropdown filtered to `mobile_app` phones & tablets.
- **Shared store lists only:** Optional toggle (`is_shared == true`) so private personal lists never notify the whole house.
- **Skip notifying the shopper's own device:** Optional toggle resolving `user_id` → Home Assistant `person.*` → `device_trackers` so **one single automation** targeting every household phone notifies everyone *except* the person holding the phone who tapped Checkout.
- **Filter by store list / Tap URL / Additional notify services:** Optional store name/ID filter, tap deep-link (`url` + `clickAction`, e.g. `/groceries`), and extra `notify.*` groups.

### 2. Integration Entities & Domain Bus Events (Custom Automations)

Under **Settings → Devices & Services → Aisle Flow**, the **Aisle Flow** service device exposes:

| Entity / Bus Event | Type | State / Trigger Behavior |
| :--- | :--- | :--- |
| `event.aisle_flow_checkout` | `EventEntity` (`Platform.EVENT`) | Transitions to a fresh UTC ISO-8601 microsecond timestamp on every checkout (`event_type: checkout_completed`) and undo (`event_type: checkout_undone`), guaranteeing state triggers fire even on back-to-back checkouts at the same store. |
| `sensor.aisle_flow_last_checkout` | `SensorEntity` (`timestamp`) | Persistent UTC timestamp and metadata of the most recent active (non-undone) checkout; survives Home Assistant restarts and reverts automatically if **Undo** is pressed. |
| `aisle_flow_checkout` | Event Bus | Fired on every completed checkout (`checked_out_count > 0`); immune to Home Assistant restarts. |
| `aisle_flow_checkout_undone` | Event Bus | Fired with the matching `checkout_id` when a checkout is reverted via **Undo**. |

**Checkout Attributes / Event Data Fields:** `checkout_id`, `timestamp`, `purchased_at` (`undone_at` on undo), `store_id`, `store_name`, `checked_out_count` (`restored_count` on undo), `item_summary` (pre-formatted string such as `"Avocados (×3), Sourdough Bread +2 more"`), `item_names`, `items` (`[{name, quantity, aisle_id, aisle_name}]`, up to `50`), `remaining_count`, `remaining_starred_count`, `user_id`, `user_name`, `is_shared`, `owner_id`, `owner_name`, `shared_user_ids`, and `undo_timeout_sec`.

Example custom automation using `event.aisle_flow_checkout`:

```yaml
alias: "Notify Partner on Shared Grocery Checkout"
triggers:
  - trigger: state
    entity_id: event.aisle_flow_checkout
    not_from:
      - unavailable
      - unknown
conditions:
  - condition: state
    entity_id: event.aisle_flow_checkout
    attribute: event_type
    state: checkout_completed
  - condition: template
    value_template: "{{ state_attr('event.aisle_flow_checkout', 'is_shared') }}"
actions:
  - action: notify.mobile_app_partners_phone
    data:
      title: "{{ state_attr('event.aisle_flow_checkout', 'store_name') }} Checkout"
      message: >-
        {{ state_attr('event.aisle_flow_checkout', 'user_name') }} checked out
        {{ state_attr('event.aisle_flow_checkout', 'checked_out_count') }} items:
        {{ state_attr('event.aisle_flow_checkout', 'item_summary') }}
```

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
| `card_height` | `number` | `520` | Fixed card height in pixels (`300`–`800` px, step `20`). |
| `compact_density` | `boolean` | `false` | Reduces vertical padding while preserving `>= 44x44px` tap targets. |
| `admin_control_only` | `boolean` | `true` | Master **Admin Control Lock** toggle (HA Admins only; hidden from non-admins). Unchecking clears all 4 sub-locks; re-checking enables all 4 sub-locks (max security). |
| `admin_lock_card_settings` | `boolean` | `true` | Hides Card Display, History Retention & Undo settings in the Settings Drawer and blocks non-admin `update_global_settings` & `update_card_settings` mutations (personal preferences stay unlocked). |
| `admin_lock_global_history` | `boolean` | `true` | Hides **Manage Household History** in the Root Settings Drawer and blocks non-admin `update_history` & global-drawer `delete_history` mutations. |
| `admin_lock_inlist_history` | `boolean` | `false` | When `false` (default), non-admins can tap `×` on lookup autocomplete matches inside a list to clean up typos; when `true`, hides `×` and blocks in-list history deletions. |
| `admin_lock_list_creation` | `boolean` | `false` | When `false` (default), non-admins can tap `+ List` to create & share their own lists (`owner_id == user.id`); when `true`, hides `+ List` and blocks non-admin `create_store` mutations. |
| `history_expiration_days` | `number` | `180` | Household History expiration window in days (`30`–`365` d, step `5`). |
| `history_max_items` | `number` | `400` | Maximum Household History items retained (`50`–`500` items, step `10`). |
| `undo_timeout_sec` | `number` | `10` | Duration in seconds for the post-Checkout Undo toast (`5`–`30` s, step `1`). |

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
default_chart_mode: trending
max_bars: 15
```

| Key | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `card_id` | `string` | Auto-generated | Unique card instance ID used to scope live per-card settings inside `.storage/aisle_flow` & `localStorage` fallback. |
| `title` | `string` | `"Purchase History"` | Header title displayed on the Root Store Overview. |
| `show_header` | `boolean` | `true` | Show or hide the Root Store Overview title text. |
| `haptics` | `boolean` | `true` | Enable native Home Assistant Companion App haptic feedback (`window` `"haptic"` events, zero audio). |
| `height_mode` | `string` | `"auto"` | `"auto"` (full-screen on Panel & Cast), `"fullscreen"`, or `"fixed"`. |
| `card_height` | `number` | `540` | Fixed card height in pixels (`320`–`900` px, step `20`). |
| `compact_density` | `boolean` | `false` | Reduces vertical padding while preserving `>= 44x44px` tap targets. |
| `default_range` | `string` | `"month"` | Initial date range preset: `"week"` (`7d`), `"month"` (`30d`), `"quarter"` (`90d`), `"year"` (`365d`), or `"custom"`. |
| `default_chart_mode` | `string` | `"trending"` | Initial insights view: `"trending"` (ranked horizontal staples leaderboard with period deltas & repeat cadence), `"breakdown"` (By Aisle / By Store donut chart), `"timeline"` (smooth purchase & trip line/area chart), or `"restock"` (Due Soon watchlist with 1-tap Quick-Add). Legacy `"by_item"` and `"over_time"` map automatically to `"trending"` and `"timeline"`. |
| `max_bars` | `number` | `15` | Maximum ranked staple rows rendered simultaneously in `Trending` and `Restock` views (`5`–`50` items, step `5`). |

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
