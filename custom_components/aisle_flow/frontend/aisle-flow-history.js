/*!
 * Aisle Flow History (aisle-flow-history)
 * @version 2.0.10
 * @author neural-tinker
 * @license MIT
 * Copyright (c) 2027 neural-tinker
 * Bundled Lovelace card module for Home Assistant custom integration (HACS & HA Marketplace).
 */

const CARD_TAG = "aisle-flow-history";
const EDITOR_TAG = `${CARD_TAG}-editor`;
const CARD_TITLE = "Aisle Flow History";
const CARD_VERSION = "2.0.10";
const CARD_DESCRIPTION =
  "Interactive household grocery insights card featuring Trending & Staples leaderboard, Category & Store Donut chart, Activity & Trips Line chart, and Restock Watchlist.";
const CARD_PREFIX = "aisle_flow_history";
const STORAGE_PREFIX = "aisle_flow_history";
const SESSION_LAST_UID_KEY = "aisle_flow_last_uid";
const USER_PREFS_KEY = "aisle_flow_user_prefs";
const USER_STATE_CACHE_PREFIX = "aisle_flow_state_cache";
const SANDBOX_STORE_KEY = "aisle_flow_sandbox_store";
const SYNC_CHANNEL_NAME = "aisle_flow_live_sync";
const ASSET_BASE_URL = "/aisle_flow_static/assets";
const SAVE_DEBOUNCE_MS = 500;
const DAY_MS = 86400000;
const SAME_TRIP_MERGE_MS = 12 * 3600 * 1000;
const MAX_PURCHASE_EVENTS_PER_ITEM = 250;
const HISTORY_FRAMING_KEYS = Object.freeze([
  "title",
  "show_header",
  "haptics",
  "height_mode",
  "card_height",
  "compact_density",
  "default_range",
  "default_chart_mode",
  "max_bars",
]);

const INLINE_ASSETS = Object.freeze({});

const DEFAULT_AISLE_LABELS = Object.freeze({
  produce: "Produce",
  bakery: "Bakery",
  "meat-seafood": "Meat & Seafood",
  deli: "Deli",
  "dairy-eggs": "Dairy & Eggs",
  frozen: "Frozen",
  pantry: "Pantry",
  beverages: "Beverages",
  snacks: "Snacks",
  household: "Household",
  "personal-care": "Personal Care",
  uncategorized: "Uncategorized",
});

const RANGE_OPTIONS = Object.freeze([
  { value: "week", shortLabel: "7d", label: "Past Week (7 days)", days: 7, icon: null },
  { value: "month", shortLabel: "30d", label: "Past Month (30 days)", days: 30, icon: null },
  { value: "quarter", shortLabel: "90d", label: "Past Quarter (90 days)", days: 90, icon: null },
  { value: "year", shortLabel: "1y", label: "Past Year (365 days)", days: 365, icon: null },
  { value: "custom", shortLabel: "", label: "Custom Date Range", days: null, icon: "mdi:calendar-range" },
]);

const CHART_MODE_OPTIONS = Object.freeze([
  {
    value: "trending",
    icon: "mdi:trending-up",
    label: "Trending & Staples",
  },
  {
    value: "breakdown",
    icon: "mdi:chart-donut",
    label: "Aisle & Store Breakdown",
  },
  {
    value: "timeline",
    icon: "mdi:chart-areaspline",
    label: "Activity & Trips Timeline",
  },
  {
    value: "restock",
    icon: "mdi:cart-arrow-down",
    label: "Restock Watchlist",
  },
]);

const VALID_CHART_MODES = Object.freeze(
  new Set(CHART_MODE_OPTIONS.map((m) => m.value))
);

const DONUT_SLICE_COLORS = Object.freeze([
  "var(--afh-accent)",
  "var(--success-color, #2e7d32)",
  "var(--warning-color, #ef6c00)",
  "var(--energy-grid-return-color, #8b5cf6)",
  "var(--energy-water-color, #14b8a6)",
  "var(--energy-gas-color, #ec4899)",
  "var(--error-color, #db4437)",
  "var(--secondary-text-color, #727272)",
]);

function normalizeChartMode(rawMode) {
  const clean = String(rawMode || "").trim();
  if (clean === "by_item") return "trending";
  if (clean === "over_time") return "timeline";
  return VALID_CHART_MODES.has(clean) ? clean : "trending";
}

const DEFAULT_CONFIG = Object.freeze({
  type: `custom:${CARD_TAG}`,
  card_id: null,
  title: "Purchase History",
  show_header: true,
  haptics: true,
  height_mode: "auto",
  card_height: 540,
  compact_density: false,
  default_range: "month",
  default_chart_mode: "trending",
  max_bars: 15,
});

const EDITOR_SCHEMA = Object.freeze([
  {
    key: "title",
    label: "Card Title",
    type: "text",
    placeholder: "Purchase History",
  },
  {
    key: "show_header",
    label: "Show Header Title",
    type: "boolean",
  },
  {
    key: "haptics",
    label: "Haptic Feedback",
    type: "boolean",
  },
  {
    key: "default_range",
    label: "Default Time Range",
    type: "select",
    options: [
      { value: "week", label: "Past Week (7 days)" },
      { value: "month", label: "Past Month (30 days)" },
      { value: "quarter", label: "Past Quarter (90 days)" },
      { value: "year", label: "Past Year (365 days)" },
      { value: "custom", label: "Custom Date Range" },
    ],
  },
  {
    key: "default_chart_mode",
    label: "Default Insights View",
    type: "select",
    options: [
      { value: "trending", label: "Trending & Staples Leaderboard" },
      { value: "breakdown", label: "Category & Store Donut Chart" },
      { value: "timeline", label: "Activity & Trips Line Chart" },
      { value: "restock", label: "Restock / Due Soon Watchlist" },
    ],
  },
  {
    key: "max_bars",
    label: "Max Ranked Items (Trending & Restock)",
    type: "range",
    min: 5,
    max: 50,
    step: 5,
    unit: " items",
  },
  {
    key: "height_mode",
    label: "Card Height Mode",
    type: "select",
    options: [
      { value: "auto", label: "Auto (Full-Screen on Panel & Cast)" },
      { value: "fullscreen", label: "Always Full-Screen Height" },
      { value: "fixed", label: "Always Fixed Height" },
    ],
  },
  {
    key: "card_height",
    label: "Fixed Card Height",
    type: "range",
    min: 320,
    max: 900,
    step: 20,
    unit: "px",
  },
  {
    key: "compact_density",
    label: "Compact Item Rows",
    type: "boolean",
  },
]);

/* -------------------------------------------------------------------------- */
/* Home Assistant Companion App Haptics Bridge (Single-File, No Audio)        */
/* -------------------------------------------------------------------------- */

const VALID_HAPTIC_TYPES = Object.freeze(
  new Set([
    "success",
    "warning",
    "failure",
    "light",
    "medium",
    "heavy",
    "selection",
  ])
);
const HAPTIC_SELECTION_THROTTLE_MS = 50;
const HAPTIC_PENDING_DEFAULT_TTL_MS = 8000;

function isHapticTargetDisabled(el) {
  let node = el;
  while (node && (node instanceof HTMLElement || node instanceof SVGElement)) {
    if (
      node.hasAttribute("disabled") ||
      node.getAttribute("aria-disabled") === "true"
    ) {
      return true;
    }
    node = node.parentElement;
  }
  return false;
}

function dispatchCompanionHaptic(host, type = "light") {
  if (!VALID_HAPTIC_TYPES.has(type)) return false;
  if (host?._config?.haptics === false) return false;
  if (host?._pickerPreviewMode) return false;
  if (typeof document !== "undefined" && document.hidden) return false;
  if (typeof window === "undefined") return false;
  if (type === "selection") {
    const now =
      typeof performance !== "undefined" ? performance.now() : Date.now();
    if (now - (host._lastSelectionHaptic || 0) < HAPTIC_SELECTION_THROTTLE_MS) {
      return false;
    }
    host._lastSelectionHaptic = now;
  }
  window.dispatchEvent(new CustomEvent("haptic", { detail: type }));
  return true;
}

function deepClone(value) {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (typeof structuredClone === "function") {
    try {
      return structuredClone(value);
    } catch (_) {
      // Fallback for non-cloneable proxies
    }
  }
  return JSON.parse(JSON.stringify(value));
}

function generateEntityId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function normalizeItemKey(name) {
  return String(name || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function resolveAssetUrl(relativePath, hass = null) {
  const clean = String(relativePath || "").replace(/^\/+/, "");
  if (clean && Object.prototype.hasOwnProperty.call(INLINE_ASSETS, clean)) {
    return INLINE_ASSETS[clean];
  }

  try {
    if (
      typeof import.meta !== "undefined" &&
      import.meta.url &&
      /^https?:/i.test(import.meta.url) &&
      /\/(?:hacsfiles|local\/community|[a-z0-9_]+_static)\//i.test(import.meta.url)
    ) {
      const moduleDir = new URL("./", import.meta.url);
      return clean
        ? new URL(`assets/${clean}`, moduleDir).href
        : new URL("assets", moduleDir).href;
    }
  } catch (_) {
    // Ignore invalid module URLs
  }

  const canonicalPath = clean ? `${ASSET_BASE_URL}/${clean}` : ASSET_BASE_URL;
  if (typeof hass?.hassUrl === "function") {
    try {
      return hass.hassUrl(canonicalPath);
    } catch (_) {
      // Fall through
    }
  }
  if (typeof hass?.auth?.data?.hassUrl === "string" && hass.auth.data.hassUrl.length > 0) {
    try {
      return new URL(canonicalPath, hass.auth.data.hassUrl).href;
    } catch (_) {
      // Fall through
    }
  }
  try {
    if (typeof import.meta !== "undefined" && /^https?:/i.test(import.meta.url || "")) {
      return new URL(canonicalPath, import.meta.url).href;
    }
  } catch (_) {
    // Ignore blob URLs
  }
  return canonicalPath;
}

function formatPurchaseDate(ts, hass = null) {
  const num = Number(ts);
  if (!Number.isFinite(num) || num <= 0) {
    return null;
  }
  const dt = new Date(num);
  if (Number.isNaN(dt.getTime())) {
    return null;
  }
  const locale =
    (typeof hass?.locale?.language === "string" && hass.locale.language.trim()) ||
    (typeof navigator !== "undefined" && navigator.language) ||
    "en-US";
  try {
    return new Intl.DateTimeFormat(locale, {
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(dt);
  } catch (_) {
    return dt.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  }
}

function formatShortBucketDate(ts, mode, hass = null) {
  const dt = new Date(ts);
  const locale =
    (typeof hass?.locale?.language === "string" && hass.locale.language.trim()) ||
    (typeof navigator !== "undefined" && navigator.language) ||
    "en-US";
  try {
    if (mode === "month") {
      return new Intl.DateTimeFormat(locale, {
        month: "short",
        year: "2-digit",
      }).format(dt);
    }
    return new Intl.DateTimeFormat(locale, {
      month: "short",
      day: "numeric",
    }).format(dt);
  } catch (_) {
    return `${dt.getMonth() + 1}/${dt.getDate()}`;
  }
}

function toLocalDateInputValue(ts) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function parseLocalDateInputBounds(startStr, endStr) {
  const now = Date.now();
  const parseParts = (raw) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(raw || "").trim());
    if (!m) return null;
    return {
      y: Number(m[1]),
      mo: Number(m[2]) - 1,
      d: Number(m[3]),
    };
  };
  const s = parseParts(startStr);
  const e = parseParts(endStr);
  let startMs = s
    ? new Date(s.y, s.mo, s.d, 0, 0, 0, 0).getTime()
    : now - 29 * DAY_MS;
  let endMs = e
    ? new Date(e.y, e.mo, e.d, 23, 59, 59, 999).getTime()
    : now;
  if (startMs > endMs) {
    const tmp = startMs;
    startMs = new Date(
      new Date(endMs).getFullYear(),
      new Date(endMs).getMonth(),
      new Date(endMs).getDate(),
      0,
      0,
      0,
      0
    ).getTime();
    endMs = new Date(
      new Date(tmp).getFullYear(),
      new Date(tmp).getMonth(),
      new Date(tmp).getDate(),
      23,
      59,
      59,
      999
    ).getTime();
  }
  return { startMs, endMs };
}

function getEventShopperKey(ev) {
  if (!ev || typeof ev !== "object") return null;
  if (ev.user_id) return `uid:${ev.user_id}`;
  if (ev.user_name) return `name:${ev.user_name}`;
  return null;
}

function computeRepeatCadenceDays(events) {
  if (!Array.isArray(events) || events.length < 2) return null;
  const sortedTs = events
    .map((ev) => Number(ev?.ts || 0))
    .filter((ts) => Number.isFinite(ts) && ts > 0)
    .sort((a, b) => a - b);
  if (sortedTs.length < 2) return null;

  const distinctVisits = [sortedTs[0]];
  for (let i = 1; i < sortedTs.length; i += 1) {
    if (sortedTs[i] - distinctVisits[distinctVisits.length - 1] >= SAME_TRIP_MERGE_MS) {
      distinctVisits.push(sortedTs[i]);
    }
  }
  if (distinctVisits.length < 2) return null;

  const gaps = [];
  for (let i = 1; i < distinctVisits.length; i += 1) {
    const gapDays = (distinctVisits[i] - distinctVisits[i - 1]) / DAY_MS;
    if (gapDays >= 1) {
      gaps.push(gapDays);
    }
  }
  if (gaps.length === 0) return null;
  gaps.sort((a, b) => a - b);
  const mid = Math.floor(gaps.length / 2);
  const median =
    gaps.length % 2 === 1 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;
  return Math.min(180, Math.max(2, Math.round(median)));
}

function normalizePurchaseEvents(rawPurchases, fallbackLastPurchased = null) {
  const purchases = [];
  const seenPairs = new Set();
  if (Array.isArray(rawPurchases)) {
    for (const rawEv of rawPurchases) {
      if (!rawEv || typeof rawEv !== "object") continue;
      const ts = Number(rawEv.ts);
      if (!Number.isFinite(ts) || ts <= 0) continue;
      const roundedTs = Math.round(ts);
      const chkId =
        String(rawEv.checkout_id || "").trim() || `chk_${roundedTs.toString(16)}`;
      const pairKey = `${chkId}:${roundedTs}`;
      if (seenPairs.has(pairKey)) continue;
      seenPairs.add(pairKey);
      const rawQty = String(rawEv.quantity ?? "").trim();
      const rawUid = rawEv.user_id ? String(rawEv.user_id).trim() : "";
      purchases.push({
        checkout_id: chkId,
        ts: roundedTs,
        store_id: String(rawEv.store_id || "").trim(),
        store_name: String(rawEv.store_name || "").trim(),
        quantity: rawQty.length > 0 ? rawQty : "1",
        user_id: rawUid.length > 0 ? rawUid : null,
        user_name: String(rawEv.user_name || "").trim(),
      });
    }
  }
  if (
    purchases.length === 0 &&
    fallbackLastPurchased !== null &&
    fallbackLastPurchased !== undefined
  ) {
    const fb = Number(fallbackLastPurchased);
    if (Number.isFinite(fb) && fb > 0) {
      const roundedFb = Math.round(fb);
      purchases.push({
        checkout_id: `legacy_${roundedFb.toString(16)}`,
        ts: roundedFb,
        store_id: "",
        store_name: "",
        quantity: "1",
        user_id: null,
        user_name: "",
      });
    }
  }
  purchases.sort((a, b) => a.ts - b.ts);
  const capped =
    purchases.length > MAX_PURCHASE_EVENTS_PER_ITEM
      ? purchases.slice(-MAX_PURCHASE_EVENTS_PER_ITEM)
      : purchases;
  const lastPurchased = capped.length > 0 ? capped[capped.length - 1].ts : null;
  return { purchases: capped, lastPurchased };
}

function cloneStarterDefaultAisles() {
  return Object.entries(DEFAULT_AISLE_LABELS).map(([id, name]) => ({
    id,
    name,
    is_default: true,
  }));
}

function createStarterFallbackState() {
  const now = Date.now();
  return {
    schema_version: 1,
    lists: [
      {
        id: "store_trader_joes",
        name: "Trader Joe's",
        icon: "mdi:shopping-outline",
        owner_id: null,
        owner_name: "Household",
        shared_user_ids: [],
        visible_aisles: cloneStarterDefaultAisles(),
        hidden_aisles: [],
        items: [
          {
            id: "item_tj_1",
            name: "Avocados",
            description: "2 ripe + 1 firm",
            quantity: "3",
            aisle_id: "produce",
            image: null,
            checked: false,
          },
          {
            id: "item_tj_2",
            name: "Honeycrisp Apples",
            description: "",
            quantity: "1.5 lb",
            aisle_id: "produce",
            image: null,
            checked: false,
          },
          {
            id: "item_tj_3",
            name: "Sourdough Bread",
            description: "Sliced boule",
            quantity: "1",
            aisle_id: "bakery",
            image: null,
            checked: false,
          },
          {
            id: "item_tj_4",
            name: "Greek Yogurt",
            description: "Plain whole milk",
            quantity: "2",
            aisle_id: "dairy-eggs",
            image: null,
            checked: false,
          },
          {
            id: "item_tj_5",
            name: "Organic Pasture Eggs",
            description: "Brown dozen",
            quantity: "1",
            aisle_id: "dairy-eggs",
            image: null,
            checked: true,
          },
        ],
      },
      {
        id: "store_costco",
        name: "Costco Wholesale",
        icon: "mdi:cart-outline",
        owner_id: null,
        owner_name: "Household",
        shared_user_ids: [],
        visible_aisles: cloneStarterDefaultAisles(),
        hidden_aisles: [],
        items: [
          {
            id: "item_co_1",
            name: "Wild Salmon Fillets",
            description: "Skin-on portions",
            quantity: "2 lb",
            aisle_id: "meat-seafood",
            image: null,
            checked: false,
          },
          {
            id: "item_co_2",
            name: "Extra Virgin Olive Oil",
            description: "Cold pressed",
            quantity: "1",
            aisle_id: "pantry",
            image: null,
            checked: false,
          },
          {
            id: "item_co_3",
            name: "Paper Towels",
            description: "12-roll pack",
            quantity: "1",
            aisle_id: "household",
            image: null,
            checked: false,
          },
        ],
      },
      {
        id: "store_farmers_mkt",
        name: "Farmers Market",
        icon: "mdi:sprout-outline",
        owner_id: null,
        owner_name: "Household",
        shared_user_ids: [],
        visible_aisles: cloneStarterDefaultAisles(),
        hidden_aisles: [],
        items: [
          {
            id: "item_fm_1",
            name: "Heirloom Tomatoes",
            description: "",
            quantity: "4",
            aisle_id: "produce",
            image: null,
            checked: false,
          },
          {
            id: "item_fm_2",
            name: "Local Wildflower Honey",
            description: "Glass jar",
            quantity: "1",
            aisle_id: "pantry",
            image: null,
            checked: false,
          },
        ],
      },
    ],
    history: [
      {
        key: "avocados",
        name: "Avocados",
        default_aisle_id: "produce",
        store_aisle_overrides: {},
        last_description: "2 ripe + 1 firm",
        last_quantity: "3",
        image: null,
        last_used: now - DAY_MS * 2,
        last_purchased: now - DAY_MS * 2,
        purchases: [
          { checkout_id: "seed_trip_a", ts: now - DAY_MS * 44, store_id: "store_trader_joes", store_name: "Trader Joe's", quantity: "3", user_id: "local_user", user_name: "Household" },
          { checkout_id: "seed_trip_c", ts: now - DAY_MS * 20, store_id: "store_trader_joes", store_name: "Trader Joe's", quantity: "3", user_id: "local_user", user_name: "Household" },
          { checkout_id: "seed_trip_e", ts: now - DAY_MS * 10, store_id: "store_trader_joes", store_name: "Trader Joe's", quantity: "3", user_id: "local_user", user_name: "Household" },
          { checkout_id: "seed_trip_g", ts: now - DAY_MS * 2, store_id: "store_trader_joes", store_name: "Trader Joe's", quantity: "3", user_id: "local_user", user_name: "Household" },
        ],
      },
      {
        key: "oat milk",
        name: "Oat Milk",
        default_aisle_id: "dairy-eggs",
        store_aisle_overrides: {},
        last_description: "Unsweetened",
        last_quantity: "2",
        image: null,
        last_used: now - DAY_MS * 11,
        last_purchased: now - DAY_MS * 11,
        purchases: [
          { checkout_id: "seed_trip_a", ts: now - DAY_MS * 44, store_id: "store_trader_joes", store_name: "Trader Joe's", quantity: "2", user_id: "local_user", user_name: "Household" },
          { checkout_id: "seed_trip_b", ts: now - DAY_MS * 33, store_id: "store_trader_joes", store_name: "Trader Joe's", quantity: "2", user_id: "local_user", user_name: "Household" },
          { checkout_id: "seed_trip_c", ts: now - DAY_MS * 21, store_id: "store_trader_joes", store_name: "Trader Joe's", quantity: "2", user_id: "local_user", user_name: "Household" },
          { checkout_id: "seed_trip_e", ts: now - DAY_MS * 11, store_id: "store_trader_joes", store_name: "Trader Joe's", quantity: "2", user_id: "local_user", user_name: "Household" },
        ],
      },
      {
        key: "sourdough bread",
        name: "Sourdough Bread",
        default_aisle_id: "bakery",
        store_aisle_overrides: {},
        last_description: "Sliced boule",
        last_quantity: "1",
        image: null,
        last_used: now - DAY_MS * 9,
        last_purchased: now - DAY_MS * 9,
        purchases: [
          { checkout_id: "seed_trip_c", ts: now - DAY_MS * 17, store_id: "store_trader_joes", store_name: "Trader Joe's", quantity: "1", user_id: "local_user", user_name: "Household" },
          { checkout_id: "seed_trip_e", ts: now - DAY_MS * 9, store_id: "store_trader_joes", store_name: "Trader Joe's", quantity: "1", user_id: "local_user", user_name: "Household" },
        ],
      },
      {
        key: "sparkling water",
        name: "Sparkling Water",
        default_aisle_id: "beverages",
        store_aisle_overrides: {},
        last_description: "12-pack cans",
        last_quantity: "2",
        image: null,
        last_used: now - DAY_MS * 6,
        last_purchased: now - DAY_MS * 6,
        purchases: [
          { checkout_id: "seed_trip_b", ts: now - DAY_MS * 34, store_id: "store_costco", store_name: "Costco Wholesale", quantity: "2", user_id: "local_user", user_name: "Household" },
          { checkout_id: "seed_trip_d", ts: now - DAY_MS * 19, store_id: "store_costco", store_name: "Costco Wholesale", quantity: "2", user_id: "local_user", user_name: "Household" },
          { checkout_id: "seed_trip_f", ts: now - DAY_MS * 6, store_id: "store_costco", store_name: "Costco Wholesale", quantity: "2", user_id: "local_user", user_name: "Household" },
        ],
      },
      {
        key: "coffee beans",
        name: "Coffee Beans",
        default_aisle_id: "beverages",
        store_aisle_overrides: {},
        last_description: "Medium roast whole bean",
        last_quantity: "1",
        image: null,
        last_used: now - DAY_MS * 16,
        last_purchased: now - DAY_MS * 16,
        purchases: [
          { checkout_id: "seed_trip_b", ts: now - DAY_MS * 30, store_id: "store_costco", store_name: "Costco Wholesale", quantity: "1", user_id: "local_user", user_name: "Household" },
          { checkout_id: "seed_trip_d", ts: now - DAY_MS * 16, store_id: "store_costco", store_name: "Costco Wholesale", quantity: "1", user_id: "local_user", user_name: "Household" },
        ],
      },
      {
        key: "bulgogi mandu",
        name: "Bulgogi Mandu",
        default_aisle_id: "frozen",
        store_aisle_overrides: {},
        last_description: "",
        last_quantity: "2",
        image: null,
        last_used: now - DAY_MS * 15,
        last_purchased: now - DAY_MS * 15,
        purchases: [
          { checkout_id: "seed_trip_c", ts: now - DAY_MS * 27, store_id: "store_trader_joes", store_name: "Trader Joe's", quantity: "2", user_id: "local_user", user_name: "Household" },
          { checkout_id: "seed_trip_d", ts: now - DAY_MS * 15, store_id: "store_trader_joes", store_name: "Trader Joe's", quantity: "2", user_id: "local_user", user_name: "Household" },
        ],
      },
      {
        key: "boneless chicken thighs",
        name: "Boneless Chicken Thighs",
        default_aisle_id: "meat-seafood",
        store_aisle_overrides: {},
        last_description: "",
        last_quantity: "1.5 lb",
        image: null,
        last_used: now - DAY_MS * 5,
        last_purchased: now - DAY_MS * 5,
        purchases: [
          { checkout_id: "seed_trip_f", ts: now - DAY_MS * 5, store_id: "store_costco", store_name: "Costco Wholesale", quantity: "1.5 lb", user_id: "local_user", user_name: "Household" },
        ],
      },
    ],
  };
}

function normalizeHistoryState(raw) {
  if (!raw || typeof raw !== "object") {
    return { lists: [], history: [] };
  }
  const lists = Array.isArray(raw.lists)
    ? raw.lists
        .filter((s) => s && s.id)
        .map((s) => {
          const aisleNames = {};
          for (const arr of [s.visible_aisles, s.hidden_aisles]) {
            if (Array.isArray(arr)) {
              for (const a of arr) {
                if (a && a.id && a.name) {
                  aisleNames[String(a.id)] = String(a.name).trim();
                }
              }
            }
          }
          const activeItemKeys = new Set();
          const rawItems = Array.isArray(s.items) ? s.items : [];
          for (const it of rawItems) {
            if (it && typeof it.name === "string" && !it.checked) {
              const ik = normalizeItemKey(it.name);
              if (ik) activeItemKeys.add(ik);
            }
          }
          return {
            id: String(s.id),
            name: String(s.name || "Store").trim() || "Store",
            aisleNames,
            activeItemKeys,
          };
        })
    : [];
  const history = Array.isArray(raw.history)
    ? raw.history
        .filter((h) => h && typeof h.name === "string" && h.name.trim().length > 0)
        .map((h) => {
          const cleanName = h.name.trim();
          const { purchases, lastPurchased } = normalizePurchaseEvents(
            h.purchases,
            h.last_purchased
          );
          const overrides = {};
          if (h.store_aisle_overrides && typeof h.store_aisle_overrides === "object") {
            for (const [sid, aid] of Object.entries(h.store_aisle_overrides)) {
              if (sid && aid) {
                overrides[String(sid)] = String(aid);
              }
            }
          }
          return {
            key: normalizeItemKey(h.key || cleanName),
            name: cleanName,
            default_aisle_id: String(h.default_aisle_id || "uncategorized"),
            store_aisle_overrides: overrides,
            last_quantity: String(h.last_quantity || "1").trim() || "1",
            last_purchased: lastPurchased,
            purchases,
          };
        })
    : [];
  return { lists, history };
}

function getStorageKey(cardId) {
  return `${STORAGE_PREFIX}_${cardId || "default"}`;
}

function readLocalConfigOverride(cardId) {
  try {
    const raw = window.localStorage.getItem(getStorageKey(cardId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch (_) {
    return null;
  }
}

function writeLocalConfigOverride(cardId, config) {
  try {
    window.localStorage.setItem(getStorageKey(cardId), JSON.stringify(config));
  } catch (_) {
    // Ignore storage quota limits
  }
}

function clearLocalConfigOverride(cardId) {
  try {
    window.localStorage.removeItem(getStorageKey(cardId));
  } catch (_) {
    // Ignore storage errors
  }
}

function readLocalUserPrefs(userId) {
  try {
    const raw = window.localStorage.getItem(`${USER_PREFS_KEY}_${userId || "local_user"}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch (_) {
    return null;
  }
}

function writeLocalUserPrefs(userId, prefs) {
  try {
    window.localStorage.setItem(
      `${USER_PREFS_KEY}_${userId || "local_user"}`,
      JSON.stringify(prefs)
    );
  } catch (_) {
    // Ignore storage errors
  }
}

function stripImageAuthSig(rawImg) {
  if (!rawImg || typeof rawImg !== "object") return null;
  const rawUrl = String(rawImg.url || "").trim();
  const rawId = rawImg.image_id ? String(rawImg.image_id).trim() : null;
  if (!rawUrl && !rawId) return null;
  let cleanUrl = rawUrl;
  if (cleanUrl.includes("/api/aisle_flow/image/")) {
    cleanUrl = cleanUrl.split("?", 1)[0];
  }
  return {
    url: cleanUrl || (rawId ? `/api/aisle_flow/image/${rawId}` : ""),
    image_id: rawId || null,
  };
}

function stripAuthSigFromState(rawState) {
  if (!rawState || typeof rawState !== "object") {
    return { schema_version: 5, lists: [], history: [] };
  }
  const cloned = deepClone(rawState);
  if (Array.isArray(cloned.lists)) {
    for (const s of cloned.lists) {
      if (s && Array.isArray(s.items)) {
        for (const it of s.items) {
          if (it && it.image) {
            it.image = stripImageAuthSig(it.image);
          }
        }
      }
    }
  }
  if (Array.isArray(cloned.history)) {
    for (const h of cloned.history) {
      if (h && h.image) {
        h.image = stripImageAuthSig(h.image);
      }
    }
  }
  return cloned;
}

function readCachedUserState(userId) {
  if (!userId) return null;
  try {
    const raw = window.localStorage.getItem(`${USER_STATE_CACHE_PREFIX}_${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const storeData = parsed?.storeData || parsed?.store_data || null;
    if (!storeData) return null;
    return {
      storeData,
      globalSettings:
        parsed?.globalSettings && typeof parsed.globalSettings === "object"
          ? parsed.globalSettings
          : null,
      cardSettings:
        parsed?.cardSettings && typeof parsed.cardSettings === "object"
          ? parsed.cardSettings
          : null,
    };
  } catch (_) {
    return null;
  }
}

function writeCachedUserState(
  userId,
  storeData,
  globalSettings = null,
  cardSettings = null
) {
  const clean = String(userId || "").trim();
  if (!clean || clean === "local_user" || !storeData || typeof storeData !== "object") {
    return;
  }
  try {
    const sanitized = stripAuthSigFromState(storeData);
    const compactPayload = {
      updated_at: Date.now(),
      storeData: {
        schema_version: 5,
        lists: Array.isArray(sanitized.lists) ? sanitized.lists : [],
        history: Array.isArray(sanitized.history) ? sanitized.history : [],
      },
      globalSettings: globalSettings ? deepClone(globalSettings) : null,
      cardSettings: cardSettings ? deepClone(cardSettings) : null,
    };
    window.localStorage.setItem(
      `${USER_STATE_CACHE_PREFIX}_${clean}`,
      JSON.stringify(compactPayload)
    );
  } catch (_) {
    // Ignore storage quota limits
  }
}

function readSandboxFallbackStore() {
  try {
    const raw = window.localStorage.getItem(SANDBOX_STORE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch (_) {
    return null;
  }
}

function writeSandboxFallbackStore(data) {
  try {
    window.localStorage.setItem(SANDBOX_STORE_KEY, JSON.stringify(data));
  } catch (_) {
    // Ignore storage quota limits
  }
}

function readSessionLastUserId() {
  try {
    return window.sessionStorage.getItem(SESSION_LAST_UID_KEY) || null;
  } catch (_) {
    return null;
  }
}

function sanitizeCardConfig(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const validRanges = new Set(RANGE_OPTIONS.map((r) => r.value));
  const defaultRange = validRanges.has(src.default_range)
    ? src.default_range
    : DEFAULT_CONFIG.default_range;
  const defaultChartMode = normalizeChartMode(src.default_chart_mode);
  const heightMode = ["auto", "fullscreen", "fixed"].includes(src.height_mode)
    ? src.height_mode
    : "auto";
  const rawHeight = Number(src.card_height);
  const cardHeight = Number.isFinite(rawHeight)
    ? Math.min(900, Math.max(320, Math.round(rawHeight)))
    : DEFAULT_CONFIG.card_height;
  const rawMaxBars = Number(src.max_bars);
  const maxBars = Number.isFinite(rawMaxBars)
    ? Math.min(50, Math.max(5, Math.round(rawMaxBars)))
    : DEFAULT_CONFIG.max_bars;
  const out = {
    type: `custom:${CARD_TAG}`,
    card_id: src.card_id || null,
    title: typeof src.title === "string" ? src.title : DEFAULT_CONFIG.title,
    show_header:
      src.show_header !== undefined
        ? Boolean(src.show_header)
        : DEFAULT_CONFIG.show_header,
    haptics:
      src.haptics !== undefined ? Boolean(src.haptics) : DEFAULT_CONFIG.haptics,
    height_mode: heightMode,
    card_height: cardHeight,
    compact_density: Boolean(src.compact_density),
    default_range: defaultRange,
    default_chart_mode: defaultChartMode,
    max_bars: maxBars,
  };
  const crev = Number(src.config_rev || 0);
  if (crev > 0) {
    out.config_rev = Math.trunc(crev);
  }
  return out;
}

function extractHistoryFramingSettings(cfg) {
  const clean = sanitizeCardConfig(cfg);
  const out = {};
  for (const k of HISTORY_FRAMING_KEYS) {
    out[k] = clean[k];
  }
  return out;
}

function extractHistoryBaseConfig(rawCfg) {
  const src = rawCfg && typeof rawCfg === "object" ? rawCfg : {};
  const out = {};
  for (const k of HISTORY_FRAMING_KEYS) {
    if (Object.prototype.hasOwnProperty.call(src, k)) {
      out[k] = k === "default_chart_mode" ? normalizeChartMode(src[k]) : src[k];
    }
  }
  const crev = Number(src.config_rev || 0);
  if (crev > 0) {
    out.config_rev = Math.trunc(crev);
  }
  return out;
}

function mergeHistoryCardSettings(rawLovelaceCfg, serverEntry) {
  const base = rawLovelaceCfg && typeof rawLovelaceCfg === "object" ? rawLovelaceCfg : {};
  const out = {};
  if (!serverEntry || typeof serverEntry !== "object" || !serverEntry.settings) {
    return out;
  }
  const lovelaceRev = Number(base.config_rev || 0);
  const entryRev = Number(serverEntry.updated_at || 0);
  if (lovelaceRev > 0 && lovelaceRev >= entryRev) {
    return out;
  }
  const snap =
    serverEntry.base_config && typeof serverEntry.base_config === "object"
      ? serverEntry.base_config
      : {};
  for (const k of HISTORY_FRAMING_KEYS) {
    const rawHas = Object.prototype.hasOwnProperty.call(base, k);
    const snapHas = Object.prototype.hasOwnProperty.call(snap, k);
    const baseVal =
      rawHas && k === "default_chart_mode"
        ? normalizeChartMode(base[k])
        : base[k];
    const snapVal =
      snapHas && k === "default_chart_mode"
        ? normalizeChartMode(snap[k])
        : snap[k];
    const editedInLovelace =
      rawHas !== snapHas || (rawHas && String(baseVal) !== String(snapVal));
    if (
      !editedInLovelace &&
      Object.prototype.hasOwnProperty.call(serverEntry.settings, k)
    ) {
      out[k] =
        k === "default_chart_mode"
          ? normalizeChartMode(serverEntry.settings[k])
          : serverEntry.settings[k];
    }
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* Shared Visual Settings Editor (`aisle-flow-history-editor`)                */
/* -------------------------------------------------------------------------- */

const EDITOR_STYLES = `
  :host {
    display: block;
    box-sizing: border-box;
    color: var(--primary-text-color, #212121);
    font-family: var(--paper-font-body1_-_font-family, inherit);
  }
  :host([data-pinkify="true"]) {
    --primary-color: #ec4899;
    --text-primary-color: #ffffff;
    --primary-text-color: #4a1533;
    --secondary-text-color: #8a3b64;
    --card-background-color: #fff7fb;
    --secondary-background-color: #fce7f3;
    --divider-color: rgba(236, 72, 153, 0.25);
  }
  [hidden] {
    display: none !important;
  }
  .editor-form {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .editor-row {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .editor-row.toggle-row {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    padding: 8px 10px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(0, 0, 0, 0.12));
    background: var(--secondary-background-color, rgba(0, 0, 0, 0.03));
  }
  .editor-label-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .editor-label {
    font-size: 13px;
    font-weight: 600;
    color: var(--primary-text-color, #212121);
  }
  .value-badge {
    font-size: 12px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--secondary-background-color, rgba(3, 169, 244, 0.12));
    background: color-mix(in oklab, var(--primary-color, #03a9f4) 14%, transparent);
    color: var(--primary-color, #03a9f4);
  }
  input[type="text"],
  select {
    width: 100%;
    box-sizing: border-box;
    padding: 8px 10px;
    border-radius: 8px;
    border: 1px solid var(--divider-color, rgba(0, 0, 0, 0.18));
    background: var(--card-background-color, var(--ha-card-background, #ffffff));
    color: var(--primary-text-color, #212121);
    font-size: 13.5px;
    font-family: inherit;
  }
  input[type="range"] {
    width: 100%;
    accent-color: var(--primary-color, #03a9f4);
    cursor: pointer;
  }
  input[type="checkbox"] {
    width: 18px;
    height: 18px;
    accent-color: var(--primary-color, #03a9f4);
    cursor: pointer;
  }
  .reset-btn {
    margin-top: 4px;
    padding: 9px 12px;
    border-radius: 9px;
    border: 1px solid var(--error-color, #db4437);
    background: transparent;
    color: var(--error-color, #db4437);
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    transition: background-color 0.15s ease;
  }
  .reset-btn:hover {
    background: color-mix(in oklab, var(--error-color, #db4437) 10%, transparent);
  }
  button:focus-visible,
  input:focus-visible,
  select:focus-visible {
    outline: 2px solid var(--primary-color, #03a9f4);
    outline-offset: 2px;
  }
`;

class AisleFlowHistoryEditor extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = deepClone(DEFAULT_CONFIG);
    this._rawIncomingConfig = {};
    this._hass = null;
    this._lovelace = null;
    this._domBuilt = false;
    this._hydratedBackendCardId = null;
    this._hapticsBound = false;
    this._lastSelectionHaptic = 0;
  }

  set hass(hass) {
    this._hass = hass;
    this._hydrateFromBackendIfNeeded();
  }

  get hass() {
    return this._hass;
  }

  set lovelace(lovelace) {
    this._lovelace = lovelace;
  }

  get lovelace() {
    return this._lovelace;
  }

  _initHaptics() {
    if (this._hapticsBound || !this.shadowRoot) return;
    this._hapticsBound = true;
    this.shadowRoot.addEventListener(
      "click",
      (e) => {
        if (e.__forgeHapticHandled) return;
        const path = typeof e.composedPath === "function" ? e.composedPath() : [];
        const el = path.find(
          (n) =>
            (n instanceof HTMLElement || n instanceof SVGElement) &&
            (n.dataset?.haptic || n.getAttribute?.("data-haptic"))
        );
        const type = el?.dataset?.haptic || el?.getAttribute?.("data-haptic");
        if (!el || !type || isHapticTargetDisabled(el)) return;
        e.__forgeHapticHandled = true;
        this._haptic(type);
      },
      { capture: true }
    );
  }

  _haptic(type = "light") {
    return dispatchCompanionHaptic(this, type);
  }

  connectedCallback() {
    if (!this._domBuilt) {
      this._buildDom();
    }
    this._syncControlValues();
    this._hydrateFromBackendIfNeeded();
  }

  setConfig(config) {
    const cloned = deepClone(config || {});
    this._rawIncomingConfig = deepClone(cloned);
    const cardId = cloned.card_id || this._config?.card_id || null;
    this._config = {
      ...sanitizeCardConfig({
        ...deepClone(DEFAULT_CONFIG),
        ...cloned,
      }),
      card_id: cardId,
    };
    if (!this._domBuilt) {
      this._buildDom();
    }
    this._syncControlValues();
    this._hydrateFromBackendIfNeeded();
  }

  async _hydrateFromBackendIfNeeded() {
    if (
      this.dataset?.liveDrawer === "true" ||
      typeof this._hass?.callWS !== "function"
    ) {
      return;
    }
    const cardId = this._config?.card_id || "default";
    if (this._hydratedBackendCardId === cardId) {
      return;
    }
    this._hydratedBackendCardId = cardId;
    try {
      const state = await this._hass.callWS({ type: "aisle_flow/get_state" });
      if (!state || typeof state !== "object") return;
      const slotKey = `${CARD_TAG}:${cardId}`;
      const framingOverlay = mergeHistoryCardSettings(
        this._rawIncomingConfig,
        state.card_settings?.[slotKey]
      );
      if (Object.keys(framingOverlay).length > 0) {
        this._config = sanitizeCardConfig({
          ...this._config,
          ...framingOverlay,
          card_id: this._config.card_id,
        });
        this._syncControlValues();
      }
    } catch (_) {
      // Standalone mode or integration not yet loaded
    }
  }

  _buildDom() {
    this._domBuilt = true;
    const styleEl = document.createElement("style");
    styleEl.textContent = EDITOR_STYLES;

    const form = document.createElement("div");
    form.className = "editor-form";

    for (const field of EDITOR_SCHEMA) {
      if (field.type === "boolean") {
        const row = document.createElement("label");
        row.className = "editor-row toggle-row";
        const lbl = document.createElement("span");
        lbl.className = "editor-label";
        lbl.textContent = field.label;
        const input = document.createElement("input");
        input.type = "checkbox";
        input.dataset.key = field.key;
        if (field.key !== "haptics") {
          input.dataset.haptic = "light";
        }
        input.addEventListener("change", () => {
          this._emitChange({ [field.key]: input.checked });
          if (field.key === "haptics" && input.checked) {
            this._haptic("light");
          }
        });
        row.append(lbl, input);
        form.appendChild(row);
      } else if (field.type === "range") {
        const row = document.createElement("div");
        row.className = "editor-row";
        const top = document.createElement("div");
        top.className = "editor-label-row";
        const lbl = document.createElement("span");
        lbl.className = "editor-label";
        lbl.textContent = field.label;
        const badge = document.createElement("span");
        badge.className = "value-badge";
        badge.dataset.badgeFor = field.key;
        top.append(lbl, badge);

        const slider = document.createElement("input");
        slider.type = "range";
        slider.min = String(field.min);
        slider.max = String(field.max);
        slider.step = String(field.step || 1);
        slider.dataset.key = field.key;
        const onRangeInput = () => {
          const val = Number(slider.value);
          badge.textContent = `${val}${field.unit || ""}`;
          if (String(val) !== slider.dataset.lastStepVal) {
            slider.dataset.lastStepVal = String(val);
            this._haptic("selection");
          }
          this._emitChange({ [field.key]: val });
        };
        slider.addEventListener("input", onRangeInput);
        slider.addEventListener("change", onRangeInput);
        row.append(top, slider);
        form.appendChild(row);
      } else if (field.type === "select") {
        const row = document.createElement("div");
        row.className = "editor-row";
        const lbl = document.createElement("span");
        lbl.className = "editor-label";
        lbl.textContent = field.label;
        const select = document.createElement("select");
        select.dataset.key = field.key;
        for (const optDef of field.options) {
          const opt = document.createElement("option");
          opt.value = optDef.value;
          opt.textContent = optDef.label;
          select.appendChild(opt);
        }
        select.addEventListener("change", () => {
          this._haptic("selection");
          this._emitChange({ [field.key]: select.value });
        });
        row.append(lbl, select);
        form.appendChild(row);
      } else {
        const row = document.createElement("div");
        row.className = "editor-row";
        const lbl = document.createElement("span");
        lbl.className = "editor-label";
        lbl.textContent = field.label;
        const input = document.createElement("input");
        input.type = "text";
        input.placeholder = field.placeholder || "";
        input.dataset.key = field.key;
        const onTextChange = () => {
          this._emitChange({ [field.key]: input.value });
        };
        input.addEventListener("input", onTextChange);
        input.addEventListener("change", onTextChange);
        row.append(lbl, input);
        form.appendChild(row);
      }
    }

    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "reset-btn";
    resetBtn.dataset.role = "reset-defaults";
    resetBtn.dataset.haptic = "heavy";
    resetBtn.textContent = "Reset to Defaults";
    resetBtn.addEventListener("click", () => {
      const preservedId = this._config?.card_id || null;
      const resetCfg = {
        ...deepClone(DEFAULT_CONFIG),
        card_id: preservedId,
        ...(this.dataset?.liveDrawer !== "true" ? { config_rev: Date.now() } : {}),
      };
      if (preservedId) {
        clearLocalConfigOverride(preservedId);
      }
      this._config = resetCfg;
      this._syncControlValues();
      this.dispatchEvent(
        new CustomEvent("config-changed", {
          detail: { config: deepClone(resetCfg) },
          bubbles: true,
          composed: true,
        })
      );
    });
    form.appendChild(resetBtn);

    this.shadowRoot.replaceChildren(styleEl, form);
    this._initHaptics();
  }

  _syncControlValues() {
    if (!this._domBuilt || !this.shadowRoot) return;
    for (const field of EDITOR_SCHEMA) {
      const el = this.shadowRoot.querySelector(`[data-key="${field.key}"]`);
      if (!el) continue;
      const val =
        field.key === "default_chart_mode"
          ? normalizeChartMode(this._config[field.key])
          : this._config[field.key];
      if (field.type === "boolean") {
        el.checked = Boolean(val);
      } else if (field.type === "range") {
        if (this.shadowRoot.activeElement !== el) {
          el.value = String(val);
          el.dataset.lastStepVal = String(val ?? "");
        }
        const badge = this.shadowRoot.querySelector(`[data-badge-for="${field.key}"]`);
        if (badge) {
          badge.textContent = `${val}${field.unit || ""}`;
        }
      } else if (field.type === "select") {
        if (this.shadowRoot.activeElement !== el) {
          el.value = String(val);
        }
      } else if (this.shadowRoot.activeElement !== el) {
        el.value = String(val ?? "");
      }
    }
  }

  _emitChange(patch) {
    const updatedConfig = sanitizeCardConfig({
      ...this._config,
      ...patch,
      card_id: this._config?.card_id || null,
      ...(this.dataset?.liveDrawer !== "true" ? { config_rev: Date.now() } : {}),
    });
    this._config = updatedConfig;
    if (updatedConfig.card_id) {
      clearLocalConfigOverride(updatedConfig.card_id);
    }
    this.dispatchEvent(
      new CustomEvent("config-changed", {
        detail: { config: deepClone(updatedConfig) },
        bubbles: true,
        composed: true,
      })
    );
  }
}

/* -------------------------------------------------------------------------- */
/* Main Custom Card (`aisle-flow-history`)                                    */
/* -------------------------------------------------------------------------- */

const CARD_STYLES = `
  :host {
    display: block;
    box-sizing: border-box;
    --afh-accent: var(--primary-color, #03a9f4);
    --afh-on-accent: var(--text-primary-color, #ffffff);
    --afh-bg: var(--ha-card-background, var(--card-background-color, #ffffff));
    --afh-surface: var(--secondary-background-color, rgba(127, 127, 127, 0.08));
    --afh-text: var(--primary-text-color, #212121);
    --afh-muted: var(--secondary-text-color, #727272);
    --afh-disabled: var(--disabled-text-color, #bdbdbd);
    --afh-border: var(--ha-card-border-color, var(--divider-color, rgba(0, 0, 0, 0.12)));
    --afh-icon: var(--state-icon-color, #44739e);
    --afh-success: var(--success-color, #43a047);
    --afh-warning: var(--warning-color, #ffa600);
    --afh-error: var(--error-color, #db4437);
    color: var(--afh-text);
  }
  :host([data-pinkify="true"]) {
    color-scheme: light;
    --primary-color: #ec4899;
    --text-primary-color: #ffffff;
    --afh-accent: #ec4899;
    --afh-on-accent: #ffffff;
    --afh-bg: #fff7fb;
    --afh-surface: #fce7f3;
    --afh-text: #4a1533;
    --afh-muted: #8a3b64;
    --afh-border: rgba(236, 72, 153, 0.24);
    --afh-icon: #db2777;
  }
  ha-card {
    position: relative;
    overflow: hidden;
    background: var(--afh-bg);
    color: var(--afh-text);
    border-radius: var(--ha-card-border-radius, 12px);
    border: 1px solid var(--afh-border);
    box-sizing: border-box;
  }
  :host([data-pinkify="true"]) ha-card {
    background: linear-gradient(160deg, #fff5f9 0%, #fff8fc 52%, #faf0ff 100%);
  }
  :host([data-fullscreen="true"]) ha-card {
    border-radius: 0;
    border: none;
  }
  .viewport {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: var(--afh-card-height, 540px);
    box-sizing: border-box;
    overflow: hidden;
  }
  :host([data-fullscreen="true"]) .viewport {
    height: calc(100vh - var(--header-height, 0px));
    height: calc(100dvh - var(--header-height, 0px));
  }
  ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  [hidden] {
    display: none !important;
  }

  /* Zero-Lag Card Picker Static Preview */
  .picker-preview {
    display: none;
    height: 180px;
    padding: 14px 16px;
    box-sizing: border-box;
    flex-direction: column;
    justify-content: space-between;
    gap: 10px;
    background: var(--afh-bg);
  }
  :host([data-picker-preview="true"]) .picker-preview {
    display: flex;
  }
  :host([data-picker-preview="true"]) .viewport,
  :host([data-picker-preview="true"]) .drawer-backdrop,
  :host([data-picker-preview="true"]) .settings-drawer {
    display: none !important;
  }
  .picker-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .picker-title {
    font-size: 14px;
    font-weight: 700;
    color: var(--afh-text);
  }
  .picker-pill {
    font-size: 11px;
    font-weight: 600;
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--afh-surface);
    background: color-mix(in oklab, var(--afh-accent) 14%, transparent);
    color: var(--afh-accent);
  }
  .picker-insights {
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .picker-trend-row {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 11.5px;
    font-weight: 600;
    color: var(--afh-text);
  }
  .picker-trend-label {
    width: 84px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    flex-shrink: 0;
  }
  .picker-trend-track {
    flex: 1;
    height: 7px;
    border-radius: 999px;
    background: var(--afh-surface);
    overflow: hidden;
  }
  .picker-trend-fill {
    height: 100%;
    border-radius: 999px;
    background: var(--afh-accent);
  }
  .picker-trend-delta {
    font-size: 10.5px;
    font-weight: 700;
    color: var(--afh-success);
    flex-shrink: 0;
  }
  .picker-rows {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 11px;
    color: var(--afh-muted);
  }

  /* Header & MDI View Switcher */
  .topbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 8px 10px 7px;
    border-bottom: 1px solid var(--afh-border);
    flex-shrink: 0;
  }
  .topbar-left {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    flex: 1;
  }
  .topbar-icon {
    width: 26px;
    height: 26px;
    border-radius: 7px;
    background: var(--afh-surface);
    background: color-mix(in oklab, var(--afh-accent) 14%, transparent);
    color: var(--afh-accent);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .topbar-icon ha-icon {
    --mdc-icon-size: 16px;
  }
  .topbar-title {
    font-size: 14.5px;
    font-weight: 700;
    color: var(--afh-text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .topbar-right {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }
  .mode-toggle {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 2px;
    border-radius: 9px;
    border: 1px solid var(--afh-border);
    background: var(--afh-surface);
  }
  .mode-btn {
    appearance: none;
    width: 29px;
    height: 28px;
    padding: 0;
    border: none;
    border-radius: 7px;
    background: transparent;
    color: var(--afh-muted);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .mode-btn ha-icon {
    --mdc-icon-size: 17px;
  }
  .mode-btn:hover {
    color: var(--afh-text);
    background: color-mix(in oklab, var(--afh-text) 7%, transparent);
  }
  .mode-btn[data-active="true"] {
    background: var(--afh-accent);
    color: var(--afh-on-accent);
  }
  .settings-gear-btn {
    appearance: none;
    width: 34px;
    height: 34px;
    padding: 0;
    border-radius: 9px;
    border: none;
    background: transparent;
    color: var(--afh-muted);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: background-color 0.15s ease, color 0.15s ease;
  }
  .settings-gear-btn:hover,
  .settings-gear-btn:focus-visible {
    color: var(--afh-text);
    background: color-mix(in oklab, var(--afh-text) 8%, transparent);
  }

  .controls-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 7px 12px;
    border-bottom: 1px solid var(--afh-border);
    background: var(--afh-surface);
    background: color-mix(in oklab, var(--afh-surface) 60%, transparent);
    flex-shrink: 0;
  }
  .range-pills {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px;
  }
  .range-pill {
    appearance: none;
    min-height: 28px;
    min-width: 32px;
    border: 1px solid var(--afh-border);
    background: var(--afh-bg);
    color: var(--afh-muted);
    font-size: 11.5px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    padding: 3px 8px;
    border-radius: 999px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: border-color 0.14s ease, background-color 0.14s ease, color 0.14s ease;
  }
  .range-pill ha-icon {
    --mdc-icon-size: 15px;
  }
  .range-pill:hover {
    border-color: var(--afh-accent);
    color: var(--afh-text);
  }
  .range-pill[data-active="true"] {
    border-color: var(--afh-accent);
    background: var(--afh-accent);
    color: var(--afh-on-accent);
  }
  .filter-selects {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .store-select {
    padding: 4px 8px;
    min-height: 28px;
    border-radius: 8px;
    border: 1px solid var(--afh-border);
    background: var(--afh-bg);
    color: var(--afh-text);
    font-size: 12px;
    font-weight: 500;
    max-width: 148px;
  }
  .custom-dates-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 6px 12px;
    border-bottom: 1px solid var(--afh-border);
    background: var(--afh-surface);
    font-size: 12px;
    color: var(--afh-muted);
    flex-shrink: 0;
  }
  .custom-dates-row[hidden] {
    display: none !important;
  }
  .date-field-label {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-weight: 600;
  }
  .date-input {
    padding: 4px 7px;
    border-radius: 7px;
    border: 1px solid var(--afh-border);
    background: var(--afh-bg);
    color: var(--afh-text);
    font-size: 12px;
    font-family: inherit;
  }

  /* Scrollable Content Area */
  .content-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    overscroll-behavior: contain;
    padding: 10px 12px 14px;
    display: flex;
    flex-direction: column;
    gap: 11px;
    box-sizing: border-box;
  }
  .kpi-strip {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    font-size: 11.5px;
    color: var(--afh-muted);
  }
  .kpi-badges {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
  }
  .kpi-badge {
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--afh-surface);
    color: var(--afh-text);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .kpi-badge.accent {
    background: color-mix(in oklab, var(--afh-accent) 14%, transparent);
    color: var(--afh-accent);
  }
  .kpi-window-text {
    font-variant-numeric: tabular-nums;
  }

  /* Insights Frame & Shared Sub-Header */
  .graph-frame {
    border: 1px solid var(--afh-border);
    border-radius: 12px;
    background: var(--afh-surface);
    background: color-mix(in oklab, var(--afh-surface) 45%, var(--afh-bg));
    padding: 10px 11px 9px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    flex-shrink: 0;
  }
  .frame-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 28px;
  }
  .frame-title-group {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    flex-wrap: wrap;
  }
  .frame-title {
    font-size: 12.5px;
    font-weight: 700;
    color: var(--afh-text);
    letter-spacing: 0.01em;
  }
  .frame-filter-chip {
    appearance: none;
    border: 1px solid color-mix(in oklab, var(--afh-accent) 35%, var(--afh-border));
    background: color-mix(in oklab, var(--afh-accent) 12%, transparent);
    color: var(--afh-accent);
    border-radius: 999px;
    padding: 2px 8px;
    font-size: 11px;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    cursor: pointer;
  }
  .frame-filter-chip ha-icon {
    --mdc-icon-size: 13px;
  }
  .sub-icon-toggle {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 2px;
    border-radius: 8px;
    border: 1px solid var(--afh-border);
    background: var(--afh-bg);
    flex-shrink: 0;
  }
  .sub-icon-btn {
    appearance: none;
    width: 28px;
    height: 26px;
    padding: 0;
    border: none;
    border-radius: 6px;
    background: transparent;
    color: var(--afh-muted);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .sub-icon-btn ha-icon {
    --mdc-icon-size: 16px;
  }
  .sub-icon-btn:hover {
    color: var(--afh-text);
  }
  .sub-icon-btn[data-active="true"] {
    background: color-mix(in oklab, var(--afh-accent) 16%, transparent);
    color: var(--afh-accent);
  }
  .frame-legend-inline {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    font-size: 11px;
    font-weight: 600;
    color: var(--afh-muted);
  }
  .legend-key {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .legend-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--afh-accent);
    display: inline-block;
  }
  .legend-dot.trips {
    background: var(--afh-warning);
  }

  .graph-body {
    width: 100%;
    min-width: 0;
  }

  /* View 1: Trending & Staples Horizontal Leaderboard */
  .trending-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .trending-row {
    appearance: none;
    width: 100%;
    padding: 7px 9px;
    border-radius: 9px;
    border: 1px solid var(--afh-border);
    background: var(--afh-bg);
    color: var(--afh-text);
    font: inherit;
    text-align: start;
    display: flex;
    flex-direction: column;
    gap: 5px;
    cursor: pointer;
    box-sizing: border-box;
    transition: border-color 0.14s ease, background-color 0.14s ease;
  }
  .trending-row:hover,
  .trending-row[data-selected="true"] {
    border-color: var(--afh-accent);
  }
  .trending-row-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
  }
  .trending-name-wrap {
    display: flex;
    align-items: baseline;
    gap: 6px;
    min-width: 0;
    flex: 1;
    flex-wrap: wrap;
  }
  .trending-rank {
    font-size: 11px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--afh-muted);
    min-width: 16px;
  }
  .trending-name {
    font-size: 13px;
    font-weight: 600;
    color: var(--afh-text);
    word-break: break-word;
  }
  .trending-aisle {
    font-size: 11px;
    color: var(--afh-muted);
  }
  .trending-metrics {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex-shrink: 0;
  }
  .trend-pill {
    font-size: 10.5px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--afh-surface);
    color: var(--afh-muted);
    white-space: nowrap;
  }
  .trend-pill[data-trend="up"] {
    background: color-mix(in oklab, var(--afh-success) 15%, transparent);
    color: var(--afh-success);
  }
  .trend-pill[data-trend="new"] {
    background: color-mix(in oklab, var(--afh-accent) 15%, transparent);
    color: var(--afh-accent);
  }
  .trend-pill[data-trend="down"] {
    background: color-mix(in oklab, var(--afh-warning) 14%, transparent);
    color: var(--afh-warning);
  }
  .cadence-tag {
    font-size: 10.5px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--afh-muted);
    white-space: nowrap;
  }
  .trending-count {
    font-size: 11.5px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    padding: 1px 7px;
    border-radius: 999px;
    background: color-mix(in oklab, var(--afh-accent) 15%, transparent);
    color: var(--afh-accent);
  }
  .trending-bar-track {
    width: 100%;
    height: 6px;
    border-radius: 999px;
    background: var(--afh-surface);
    overflow: hidden;
  }
  .trending-bar-fill {
    height: 100%;
    border-radius: 999px;
    background: var(--afh-accent);
    transition: width 0.2s ease;
  }
  .trending-bar-fill[data-rising="true"] {
    background: linear-gradient(90deg, var(--afh-accent) 0%, var(--afh-success) 100%);
  }

  /* View 2: Category & Store Donut Chart */
  .donut-layout {
    display: flex;
    align-items: center;
    gap: 14px;
    flex-wrap: wrap;
    justify-content: center;
  }
  .donut-svg-wrap {
    position: relative;
    width: 148px;
    height: 148px;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .donut-svg {
    width: 148px;
    height: 148px;
    display: block;
    overflow: visible;
  }
  .donut-slice {
    cursor: pointer;
    transition: opacity 0.15s ease, stroke-width 0.15s ease;
  }
  .donut-slice:hover {
    opacity: 0.88;
  }
  .donut-center {
    position: absolute;
    inset: 28px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    pointer-events: none;
  }
  .donut-center-value {
    font-size: 19px;
    font-weight: 800;
    font-variant-numeric: tabular-nums;
    color: var(--afh-text);
    line-height: 1.1;
  }
  .donut-center-sub {
    font-size: 10.5px;
    font-weight: 600;
    color: var(--afh-muted);
    max-width: 88px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    margin-top: 2px;
  }
  .donut-legend {
    flex: 1;
    min-width: 175px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .donut-legend-row {
    appearance: none;
    width: 100%;
    padding: 5px 8px;
    border-radius: 8px;
    border: 1px solid transparent;
    background: var(--afh-bg);
    color: var(--afh-text);
    font: inherit;
    font-size: 12px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    cursor: pointer;
    text-align: start;
    box-sizing: border-box;
    transition: border-color 0.14s ease, opacity 0.14s ease;
  }
  .donut-legend-row:hover,
  .donut-legend-row[data-selected="true"] {
    border-color: var(--afh-accent);
  }
  .donut-legend-row[data-dimmed="true"] {
    opacity: 0.48;
  }
  .donut-legend-left {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
    flex: 1;
  }
  .donut-swatch {
    width: 10px;
    height: 10px;
    border-radius: 3px;
    flex-shrink: 0;
  }
  .donut-legend-name {
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .donut-legend-stats {
    font-variant-numeric: tabular-nums;
    font-size: 11.5px;
    font-weight: 700;
    color: var(--afh-muted);
    flex-shrink: 0;
  }

  /* View 3: Smooth Activity & Trips Line Chart */
  .graph-scroll-x {
    width: 100%;
    overflow-x: auto;
    overflow-y: hidden;
  }
  .chart-svg {
    display: block;
    width: 100%;
    height: 186px;
    overflow: visible;
  }
  .line-point-group {
    cursor: pointer;
  }
  .line-point-group:focus-visible {
    outline: none;
  }
  .line-point-dot {
    fill: var(--afh-bg);
    stroke: var(--afh-accent);
    stroke-width: 2.4;
    transition: r 0.14s ease, fill 0.14s ease;
  }
  .line-point-group:hover .line-point-dot,
  .line-point-group:focus-visible .line-point-dot,
  .line-point-group[data-selected="true"] .line-point-dot {
    fill: var(--afh-accent);
  }

  /* View 4: Restock / Due Soon Watchlist */
  .restock-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .restock-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 10px;
    border-radius: 10px;
    border: 1px solid var(--afh-border);
    background: var(--afh-bg);
    box-sizing: border-box;
  }
  .restock-row[data-status="overdue"] {
    border-inline-start: 3px solid var(--afh-warning);
  }
  .restock-row[data-status="due_soon"] {
    border-inline-start: 3px solid var(--afh-accent);
  }
  .restock-row[data-status="on_list"] {
    border-inline-start: 3px solid var(--afh-success);
  }
  .restock-main {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
    flex: 1;
  }
  .restock-title-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    flex-wrap: wrap;
  }
  .restock-name {
    font-size: 13px;
    font-weight: 700;
    color: var(--afh-text);
    word-break: break-word;
  }
  .restock-status-pill {
    font-size: 10.5px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    padding: 1px 7px;
    border-radius: 999px;
    background: var(--afh-surface);
    color: var(--afh-muted);
    white-space: nowrap;
  }
  .restock-status-pill[data-status="overdue"] {
    background: color-mix(in oklab, var(--afh-warning) 16%, transparent);
    color: var(--afh-warning);
  }
  .restock-status-pill[data-status="due_soon"] {
    background: color-mix(in oklab, var(--afh-accent) 15%, transparent);
    color: var(--afh-accent);
  }
  .restock-status-pill[data-status="on_list"] {
    background: color-mix(in oklab, var(--afh-success) 15%, transparent);
    color: var(--afh-success);
  }
  .restock-sub {
    font-size: 11px;
    color: var(--afh-muted);
    font-variant-numeric: tabular-nums;
  }
  .restock-cycle-track {
    width: 100%;
    height: 5px;
    border-radius: 999px;
    background: var(--afh-surface);
    overflow: hidden;
  }
  .restock-cycle-fill {
    height: 100%;
    border-radius: 999px;
    background: var(--afh-accent);
  }
  .restock-cycle-fill[data-status="overdue"] {
    background: var(--afh-warning);
  }
  .restock-cycle-fill[data-status="on_list"] {
    background: var(--afh-success);
  }
  .restock-add-btn {
    appearance: none;
    width: 36px;
    height: 36px;
    padding: 0;
    border-radius: 9px;
    border: 1px solid color-mix(in oklab, var(--afh-accent) 32%, var(--afh-border));
    background: color-mix(in oklab, var(--afh-accent) 12%, transparent);
    color: var(--afh-accent);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    flex-shrink: 0;
    transition: background-color 0.14s ease, color 0.14s ease, opacity 0.14s ease;
  }
  .restock-add-btn ha-icon {
    --mdc-icon-size: 18px;
  }
  .restock-add-btn:hover:not(:disabled) {
    background: var(--afh-accent);
    color: var(--afh-on-accent);
  }
  .restock-add-btn[data-on-list="true"] {
    border-color: color-mix(in oklab, var(--afh-success) 35%, var(--afh-border));
    background: color-mix(in oklab, var(--afh-success) 14%, transparent);
    color: var(--afh-success);
    cursor: default;
  }
  .restock-add-btn:disabled {
    opacity: 0.72;
  }

  .chart-detail-line {
    min-height: 17px;
    font-size: 11.5px;
    color: var(--afh-muted);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 0 2px;
  }
  .chart-empty {
    min-height: 120px;
    display: flex;
    align-items: center;
    justify-content: center;
    text-align: center;
    color: var(--afh-muted);
    font-size: 12.5px;
    padding: 12px 16px;
  }

  /* Read-Only Filterable Items Section */
  .items-section {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .items-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .items-heading {
    font-size: 12px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--afh-accent);
  }
  .bulk-btns {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .bulk-icon-btn {
    appearance: none;
    width: 30px;
    height: 28px;
    padding: 0;
    border-radius: 7px;
    border: 1px solid var(--afh-border);
    background: var(--afh-bg);
    color: var(--afh-muted);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: border-color 0.14s ease, color 0.14s ease;
  }
  .bulk-icon-btn ha-icon {
    --mdc-icon-size: 16px;
  }
  .bulk-icon-btn:hover {
    border-color: var(--afh-accent);
    color: var(--afh-accent);
  }
  .items-list {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .history-item-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 10px;
    border-radius: 10px;
    border: 1px solid var(--afh-border);
    background: var(--afh-bg);
    cursor: pointer;
    user-select: none;
    transition: border-color 0.14s ease, opacity 0.14s ease, background-color 0.14s ease;
    min-height: 44px;
    box-sizing: border-box;
  }
  :host([data-compact="true"]) .history-item-row {
    padding: 5px 10px;
    min-height: 38px;
  }
  .history-item-row:hover {
    border-color: var(--afh-accent);
  }
  .history-item-row[data-included="false"] {
    opacity: 0.56;
    background: var(--afh-surface);
  }
  .item-left {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    flex: 1;
  }
  .item-checkbox {
    width: 18px;
    height: 18px;
    accent-color: var(--afh-accent);
    cursor: pointer;
    flex-shrink: 0;
    margin: 0;
  }
  .item-info {
    display: flex;
    flex-direction: column;
    min-width: 0;
    flex: 1;
  }
  .item-name-line {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .item-name-text {
    font-size: 13.5px;
    font-weight: 600;
    color: var(--afh-text);
    word-break: break-word;
  }
  .item-aisle-tag {
    font-size: 11px;
    color: var(--afh-muted);
  }
  .item-right {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 2px;
    flex-shrink: 0;
    text-align: right;
  }
  .item-right-pills {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .count-pill {
    font-variant-numeric: tabular-nums;
    font-size: 11.5px;
    font-weight: 700;
    padding: 1px 8px;
    border-radius: 999px;
    background: var(--afh-surface);
    background: color-mix(in oklab, var(--afh-accent) 15%, transparent);
    color: var(--afh-accent);
  }
  .last-date-text {
    font-size: 11px;
    color: var(--afh-muted);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    max-width: 195px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .items-empty {
    padding: 18px 12px;
    text-align: center;
    font-size: 12.5px;
    color: var(--afh-muted);
    border: 1px dashed var(--afh-border);
    border-radius: 10px;
  }

  /* Live Settings Drawer (with strict closed-drawer shadow hygiene) */
  .drawer-backdrop {
    position: absolute;
    inset: 0;
    background: rgba(0, 0, 0, 0.36);
    opacity: 0;
    pointer-events: none;
    visibility: hidden;
    transition: opacity 0.2s ease;
    z-index: 20;
  }
  .drawer-backdrop[data-open="true"] {
    opacity: 1;
    pointer-events: auto;
    visibility: visible;
  }
  .settings-drawer {
    position: absolute;
    top: 0;
    inset-inline-end: -360px;
    bottom: 0;
    width: min(350px, 90%);
    max-height: 100%;
    background: var(--afh-bg);
    color: var(--afh-text);
    border-inline-start: 1px solid var(--afh-border);
    transform: none;
    box-shadow: none;
    pointer-events: none;
    visibility: hidden;
    transition: inset-inline-end 0.22s cubic-bezier(0.16, 1, 0.3, 1), visibility 0s linear 0.22s;
    z-index: 21;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
  }
  .settings-drawer[data-open="true"] {
    inset-inline-end: 0;
    transform: none;
    box-shadow: -8px 0 24px rgba(0, 0, 0, 0.22);
    pointer-events: auto;
    visibility: visible;
    transition: inset-inline-end 0.22s cubic-bezier(0.16, 1, 0.3, 1), visibility 0s linear 0s;
  }
  .drawer-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 14px;
    border-bottom: 1px solid var(--afh-border);
    flex-shrink: 0;
  }
  .drawer-title {
    font-size: 14.5px;
    font-weight: 700;
  }
  .settings-gear-btn ha-icon {
    --mdc-icon-size: 18px;
  }
  .drawer-close-btn {
    appearance: none;
    width: 36px;
    height: 36px;
    padding: 0;
    border-radius: 50%;
    border: none;
    background: transparent;
    color: var(--afh-muted);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    flex-shrink: 0;
    transition: color 0.15s ease, background-color 0.15s ease;
  }
  .drawer-close-btn ha-icon {
    --mdc-icon-size: 20px;
  }
  .drawer-close-btn:hover {
    color: var(--afh-text);
    background: var(--afh-surface);
  }
  .drawer-body {
    flex: 1;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    overscroll-behavior: contain;
    padding: 12px 14px 18px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .pinkify-pref-card {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 12px;
    border-radius: 12px;
    border: 1.5px solid rgba(236, 72, 153, 0.44);
    background: linear-gradient(
      135deg,
      rgba(252, 231, 243, 0.42) 0%,
      rgba(250, 232, 255, 0.42) 52%,
      rgba(255, 237, 213, 0.36) 100%
    );
    cursor: pointer;
    user-select: none;
    box-sizing: border-box;
  }
  .pinkify-pref-title {
    font-size: 13px;
    font-weight: 700;
    color: var(--afh-text);
  }
  .pinkify-pref-sub {
    font-size: 11px;
    color: var(--afh-muted);
    margin-top: 2px;
  }
  .pinkify-checkbox {
    width: 18px;
    height: 18px;
    accent-color: #ec4899;
    cursor: pointer;
    flex-shrink: 0;
  }
  button:focus-visible,
  input:focus-visible,
  select:focus-visible,
  .line-point-group:focus-visible .line-point-dot {
    outline: 2px solid var(--afh-accent);
    outline-offset: 2px;
  }
`;

const HISTORY_MDI_PATHS = Object.freeze({
  "mdi:chart-bar":
    "M3 13h4v8H3v-8Zm7-6h4v14h-4V7Zm7-4h4v18h-4V3Z",
  "mdi:trending-up":
    "m16 6 2.29 2.29-4.88 4.88-4-4L2 16.59 3.41 18l6-6 4 4 6.3-6.29L22 12V6h-6Z",
  "mdi:chart-donut":
    "M13 2.05v3.03c3.39.49 6 3.39 6 6.92 0 .9-.18 1.75-.48 2.54l2.6 1.53c.56-1.24.88-2.62.88-4.07 0-5.18-3.95-9.45-9-9.95M12 19c-3.87 0-7-3.13-7-7 0-3.53 2.61-6.43 6-6.92V2.05c-5.06.5-9 4.76-9 9.95 0 5.52 4.47 10 9.99 10 3.31 0 6.24-1.61 8.06-4.09l-2.6-1.53A6.95 6.95 0 0 1 12 19Z",
  "mdi:chart-areaspline":
    "M17.45 15.18 22 7.31V19l.01 2H2V3h2v12.54L9.5 6 16 9.78l4.24-7.33 1.73 1-5.23 9.05-6.51-3.75L4.31 19h2.26l4.39-7.56 6.49 3.74Z",
  "mdi:cart-arrow-down":
    "M10 0v4H8l4 4 4-4h-2V0M1 2v2h2l3.6 7.59-1.35 2.45c-.16.28-.25.61-.25.96a2 2 0 0 0 2 2h12v-2H7.42a.25.25 0 0 1-.25-.25c0-.05.01-.09.03-.12L8.1 13h7.45c.75 0 1.41-.42 1.75-1.03l3.58-6.47c.08-.16.12-.33.12-.5a1 1 0 0 0-1-1H5.21l-.94-2M7 18a2 2 0 0 0-2 2 2 2 0 0 0 2 2 2 2 0 0 0 2-2 2 2 0 0 0-2-2m10 0a2 2 0 0 0-2 2 2 2 0 0 0 2 2 2 2 0 0 0 2-2 2 2 0 0 0-2-2Z",
  "mdi:calendar-range":
    "M9 10H7v2h2v-2m4 0h-2v2h2v-2m4 0h-2v2h2v-2m2-7h-1V1h-2v2H8V1H6v2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2m0 16H5V8h14v11Z",
  "mdi:sort-numeric-descending":
    "M19 7h3l-4-4-4 4h3v14h2M9 10a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v1a2 2 0 0 0 2 2h2v1H5v2h4m0-5H7V5h2m0 8H5v2h4v1H7v2h2v1H5v2h4a2 2 0 0 0 2-2v-1.5a1.5 1.5 0 0 0-1.5-1.5A1.5 1.5 0 0 0 11 15v-1a2 2 0 0 0-2-2Z",
  "mdi:fire":
    "M17.66 11.2c-.23-.3-.51-.56-.77-.82-.67-.6-1.43-1.03-2.07-1.66C13.33 7.26 13 4.85 13.95 3c-.95.23-1.78.75-2.49 1.32-2.59 2.08-3.61 5.75-2.39 8.9.04.1.08.2.08.33 0 .22-.15.42-.35.5-.23.1-.47.04-.66-.12a.58.58 0 0 1-.14-.17c-1.13-1.43-1.31-3.48-.55-5.12C5.78 10 4.87 12.3 5 14.47c.06.5.12 1 .29 1.5.14.6.41 1.2.71 1.73 1.08 1.73 2.95 2.97 4.96 3.22 2.14.27 4.43-.12 6.07-1.6 1.83-1.66 2.47-4.32 1.53-6.6l-.13-.26c-.21-.46-.77-1.26-.77-1.26m-3.16 6.3c-.28.24-.74.5-1.1.6-1.12.4-2.24-.16-2.9-.82 1.19-.28 1.9-1.16 2.11-2.05.17-.8-.15-1.46-.28-2.23-.12-.74-.1-1.37.17-2.06.19.38.39.76.63 1.06.77 1 1.98 1.44 2.24 2.8.04.14.06.28.06.43.03.82-.33 1.72-.93 2.27Z",
  "mdi:tag-outline":
    "m21.41 11.58-9-9A2 2 0 0 0 11 2H4a2 2 0 0 0-2 2v7a2 2 0 0 0 .59 1.42l9 9A2 2 0 0 0 13 22a2 2 0 0 0 1.41-.59l7-7A2 2 0 0 0 22 13a2 2 0 0 0-.59-1.42M13 20l-9-9V4h7l9 9M6.5 5A1.5 1.5 0 0 1 8 6.5 1.5 1.5 0 0 1 6.5 8 1.5 1.5 0 0 1 5 6.5 1.5 1.5 0 0 1 6.5 5Z",
  "mdi:storefront-outline":
    "M18.36 9l.6 3H5.04l.6-3h12.72M20 4H4v2h16V4m0 3H4l-1 5v2h1v6h10v-6h4v6h2v-6h1v-2l-1-5M6 18v-4h6v4H6Z",
  "mdi:bell-ring-outline":
    "M10 21h4c0 1.1-.9 2-2 2s-2-.9-2-2m11-2v1H3v-1l2-2v-6c0-3.1 2-5.8 5-6.7V4c0-1.1.9-2 2-2s2 .9 2 2v.3c3 .9 5 3.6 5 6.7v6l2 2m-4-8c0-2.8-2.2-5-5-5s-5 2.2-5 5v7h10v-7M7.58 4.08 6.15 2.65C3.75 4.48 2.17 7.3 2.03 10.5h2a8.45 8.45 0 0 1 3.55-6.42m12.39 6.42h2c-.15-3.2-1.73-6.02-4.12-7.85l-1.42 1.43a8.5 8.5 0 0 1 3.54 6.42Z",
  "mdi:format-list-bulleted":
    "M7 5h14v2H7V5m0 8v-2h14v2H7M4 4.5A1.5 1.5 0 0 1 5.5 6 1.5 1.5 0 0 1 4 7.5 1.5 1.5 0 0 1 2.5 6 1.5 1.5 0 0 1 4 4.5m0 6A1.5 1.5 0 0 1 5.5 12 1.5 1.5 0 0 1 4 13.5 1.5 1.5 0 0 1 2.5 12 1.5 1.5 0 0 1 4 10.5M7 19v-2h14v2H7m-3-2.5A1.5 1.5 0 0 1 5.5 18 1.5 1.5 0 0 1 4 19.5 1.5 1.5 0 0 1 2.5 18 1.5 1.5 0 0 1 4 16.5Z",
  "mdi:cart-plus":
    "M11 9h2V6h3V4h-3V1h-2v3H8v2h3M7 18c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2m10 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2m-9.8-3.2v-.1l.9-1.7h7.4c.7 0 1.4-.4 1.7-1l3.9-7-1.7-1-3.9 7h-7L4.3 2H1v2h2l3.6 7.6L5.2 14c-.1.3-.2.6-.2 1 0 1.1.9 2 2 2h12v-2H7.4c-.1 0-.2-.1-.2-.2Z",
  "mdi:check":
    "M21 7 9 19l-5.5-5.5 1.41-1.41L9 16.17 19.59 5.59 21 7Z",
  "mdi:checkbox-multiple-marked-outline":
    "M20 16v-6h2v6a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4c0-1.11.89-2 2-2h8v2H8v12h12M10.91 7.08 14 10.17l6.59-6.59L22 5l-8 8-4.5-4.5 1.41-1.42M16 20v2H4a2 2 0 0 1-2-2V7h2v13h12Z",
  "mdi:checkbox-multiple-blank-outline":
    "M20 16V4H8v12h12m2 0a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4c0-1.11.89-2 2-2h12a2 2 0 0 1 2 2v12m-6 4v2H4a2 2 0 0 1-2-2V7h2v13h12Z",
  "mdi:cog":
    "M12 15.5A3.5 3.5 0 0 1 8.5 12 3.5 3.5 0 0 1 12 8.5a3.5 3.5 0 0 1 3.5 3.5 3.5 3.5 0 0 1-3.5 3.5m7.43-2.53c.04-.32.07-.64.07-.97s-.03-.66-.07-1l2.11-1.63c.19-.15.24-.42.12-.64l-2-3.46c-.12-.22-.39-.31-.61-.22l-2.49 1c-.52-.39-1.06-.73-1.69-.98l-.37-2.65A.506.506 0 0 0 14 2h-4c-.25 0-.46.18-.5.42l-.37 2.65c-.63.25-1.17.59-1.69.98l-2.49-1c-.22-.09-.49 0-.61.22l-2 3.46c-.13.22-.07.49.12.64L4.57 11c-.04.34-.07.67-.07 1s.03.65.07.97l-2.11 1.66c-.19.15-.25.42-.12.64l2 3.46c.12.22.39.3.61.22l2.49-1.01c.52.4 1.06.74 1.69.99l.37 2.65c.04.24.25.42.5.42h4c.25 0 .46-.18.5-.42l.37-2.65c.63-.26 1.17-.59 1.69-.99l2.49 1.01c.22.08.49 0 .61-.22l2-3.46c.12-.22.07-.49-.12-.64l-2.11-1.66Z",
  "mdi:close":
    "M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12 19 6.41Z",
});

function createHaIcon(iconName) {
  const el = document.createElement("ha-icon");
  el.setAttribute("icon", iconName);
  el.setAttribute("aria-hidden", "true");
  return el;
}

function hydrateHistoryFallbackHaIcons(root) {
  if (!root || (typeof customElements !== "undefined" && customElements.get("ha-icon"))) {
    return;
  }
  const ns = "http://www.w3.org/2000/svg";
  for (const el of root.querySelectorAll("ha-icon[icon]")) {
    const iconName = String(el.getAttribute("icon") || "").trim();
    const d = HISTORY_MDI_PATHS[iconName];
    if (!d || el.querySelector("svg")) continue;
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.style.cssText =
      "width:var(--mdc-icon-size,18px);height:var(--mdc-icon-size,18px);fill:currentColor;display:block;flex-shrink:0;";
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
    el.appendChild(svg);
  }
}

class AisleFlowHistoryCard extends HTMLElement {
  static generateCardId() {
    return `${CARD_PREFIX}_${Math.random().toString(36).slice(2, 9)}`;
  }

  static getStubConfig() {
    return {
      ...deepClone(DEFAULT_CONFIG),
      card_id: this.generateCardId(),
    };
  }

  static getConfigElement() {
    return document.createElement(EDITOR_TAG);
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = deepClone(DEFAULT_CONFIG);
    this._rawLovelaceConfig = {};
    this._cardSettingsMap = {};
    this._globalSettings = null;
    this._hass = null;
    this._isPanel = false;
    this._editPreview = false;
    this._pickerPreviewMode = false;
    this._domBuilt = false;
    this._drawerOpen = false;
    this._hapticsBound = false;
    this._lastSelectionHaptic = 0;
    this._pendingHaptics = new Map();
    this._stateData = { lists: [], history: [] };
    this._backendStatus = "idle";
    this._backendHydrated = false;
    this._cacheHydratedForUser = null;
    this._subscribedConnection = null;
    this._unsubBackend = null;
    this._broadcastChannel = null;
    this._instanceId = generateEntityId("afh");
    this._userPinkify = false;
    this._userShowLp = false;
    this._loadedPrefsForUser = null;
    this._activeRange = DEFAULT_CONFIG.default_range;
    this._activeChartMode = DEFAULT_CONFIG.default_chart_mode;
    this._trendingSortMode = "top"; // "top" | "rising"
    this._breakdownDimension = "aisle"; // "aisle" | "store"
    this._selectedBreakdownKey = null;
    this._restockShowAll = false;
    this._quickAddingKeys = new Set();
    this._rangeUserTouched = false;
    this._chartModeUserTouched = false;
    this._selectedStoreId = "all";
    this._selectedShopperKey = "all";
    this._storeSelectSig = "";
    this._shopperSelectSig = "";
    this._filterSelectInteracting = false;
    this._filterSelectInteractTimer = null;
    this._pendingFilterSelectSync = false;
    this._householdUsersMap = new Map();
    this._householdUsersFetchedForConn = null;
    this._customStartStr = toLocalDateInputValue(Date.now() - 29 * DAY_MS);
    this._customEndStr = toLocalDateInputValue(Date.now());
    this._hiddenItemKeys = new Set();
    this._activeBarDetail = "";
    this._selectedPointIndex = -1;
    this._selectedTrendingKey = "";
    this._resizeObserver = null;
    this._lastGraphWidth = 0;
    this._saveDebounceTimer = null;
    this._pendingCardSettingsSeq = 0;
    this._ackedCardSettingsSeq = 0;
    this._postLayoutTimer = null;
    this._boundResize = () => this._syncViewportSizing();
    this._boundKeyDown = (ev) => {
      if (ev.key === "Escape" && this._drawerOpen) {
        this._toggleDrawer(false);
      }
    };
    this._resolveAssetUrl = (rel) => resolveAssetUrl(rel, this._hass);
  }

  set preview(val) {
    this._editPreview = Boolean(val);
    if (this.isConnected && !this._pickerPreviewMode) {
      this._syncViewportSizing();
    }
  }

  get preview() {
    return this._editPreview;
  }

  _initHaptics() {
    if (this._hapticsBound || !this.shadowRoot) return;
    this._hapticsBound = true;
    this.shadowRoot.addEventListener(
      "click",
      (e) => {
        if (e.__forgeHapticHandled) return;
        const path = typeof e.composedPath === "function" ? e.composedPath() : [];
        const el = path.find(
          (n) =>
            (n instanceof HTMLElement || n instanceof SVGElement) &&
            (n.dataset?.haptic || n.getAttribute?.("data-haptic"))
        );
        const type = el?.dataset?.haptic || el?.getAttribute?.("data-haptic");
        if (!el || !type || isHapticTargetDisabled(el)) return;
        e.__forgeHapticHandled = true;
        this._haptic(type);
      },
      { capture: true }
    );
  }

  _haptic(type = "light") {
    return dispatchCompanionHaptic(this, type);
  }

  _expectHapticConfirmation(key, ttlMs = HAPTIC_PENDING_DEFAULT_TTL_MS) {
    if (!key) return;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    this._pendingHaptics.set(
      key,
      now + Math.max(250, Number(ttlMs) || HAPTIC_PENDING_DEFAULT_TTL_MS)
    );
  }

  _confirmPendingHaptic(key, type = "success") {
    if (!key || !this._pendingHaptics.has(key)) return false;
    const expiresAt = this._pendingHaptics.get(key);
    this._pendingHaptics.delete(key);
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (now > expiresAt) return false;
    return this._haptic(type);
  }

  _clearPendingHaptic(key) {
    if (key) {
      this._pendingHaptics.delete(key);
    }
  }

  _hasPendingCardSettingsSave() {
    return (
      Boolean(this._saveDebounceTimer) ||
      this._ackedCardSettingsSeq < this._pendingCardSettingsSeq
    );
  }

  _isCardSettingsLocked() {
    if (!this._hass?.user || this._hass.user.is_admin === true) return false;
    if (!this._globalSettings || typeof this._globalSettings !== "object") {
      return true;
    }
    return Boolean(
      this._globalSettings.admin_control_only &&
        this._globalSettings.admin_lock_card_settings !== false
    );
  }

  _applyServerCardSettingsOverlay() {
    const cardId = this._config?.card_id || "default";
    const slotKey = `${CARD_TAG}:${cardId}`;
    const framingOverlay = mergeHistoryCardSettings(
      this._rawLovelaceConfig,
      this._cardSettingsMap?.[slotKey]
    );
    this._config = sanitizeCardConfig({
      ...deepClone(DEFAULT_CONFIG),
      ...deepClone(this._rawLovelaceConfig),
      ...framingOverlay,
      card_id: cardId,
    });
    if (!this._rangeUserTouched) {
      this._activeRange = this._config.default_range;
    }
    if (!this._chartModeUserTouched) {
      this._activeChartMode = normalizeChartMode(this._config.default_chart_mode);
    }
  }

  set isPanel(val) {
    this._isPanel = Boolean(val);
    if (this.isConnected && !this._pickerPreviewMode) {
      this._syncViewportSizing();
    }
  }

  get isPanel() {
    return this._isPanel;
  }

  getCardSize() {
    return Math.max(4, Math.round((Number(this._config.card_height) || 540) / 50));
  }

  getGridOptions() {
    return {
      columns: 12,
      min_columns: 6,
      rows: 8,
      min_rows: 5,
    };
  }

  setConfig(config) {
    if (!config || typeof config !== "object" || Array.isArray(config)) {
      throw new Error(`${CARD_TITLE}: Invalid configuration provided.`);
    }
    const cloned = deepClone(config);
    this._rawLovelaceConfig = deepClone(cloned);
    const cardId = cloned.card_id || this._config?.card_id || "default";
    const slotKey = `${CARD_TAG}:${cardId}`;
    const serverOverlay = mergeHistoryCardSettings(
      this._rawLovelaceConfig,
      this._cardSettingsMap?.[slotKey]
    );
    const useLocal = !this._backendHydrated || this._backendStatus !== "connected";
    const localOverrides = useLocal ? readLocalConfigOverride(cardId) || {} : {};
    const merged = sanitizeCardConfig({
      ...deepClone(DEFAULT_CONFIG),
      ...cloned,
      ...serverOverlay,
      ...localOverrides,
      card_id: cardId,
    });
    this._config = merged;
    if (!this._rangeUserTouched) {
      this._activeRange = merged.default_range;
    }
    if (!this._chartModeUserTouched) {
      this._activeChartMode = normalizeChartMode(merged.default_chart_mode);
    }

    if (this.isConnected && !this._pickerPreviewMode && this._domBuilt) {
      this._applyConfigToView();
    }
    const liveEditor = this.shadowRoot?.querySelector('[data-role="live-editor"]');
    if (liveEditor && typeof liveEditor.setConfig === "function") {
      const nextConfigSig = JSON.stringify(this._config);
      if (liveEditor._lastSyncedConfigSig !== nextConfigSig) {
        liveEditor._lastSyncedConfigSig = nextConfigSig;
        liveEditor.setConfig(this._config);
      }
    }
  }

  set hass(hass) {
    const prevHass = this._hass;
    const prevUid = prevHass?.user?.id ? String(prevHass.user.id) : null;
    const prevUserName = String(prevHass?.user?.name || "");
    const prevIsAdmin = Boolean(prevHass?.user?.is_admin);
    const prevLocaleLang = String(prevHass?.locale?.language || "");
    const prevTheme = prevHass?.selectedTheme ?? null;
    const wasConnected = prevHass?.connected !== false;
    this._hass = hass;

    const liveEditor = this.shadowRoot?.querySelector('[data-role="live-editor"]');
    if (liveEditor) {
      liveEditor.hass = hass;
    }

    if (!this.isConnected || this._pickerPreviewMode) {
      return;
    }

    const uid = this._getCurrentUserId();
    const nextUserName = String(hass?.user?.name || "");
    const isAdmin = Boolean(hass?.user?.is_admin);
    const nextLocaleLang = String(hass?.locale?.language || "");
    const nextTheme = hass?.selectedTheme ?? null;
    const nowConnected = hass?.connected !== false;
    const connChanged = prevHass?.connection !== hass?.connection;
    const userChanged =
      (prevUid !== null && uid !== prevUid) || nextUserName !== prevUserName;

    if (uid && this._loadedPrefsForUser !== uid) {
      this._loadUserPrefs(uid);
    }

    let hydratedFromCacheNow = false;
    if (!this._backendHydrated && this._cacheHydratedForUser !== uid) {
      this._cacheHydratedForUser = uid;
      const cached = readCachedUserState(
        uid !== "local_user" ? uid : readSessionLastUserId()
      );
      if (cached?.storeData) {
        if (cached.globalSettings) {
          this._globalSettings = deepClone(cached.globalSettings);
        }
        if (cached.cardSettings) {
          this._cardSettingsMap = deepClone(cached.cardSettings);
          this._applyServerCardSettingsOverlay();
        }
        this._stateData = normalizeHistoryState(cached.storeData);
        hydratedFromCacheNow = true;
        this._applyConfigToView();
      }
    }

    if (this._drawerOpen && (isAdmin !== prevIsAdmin || userChanged)) {
      this._mountDrawerContents();
    }

    if (connChanged || (!wasConnected && nowConnected) || this._backendStatus === "idle") {
      this._ensureBackendSubscription();
      this._fetchHouseholdUsers();
    }

    if (
      !hydratedFromCacheNow &&
      prevHass &&
      nextLocaleLang !== prevLocaleLang &&
      this._domBuilt
    ) {
      this._renderView();
    }

    if (
      this._domBuilt &&
      (String(this._isFullHeightActive()) !== this.dataset.fullscreen ||
        nextTheme !== prevTheme)
    ) {
      this._syncViewportSizing();
    }
  }

  get hass() {
    return this._hass;
  }

  connectedCallback() {
    this._pickerPreviewMode = this._isInsideCardPicker();
    if (!this._domBuilt) {
      this._buildDom();
    }
    this.dataset.pickerPreview = String(this._pickerPreviewMode);
    if (this._pickerPreviewMode) {
      return;
    }

    this._setupBroadcastChannel();
    if (typeof window !== "undefined") {
      window.addEventListener("resize", this._boundResize);
      window.addEventListener("keydown", this._boundKeyDown);
    }
    if (!this._resizeObserver && typeof ResizeObserver === "function") {
      const graphMount = this.shadowRoot?.querySelector('[data-role="graph-mount"]');
      if (graphMount) {
        this._resizeObserver = new ResizeObserver((entries) => {
          const w = Math.round(entries[0]?.contentRect?.width || 0);
          if (w > 40 && Math.abs(w - this._lastGraphWidth) >= 6) {
            this._lastGraphWidth = w;
            requestAnimationFrame(() => {
              if (this.isConnected && !this._pickerPreviewMode) {
                this._renderView();
              }
            });
          }
        });
        this._resizeObserver.observe(graphMount);
      }
    }

    const uid = this._getCurrentUserId();
    if (uid) {
      this._loadUserPrefs(uid);
    }
    if (!this._backendHydrated && this._cacheHydratedForUser !== uid) {
      this._cacheHydratedForUser = uid;
      const cached = readCachedUserState(
        uid !== "local_user" ? uid : readSessionLastUserId()
      );
      if (cached?.storeData) {
        if (cached.globalSettings) {
          this._globalSettings = deepClone(cached.globalSettings);
        }
        if (cached.cardSettings) {
          this._cardSettingsMap = deepClone(cached.cardSettings);
          this._applyServerCardSettingsOverlay();
        }
        this._stateData = normalizeHistoryState(cached.storeData);
      }
    }
    this._applyConfigToView();
    this._ensureBackendSubscription();
    this._fetchHouseholdUsers();

    requestAnimationFrame(() => {
      if (this.isConnected && !this._pickerPreviewMode) {
        this._syncViewportSizing();
      }
    });
    clearTimeout(this._postLayoutTimer);
    this._postLayoutTimer = setTimeout(() => {
      if (this.isConnected && !this._pickerPreviewMode) {
        this._syncViewportSizing();
      }
    }, 180);
  }

  disconnectedCallback() {
    this._pendingHaptics.clear();
    clearTimeout(this._postLayoutTimer);
    if (this._filterSelectInteractTimer) {
      clearTimeout(this._filterSelectInteractTimer);
      this._filterSelectInteractTimer = null;
    }
    this._filterSelectInteracting = false;
    if (this._saveDebounceTimer) {
      clearTimeout(this._saveDebounceTimer);
      this._saveDebounceTimer = null;
      this._persistCardSettingsToBackend();
    }
    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver = null;
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("resize", this._boundResize);
      window.removeEventListener("keydown", this._boundKeyDown);
    }
    if (this._broadcastChannel) {
      try {
        this._broadcastChannel.close();
      } catch (_) {}
      this._broadcastChannel = null;
    }
    this._teardownBackendSubscription();
  }

  _isInsideCardPicker() {
    let node = this;
    while (node) {
      const tag = String(node.tagName || "").toUpperCase();
      if (tag === "HUI-CARD-PICKER" || tag.endsWith("-CARD-PICKER")) {
        return true;
      }
      const root = typeof node.getRootNode === "function" ? node.getRootNode() : null;
      node = node.parentElement || (root && root !== document ? root.host : null);
    }
    return false;
  }

  _isInsideEditDialog() {
    let node = this;
    while (node) {
      const tag = String(node.tagName || "").toUpperCase();
      if (
        tag === "HUI-DIALOG-EDIT-CARD" ||
        tag === "HA-DIALOG" ||
        tag === "HUI-CARD-PREVIEW"
      ) {
        return true;
      }
      const root = typeof node.getRootNode === "function" ? node.getRootNode() : null;
      node = node.parentElement || (root && root !== document ? root.host : null);
    }
    return false;
  }

  _isFullHeightActive() {
    if (this._editPreview || this._isInsideEditDialog()) return false;
    const mode = this._config.height_mode || "auto";
    if (mode === "fixed") return false;
    if (mode === "fullscreen") return true;
    if (this._isPanel || this.hasAttribute("ispanel")) return true;

    let node = this;
    while (node) {
      const tag = String(node.tagName || "").toUpperCase();
      if (
        tag === "HUI-PANEL-VIEW" ||
        tag === "HC-LOVELACE" ||
        tag === "HC-MAIN" ||
        node.isPanel === true
      ) {
        return true;
      }
      const root = typeof node.getRootNode === "function" ? node.getRootNode() : null;
      node = node.parentElement || (root && root !== document ? root.host : null);
    }

    if (
      typeof document !== "undefined" &&
      document.querySelector("hc-main, hc-lovelace")
    ) {
      return true;
    }
    if (
      typeof navigator !== "undefined" &&
      /(?:CrKey|Fuchsia)/i.test(navigator.userAgent || "")
    ) {
      return true;
    }
    return false;
  }

  _syncViewportSizing() {
    if (!this._domBuilt || this._pickerPreviewMode) return;
    if (this.shadowRoot?.querySelector('.settings-drawer[data-open="true"]:focus-within')) {
      return;
    }
    const full = this._isFullHeightActive();
    this.dataset.fullscreen = String(full);
    const viewport = this.shadowRoot?.querySelector('[data-role="viewport"]');
    if (!viewport) return;
    this.style.setProperty("--afh-card-height", `${this._config.card_height || 540}px`);
    if (full && typeof window !== "undefined") {
      const rect = this.getBoundingClientRect();
      if (rect.top >= 0 && rect.top <= 160 && window.innerHeight > 220) {
        viewport.style.height = `${Math.max(260, Math.round(window.innerHeight - rect.top))}px`;
        return;
      }
    }
    viewport.style.height = "";
  }

  _getCurrentUserId() {
    if (this._hass?.user?.id) {
      return String(this._hass.user.id);
    }
    return "local_user";
  }

  _getCurrentUserName() {
    if (this._hass?.user?.name) {
      return String(this._hass.user.name);
    }
    return "Your Account";
  }

  async _loadUserPrefs(userId) {
    this._loadedPrefsForUser = userId;
    const localPrefs = readLocalUserPrefs(userId);
    if (localPrefs && typeof localPrefs === "object") {
      if (typeof localPrefs.pinkify_theme === "boolean") {
        this._userPinkify = Boolean(localPrefs.pinkify_theme);
      }
      if (typeof localPrefs.show_last_purchased_on_list === "boolean") {
        this._userShowLp = Boolean(localPrefs.show_last_purchased_on_list);
      }
    }
    this._applyPinkifyState();

    if (this._hass?.callWS && userId !== "local_user") {
      try {
        const res = await this._hass.callWS({
          type: "frontend/get_user_data",
          key: USER_PREFS_KEY,
        });
        if (res?.value && typeof res.value === "object") {
          if (typeof res.value.pinkify_theme === "boolean") {
            this._userPinkify = Boolean(res.value.pinkify_theme);
          }
          if (typeof res.value.show_last_purchased_on_list === "boolean") {
            this._userShowLp = Boolean(res.value.show_last_purchased_on_list);
          }
          writeLocalUserPrefs(userId, {
            pinkify_theme: this._userPinkify,
            show_last_purchased_on_list: this._userShowLp,
          });
          this._applyPinkifyState();
        }
      } catch (_) {}
    }
  }

  async _saveUserPinkify(enabled) {
    const userId = this._getCurrentUserId();
    this._userPinkify = Boolean(enabled);
    const payload = {
      pinkify_theme: this._userPinkify,
      show_last_purchased_on_list: Boolean(this._userShowLp),
    };
    writeLocalUserPrefs(userId, payload);
    this._applyPinkifyState();

    if (this._broadcastChannel) {
      try {
        this._broadcastChannel.postMessage({
          type: "user_prefs",
          sender: this._instanceId,
          user_id: userId,
          prefs: payload,
        });
      } catch (_) {}
    }

    if (this._hass?.callWS && userId !== "local_user") {
      try {
        await this._hass.callWS({
          type: "frontend/set_user_data",
          key: USER_PREFS_KEY,
          value: payload,
        });
      } catch (err) {
        console.debug(`[${CARD_TAG}] Per-user prefs WS fallback:`, err?.message || err);
      }
    }
  }

  _applyPinkifyState() {
    const active = Boolean(this._userPinkify);
    this.dataset.pinkify = String(active);
    const editor = this.shadowRoot?.querySelector('[data-role="live-editor"]');
    if (editor) {
      editor.dataset.pinkify = String(active);
    }
    const cb = this.shadowRoot?.querySelector('[data-role="pinkify-checkbox"]');
    if (cb) {
      cb.checked = active;
    }
  }

  _setupBroadcastChannel() {
    if (this._broadcastChannel || typeof BroadcastChannel !== "function") return;
    try {
      this._broadcastChannel = new BroadcastChannel(SYNC_CHANNEL_NAME);
      this._broadcastChannel.onmessage = (ev) => {
        const msg = ev.data;
        if (!msg || msg.sender === this._instanceId) return;
        if (
          msg.type === "user_prefs" &&
          msg.user_id === this._getCurrentUserId() &&
          msg.prefs &&
          typeof msg.prefs === "object"
        ) {
          if (typeof msg.prefs.pinkify_theme === "boolean") {
            this._userPinkify = Boolean(msg.prefs.pinkify_theme);
            this._applyPinkifyState();
          }
          if (typeof msg.prefs.show_last_purchased_on_list === "boolean") {
            this._userShowLp = Boolean(msg.prefs.show_last_purchased_on_list);
          }
          return;
        }
        const activeUid = this._getCurrentUserId();
        const isMatchingUserCache =
          msg.type === "user_state_cache" &&
          Boolean(msg.user_id) &&
          msg.user_id !== "local_user" &&
          String(msg.user_id) === activeUid &&
          Boolean(msg.store_data);
        const isSandboxFallbackSync =
          msg.type === "sandbox_store" &&
          this._backendStatus !== "connected" &&
          Boolean(msg.store_data);

        if (isMatchingUserCache || isSandboxFallbackSync) {
          if (msg.global_settings && typeof msg.global_settings === "object") {
            this._globalSettings = deepClone(msg.global_settings);
          }
          if (msg.card_settings && typeof msg.card_settings === "object") {
            const cardId = this._config?.card_id || "default";
            const slotKey = `${CARD_TAG}:${cardId}`;
            const nextCardSettings = deepClone(msg.card_settings);
            if (this._hasPendingCardSettingsSave() && this._cardSettingsMap?.[slotKey]) {
              nextCardSettings[slotKey] = deepClone(this._cardSettingsMap[slotKey]);
            }
            this._cardSettingsMap = nextCardSettings;
            this._applyServerCardSettingsOverlay();
          }
          this._stateData = normalizeHistoryState(msg.store_data);
          this._applyConfigToView();
          if (this._drawerOpen) {
            this._mountDrawerContents();
          }
        }
      };
    } catch (_) {
      this._broadcastChannel = null;
    }
  }

  _teardownBackendSubscription() {
    const prevConn = this._subscribedConnection;
    const prevUnsub = this._unsubBackend;
    this._subscribedConnection = null;
    this._unsubBackend = null;
    this._householdUsersFetchedForConn = null;
    if (
      typeof prevUnsub === "function" &&
      prevConn?.connected !== false &&
      this._hass?.connected !== false
    ) {
      try {
        Promise.resolve(prevUnsub()).catch(() => {});
      } catch (_) {}
    }
    if (this._backendStatus === "connected" || this._backendStatus === "connecting") {
      this._backendStatus = "idle";
    }
  }

  async _fetchHouseholdUsers() {
    if (
      this._pickerPreviewMode ||
      !this.isConnected ||
      typeof this._hass?.callWS !== "function"
    ) {
      return;
    }
    const activeConn = this._hass.connection || this._hass;
    if (this._householdUsersFetchedForConn === activeConn) {
      return;
    }
    this._householdUsersFetchedForConn = activeConn;
    try {
      const users = await this._hass.callWS({ type: "aisle_flow/household_users" });
      if (Array.isArray(users)) {
        const nextMap = new Map();
        for (const u of users) {
          if (u && u.id) {
            nextMap.set(String(u.id), String(u.name || u.id));
          }
        }
        this._householdUsersMap = nextMap;
        if (this.isConnected && !this._pickerPreviewMode) {
          this._renderView();
        }
      }
    } catch (_) {
      // Ignore in standalone fallback or before integration loads
    }
  }

  _ensureBackendSubscription() {
    if (this._pickerPreviewMode || !this.isConnected || !this._hass) return;

    if (typeof this._hass?.connection?.subscribeMessage !== "function") {
      if (this._backendStatus === "idle") {
        this._backendStatus = "unavailable";
        this._backendHydrated = true;
        const fallback = readSandboxFallbackStore() || createStarterFallbackState();
        this._stateData = normalizeHistoryState(fallback);
        this._renderView();
      }
      return;
    }

    if (
      this._subscribedConnection === this._hass.connection &&
      (this._backendStatus === "connecting" || this._backendStatus === "connected")
    ) {
      return;
    }

    if (this._unsubBackend) {
      const oldUnsub = this._unsubBackend;
      this._unsubBackend = null;
      try {
        Promise.resolve(oldUnsub()).catch(() => {});
      } catch (_) {}
    }

    const activeConn = this._hass.connection;
    this._subscribedConnection = activeConn;
    this._backendStatus = "connecting";

    try {
      activeConn
        .subscribeMessage(
          (payload) => {
            if (this._subscribedConnection !== activeConn) return;
            this._backendHydrated = true;
            this._backendStatus = "connected";
            if (payload?.global_settings && typeof payload.global_settings === "object") {
              this._globalSettings = deepClone(payload.global_settings);
            }
            const cardId = this._config?.card_id || "default";
            const slotKey = `${CARD_TAG}:${cardId}`;
            if (payload?.card_settings && typeof payload.card_settings === "object") {
              const nextCardSettings = deepClone(payload.card_settings);
              if (this._hasPendingCardSettingsSave() && this._cardSettingsMap?.[slotKey]) {
                nextCardSettings[slotKey] = deepClone(this._cardSettingsMap[slotKey]);
              }
              this._cardSettingsMap = nextCardSettings;
            }
            this._applyServerCardSettingsOverlay();
            if (!this._hasPendingCardSettingsSave()) {
              clearLocalConfigOverride(cardId);
            }
            this._stateData = normalizeHistoryState(payload);
            this._applyConfigToView();
            if (this._drawerOpen) {
              this._mountDrawerContents();
            }
          },
          { type: "aisle_flow/subscribe" }
        )
        .then((unsub) => {
          if (!this.isConnected || this._subscribedConnection !== activeConn) {
            try {
              Promise.resolve(unsub()).catch(() => {});
            } catch (_) {}
            return;
          }
          this._unsubBackend = unsub;
        })
        .catch((err) => {
          if (this._subscribedConnection !== activeConn) return;
          const code = String(err?.code || "");
          const msg = String(err?.message || "");
          if (code === "unknown_command" || /unknown command/i.test(msg)) {
            this._backendStatus = "unavailable";
            this._backendHydrated = true;
            const fallback = readSandboxFallbackStore() || createStarterFallbackState();
            this._stateData = normalizeHistoryState(fallback);
            this._renderView();
          } else {
            this._subscribedConnection = null;
            this._backendStatus = "idle";
          }
        });
    } catch (_) {
      this._subscribedConnection = null;
      this._backendStatus = "idle";
    }
  }

  _buildDom() {
    this._domBuilt = true;
    this.shadowRoot.innerHTML = `
      <style>${CARD_STYLES}</style>
      <ha-card>
        <div class="picker-preview" data-role="picker-preview" aria-hidden="true">
          <div class="picker-header">
            <span class="picker-title">Aisle Flow History</span>
            <span class="picker-pill">30d \u00b7 Insights</span>
          </div>
          <div class="picker-insights">
            <div class="picker-trend-row">
              <span class="picker-trend-label">Avocados</span>
              <div class="picker-trend-track"><div class="picker-trend-fill" style="width:94%"></div></div>
              <span class="picker-trend-delta">\u25b2 +1</span>
            </div>
            <div class="picker-trend-row">
              <span class="picker-trend-label">Oat Milk</span>
              <div class="picker-trend-track"><div class="picker-trend-fill" style="width:74%"></div></div>
              <span class="picker-trend-delta">~11d</span>
            </div>
            <div class="picker-trend-row">
              <span class="picker-trend-label">Sparkling Water</span>
              <div class="picker-trend-track"><div class="picker-trend-fill" style="width:62%"></div></div>
              <span class="picker-trend-delta">~14d</span>
            </div>
          </div>
          <div class="picker-rows">
            <span>Trending \u00b7 Donut \u00b7 Line \u00b7 Restock</span>
            <span>6 trips</span>
          </div>
        </div>

        <div class="viewport" data-role="viewport">
          <header class="topbar" data-role="topbar">
            <div class="topbar-left">
              <span class="topbar-icon" data-role="topbar-icon" aria-hidden="true">
                <ha-icon icon="mdi:trending-up" aria-hidden="true"></ha-icon>
              </span>
              <span class="topbar-title" data-role="card-title">Purchase History</span>
            </div>
            <div class="topbar-right">
              <div class="mode-toggle" data-role="chart-mode-toggle" role="tablist" aria-label="Grocery Insights View"></div>
              <button
                type="button"
                class="settings-gear-btn"
                data-role="settings-gear"
                data-haptic="light"
                aria-label="Card Settings"
                title="Card Settings"
              >
                <ha-icon icon="mdi:cog" aria-hidden="true"></ha-icon>
              </button>
            </div>
          </header>

          <div class="controls-bar">
            <div class="range-pills" data-role="range-pills" role="group" aria-label="Time Range"></div>
            <div class="filter-selects">
              <select class="store-select" data-role="store-filter" aria-label="Filter by Store"></select>
              <select class="store-select" data-role="shopper-filter" aria-label="Filter by Shopper"></select>
            </div>
          </div>

          <div class="custom-dates-row" data-role="custom-dates-row" hidden>
            <label class="date-field-label">
              From
              <input type="date" class="date-input" data-role="custom-start" />
            </label>
            <label class="date-field-label">
              To
              <input type="date" class="date-input" data-role="custom-end" />
            </label>
          </div>

          <main class="content-scroll" data-role="content-scroll">
            <div class="kpi-strip" data-role="kpi-strip"></div>
            <section class="graph-frame" data-role="graph-frame">
              <div class="frame-header" data-role="frame-header"></div>
              <div class="graph-body" data-role="graph-mount"></div>
              <div class="chart-detail-line" data-role="chart-detail"></div>
            </section>
            <section class="items-section" data-role="items-section">
              <div class="items-header">
                <span class="items-heading" data-role="items-heading">Purchased Items</span>
                <div class="bulk-btns" data-role="bulk-btns">
                  <button
                    type="button"
                    class="bulk-icon-btn"
                    data-role="check-all-items"
                    data-haptic="light"
                    aria-label="Include all items in charts"
                    title="Include all items in charts"
                  >
                    <ha-icon icon="mdi:checkbox-multiple-marked-outline" aria-hidden="true"></ha-icon>
                  </button>
                  <button
                    type="button"
                    class="bulk-icon-btn"
                    data-role="uncheck-all-items"
                    data-haptic="light"
                    aria-label="Hide all items from charts"
                    title="Hide all items from charts"
                  >
                    <ha-icon icon="mdi:checkbox-multiple-blank-outline" aria-hidden="true"></ha-icon>
                  </button>
                </div>
              </div>
              <div class="items-list" data-role="history-items-list"></div>
            </section>
          </main>
        </div>

        <div class="drawer-backdrop" data-role="drawer-backdrop" data-open="false"></div>
        <aside class="settings-drawer" data-role="settings-drawer" data-open="false" aria-label="Card Settings Drawer">
          <div class="drawer-header">
            <span class="drawer-title">History Card Settings</span>
            <button
              type="button"
              class="drawer-close-btn"
              data-role="settings-close"
              data-haptic="light"
              aria-label="Close Settings"
              title="Close Settings"
            >
              <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
            </button>
          </div>
          <div class="drawer-body" data-role="drawer-body">
            <div data-role="user-prefs-mount"></div>
            <div data-role="live-editor-mount"></div>
          </div>
        </aside>
      </ha-card>
    `;

    const modeToggle = this.shadowRoot.querySelector('[data-role="chart-mode-toggle"]');
    for (const mOpt of CHART_MODE_OPTIONS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "mode-btn";
      btn.dataset.mode = mOpt.value;
      btn.dataset.haptic = "light";
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-label", mOpt.label);
      btn.title = mOpt.label;
      btn.appendChild(createHaIcon(mOpt.icon));
      btn.addEventListener("click", () => {
        this._chartModeUserTouched = true;
        this._activeChartMode = mOpt.value;
        this._activeBarDetail = "";
        this._selectedPointIndex = -1;
        this._renderView();
      });
      modeToggle.appendChild(btn);
    }

    const rangeWrap = this.shadowRoot.querySelector('[data-role="range-pills"]');
    for (const opt of RANGE_OPTIONS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "range-pill";
      btn.dataset.range = opt.value;
      btn.dataset.haptic = "light";
      btn.setAttribute("aria-label", opt.label);
      btn.title = opt.label;
      if (opt.icon) {
        btn.appendChild(createHaIcon(opt.icon));
      } else {
        btn.textContent = opt.shortLabel;
      }
      btn.addEventListener("click", () => {
        this._rangeUserTouched = true;
        this._activeRange = opt.value;
        this._activeBarDetail = "";
        this._selectedPointIndex = -1;
        this._renderView();
      });
      rangeWrap.appendChild(btn);
    }

    hydrateHistoryFallbackHaIcons(this.shadowRoot);
    this._initHaptics();

    const bindFilterSelectInteractionGuard = (selectEl) => {
      if (!selectEl) return;
      selectEl.addEventListener("pointerdown", () => {
        this._filterSelectInteracting = true;
        if (this._filterSelectInteractTimer) {
          clearTimeout(this._filterSelectInteractTimer);
        }
        this._filterSelectInteractTimer = setTimeout(() => {
          this._filterSelectInteracting = false;
          this._filterSelectInteractTimer = null;
        }, 1500);
      });
      const flushDeferredSelectSync = () => {
        if (this._filterSelectInteractTimer) {
          clearTimeout(this._filterSelectInteractTimer);
          this._filterSelectInteractTimer = null;
        }
        this._filterSelectInteracting = false;
        if (this._pendingFilterSelectSync) {
          this._pendingFilterSelectSync = false;
          this._renderView();
        }
      };
      selectEl.addEventListener("blur", flushDeferredSelectSync);
      selectEl.addEventListener("focusout", flushDeferredSelectSync);
    };

    const storeFilter = this.shadowRoot.querySelector('[data-role="store-filter"]');
    bindFilterSelectInteractionGuard(storeFilter);
    storeFilter.addEventListener("change", () => {
      if (this._filterSelectInteractTimer) {
        clearTimeout(this._filterSelectInteractTimer);
        this._filterSelectInteractTimer = null;
      }
      this._filterSelectInteracting = false;
      this._pendingFilterSelectSync = false;
      this._haptic("selection");
      this._selectedStoreId = storeFilter.value || "all";
      this._selectedBreakdownKey = null;
      this._activeBarDetail = "";
      this._selectedPointIndex = -1;
      this._renderView();
    });

    const shopperFilter = this.shadowRoot.querySelector('[data-role="shopper-filter"]');
    bindFilterSelectInteractionGuard(shopperFilter);
    shopperFilter.addEventListener("change", () => {
      if (this._filterSelectInteractTimer) {
        clearTimeout(this._filterSelectInteractTimer);
        this._filterSelectInteractTimer = null;
      }
      this._filterSelectInteracting = false;
      this._pendingFilterSelectSync = false;
      this._haptic("selection");
      this._selectedShopperKey = shopperFilter.value || "all";
      this._selectedBreakdownKey = null;
      this._activeBarDetail = "";
      this._selectedPointIndex = -1;
      this._renderView();
    });

    const startInput = this.shadowRoot.querySelector('[data-role="custom-start"]');
    const endInput = this.shadowRoot.querySelector('[data-role="custom-end"]');
    startInput.value = this._customStartStr;
    endInput.value = this._customEndStr;
    startInput.addEventListener("change", () => {
      if (startInput.value) {
        this._haptic("selection");
        this._customStartStr = startInput.value;
        this._selectedPointIndex = -1;
        this._renderView();
      }
    });
    endInput.addEventListener("change", () => {
      if (endInput.value) {
        this._haptic("selection");
        this._customEndStr = endInput.value;
        this._selectedPointIndex = -1;
        this._renderView();
      }
    });

    this.shadowRoot.querySelector('[data-role="check-all-items"]').addEventListener("click", () => {
      this._hiddenItemKeys.clear();
      this._activeBarDetail = "";
      this._renderView();
    });

    this.shadowRoot.querySelector('[data-role="uncheck-all-items"]').addEventListener("click", () => {
      const { itemsInRange, restockCandidates } = this._computeFilteredData();
      for (const it of itemsInRange) {
        this._hiddenItemKeys.add(it.key);
      }
      for (const rc of restockCandidates) {
        this._hiddenItemKeys.add(rc.key);
      }
      this._activeBarDetail = "";
      this._renderView();
    });

    this.shadowRoot.querySelector('[data-role="settings-gear"]').addEventListener("click", (ev) => {
      ev.stopPropagation();
      this._toggleDrawer(!this._drawerOpen);
    });
    this.shadowRoot.querySelector('[data-role="settings-close"]').addEventListener("click", (ev) => {
      ev.stopPropagation();
      this._toggleDrawer(false);
    });
    this.shadowRoot.querySelector('[data-role="drawer-backdrop"]').addEventListener("click", () => {
      this._toggleDrawer(false);
    });
  }

  _toggleDrawer(open) {
    this._drawerOpen = Boolean(open);
    if (this._drawerOpen) {
      this._mountDrawerContents();
    }
    const drawer = this.shadowRoot?.querySelector('[data-role="settings-drawer"]');
    const backdrop = this.shadowRoot?.querySelector('[data-role="drawer-backdrop"]');
    if (drawer) drawer.dataset.open = String(this._drawerOpen);
    if (backdrop) backdrop.dataset.open = String(this._drawerOpen);
  }

  _mountDrawerContents() {
    const prefsMount = this.shadowRoot?.querySelector('[data-role="user-prefs-mount"]');
    if (prefsMount) {
      let card = prefsMount.querySelector('[data-role="pinkify-pref-card"]');
      if (!card) {
        card = document.createElement("label");
        card.className = "pinkify-pref-card";
        card.dataset.role = "pinkify-pref-card";
        const copy = document.createElement("div");
        const title = document.createElement("div");
        title.className = "pinkify-pref-title";
        title.textContent = '"Pink-ify" Theme';
        const sub = document.createElement("div");
        sub.className = "pinkify-pref-sub";
        sub.dataset.role = "pinkify-pref-sub";
        copy.append(title, sub);
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.className = "pinkify-checkbox";
        cb.dataset.role = "pinkify-checkbox";
        cb.dataset.haptic = "light";
        cb.addEventListener("change", () => {
          this._saveUserPinkify(cb.checked);
        });
        card.append(copy, cb);
        prefsMount.replaceChildren(card);
      }
      const sub = card.querySelector('[data-role="pinkify-pref-sub"]');
      const nextSubText = `Personal to ${this._getCurrentUserName()} \u00b7 Syncs across Aisle Flow cards`;
      if (sub && sub.textContent !== nextSubText) {
        sub.textContent = nextSubText;
      }
      const cb = card.querySelector('[data-role="pinkify-checkbox"]');
      if (cb && cb.checked !== Boolean(this._userPinkify)) {
        cb.checked = Boolean(this._userPinkify);
      }
    }

    const editorMount = this.shadowRoot?.querySelector('[data-role="live-editor-mount"]');
    if (editorMount) {
      const locked = this._isCardSettingsLocked();
      editorMount.hidden = locked;
      if (!locked) {
        let editor = editorMount.querySelector('[data-role="live-editor"]');
        if (!editor) {
          editor = document.createElement(EDITOR_TAG);
          editor.dataset.role = "live-editor";
          editor.dataset.liveDrawer = "true";
          editor.hass = this._hass;
          editor.addEventListener("config-changed", (ev) => {
            this._handleLiveEditorConfigChanged(ev);
          });
          editorMount.appendChild(editor);
        }
        editor.dataset.liveDrawer = "true";
        editor.dataset.pinkify = String(Boolean(this._userPinkify));
        editor.hass = this._hass;
        const nextConfigSig = JSON.stringify(this._config);
        if (editor._lastSyncedConfigSig !== nextConfigSig) {
          editor._lastSyncedConfigSig = nextConfigSig;
          editor.setConfig(this._config);
        }
      }
    }
  }

  _handleLiveEditorConfigChanged(ev) {
    ev.stopPropagation();
    const incoming = ev.detail?.config;
    if (!incoming || this._isCardSettingsLocked()) return;
    const prevDefaultRange = this._config.default_range;
    const prevDefaultMode = this._config.default_chart_mode;
    const cardId = incoming.card_id || this._config.card_id || "default";
    this._config = sanitizeCardConfig({
      ...incoming,
      card_id: cardId,
    });
    const liveEditor = this.shadowRoot?.querySelector('[data-role="live-editor"]');
    if (liveEditor) {
      liveEditor._lastSyncedConfigSig = JSON.stringify(this._config);
    }
    if (this._config.default_range !== prevDefaultRange) {
      this._rangeUserTouched = false;
      this._activeRange = this._config.default_range;
    }
    if (this._config.default_chart_mode !== prevDefaultMode) {
      this._chartModeUserTouched = false;
      this._activeChartMode = normalizeChartMode(this._config.default_chart_mode);
    }

    if (this._isInsideEditDialog()) {
      const dialogConfig = sanitizeCardConfig({
        ...this._config,
        card_id: cardId,
        config_rev: Date.now(),
      });
      this._config = dialogConfig;
      this._rawLovelaceConfig = deepClone(dialogConfig);
      this._applyConfigToView();
      this.dispatchEvent(
        new CustomEvent("config-changed", {
          detail: { config: deepClone(dialogConfig) },
          bubbles: true,
          composed: true,
        })
      );
      return;
    }

    this._pendingCardSettingsSeq += 1;
    const slotKey = `${CARD_TAG}:${cardId}`;
    this._cardSettingsMap = {
      ...this._cardSettingsMap,
      [slotKey]: {
        card_type: CARD_TAG,
        card_id: cardId,
        updated_at: Date.now(),
        settings: extractHistoryFramingSettings(this._config),
        base_config: extractHistoryBaseConfig(this._rawLovelaceConfig),
      },
    };
    this._applyConfigToView();
    writeLocalConfigOverride(cardId, this._config);

    clearTimeout(this._saveDebounceTimer);
    this._saveDebounceTimer = setTimeout(() => {
      this._saveDebounceTimer = null;
      this._persistCardSettingsToBackend();
    }, SAVE_DEBOUNCE_MS);
  }

  async _persistCardSettingsToBackend() {
    if (this._isCardSettingsLocked()) return;
    const cardId = this._config.card_id || "default";
    const slotKey = `${CARD_TAG}:${cardId}`;
    const seq = this._pendingCardSettingsSeq;
    if (
      this._backendStatus === "unavailable" ||
      typeof this._hass?.callWS !== "function"
    ) {
      if (seq > this._ackedCardSettingsSeq) {
        this._ackedCardSettingsSeq = seq;
      }
      writeLocalConfigOverride(cardId, this._config);
      return;
    }
    try {
      const resp = await this._hass.callWS({
        type: "aisle_flow/mutate",
        action: "update_card_settings",
        payload: {
          card_type: CARD_TAG,
          card_id: cardId,
          settings: extractHistoryFramingSettings(this._config),
          base_config: extractHistoryBaseConfig(this._rawLovelaceConfig),
        },
        op_id: generateEntityId("op"),
      });
      if (seq > this._ackedCardSettingsSeq) {
        this._ackedCardSettingsSeq = seq;
      }
      if (resp?.state?.card_settings && typeof resp.state.card_settings === "object") {
        const nextCardSettings = deepClone(resp.state.card_settings);
        if (this._hasPendingCardSettingsSave() && this._cardSettingsMap?.[slotKey]) {
          nextCardSettings[slotKey] = deepClone(this._cardSettingsMap[slotKey]);
        }
        this._cardSettingsMap = nextCardSettings;
      }
      if (!this._hasPendingCardSettingsSave()) {
        clearLocalConfigOverride(cardId);
      }
    } catch (err) {
      if (seq > this._ackedCardSettingsSeq) {
        this._ackedCardSettingsSeq = seq;
      }
      if (["unauthorized", "not_found", "invalid_format"].includes(String(err?.code || ""))) {
        this._haptic("failure");
      }
      console.debug(
        `[${CARD_TAG}] Card settings save fallback (localStorage kept):`,
        err?.message || err
      );
    }
  }

  async _quickAddRestockItem(restockItem) {
    const targetStore = restockItem?.targetStore;
    if (!restockItem || !targetStore || this._quickAddingKeys.has(restockItem.key)) {
      return;
    }
    this._quickAddingKeys.add(restockItem.key);
    const confirmKey = `restock_add_${restockItem.key}`;
    this._expectHapticConfirmation(confirmKey);

    if (
      this._backendStatus === "unavailable" ||
      typeof this._hass?.callWS !== "function"
    ) {
      this._quickAddingKeys.delete(restockItem.key);
      const rawFallback = readSandboxFallbackStore() || createStarterFallbackState();
      if (rawFallback && Array.isArray(rawFallback.lists)) {
        const rawStore = rawFallback.lists.find((s) => s && s.id === targetStore.id);
        if (rawStore) {
          rawStore.items = Array.isArray(rawStore.items) ? rawStore.items : [];
          const existing = rawStore.items.find(
            (it) => it && normalizeItemKey(it.name) === restockItem.key
          );
          if (existing) {
            existing.checked = false;
          } else {
            rawStore.items.push({
              id: generateEntityId("item"),
              name: restockItem.name,
              quantity: restockItem.lastQuantity || "1",
              description: "",
              aisle_id: restockItem.aisleId || "uncategorized",
              image: null,
              checked: false,
              starred: false,
            });
          }
          writeSandboxFallbackStore(rawFallback);
          this._stateData = normalizeHistoryState(rawFallback);
          if (this._broadcastChannel) {
            try {
              this._broadcastChannel.postMessage({
                type: "sandbox_store",
                sender: this._instanceId,
                store_data: rawFallback,
              });
            } catch (_) {}
          }
        }
      } else {
        const listObj = (this._stateData.lists || []).find(
          (s) => s.id === targetStore.id
        );
        if (listObj) {
          listObj.activeItemKeys.add(restockItem.key);
        }
      }
      this._confirmPendingHaptic(confirmKey, "success");
      this._activeBarDetail = `Added ${restockItem.name} to ${targetStore.name}`;
      this._renderView();
      return;
    }

    try {
      const resp = await this._hass.callWS({
        type: "aisle_flow/mutate",
        action: "add_item",
        payload: {
          store_id: targetStore.id,
          name: restockItem.name,
        },
        op_id: generateEntityId("op"),
      });
      this._quickAddingKeys.delete(restockItem.key);
      if (resp?.state && typeof resp.state === "object") {
        if (
          resp.state.global_settings &&
          typeof resp.state.global_settings === "object"
        ) {
          this._globalSettings = deepClone(resp.state.global_settings);
        }
        if (
          resp.state.card_settings &&
          typeof resp.state.card_settings === "object"
        ) {
          const cardId = this._config?.card_id || "default";
          const slotKey = `${CARD_TAG}:${cardId}`;
          const nextCardSettings = deepClone(resp.state.card_settings);
          if (this._hasPendingCardSettingsSave() && this._cardSettingsMap?.[slotKey]) {
            nextCardSettings[slotKey] = deepClone(this._cardSettingsMap[slotKey]);
          }
          this._cardSettingsMap = nextCardSettings;
        }
        this._stateData = normalizeHistoryState(resp.state);
        const uid = this._getCurrentUserId();
        if (uid && uid !== "local_user") {
          const cleanState = stripAuthSigFromState(resp.state);
          writeCachedUserState(
            uid,
            cleanState,
            this._globalSettings,
            this._cardSettingsMap
          );
          if (this._broadcastChannel) {
            try {
              this._broadcastChannel.postMessage({
                type: "user_state_cache",
                sender: this._instanceId,
                user_id: uid,
                store_data: cleanState,
                global_settings: this._globalSettings,
                card_settings: this._cardSettingsMap,
              });
            } catch (_) {}
          }
        }
      }
      this._confirmPendingHaptic(confirmKey, "success");
      this._activeBarDetail = `Added ${restockItem.name} to ${targetStore.name}`;
      this._renderView();
    } catch (err) {
      this._quickAddingKeys.delete(restockItem.key);
      this._clearPendingHaptic(confirmKey);
      this._haptic("failure");
      this._activeBarDetail = `Could not add ${restockItem.name}: ${err?.message || "Permission denied"}`;
      this._renderView();
    }
  }

  _applyConfigToView() {
    if (!this._domBuilt || this._pickerPreviewMode) return;
    this.dataset.compact = String(Boolean(this._config.compact_density));
    this._applyPinkifyState();
    this._syncViewportSizing();
    this._renderView();
  }

  _resolveActiveWindow() {
    const now = Date.now();
    if (this._activeRange === "custom") {
      const { startMs, endMs } = parseLocalDateInputBounds(
        this._customStartStr,
        this._customEndStr
      );
      const sDt = new Date(startMs);
      const eDt = new Date(endMs);
      const sNoon = new Date(
        sDt.getFullYear(),
        sDt.getMonth(),
        sDt.getDate(),
        12,
        0,
        0,
        0
      ).getTime();
      const eNoon = new Date(
        eDt.getFullYear(),
        eDt.getMonth(),
        eDt.getDate(),
        12,
        0,
        0,
        0
      ).getTime();
      const spanDays = Math.max(1, Math.round((eNoon - sNoon) / DAY_MS) + 1);
      const prevStartMs = new Date(
        sDt.getFullYear(),
        sDt.getMonth(),
        sDt.getDate() - spanDays,
        0,
        0,
        0,
        0
      ).getTime();
      return {
        startMs,
        endMs,
        prevStartMs,
        prevEndMs: startMs - 1,
      };
    }
    const def =
      RANGE_OPTIONS.find((r) => r.value === this._activeRange) || RANGE_OPTIONS[1];
    const days = def.days || 30;
    const nowDt = new Date(now);
    const startDt = new Date(
      nowDt.getFullYear(),
      nowDt.getMonth(),
      nowDt.getDate() - (days - 1),
      0,
      0,
      0,
      0
    );
    const startMs = startDt.getTime();
    const prevStartMs = new Date(
      startDt.getFullYear(),
      startDt.getMonth(),
      startDt.getDate() - days,
      0,
      0,
      0,
      0
    ).getTime();
    return {
      startMs,
      endMs: now,
      prevStartMs,
      prevEndMs: startMs - 1,
    };
  }

  _resolveAisleLabel(aisleId, storeAisleLookup) {
    const clean = String(aisleId || "uncategorized").trim() || "uncategorized";
    if (DEFAULT_AISLE_LABELS[clean]) {
      return DEFAULT_AISLE_LABELS[clean];
    }
    if (storeAisleLookup && storeAisleLookup.has(clean)) {
      return storeAisleLookup.get(clean);
    }
    return "Uncategorized";
  }

  _computeFilteredData() {
    const { startMs, endMs, prevStartMs, prevEndMs } =
      this._resolveActiveWindow();

    const storeFilter = this._selectedStoreId || "all";
    const shopperFilter = this._selectedShopperKey || "all";

    const knownStores = new Map();
    const accessibleListsMap = new Map();
    const customAisleNames = new Map();
    for (const s of this._stateData.lists || []) {
      knownStores.set(s.id, s.name);
      accessibleListsMap.set(s.id, s);
      if (s.aisleNames && typeof s.aisleNames === "object") {
        for (const [aid, aname] of Object.entries(s.aisleNames)) {
          if (aid && aname && !customAisleNames.has(aid)) {
            customAisleNames.set(aid, aname);
          }
        }
      }
    }

    const knownShoppers = new Map();
    for (const [uid, uname] of this._householdUsersMap.entries()) {
      knownShoppers.set(`uid:${uid}`, uname);
    }
    if (this._hass?.user?.id) {
      const selfId = String(this._hass.user.id);
      const selfKey = `uid:${selfId}`;
      if (!knownShoppers.has(selfKey)) {
        knownShoppers.set(selfKey, String(this._hass.user.name || selfId));
      }
    }

    for (const h of this._stateData.history || []) {
      for (const p of h.purchases || []) {
        if (p.store_id && !knownStores.has(p.store_id)) {
          knownStores.set(p.store_id, p.store_name || p.store_id);
        }
        if (p.user_id) {
          const skey = `uid:${p.user_id}`;
          const resolvedName =
            this._householdUsersMap.get(p.user_id) || p.user_name || p.user_id;
          if (!knownShoppers.has(skey)) {
            knownShoppers.set(skey, resolvedName);
          }
        } else if (p.user_name) {
          const skey = `name:${p.user_name}`;
          if (!knownShoppers.has(skey)) {
            knownShoppers.set(skey, p.user_name);
          }
        }
      }
    }

    const effectiveStoreFilter =
      storeFilter !== "all" && !knownStores.has(storeFilter) ? "all" : storeFilter;
    const effectiveShopperFilter =
      shopperFilter !== "all" && !knownShoppers.has(shopperFilter)
        ? "all"
        : shopperFilter;

    const matchesFilters = (ev) => {
      if (effectiveStoreFilter !== "all" && ev.store_id !== effectiveStoreFilter) {
        return false;
      }
      if (
        effectiveShopperFilter !== "all" &&
        getEventShopperKey(ev) !== effectiveShopperFilter
      ) {
        return false;
      }
      return true;
    };

    const itemsInRange = [];
    const restockCandidates = [];
    const now = Date.now();
    const accessibleListsArr = Array.from(accessibleListsMap.values());

    for (const entry of this._stateData.history || []) {
      const allFilteredEvents = (entry.purchases || []).filter(matchesFilters);
      const cadenceDays = computeRepeatCadenceDays(allFilteredEvents);

      const resolvedDefaultAisleId =
        (effectiveStoreFilter !== "all" &&
          entry.store_aisle_overrides?.[effectiveStoreFilter]) ||
        entry.default_aisle_id ||
        "uncategorized";
      const resolvedDefaultAisleName = this._resolveAisleLabel(
        resolvedDefaultAisleId,
        customAisleNames
      );

      // Build Restock Watchlist entry for repeat staples (>= 2 distinct-day checkouts)
      if (cadenceDays !== null && allFilteredEvents.length >= 2) {
        const latestEv = allFilteredEvents[allFilteredEvents.length - 1];
        const daysSince = Math.max(0, Math.round((now - latestEv.ts) / DAY_MS));
        const ratio = daysSince / cadenceDays;

        let targetStore = null;
        if (effectiveStoreFilter !== "all" && accessibleListsMap.has(effectiveStoreFilter)) {
          targetStore = accessibleListsMap.get(effectiveStoreFilter);
        } else if (latestEv.store_id && accessibleListsMap.has(latestEv.store_id)) {
          targetStore = accessibleListsMap.get(latestEv.store_id);
        } else if (accessibleListsArr.length > 0) {
          targetStore = accessibleListsArr[0];
        }

        let onListStore = null;
        if (effectiveStoreFilter !== "all" && accessibleListsMap.has(effectiveStoreFilter)) {
          const st = accessibleListsMap.get(effectiveStoreFilter);
          if (st?.activeItemKeys?.has(entry.key)) {
            onListStore = st;
          }
        } else if (targetStore?.activeItemKeys?.has(entry.key)) {
          onListStore = targetStore;
        } else {
          onListStore =
            accessibleListsArr.find((st) => st.activeItemKeys?.has(entry.key)) || null;
        }

        let status = "stocked";
        if (onListStore) {
          status = "on_list";
        } else if (ratio >= 1.15) {
          status = "overdue";
        } else if (ratio >= 0.8) {
          status = "due_soon";
        }

        restockCandidates.push({
          key: entry.key,
          name: entry.name,
          aisleId: resolvedDefaultAisleId,
          aisleName: resolvedDefaultAisleName,
          lastQuantity: entry.last_quantity || "1",
          totalPurchases: allFilteredEvents.length,
          lastPurchasedTs: latestEv.ts,
          cadenceDays,
          daysSince,
          ratio,
          status,
          onListStore,
          targetStore,
          included: !this._hiddenItemKeys.has(entry.key),
        });
      }

      const matchingEvents = allFilteredEvents.filter(
        (ev) => ev.ts >= startMs && ev.ts <= endMs
      );
      if (matchingEvents.length === 0) continue;

      const prevCount = allFilteredEvents.filter(
        (ev) => ev.ts >= prevStartMs && ev.ts <= prevEndMs
      ).length;
      const delta = matchingEvents.length - prevCount;
      const isNewInWindow = prevCount === 0 && allFilteredEvents[0]?.ts >= startMs;

      const lastEv = matchingEvents[matchingEvents.length - 1];
      const lastInRange = lastEv.ts;
      const lastPurchasedTs =
        effectiveStoreFilter === "all" &&
        effectiveShopperFilter === "all" &&
        this._activeRange !== "custom"
          ? entry.last_purchased || lastInRange
          : lastInRange;
      const lastShopperName = lastEv.user_id
        ? this._householdUsersMap.get(lastEv.user_id) || lastEv.user_name || ""
        : lastEv.user_name || "";

      const itemAisleIds = new Set();
      const itemStoreKeys = new Set();
      for (const ev of matchingEvents) {
        const evAisleId =
          (ev.store_id && entry.store_aisle_overrides?.[ev.store_id]) ||
          entry.default_aisle_id ||
          "uncategorized";
        itemAisleIds.add(`aisle:${evAisleId}`);
        itemStoreKeys.add(`store:${ev.store_id || ev.store_name || "unassigned"}`);
      }

      itemsInRange.push({
        key: entry.key,
        name: entry.name,
        aisleId: resolvedDefaultAisleId,
        aisleName: resolvedDefaultAisleName,
        storeOverrides: entry.store_aisle_overrides || {},
        count: matchingEvents.length,
        prevCount,
        delta,
        isNewInWindow,
        cadenceDays,
        lastPurchasedTs,
        lastShopperName,
        events: matchingEvents,
        itemAisleIds,
        itemStoreKeys,
        included: !this._hiddenItemKeys.has(entry.key),
      });
    }

    itemsInRange.sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      if (b.delta !== a.delta) return b.delta - a.delta;
      if (b.lastPurchasedTs !== a.lastPurchasedTs) return b.lastPurchasedTs - a.lastPurchasedTs;
      return a.name.localeCompare(b.name);
    });

    const statusPriority = { overdue: 0, due_soon: 1, on_list: 2, stocked: 3 };
    restockCandidates.sort((a, b) => {
      const pa = statusPriority[a.status] ?? 4;
      const pb = statusPriority[b.status] ?? 4;
      if (pa !== pb) return pa - pb;
      if (Math.abs(b.ratio - a.ratio) > 0.02) return b.ratio - a.ratio;
      return b.totalPurchases - a.totalPurchases;
    });

    return {
      startMs,
      endMs,
      knownStores,
      customAisleNames,
      effectiveStoreFilter,
      knownShoppers,
      effectiveShopperFilter,
      itemsInRange,
      restockCandidates,
    };
  }

  _buildTimelineBuckets(startMs, endMs, visibleItems) {
    const sDt = new Date(startMs);
    const eDt = new Date(endMs);
    const sNoon = new Date(
      sDt.getFullYear(),
      sDt.getMonth(),
      sDt.getDate(),
      12,
      0,
      0,
      0
    ).getTime();
    const eNoon = new Date(
      eDt.getFullYear(),
      eDt.getMonth(),
      eDt.getDate(),
      12,
      0,
      0,
      0
    ).getTime();
    const spanDays = Math.max(1, Math.round((eNoon - sNoon) / DAY_MS) + 1);
    const buckets = [];

    if (spanDays <= 14) {
      const cursor = new Date(startMs);
      cursor.setHours(0, 0, 0, 0);
      while (cursor.getTime() <= endMs) {
        const bStart = cursor.getTime();
        const nextDay = new Date(
          cursor.getFullYear(),
          cursor.getMonth(),
          cursor.getDate() + 1,
          0,
          0,
          0,
          0
        );
        const bEnd = nextDay.getTime() - 1;
        buckets.push({
          label: formatShortBucketDate(bStart, "day", this._hass),
          fullLabel: formatPurchaseDate(bStart, this._hass) || "",
          startMs: bStart,
          endMs: bEnd,
          count: 0,
          tripIds: new Set(),
          itemCounts: new Map(),
        });
        cursor.setTime(nextDay.getTime());
      }
    } else if (spanDays <= 125) {
      const cursor = new Date(startMs);
      cursor.setHours(0, 0, 0, 0);
      while (cursor.getTime() <= endMs) {
        const bStart = cursor.getTime();
        const nextWeek = new Date(
          cursor.getFullYear(),
          cursor.getMonth(),
          cursor.getDate() + 7,
          0,
          0,
          0,
          0
        );
        const bEnd = Math.min(endMs, nextWeek.getTime() - 1);
        const sLbl = formatShortBucketDate(bStart, "day", this._hass);
        const eLbl = formatShortBucketDate(bEnd, "day", this._hass);
        buckets.push({
          label: sLbl,
          fullLabel: `${sLbl} \u2013 ${eLbl}`,
          startMs: bStart,
          endMs: bEnd,
          count: 0,
          tripIds: new Set(),
          itemCounts: new Map(),
        });
        cursor.setTime(nextWeek.getTime());
      }
    } else {
      const startD = new Date(startMs);
      const cursor = new Date(startD.getFullYear(), startD.getMonth(), 1, 0, 0, 0, 0);
      while (cursor.getTime() <= endMs) {
        const bStart = Math.max(startMs, cursor.getTime());
        const nextMonth = new Date(
          cursor.getFullYear(),
          cursor.getMonth() + 1,
          1,
          0,
          0,
          0,
          0
        );
        const bEnd = Math.min(endMs, nextMonth.getTime() - 1);
        const lbl = formatShortBucketDate(cursor.getTime(), "month", this._hass);
        buckets.push({
          label: lbl,
          fullLabel: lbl,
          startMs: bStart,
          endMs: bEnd,
          count: 0,
          tripIds: new Set(),
          itemCounts: new Map(),
        });
        cursor.setTime(nextMonth.getTime());
      }
    }

    for (const item of visibleItems) {
      for (const ev of item.events) {
        const b = buckets.find((bk) => ev.ts >= bk.startMs && ev.ts <= bk.endMs);
        if (b) {
          b.count += 1;
          b.tripIds.add(ev.checkout_id || `ts_${ev.ts}`);
          b.itemCounts.set(item.name, (b.itemCounts.get(item.name) || 0) + 1);
        }
      }
    }

    return buckets.map((b) => {
      const topItems = Array.from(b.itemCounts.entries())
        .sort((a, c) => c[1] - a[1])
        .slice(0, 3)
        .map(([nm]) => nm);
      return {
        label: b.label,
        fullLabel: b.fullLabel,
        count: b.count,
        tripCount: b.tripIds.size,
        topItems,
      };
    });
  }

  _buildBreakdownSlices(visibleItems, knownStores, customAisleNames) {
    const dim = this._breakdownDimension === "store" ? "store" : "aisle";
    const groupMap = new Map();
    let totalEvents = 0;

    for (const item of visibleItems) {
      for (const ev of item.events) {
        totalEvents += 1;
        let sliceKey = "";
        let sliceLabel = "";
        if (dim === "store") {
          const rawStoreKey = ev.store_id || ev.store_name || "unassigned";
          sliceKey = `store:${rawStoreKey}`;
          sliceLabel =
            (ev.store_id && knownStores.get(ev.store_id)) ||
            ev.store_name ||
            "Unassigned Store";
        } else {
          const aid =
            (ev.store_id && item.storeOverrides?.[ev.store_id]) ||
            item.aisleId ||
            "uncategorized";
          sliceKey = `aisle:${aid}`;
          sliceLabel = this._resolveAisleLabel(aid, customAisleNames);
        }
        const cur = groupMap.get(sliceKey) || {
          key: sliceKey,
          label: sliceLabel,
          count: 0,
          itemKeys: new Set(),
        };
        cur.count += 1;
        cur.itemKeys.add(item.key);
        groupMap.set(sliceKey, cur);
      }
    }

    const sorted = Array.from(groupMap.values()).sort(
      (a, b) => b.count - a.count || a.label.localeCompare(b.label)
    );

    let finalSlices = sorted;
    if (sorted.length > 8) {
      const top7 = sorted.slice(0, 7);
      const rest = sorted.slice(7);
      const otherKeys = new Set();
      let otherCount = 0;
      for (const r of rest) {
        otherCount += r.count;
        for (const ik of r.itemKeys) otherKeys.add(ik);
      }
      top7.push({
        key: `${dim}:__other__`,
        label: `Other (${rest.length})`,
        count: otherCount,
        itemKeys: otherKeys,
      });
      finalSlices = top7;
    }

    return {
      totalEvents,
      slices: finalSlices.map((s, idx) => ({
        ...s,
        color: DONUT_SLICE_COLORS[idx % DONUT_SLICE_COLORS.length],
        pct: totalEvents > 0 ? Math.round((s.count / totalEvents) * 100) : 0,
      })),
    };
  }

  _renderEmptyChartState(mountEl, message) {
    const empty = document.createElement("div");
    empty.className = "chart-empty";
    empty.dataset.role = "chart-empty";
    empty.textContent = message;
    mountEl.replaceChildren(empty);
  }

  _renderTrendingView(headerEl, mountEl, detailEl, visibleItems) {
    const titleGroup = document.createElement("div");
    titleGroup.className = "frame-title-group";
    const title = document.createElement("span");
    title.className = "frame-title";
    title.textContent =
      this._trendingSortMode === "rising"
        ? "Trending Foods (Rising Fastest)"
        : "Trending & Top Staples";
    titleGroup.appendChild(title);

    const sortToggle = document.createElement("div");
    sortToggle.className = "sub-icon-toggle";
    sortToggle.setAttribute("role", "group");
    sortToggle.setAttribute("aria-label", "Sort Leaderboard");

    const sortDefs = [
      {
        mode: "top",
        icon: "mdi:sort-numeric-descending",
        label: "Sort by most purchased in period",
      },
      {
        mode: "rising",
        icon: "mdi:fire",
        label: "Sort by fastest rising vs. prior period",
      },
    ];
    for (const sDef of sortDefs) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sub-icon-btn";
      btn.dataset.role = `trending-sort-${sDef.mode}`;
      btn.dataset.active = String(this._trendingSortMode === sDef.mode);
      btn.dataset.haptic = "light";
      btn.setAttribute("aria-label", sDef.label);
      btn.title = sDef.label;
      btn.appendChild(createHaIcon(sDef.icon));
      btn.addEventListener("click", () => {
        this._trendingSortMode = sDef.mode;
        this._activeBarDetail = "";
        this._renderView();
      });
      sortToggle.appendChild(btn);
    }
    headerEl.replaceChildren(titleGroup, sortToggle);

    if (visibleItems.length === 0) {
      this._renderEmptyChartState(
        mountEl,
        "All items below are unchecked \u2014 check an item to include it in Trending."
      );
      return;
    }

    const ranked = [...visibleItems].sort((a, b) => {
      if (this._trendingSortMode === "rising") {
        if (b.delta !== a.delta) return b.delta - a.delta;
        if (b.count !== a.count) return b.count - a.count;
      } else {
        if (b.count !== a.count) return b.count - a.count;
        if (b.delta !== a.delta) return b.delta - a.delta;
      }
      return b.lastPurchasedTs - a.lastPurchasedTs;
    });

    const limited = ranked.slice(0, this._config.max_bars || 15);
    const maxCount = Math.max(1, ...limited.map((it) => it.count));

    const listEl = document.createElement("div");
    listEl.className = "trending-list";
    listEl.dataset.role = "trending-leaderboard";

    limited.forEach((it, idx) => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "trending-row";
      row.dataset.role = "trending-row";
      row.dataset.itemKey = it.key;
      row.dataset.selected = String(this._selectedTrendingKey === it.key);
      row.dataset.haptic = "light";

      const top = document.createElement("div");
      top.className = "trending-row-top";

      const nameWrap = document.createElement("div");
      nameWrap.className = "trending-name-wrap";

      const rankSpan = document.createElement("span");
      rankSpan.className = "trending-rank";
      rankSpan.textContent = `${idx + 1}.`;

      const nameSpan = document.createElement("span");
      nameSpan.className = "trending-name";
      nameSpan.textContent = it.name;

      const aisleSpan = document.createElement("span");
      aisleSpan.className = "trending-aisle";
      aisleSpan.textContent = it.aisleName;

      nameWrap.append(rankSpan, nameSpan, aisleSpan);

      const metrics = document.createElement("div");
      metrics.className = "trending-metrics";

      const trendPill = document.createElement("span");
      trendPill.className = "trend-pill";
      if (it.isNewInWindow) {
        trendPill.dataset.trend = "new";
        trendPill.textContent = "New";
      } else if (it.delta > 0) {
        trendPill.dataset.trend = "up";
        trendPill.textContent = `\u25b2 +${it.delta}`;
      } else if (it.delta < 0) {
        trendPill.dataset.trend = "down";
        trendPill.textContent = `\u25bc ${it.delta}`;
      } else {
        trendPill.dataset.trend = "steady";
        trendPill.textContent = "Steady";
      }
      metrics.appendChild(trendPill);

      if (it.cadenceDays !== null) {
        const cad = document.createElement("span");
        cad.className = "cadence-tag";
        cad.textContent = `~${it.cadenceDays}d`;
        metrics.appendChild(cad);
      }

      const countSpan = document.createElement("span");
      countSpan.className = "trending-count";
      countSpan.textContent = `${it.count}\u00d7`;
      metrics.appendChild(countSpan);

      top.append(nameWrap, metrics);

      const track = document.createElement("div");
      track.className = "trending-bar-track";
      const fill = document.createElement("div");
      fill.className = "trending-bar-fill";
      fill.dataset.rising = String(it.delta > 0);
      const pct = Math.max(10, Math.round((it.count / maxCount) * 100));
      fill.style.width = `${pct}%`;
      track.appendChild(fill);

      row.append(top, track);

      const lpStr = formatPurchaseDate(it.lastPurchasedTs, this._hass) || "Never";
      const deltaCopy = it.isNewInWindow
        ? "New this period"
        : it.delta > 0
          ? `+${it.delta} vs. prior period`
          : it.delta < 0
            ? `${it.delta} vs. prior period`
            : "Same pace as prior period";
      const cadCopy = it.cadenceDays ? ` \u00b7 Cycle: ~${it.cadenceDays}d` : "";
      const summary = `${it.name} \u00b7 ${it.count}\u00d7 (${deltaCopy})${cadCopy} \u00b7 Last: ${lpStr}`;
      row.setAttribute("aria-label", summary);

      row.addEventListener("click", () => {
        this._selectedTrendingKey = it.key;
        this._activeBarDetail = summary;
        if (detailEl) {
          detailEl.textContent = summary;
        }
        for (const r of listEl.querySelectorAll(".trending-row")) {
          r.dataset.selected = String(r.dataset.itemKey === it.key);
        }
      });

      listEl.appendChild(row);
    });

    mountEl.replaceChildren(listEl);
    hydrateHistoryFallbackHaIcons(headerEl);
  }

  _renderBreakdownView(
    headerEl,
    mountEl,
    detailEl,
    visibleItems,
    knownStores,
    customAisleNames
  ) {
    const dim = this._breakdownDimension === "store" ? "store" : "aisle";
    const { totalEvents, slices } = this._buildBreakdownSlices(
      visibleItems,
      knownStores,
      customAisleNames
    );

    if (
      this._selectedBreakdownKey &&
      !slices.some((s) => s.key === this._selectedBreakdownKey)
    ) {
      this._selectedBreakdownKey = null;
    }

    const activeSlice =
      slices.find((s) => s.key === this._selectedBreakdownKey) || null;

    const titleGroup = document.createElement("div");
    titleGroup.className = "frame-title-group";
    const title = document.createElement("span");
    title.className = "frame-title";
    title.textContent = dim === "store" ? "Purchases by Store" : "Purchases by Aisle";
    titleGroup.appendChild(title);

    if (activeSlice) {
      const clearBtn = document.createElement("button");
      clearBtn.type = "button";
      clearBtn.className = "frame-filter-chip";
      clearBtn.dataset.role = "clear-slice-filter";
      clearBtn.dataset.haptic = "light";
      clearBtn.title = "Clear slice filter";
      clearBtn.setAttribute("aria-label", `Clear ${activeSlice.label} filter`);
      const chipText = document.createElement("span");
      chipText.textContent = activeSlice.label;
      clearBtn.append(chipText, createHaIcon("mdi:close"));
      clearBtn.addEventListener("click", () => {
        this._selectedBreakdownKey = null;
        this._activeBarDetail = "";
        this._renderView();
      });
      titleGroup.appendChild(clearBtn);
    }

    const dimToggle = document.createElement("div");
    dimToggle.className = "sub-icon-toggle";
    dimToggle.setAttribute("role", "group");
    dimToggle.setAttribute("aria-label", "Breakdown Dimension");

    const dimDefs = [
      { value: "aisle", icon: "mdi:tag-outline", label: "Break down by grocery aisle" },
      { value: "store", icon: "mdi:storefront-outline", label: "Break down by store" },
    ];
    for (const dDef of dimDefs) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sub-icon-btn";
      btn.dataset.role = `breakdown-dim-${dDef.value}`;
      btn.dataset.active = String(dim === dDef.value);
      btn.dataset.haptic = "light";
      btn.setAttribute("aria-label", dDef.label);
      btn.title = dDef.label;
      btn.appendChild(createHaIcon(dDef.icon));
      btn.addEventListener("click", () => {
        this._breakdownDimension = dDef.value;
        this._selectedBreakdownKey = null;
        this._activeBarDetail = "";
        this._renderView();
      });
      dimToggle.appendChild(btn);
    }

    headerEl.replaceChildren(titleGroup, dimToggle);
    hydrateHistoryFallbackHaIcons(headerEl);

    if (slices.length === 0 || totalEvents === 0) {
      this._renderEmptyChartState(
        mountEl,
        "All items below are unchecked \u2014 check an item to view the category breakdown."
      );
      return;
    }

    const layout = document.createElement("div");
    layout.className = "donut-layout";
    layout.dataset.role = "donut-layout";

    const svgWrap = document.createElement("div");
    svgWrap.className = "donut-svg-wrap";

    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("class", "donut-svg");
    svg.setAttribute("data-role", "history-donut-svg");
    svg.setAttribute("viewBox", "0 0 160 160");
    svg.setAttribute("role", "img");
    const a11yTitle = document.createElementNS(ns, "title");
    a11yTitle.textContent = slices
      .map((s) => `${s.label}: ${s.count} (${s.pct}%)`)
      .join(", ");
    svg.appendChild(a11yTitle);

    const cx = 80;
    const cy = 80;
    const radius = 58;
    const circumference = 2 * Math.PI * radius;

    const trackCircle = document.createElementNS(ns, "circle");
    trackCircle.setAttribute("cx", String(cx));
    trackCircle.setAttribute("cy", String(cy));
    trackCircle.setAttribute("r", String(radius));
    trackCircle.setAttribute("fill", "none");
    trackCircle.setAttribute("stroke", "var(--afh-surface)");
    trackCircle.setAttribute("stroke-width", "22");
    svg.appendChild(trackCircle);

    let cumulativeFraction = 0;
    const gapPx = slices.length > 1 ? 2.2 : 0;

    for (const slice of slices) {
      const fraction = slice.count / totalEvents;
      const segLen = Math.max(2, fraction * circumference - gapPx);
      const offset = -cumulativeFraction * circumference;
      cumulativeFraction += fraction;

      const isSelected = activeSlice && activeSlice.key === slice.key;
      const isDimmed = activeSlice && activeSlice.key !== slice.key;

      const seg = document.createElementNS(ns, "circle");
      seg.setAttribute("class", "donut-slice");
      seg.setAttribute("data-role", "donut-slice");
      seg.setAttribute("data-slice-key", slice.key);
      seg.setAttribute("data-haptic", "light");
      seg.setAttribute("cx", String(cx));
      seg.setAttribute("cy", String(cy));
      seg.setAttribute("r", String(radius));
      seg.setAttribute("fill", "none");
      seg.setAttribute("stroke", slice.color);
      seg.setAttribute("stroke-width", isSelected ? "25" : "21");
      seg.setAttribute(
        "stroke-dasharray",
        `${segLen.toFixed(2)} ${circumference.toFixed(2)}`
      );
      seg.setAttribute("stroke-dashoffset", offset.toFixed(2));
      seg.setAttribute("transform", `rotate(-90 ${cx} ${cy})`);
      if (isDimmed) {
        seg.style.opacity = "0.35";
      }

      const tip = document.createElementNS(ns, "title");
      tip.textContent = `${slice.label}: ${slice.count} purchase${slice.count === 1 ? "" : "s"} (${slice.pct}%)`;
      seg.appendChild(tip);

      seg.addEventListener("click", () => {
        this._selectedBreakdownKey =
          this._selectedBreakdownKey === slice.key ? null : slice.key;
        this._activeBarDetail =
          this._selectedBreakdownKey === slice.key
            ? `Filtered to ${slice.label} \u00b7 ${slice.count} purchase${slice.count === 1 ? "" : "s"} (${slice.pct}% of period)`
            : "";
        this._renderView();
      });

      svg.appendChild(seg);
    }

    const center = document.createElement("div");
    center.className = "donut-center";
    const centerVal = document.createElement("span");
    centerVal.className = "donut-center-value";
    centerVal.textContent = activeSlice ? `${activeSlice.pct}%` : String(totalEvents);
    const centerSub = document.createElement("span");
    centerSub.className = "donut-center-sub";
    centerSub.textContent = activeSlice
      ? activeSlice.label
      : totalEvents === 1
        ? "purchase"
        : "purchases";
    center.append(centerVal, centerSub);

    svgWrap.append(svg, center);

    const legend = document.createElement("div");
    legend.className = "donut-legend";
    legend.dataset.role = "donut-legend";

    for (const slice of slices) {
      const isSelected = activeSlice && activeSlice.key === slice.key;
      const isDimmed = activeSlice && activeSlice.key !== slice.key;

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "donut-legend-row";
      btn.dataset.role = "donut-legend-row";
      btn.dataset.sliceKey = slice.key;
      btn.dataset.selected = String(Boolean(isSelected));
      btn.dataset.dimmed = String(Boolean(isDimmed));
      btn.dataset.haptic = "light";
      btn.setAttribute("aria-pressed", String(Boolean(isSelected)));

      const left = document.createElement("div");
      left.className = "donut-legend-left";
      const swatch = document.createElement("span");
      swatch.className = "donut-swatch";
      swatch.style.background = slice.color;
      const nameSpan = document.createElement("span");
      nameSpan.className = "donut-legend-name";
      nameSpan.textContent = slice.label;
      left.append(swatch, nameSpan);

      const stats = document.createElement("span");
      stats.className = "donut-legend-stats";
      stats.textContent = `${slice.count} \u00b7 ${slice.pct}%`;

      btn.append(left, stats);
      btn.addEventListener("click", () => {
        this._selectedBreakdownKey =
          this._selectedBreakdownKey === slice.key ? null : slice.key;
        this._activeBarDetail =
          this._selectedBreakdownKey === slice.key
            ? `Filtered to ${slice.label} \u00b7 ${slice.count} purchase${slice.count === 1 ? "" : "s"} (${slice.pct}% of period)`
            : "";
        this._renderView();
      });
      legend.appendChild(btn);
    }

    layout.append(svgWrap, legend);
    mountEl.replaceChildren(layout);

    if (detailEl && !this._activeBarDetail) {
      detailEl.textContent =
        "Tap a donut slice or category row to filter Purchased Items below";
    }
  }

  _buildSmoothLinePath(points, baselineY) {
    if (points.length === 0) return { lineD: "", areaD: "" };
    if (points.length === 1) {
      const p = points[0];
      return {
        lineD: `M ${p.x.toFixed(1)} ${p.y.toFixed(1)}`,
        areaD: `M ${(p.x - 16).toFixed(1)} ${baselineY.toFixed(1)} L ${p.x.toFixed(1)} ${p.y.toFixed(1)} L ${(p.x + 16).toFixed(1)} ${baselineY.toFixed(1)} Z`,
      };
    }

    let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
    for (let i = 0; i < points.length - 1; i += 1) {
      const p0 = points[i];
      const p1 = points[i + 1];
      const cpx = (p0.x + p1.x) / 2;
      d += ` C ${cpx.toFixed(1)} ${p0.y.toFixed(1)}, ${cpx.toFixed(1)} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
    }
    const first = points[0];
    const last = points[points.length - 1];
    const areaD = `${d} L ${last.x.toFixed(1)} ${baselineY.toFixed(1)} L ${first.x.toFixed(1)} ${baselineY.toFixed(1)} Z`;
    return { lineD: d, areaD };
  }

  _renderTimelineLineChart(headerEl, mountEl, detailEl, startMs, endMs, visibleItems) {
    const titleGroup = document.createElement("div");
    titleGroup.className = "frame-title-group";
    const title = document.createElement("span");
    title.className = "frame-title";
    title.textContent = "Purchase & Trip Activity";
    titleGroup.appendChild(title);

    const inlineLegend = document.createElement("div");
    inlineLegend.className = "frame-legend-inline";
    const keyItems = document.createElement("span");
    keyItems.className = "legend-key";
    const dotItems = document.createElement("span");
    dotItems.className = "legend-dot";
    const txtItems = document.createElement("span");
    txtItems.textContent = "Items";
    keyItems.append(dotItems, txtItems);

    const keyTrips = document.createElement("span");
    keyTrips.className = "legend-key";
    const dotTrips = document.createElement("span");
    dotTrips.className = "legend-dot trips";
    const txtTrips = document.createElement("span");
    txtTrips.textContent = "Trips";
    keyTrips.append(dotTrips, txtTrips);

    inlineLegend.append(keyItems, keyTrips);
    headerEl.replaceChildren(titleGroup, inlineLegend);

    if (visibleItems.length === 0) {
      this._renderEmptyChartState(
        mountEl,
        "All items below are unchecked \u2014 check an item to plot activity over time."
      );
      return;
    }

    const buckets = this._buildTimelineBuckets(startMs, endMs, visibleItems);
    if (buckets.length === 0) {
      this._renderEmptyChartState(mountEl, "No timeline buckets in this range.");
      return;
    }

    const maxCount = Math.max(
      1,
      ...buckets.map((b) => Math.max(b.count, b.tripCount))
    );
    let ySteps = 4;
    let yMax = maxCount;
    if (maxCount <= 4) {
      yMax = Math.max(2, maxCount);
      ySteps = yMax;
    } else {
      const stepSize = Math.ceil(maxCount / 4);
      ySteps = 4;
      yMax = stepSize * ySteps;
    }

    const scrollWrap = document.createElement("div");
    scrollWrap.className = "graph-scroll-x";

    const padLeft = 30;
    const padRight = 16;
    const padTop = 22;
    const padBottom = 32;
    const chartH = 188;
    const plotH = chartH - padTop - padBottom;
    const baselineY = padTop + plotH;
    const measuredW = Math.round(mountEl.clientWidth || this._lastGraphWidth || 420);
    if (measuredW > 40) {
      this._lastGraphWidth = measuredW;
    }
    const minSlotW = buckets.length > 10 ? 44 : 52;
    const svgW = Math.max(measuredW, 290, padLeft + padRight + buckets.length * minSlotW);
    const plotW = svgW - padLeft - padRight;
    const stepX = buckets.length > 1 ? plotW / (buckets.length - 1) : 0;

    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("class", "chart-svg");
    svg.setAttribute("data-role", "history-line-svg");
    svg.setAttribute("viewBox", `0 0 ${svgW} ${chartH}`);
    svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
    svg.style.width = `${svgW}px`;
    svg.style.minWidth = "100%";

    const gradId = `afh_area_${this._instanceId}`;
    const defs = document.createElementNS(ns, "defs");
    const grad = document.createElementNS(ns, "linearGradient");
    grad.setAttribute("id", gradId);
    grad.setAttribute("x1", "0");
    grad.setAttribute("y1", "0");
    grad.setAttribute("x2", "0");
    grad.setAttribute("y2", "1");
    const stopTop = document.createElementNS(ns, "stop");
    stopTop.setAttribute("offset", "0%");
    stopTop.setAttribute("stop-color", "var(--afh-accent)");
    stopTop.setAttribute("stop-opacity", "0.28");
    const stopBot = document.createElementNS(ns, "stop");
    stopBot.setAttribute("offset", "100%");
    stopBot.setAttribute("stop-color", "var(--afh-accent)");
    stopBot.setAttribute("stop-opacity", "0.02");
    grad.append(stopTop, stopBot);
    defs.appendChild(grad);
    svg.appendChild(defs);

    for (let i = 0; i <= ySteps; i += 1) {
      const val = Math.round((yMax / ySteps) * i);
      const y = padTop + plotH - (val / yMax) * plotH;

      const line = document.createElementNS(ns, "line");
      line.setAttribute("x1", String(padLeft));
      line.setAttribute("x2", String(svgW - padRight));
      line.setAttribute("y1", y.toFixed(1));
      line.setAttribute("y2", y.toFixed(1));
      line.setAttribute("stroke", "var(--afh-border)");
      line.setAttribute("stroke-width", "1");
      if (i > 0) {
        line.setAttribute("stroke-dasharray", "3 3");
      }
      svg.appendChild(line);

      const tick = document.createElementNS(ns, "text");
      tick.setAttribute("x", String(padLeft - 6));
      tick.setAttribute("y", (y + 3.5).toFixed(1));
      tick.setAttribute("text-anchor", "end");
      tick.setAttribute("font-size", "10");
      tick.setAttribute("fill", "var(--afh-muted)");
      tick.textContent = String(val);
      svg.appendChild(tick);
    }

    const itemPoints = buckets.map((b, idx) => ({
      x: buckets.length === 1 ? padLeft + plotW / 2 : padLeft + idx * stepX,
      y: padTop + plotH - (b.count / yMax) * plotH,
      bucket: b,
      idx,
    }));

    const tripPoints = buckets.map((b, idx) => ({
      x: buckets.length === 1 ? padLeft + plotW / 2 : padLeft + idx * stepX,
      y: padTop + plotH - (b.tripCount / yMax) * plotH,
    }));

    const { lineD, areaD } = this._buildSmoothLinePath(itemPoints, baselineY);
    const { lineD: tripLineD } = this._buildSmoothLinePath(tripPoints, baselineY);

    if (areaD) {
      const areaPath = document.createElementNS(ns, "path");
      areaPath.setAttribute("d", areaD);
      areaPath.setAttribute("fill", `url(#${gradId})`);
      svg.appendChild(areaPath);
    }

    if (tripLineD) {
      const tripPath = document.createElementNS(ns, "path");
      tripPath.setAttribute("d", tripLineD);
      tripPath.setAttribute("fill", "none");
      tripPath.setAttribute("stroke", "var(--afh-warning)");
      tripPath.setAttribute("stroke-width", "1.8");
      tripPath.setAttribute("stroke-dasharray", "4 3");
      tripPath.setAttribute("opacity", "0.85");
      svg.appendChild(tripPath);
    }

    if (lineD) {
      const linePath = document.createElementNS(ns, "path");
      linePath.setAttribute("d", lineD);
      linePath.setAttribute("fill", "none");
      linePath.setAttribute("stroke", "var(--afh-accent)");
      linePath.setAttribute("stroke-width", "2.6");
      linePath.setAttribute("stroke-linecap", "round");
      svg.appendChild(linePath);
    }

    const labelEvery = buckets.length > 10 ? 2 : 1;

    for (const pt of itemPoints) {
      const b = pt.bucket;
      const topSuffix =
        b.topItems.length > 0 ? ` \u00b7 Top: ${b.topItems.join(", ")}` : "";
      const summary =
        b.count > 0
          ? `${b.fullLabel}: ${b.count} item${b.count === 1 ? "" : "s"} across ${b.tripCount} trip${b.tripCount === 1 ? "" : "s"}${topSuffix}`
          : `${b.fullLabel}: 0 purchases`;

      const group = document.createElementNS(ns, "g");
      group.setAttribute("class", "line-point-group");
      group.setAttribute("data-role", "timeline-point");
      group.setAttribute("data-haptic", "light");
      group.setAttribute("data-selected", String(this._selectedPointIndex === pt.idx));
      group.setAttribute("tabindex", "0");
      group.setAttribute("role", "button");
      group.setAttribute("aria-label", summary);

      const titleTag = document.createElementNS(ns, "title");
      titleTag.textContent = summary;
      group.appendChild(titleTag);

      const hitW = buckets.length > 1 ? Math.max(24, stepX) : plotW;
      const hitRect = document.createElementNS(ns, "rect");
      hitRect.setAttribute("x", (pt.x - hitW / 2).toFixed(1));
      hitRect.setAttribute("y", String(padTop));
      hitRect.setAttribute("width", hitW.toFixed(1));
      hitRect.setAttribute("height", String(plotH + padBottom));
      hitRect.setAttribute("fill", "transparent");
      group.appendChild(hitRect);

      if (b.tripCount > 0) {
        const tripY = tripPoints[pt.idx].y;
        const tripDot = document.createElementNS(ns, "circle");
        tripDot.setAttribute("cx", pt.x.toFixed(1));
        tripDot.setAttribute("cy", tripY.toFixed(1));
        tripDot.setAttribute("r", "2.8");
        tripDot.setAttribute("fill", "var(--afh-warning)");
        group.appendChild(tripDot);
      }

      const dot = document.createElementNS(ns, "circle");
      dot.setAttribute("class", "line-point-dot");
      dot.setAttribute("cx", pt.x.toFixed(1));
      dot.setAttribute("cy", pt.y.toFixed(1));
      dot.setAttribute("r", this._selectedPointIndex === pt.idx ? "5" : "3.8");
      group.appendChild(dot);

      if (b.count > 0 && (buckets.length <= 10 || b.count === maxCount)) {
        const valText = document.createElementNS(ns, "text");
        valText.setAttribute("x", pt.x.toFixed(1));
        valText.setAttribute("y", Math.max(12, pt.y - 8).toFixed(1));
        valText.setAttribute("text-anchor", "middle");
        valText.setAttribute("font-size", "10");
        valText.setAttribute("font-weight", "700");
        valText.setAttribute("fill", "var(--afh-text)");
        valText.textContent = String(b.count);
        group.appendChild(valText);
      }

      if (pt.idx % labelEvery === 0 || pt.idx === buckets.length - 1) {
        const xLbl = document.createElementNS(ns, "text");
        xLbl.setAttribute("x", pt.x.toFixed(1));
        xLbl.setAttribute("y", String(baselineY + 16));
        xLbl.setAttribute("text-anchor", "middle");
        xLbl.setAttribute("font-size", "9.5");
        xLbl.setAttribute("fill", "var(--afh-muted)");
        xLbl.textContent = b.label;
        group.appendChild(xLbl);
      }

      const selectPoint = () => {
        this._selectedPointIndex = pt.idx;
        this._activeBarDetail = summary;
        if (detailEl) {
          detailEl.textContent = summary;
        }
        for (const g of svg.querySelectorAll('[data-role="timeline-point"]')) {
          g.setAttribute("data-selected", "false");
          const c = g.querySelector(".line-point-dot");
          if (c) c.setAttribute("r", "3.8");
        }
        group.setAttribute("data-selected", "true");
        dot.setAttribute("r", "5");
      };
      group.addEventListener("mouseenter", selectPoint);
      group.addEventListener("click", selectPoint);
      group.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          this._haptic("light");
          selectPoint();
        }
      });

      svg.appendChild(group);
    }

    scrollWrap.appendChild(svg);
    mountEl.replaceChildren(scrollWrap);

    if (detailEl && !this._activeBarDetail) {
      detailEl.textContent =
        "Tap or hover a point to inspect items, checkout trips & top buys";
    }
  }

  _renderRestockView(headerEl, mountEl, detailEl, restockCandidates) {
    const visibleCandidates = restockCandidates.filter(
      (c) => c.included !== false && !this._hiddenItemKeys.has(c.key)
    );
    const dueOnly = visibleCandidates.filter(
      (c) => c.status === "overdue" || c.status === "due_soon" || c.status === "on_list"
    );
    const effectiveShowAll = this._restockShowAll || dueOnly.length === 0;
    const shownList = (effectiveShowAll ? visibleCandidates : dueOnly).slice(
      0,
      this._config.max_bars || 15
    );

    const titleGroup = document.createElement("div");
    titleGroup.className = "frame-title-group";
    const title = document.createElement("span");
    title.className = "frame-title";
    title.textContent = effectiveShowAll
      ? `Repeat Staples Cycle (${visibleCandidates.length})`
      : `Due & Soon Staples (${dueOnly.length})`;
    titleGroup.appendChild(title);

    const filterToggle = document.createElement("div");
    filterToggle.className = "sub-icon-toggle";
    filterToggle.setAttribute("role", "group");
    filterToggle.setAttribute("aria-label", "Restock Filter");

    const filterDefs = [
      {
        all: false,
        icon: "mdi:bell-ring-outline",
        label: "Show due & overdue staples",
      },
      {
        all: true,
        icon: "mdi:format-list-bulleted",
        label: "Show all repeat staples",
      },
    ];
    for (const fDef of filterDefs) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sub-icon-btn";
      btn.dataset.role = fDef.all ? "restock-filter-all" : "restock-filter-due";
      btn.dataset.active = String(Boolean(this._restockShowAll) === fDef.all);
      btn.dataset.haptic = "light";
      btn.setAttribute("aria-label", fDef.label);
      btn.title = fDef.label;
      btn.appendChild(createHaIcon(fDef.icon));
      btn.addEventListener("click", () => {
        this._restockShowAll = fDef.all;
        this._activeBarDetail = "";
        this._renderView();
      });
      filterToggle.appendChild(btn);
    }

    headerEl.replaceChildren(titleGroup, filterToggle);
    hydrateHistoryFallbackHaIcons(headerEl);

    if (shownList.length === 0) {
      this._renderEmptyChartState(
        mountEl,
        restockCandidates.length > 0 && visibleCandidates.length === 0
          ? "All items below are unchecked \u2014 check an item to view restock predictions."
          : "Items checked out on 2+ trips automatically appear here with repeat-cycle restock predictions."
      );
      return;
    }

    const wrap = document.createElement("div");
    wrap.className = "restock-list";
    wrap.dataset.role = "restock-watchlist";

    for (const item of shownList) {
      const row = document.createElement("div");
      row.className = "restock-row";
      row.dataset.role = "restock-row";
      row.dataset.itemKey = item.key;
      row.dataset.status = item.status;

      const main = document.createElement("div");
      main.className = "restock-main";

      const titleRow = document.createElement("div");
      titleRow.className = "restock-title-row";

      const nameEl = document.createElement("span");
      nameEl.className = "restock-name";
      nameEl.textContent = item.name;

      const pill = document.createElement("span");
      pill.className = "restock-status-pill";
      pill.dataset.status = item.status;
      if (item.status === "on_list" && item.onListStore) {
        pill.textContent = `On List \u00b7 ${item.onListStore.name}`;
      } else if (item.status === "overdue") {
        const overDays = Math.max(1, item.daysSince - item.cadenceDays);
        pill.textContent = `Overdue +${overDays}d`;
      } else if (item.status === "due_soon") {
        pill.textContent = "Due Soon";
      } else {
        pill.textContent = "Stocked";
      }

      titleRow.append(nameEl, pill);

      const sub = document.createElement("div");
      sub.className = "restock-sub";
      const agoLabel =
        item.daysSince === 0
          ? "Bought today"
          : item.daysSince === 1
            ? "Bought yesterday"
            : `Last bought ${item.daysSince}d ago`;
      sub.textContent = `${agoLabel} \u00b7 Typical cycle ~${item.cadenceDays}d (${item.totalPurchases}\u00d7) \u00b7 ${item.aisleName}`;

      const track = document.createElement("div");
      track.className = "restock-cycle-track";
      const fill = document.createElement("div");
      fill.className = "restock-cycle-fill";
      fill.dataset.status = item.status;
      const pct = Math.min(100, Math.max(8, Math.round(item.ratio * 100)));
      fill.style.width = `${pct}%`;
      track.appendChild(fill);

      main.append(titleRow, sub, track);
      row.appendChild(main);

      if (item.targetStore || item.onListStore) {
        const isAlreadyOnList = Boolean(item.onListStore);
        const isAdding = this._quickAddingKeys.has(item.key);
        const addBtn = document.createElement("button");
        addBtn.type = "button";
        addBtn.className = "restock-add-btn";
        addBtn.dataset.role = "restock-quick-add";
        addBtn.dataset.itemKey = item.key;
        addBtn.dataset.onList = String(isAlreadyOnList);
        if (isAlreadyOnList) {
          addBtn.disabled = true;
          const lbl = `${item.name} is already on ${item.onListStore.name}`;
          addBtn.title = lbl;
          addBtn.setAttribute("aria-label", lbl);
          addBtn.appendChild(createHaIcon("mdi:check"));
        } else {
          addBtn.disabled = isAdding;
          const lbl = `Add ${item.name} to ${item.targetStore.name}`;
          addBtn.title = lbl;
          addBtn.setAttribute("aria-label", lbl);
          addBtn.appendChild(createHaIcon("mdi:cart-plus"));
          addBtn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            this._quickAddRestockItem(item);
          });
        }
        row.appendChild(addBtn);
      }

      wrap.appendChild(row);
    }

    mountEl.replaceChildren(wrap);
    hydrateHistoryFallbackHaIcons(mountEl);

    if (detailEl && !this._activeBarDetail) {
      detailEl.textContent =
        "Predicted from median days between checkouts \u00b7 Tap cart+ to add back to list";
    }
  }

  _syncFilterSelectOptions(selectEl, entriesMap, allLabel, selectedVal, sigProp) {
    if (!selectEl) return;
    const entries = [["all", allLabel], ...Array.from(entriesMap.entries())];
    const nextSig = JSON.stringify(entries);
    const isFocusedOrActive =
      this._filterSelectInteracting ||
      this.shadowRoot?.activeElement === selectEl ||
      selectEl.matches?.(":focus-within");
    if (isFocusedOrActive && selectEl.options.length > 0) {
      if (this[sigProp] !== nextSig) {
        this._pendingFilterSelectSync = true;
      }
      return;
    }
    if (this[sigProp] !== nextSig || selectEl.options.length === 0) {
      this[sigProp] = nextSig;
      const frag = document.createDocumentFragment();
      for (const [val, label] of entries) {
        const opt = document.createElement("option");
        opt.value = val;
        opt.textContent = label;
        if (val === selectedVal) {
          opt.selected = true;
        }
        frag.appendChild(opt);
      }
      selectEl.replaceChildren(frag);
    }
    if (selectEl.value !== selectedVal) {
      selectEl.value = selectedVal;
    }
  }

  _renderView() {
    if (!this._domBuilt || this._pickerPreviewMode) return;

    this._activeChartMode = normalizeChartMode(this._activeChartMode);

    const titleEl = this.shadowRoot.querySelector('[data-role="card-title"]');
    if (titleEl) {
      titleEl.textContent = this._config.show_header
        ? this._config.title || DEFAULT_CONFIG.title
        : "";
      titleEl.hidden = !this._config.show_header;
    }

    const activeModeDef =
      CHART_MODE_OPTIONS.find((m) => m.value === this._activeChartMode) ||
      CHART_MODE_OPTIONS[0];
    const topbarIconWrap = this.shadowRoot.querySelector('[data-role="topbar-icon"]');
    if (topbarIconWrap) {
      const iconEl = topbarIconWrap.querySelector("ha-icon");
      if (iconEl && iconEl.getAttribute("icon") !== activeModeDef.icon) {
        iconEl.setAttribute("icon", activeModeDef.icon);
        iconEl.replaceChildren();
        hydrateHistoryFallbackHaIcons(topbarIconWrap);
      }
    }

    for (const pill of this.shadowRoot.querySelectorAll(
      '[data-role="range-pills"] .range-pill'
    )) {
      const active = pill.dataset.range === this._activeRange;
      pill.dataset.active = String(active);
      pill.setAttribute("aria-pressed", String(active));
    }
    for (const mBtn of this.shadowRoot.querySelectorAll(
      '[data-role="chart-mode-toggle"] .mode-btn'
    )) {
      const active = mBtn.dataset.mode === this._activeChartMode;
      mBtn.dataset.active = String(active);
      mBtn.setAttribute("aria-selected", String(active));
    }

    const customRow = this.shadowRoot.querySelector('[data-role="custom-dates-row"]');
    if (customRow) {
      customRow.hidden = this._activeRange !== "custom";
    }

    const {
      startMs,
      endMs,
      knownStores,
      customAisleNames,
      effectiveStoreFilter,
      knownShoppers,
      effectiveShopperFilter,
      itemsInRange,
      restockCandidates,
    } = this._computeFilteredData();
    this._selectedStoreId = effectiveStoreFilter;
    this._selectedShopperKey = effectiveShopperFilter;

    const storeSelect = this.shadowRoot.querySelector('[data-role="store-filter"]');
    this._syncFilterSelectOptions(
      storeSelect,
      knownStores,
      "All Stores",
      effectiveStoreFilter,
      "_storeSelectSig"
    );

    const shopperSelect = this.shadowRoot.querySelector('[data-role="shopper-filter"]');
    this._syncFilterSelectOptions(
      shopperSelect,
      knownShoppers,
      "All Shoppers",
      effectiveShopperFilter,
      "_shopperSelectSig"
    );

    const visibleItems = itemsInRange.filter((it) => it.included);
    const totalPurchasesVisible = visibleItems.reduce((acc, it) => acc + it.count, 0);
    const distinctTrips = new Set();
    for (const it of visibleItems) {
      for (const ev of it.events) {
        distinctTrips.add(ev.checkout_id || `ts_${ev.ts}`);
      }
    }
    const totalTripsVisible = distinctTrips.size;

    const kpiStrip = this.shadowRoot.querySelector('[data-role="kpi-strip"]');
    if (kpiStrip) {
      const badges = document.createElement("div");
      badges.className = "kpi-badges";

      const totalBadge = document.createElement("span");
      totalBadge.className = "kpi-badge accent";
      totalBadge.dataset.role = "kpi-total-purchases";
      totalBadge.textContent = `${totalPurchasesVisible} purchase${totalPurchasesVisible === 1 ? "" : "s"}`;

      const tripsBadge = document.createElement("span");
      tripsBadge.className = "kpi-badge";
      tripsBadge.dataset.role = "kpi-total-trips";
      tripsBadge.textContent = `${totalTripsVisible} trip${totalTripsVisible === 1 ? "" : "s"}`;

      const itemsBadge = document.createElement("span");
      itemsBadge.className = "kpi-badge";
      itemsBadge.dataset.role = "kpi-visible-items";
      itemsBadge.textContent = `${visibleItems.length}/${itemsInRange.length} items`;

      badges.append(totalBadge, tripsBadge, itemsBadge);

      const windowText = document.createElement("span");
      windowText.className = "kpi-window-text";
      const sFormatted = formatPurchaseDate(startMs, this._hass) || "";
      const eFormatted = formatPurchaseDate(endMs, this._hass) || "";
      windowText.textContent = `${sFormatted} \u2013 ${eFormatted}`;

      kpiStrip.replaceChildren(badges, windowText);
    }

    const headerEl = this.shadowRoot.querySelector('[data-role="frame-header"]');
    const graphMount = this.shadowRoot.querySelector('[data-role="graph-mount"]');
    const detailEl = this.shadowRoot.querySelector('[data-role="chart-detail"]');

    if (detailEl) {
      detailEl.textContent = this._activeBarDetail || "";
    }

    if (graphMount && headerEl) {
      if (this._activeChartMode === "restock") {
        this._renderRestockView(headerEl, graphMount, detailEl, restockCandidates);
      } else if (itemsInRange.length === 0) {
        const titleGroup = document.createElement("div");
        titleGroup.className = "frame-title-group";
        const title = document.createElement("span");
        title.className = "frame-title";
        title.textContent = activeModeDef.label;
        titleGroup.appendChild(title);
        headerEl.replaceChildren(titleGroup);
        this._renderEmptyChartState(
          graphMount,
          "No purchased items recorded in this date range yet."
        );
      } else if (this._activeChartMode === "breakdown") {
        this._renderBreakdownView(
          headerEl,
          graphMount,
          detailEl,
          visibleItems,
          knownStores,
          customAisleNames
        );
      } else if (this._activeChartMode === "timeline") {
        this._renderTimelineLineChart(
          headerEl,
          graphMount,
          detailEl,
          startMs,
          endMs,
          visibleItems
        );
      } else {
        this._renderTrendingView(headerEl, graphMount, detailEl, visibleItems);
        if (detailEl && !this._activeBarDetail && visibleItems.length > 0) {
          detailEl.textContent =
            "Compared against prior period \u00b7 Uncheck items below to exclude";
        }
      }
    }

    // Filter Purchased Items list below when a Breakdown donut slice is selected
    let displayedListItems = itemsInRange;
    let activeSliceLabel = "";
    if (this._activeChartMode === "breakdown" && this._selectedBreakdownKey) {
      const { slices } = this._buildBreakdownSlices(
        visibleItems,
        knownStores,
        customAisleNames
      );
      const matchedSlice = slices.find((s) => s.key === this._selectedBreakdownKey);
      if (matchedSlice) {
        activeSliceLabel = matchedSlice.label;
        displayedListItems = itemsInRange.filter((it) =>
          matchedSlice.itemKeys.has(it.key)
        );
      }
    }

    const headingEl = this.shadowRoot.querySelector('[data-role="items-heading"]');
    if (headingEl) {
      headingEl.textContent = activeSliceLabel
        ? `${activeSliceLabel} (${displayedListItems.length})`
        : `Purchased Items (${itemsInRange.length})`;
    }
    const bulkBtns = this.shadowRoot.querySelector('[data-role="bulk-btns"]');
    if (bulkBtns) {
      bulkBtns.hidden = itemsInRange.length === 0;
    }

    const listMount = this.shadowRoot.querySelector('[data-role="history-items-list"]');
    if (listMount) {
      listMount.replaceChildren();
      if (displayedListItems.length === 0) {
        const emptyRow = document.createElement("div");
        emptyRow.className = "items-empty";
        emptyRow.textContent =
          "Check off items and press Checkout in Aisle Flow to build your purchase history.";
        listMount.appendChild(emptyRow);
      } else {
        for (const item of displayedListItems) {
          const row = document.createElement("div");
          row.className = "history-item-row";
          row.dataset.role = "history-item-row";
          row.dataset.itemKey = item.key;
          row.dataset.included = String(item.included);

          const left = document.createElement("div");
          left.className = "item-left";

          const cb = document.createElement("input");
          cb.type = "checkbox";
          cb.className = "item-checkbox";
          cb.dataset.role = "history-item-checkbox";
          cb.dataset.haptic = "light";
          cb.checked = item.included;
          cb.setAttribute("aria-label", `Include ${item.name} in charts`);

          const toggleItemInclusion = () => {
            if (this._hiddenItemKeys.has(item.key)) {
              this._hiddenItemKeys.delete(item.key);
            } else {
              this._hiddenItemKeys.add(item.key);
            }
            this._activeBarDetail = "";
            this._renderView();
          };

          cb.addEventListener("click", (ev) => {
            ev.stopPropagation();
          });
          cb.addEventListener("change", () => {
            toggleItemInclusion();
          });

          const info = document.createElement("div");
          info.className = "item-info";
          const nameLine = document.createElement("div");
          nameLine.className = "item-name-line";
          const nameSpan = document.createElement("span");
          nameSpan.className = "item-name-text";
          nameSpan.textContent = item.name;
          nameLine.appendChild(nameSpan);

          const aisleSpan = document.createElement("span");
          aisleSpan.className = "item-aisle-tag";
          aisleSpan.textContent =
            item.cadenceDays !== null
              ? `${item.aisleName} \u00b7 ~${item.cadenceDays}d cycle`
              : item.aisleName;

          info.append(nameLine, aisleSpan);
          left.append(cb, info);

          const right = document.createElement("div");
          right.className = "item-right";

          const pillsWrap = document.createElement("div");
          pillsWrap.className = "item-right-pills";

          if (item.delta > 0 && !item.isNewInWindow) {
            const upPill = document.createElement("span");
            upPill.className = "trend-pill";
            upPill.dataset.trend = "up";
            upPill.textContent = `\u25b2 +${item.delta}`;
            pillsWrap.appendChild(upPill);
          }

          const countPill = document.createElement("span");
          countPill.className = "count-pill";
          countPill.dataset.role = "history-item-count";
          countPill.textContent = `${item.count}\u00d7`;
          pillsWrap.appendChild(countPill);

          const lastDate = document.createElement("span");
          lastDate.className = "last-date-text";
          lastDate.dataset.role = "history-item-last-date";
          const lpFormatted = formatPurchaseDate(item.lastPurchasedTs, this._hass);
          if (lpFormatted) {
            lastDate.textContent = item.lastShopperName
              ? `Last: ${lpFormatted} \u00b7 ${item.lastShopperName}`
              : `Last: ${lpFormatted}`;
          } else {
            lastDate.textContent = "";
          }

          right.append(pillsWrap, lastDate);
          row.append(left, right);

          row.addEventListener("click", (ev) => {
            if (ev.target === cb) return;
            if (!ev.__forgeHapticHandled) {
              ev.__forgeHapticHandled = true;
              this._haptic("light");
            }
            toggleItemInclusion();
          });

          listMount.appendChild(row);
        }
      }
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Custom Element & Home Assistant Card Picker Registration                   */
/* -------------------------------------------------------------------------- */

if (!customElements.get(EDITOR_TAG)) {
  customElements.define(EDITOR_TAG, AisleFlowHistoryEditor);
}

if (!customElements.get(CARD_TAG)) {
  customElements.define(CARD_TAG, AisleFlowHistoryCard);
}

window.customCards = window.customCards || [];
if (!window.customCards.some((card) => card.type === CARD_TAG)) {
  window.customCards.push({
    type: CARD_TAG,
    name: CARD_TITLE,
    description: CARD_DESCRIPTION,
    preview: true,
  });
}

if (typeof window !== "undefined") {
  window.__forgeHaLoggedCards = window.__forgeHaLoggedCards || new Set();
  if (!window.__forgeHaLoggedCards.has(CARD_TAG)) {
    window.__forgeHaLoggedCards.add(CARD_TAG);
    console.info(
      `%c ${CARD_TITLE} %c v${CARD_VERSION} `,
      "background:#03a9f4;color:#ffffff;font-weight:700;padding:2px 6px;border-radius:4px 0 0 4px;",
      "background:#212121;color:#ffffff;font-weight:600;padding:2px 6px;border-radius:0 4px 4px 0;"
    );
  }
}
